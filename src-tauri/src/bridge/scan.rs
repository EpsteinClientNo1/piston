//! Reading what Steam has installed, and noticing when that changes.
//!
//! A `Scanner` remembers each manifest's size and modification time, so a refresh only re-reads files that changed. It
//! never writes anything. A manifest that cannot be read (Steam rewrites them while it works) keeps its last good
//! reading, so a download never flickers out of the list for one bad read.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::Serialize;

use super::{
    locate::{self, Library},
    manifest::{self, AutoUpdate, Manifest, Phase, Status},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    mtime: Option<SystemTime>,
    len: u64,
}

fn stamp(p: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(p).ok()?;
    Some(Stamp { mtime: m.modified().ok(), len: m.len() })
}

#[derive(Debug, Clone)]
struct Entry {
    manifest: Manifest,
    library: PathBuf,
    /// the game's folder exists under `steamapps/common`
    files_present: bool,
    stamp: Stamp,
}

/// Steam keeps runtimes and redistributables in the same list as games. They are real installs, but not games.
pub fn is_tool(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    let proton = n.strip_prefix("proton ").is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()) || ["experimental", "hotfix", "next", "easyanticheat runtime", "battleye runtime"].iter().any(|t| rest.starts_with(t)));
    proton || n.starts_with("steam linux runtime") || n.starts_with("steamworks common redistributables")
}

/// One installed (or installing) app, shaped for the UI.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub appid: u32,
    pub name: String,
    pub status: Status,
    pub phase: Option<Phase>,
    /// false while a first install is still in progress
    pub fully_installed: bool,
    pub size_on_disk: u64,
    pub last_updated: u64,
    pub build_id: u64,
    /// the manifest's `LastOwner` as text (a SteamID64 does not fit a JS number), empty when absent
    pub last_owner: String,
    pub target_build_id: u64,
    pub bytes_to_download: u64,
    pub bytes_downloaded: u64,
    pub bytes_to_stage: u64,
    pub bytes_staged: u64,
    pub fraction: Option<f64>,
    pub auto_update: AutoUpdate,
    pub scheduled_update: u64,
    pub app_running: bool,
    pub files_present: bool,
    pub is_tool: bool,
    pub library: String,
    pub library_label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryInfo {
    pub path: String,
    pub label: String,
    pub online: bool,
    pub app_count: usize,
}

/// Everything the UI needs to know about the local Steam client.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeState {
    /// a Steam install was found on this device
    pub installed: bool,
    pub install_path: Option<String>,
    /// the Steam client process is running
    pub running: bool,
    pub libraries: Vec<LibraryInfo>,
    pub apps: Vec<InstalledApp>,
    /// short, plain notes about files that could not be read
    pub issues: Vec<String>,
}

pub type Finder = Box<dyn Fn() -> Option<PathBuf> + Send>;

pub struct Scanner {
    find: Finder,
    root: Option<PathBuf>,
    libs: Vec<Library>,
    libs_stamp: Option<Stamp>,
    libs_problem: Option<String>,
    entries: HashMap<PathBuf, Entry>,
    issues: HashMap<PathBuf, String>,
}

impl Scanner {
    pub fn with_finder(find: Finder) -> Scanner {
        Scanner { find, root: None, libs: Vec::new(), libs_stamp: None, libs_problem: None, entries: HashMap::new(), issues: HashMap::new() }
    }

    /// Look at the disk once. Returns true if anything the UI shows has changed.
    pub fn refresh(&mut self) -> bool {
        let mut changed = false;

        /* The install may appear (Steam installed while Piston is open) or vanish (uninstalled, drive gone). */
        if self.root.as_ref().is_some_and(|r| locate::steamapps_dir(r).is_none()) {
            self.root = None;
        }
        if self.root.is_none() {
            self.root = (self.find)();
            self.libs_stamp = None;
            if self.root.is_none() && !(self.entries.is_empty() && self.libs.is_empty()) {
                self.entries.clear();
                self.issues.clear();
                self.libs.clear();
                self.libs_problem = None;
                return true;
            }
            changed |= self.root.is_some();
        }
        let Some(root) = self.root.clone() else { return changed };

        /* library list: re-read only when libraryfolders.vdf changed */
        let list_file = locate::steamapps_dir(&root).map(|d| d.join("libraryfolders.vdf")).filter(|f| f.is_file()).or_else(|| Some(root.join("config/libraryfolders.vdf")).filter(|f| f.is_file()));
        let ls = list_file.as_deref().and_then(stamp);
        if self.libs.is_empty() || ls != self.libs_stamp {
            let (libs, problem) = locate::libraries(&root);
            changed |= libs != self.libs || problem != self.libs_problem;
            self.libs = libs;
            self.libs_problem = problem;
            self.libs_stamp = ls;
        } else {
            for l in &mut self.libs {
                let online = locate::steamapps_dir(&l.path).is_some();
                changed |= l.online != online;
                l.online = online;
            }
        }

        let mut seen: HashSet<PathBuf> = HashSet::new();
        for lib in self.libs.clone() {
            let Some(dir) = lib.steamapps() else { continue };
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for item in rd.flatten() {
                let name = item.file_name();
                let Some(hint) = name.to_str().and_then(manifest::appid_from_file_name) else { continue };
                let path = item.path();
                seen.insert(path.clone());
                let Some(st) = stamp(&path) else { continue };
                if self.entries.get(&path).is_some_and(|e| e.stamp == st) {
                    continue;
                }
                match std::fs::read_to_string(&path).map_err(|e| e.to_string()).and_then(|t| manifest::parse(&t, Some(hint)).map_err(|e| e.to_string())) {
                    Ok(m) => {
                        self.issues.remove(&path);
                        let files_present = !m.installdir.is_empty() && dir.join("common").join(&m.installdir).is_dir();
                        let new = Entry { manifest: m, library: lib.path.clone(), files_present, stamp: st };
                        match self.entries.get(&path) {
                            Some(old) if old.manifest == new.manifest && old.files_present == new.files_present => {
                                /* touched but not changed */
                                self.entries.insert(path, Entry { stamp: st, ..new });
                            }
                            _ => {
                                self.entries.insert(path, new);
                                changed = true;
                            }
                        }
                    }
                    Err(why) => {
                        let msg = format!("{}: {why}", name.to_string_lossy());
                        changed |= self.issues.insert(path, msg.clone()).as_deref() != Some(msg.as_str());
                    }
                }
            }
        }
        /* manifests that are gone, or whose library went offline */
        let gone: Vec<PathBuf> = self.entries.keys().filter(|p| !seen.contains(*p)).cloned().collect();
        for p in gone {
            self.entries.remove(&p);
            changed = true;
        }
        let stale: Vec<PathBuf> = self.issues.keys().filter(|p| !seen.contains(*p)).cloned().collect();
        for p in stale {
            self.issues.remove(&p);
            changed = true;
        }
        changed
    }

    /// Look for the install again from scratch (the person chose a different folder, or went back to auto-detection).
    pub fn forget_install(&mut self) {
        self.root = None;
        self.libs_stamp = None;
    }

    pub fn any_working(&self) -> bool {
        self.entries.values().any(|e| e.manifest.status().0 == Status::Working)
    }

    pub fn state(&self, running: bool) -> BridgeState {
        /* One app listed in two libraries (a stale manifest left behind): prefer the one whose files are there, then the newer. */
        let mut best: HashMap<u32, &Entry> = HashMap::new();
        for e in self.entries.values() {
            let rank = |x: &Entry| (x.files_present, x.manifest.last_updated);
            match best.get(&e.manifest.appid) {
                Some(cur) if rank(cur) >= rank(e) => {}
                _ => {
                    best.insert(e.manifest.appid, e);
                }
            }
        }
        let label_of = |p: &Path| self.libs.iter().find(|l| l.path == p).map(|l| l.label.clone()).unwrap_or_default();
        let mut apps: Vec<InstalledApp> = best
            .values()
            .map(|e| {
                let m = &e.manifest;
                let (status, phase) = m.status();
                InstalledApp {
                    appid: m.appid,
                    name: m.name.clone(),
                    status,
                    phase,
                    fully_installed: m.fully_installed(),
                    size_on_disk: m.size_on_disk,
                    last_updated: m.last_updated,
                    build_id: m.build_id,
                    last_owner: if m.last_owner == 0 { String::new() } else { m.last_owner.to_string() },
                    target_build_id: m.target_build_id,
                    bytes_to_download: m.bytes_to_download,
                    bytes_downloaded: m.bytes_downloaded,
                    bytes_to_stage: m.bytes_to_stage,
                    bytes_staged: m.bytes_staged,
                    fraction: m.fraction(),
                    auto_update: m.auto_update,
                    scheduled_update: m.scheduled_update,
                    app_running: m.app_running(),
                    files_present: e.files_present,
                    is_tool: is_tool(&m.name),
                    library: e.library.to_string_lossy().into_owned(),
                    library_label: label_of(&e.library),
                }
            })
            .collect();
        apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.appid.cmp(&b.appid)));
        let libraries = self
            .libs
            .iter()
            .map(|l| LibraryInfo {
                path: l.path.to_string_lossy().into_owned(),
                label: l.label.clone(),
                online: l.online,
                app_count: apps.iter().filter(|a| Path::new(&a.library) == l.path && !a.is_tool).count(),
            })
            .collect();
        let mut issues: Vec<String> = self.issues.values().cloned().collect();
        issues.extend(self.libs_problem.clone());
        issues.sort();
        BridgeState { installed: self.root.is_some(), install_path: self.root.as_ref().map(|r| r.to_string_lossy().into_owned()), running, libraries, apps, issues }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn acf(appid: u32, name: &str, flags: u32, extra: &str) -> String {
        format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"{flags}\"\n\t\"installdir\"\t\t\"{name}\"\n{extra}}}\n")
    }

    struct Rig {
        _t: tempfile::TempDir,
        root: PathBuf,
        second: PathBuf,
    }

    impl Rig {
        fn new() -> Rig {
            let t = tempfile::tempdir().unwrap();
            let root = t.path().join("Steam");
            let second = t.path().join("Games");
            fs::create_dir_all(root.join("steamapps/common")).unwrap();
            fs::create_dir_all(second.join("steamapps/common")).unwrap();
            let esc = |p: &Path| p.display().to_string().replace('\\', "\\\\");
            fs::write(
                root.join("steamapps/libraryfolders.vdf"),
                format!("\"libraryfolders\"\n{{\n\"0\" {{ \"path\" \"{}\" }}\n\"1\" {{ \"path\" \"{}\" \"label\" \"Games\" }}\n}}\n", esc(&root), esc(&second)),
            )
            .unwrap();
            Rig { _t: t, root, second }
        }
        fn scanner(&self) -> Scanner {
            let r = self.root.clone();
            Scanner::with_finder(Box::new(move || Some(r.clone()).filter(|p| p.join("steamapps").is_dir())))
        }
        fn put(&self, lib: &Path, appid: u32, text: &str) {
            fs::write(lib.join(format!("steamapps/appmanifest_{appid}.acf")), text).unwrap();
        }
        fn game_dir(&self, lib: &Path, name: &str) {
            fs::create_dir_all(lib.join("steamapps/common").join(name)).unwrap();
        }
    }

    fn names(s: &BridgeState) -> Vec<&str> {
        s.apps.iter().map(|a| a.name.as_str()).collect()
    }

    #[test]
    fn no_steam_is_a_calm_empty_state() {
        let mut s = Scanner::with_finder(Box::new(|| None));
        assert!(!s.refresh());
        let st = s.state(false);
        assert!(!st.installed && st.apps.is_empty() && st.libraries.is_empty() && st.install_path.is_none());
    }

    #[test]
    fn games_in_every_library_are_listed_by_name() {
        let r = Rig::new();
        r.put(&r.root, 1245620, &acf(1245620, "ELDEN RING", 4, "\t\"SizeOnDisk\"\t\t\"100\"\n"));
        r.put(&r.second, 413150, &acf(413150, "Stardew Valley", 4, ""));
        r.put(&r.second, 220, &acf(220, "Half-Life 2", 4, ""));
        r.game_dir(&r.root, "ELDEN RING");
        let mut s = r.scanner();
        assert!(s.refresh());
        let st = s.state(true);
        assert!(st.installed && st.running);
        assert_eq!(names(&st), vec!["ELDEN RING", "Half-Life 2", "Stardew Valley"]);
        assert_eq!(st.libraries.len(), 2);
        assert_eq!((st.libraries[0].app_count, st.libraries[1].app_count, st.libraries[1].label.as_str()), (1, 2, "Games"));
        let elden = &st.apps[0];
        assert_eq!((elden.status, elden.size_on_disk, elden.files_present), (Status::Installed, 100, true));
        assert!(!st.apps[2].files_present, "a manifest whose game folder is gone says so");
        assert_eq!(st.apps[2].library_label, "Games");
    }

    #[test]
    fn a_second_refresh_with_no_changes_reports_none() {
        let r = Rig::new();
        r.put(&r.root, 1, &acf(1, "One", 4, ""));
        let mut s = r.scanner();
        assert!(s.refresh());
        assert!(!s.refresh());
        assert!(!s.refresh());
    }

    #[test]
    fn progress_in_a_manifest_shows_up_as_a_change() {
        let r = Rig::new();
        let dl = |done: u64| acf(9, "Big Game", 1_049_602, &format!("\t\"BytesToDownload\"\t\t\"1000\"\n\t\"BytesDownloaded\"\t\t\"{done}\"\n"));
        r.put(&r.root, 9, &dl(100));
        let mut s = r.scanner();
        s.refresh();
        assert!(s.any_working());
        assert_eq!(s.state(true).apps[0].fraction, Some(0.1));
        /* a different length on purpose: the scanner compares modification time and size, and Windows' clock is coarse
         * enough that a same-length rewrite right after the first write can look unchanged (it did, intermittently, in CI) */
        r.put(&r.root, 9, &dl(99));
        assert!(s.refresh());
        assert_eq!(s.state(true).apps[0].fraction, Some(0.099));
    }

    #[test]
    fn a_new_install_appears_and_a_removed_manifest_disappears() {
        let r = Rig::new();
        let mut s = r.scanner();
        s.refresh();
        assert!(s.state(false).apps.is_empty());
        r.put(&r.root, 5, &acf(5, "Five", 1026, ""));
        assert!(s.refresh());
        assert_eq!(s.state(false).apps[0].status, Status::Pending);
        fs::remove_file(r.root.join("steamapps/appmanifest_5.acf")).unwrap();
        assert!(s.refresh());
        assert!(s.state(false).apps.is_empty());
    }

    #[test]
    fn a_half_written_manifest_keeps_the_last_good_reading() {
        let r = Rig::new();
        r.put(&r.root, 7, &acf(7, "Seven", 4, ""));
        let mut s = r.scanner();
        s.refresh();
        r.put(&r.root, 7, "\"AppState\"\n{\n\t\"appid\"\t\t\"7\"\n\t\"na");
        assert!(s.refresh(), "the problem itself is news");
        let st = s.state(false);
        assert_eq!(names(&st), vec!["Seven"], "the app does not vanish for one bad read");
        assert_eq!(st.issues.len(), 1);
        assert!(st.issues[0].starts_with("appmanifest_7.acf"));
        r.put(&r.root, 7, &acf(7, "Seven", 4, "\t\"SizeOnDisk\"\t\t\"1\"\n"));
        assert!(s.refresh());
        assert!(s.state(false).issues.is_empty(), "the note goes away once the file reads again");
    }

    #[test]
    fn a_manifest_that_never_read_is_reported_not_listed() {
        let r = Rig::new();
        r.put(&r.root, 8, "not a manifest {");
        let mut s = r.scanner();
        s.refresh();
        let st = s.state(false);
        assert!(st.apps.is_empty());
        assert_eq!(st.issues.len(), 1);
    }

    #[test]
    fn unrelated_files_are_ignored() {
        let r = Rig::new();
        let sa = r.root.join("steamapps");
        fs::write(sa.join("appmanifest_12.acf.bak"), acf(12, "Backup", 4, "")).unwrap();
        fs::write(sa.join("appmanifest_x.acf"), acf(13, "Odd", 4, "")).unwrap();
        fs::write(sa.join("notes.txt"), "hi").unwrap();
        fs::create_dir_all(sa.join("downloading/9")).unwrap();
        let mut s = r.scanner();
        s.refresh();
        let st = s.state(false);
        assert!(st.apps.is_empty() && st.issues.is_empty());
    }

    #[test]
    fn a_library_that_goes_offline_drops_its_games_and_comes_back() {
        let r = Rig::new();
        r.put(&r.second, 3, &acf(3, "Three", 4, ""));
        let mut s = r.scanner();
        s.refresh();
        assert_eq!(s.state(false).apps.len(), 1);
        let moved = r.second.with_file_name("Games.away");
        fs::rename(&r.second, &moved).unwrap();
        assert!(s.refresh());
        let st = s.state(false);
        assert!(st.apps.is_empty());
        assert!(!st.libraries[1].online, "the UI can say a library is not connected");
        fs::rename(&moved, &r.second).unwrap();
        assert!(s.refresh());
        assert_eq!(s.state(false).apps.len(), 1);
    }

    #[test]
    fn the_same_app_in_two_libraries_is_listed_once_preferring_the_real_install() {
        let r = Rig::new();
        r.put(&r.root, 4, &acf(4, "Four", 4, "\t\"LastUpdated\"\t\t\"900\"\n"));
        r.put(&r.second, 4, &acf(4, "Four", 4, "\t\"LastUpdated\"\t\t\"100\"\n"));
        r.game_dir(&r.second, "Four");
        let mut s = r.scanner();
        s.refresh();
        let st = s.state(false);
        assert_eq!(st.apps.len(), 1);
        assert_eq!(st.apps[0].library_label, "Games", "the copy whose files exist wins over a newer stale manifest");
    }

    #[test]
    fn runtimes_are_marked_as_tools_and_not_counted() {
        for t in ["Proton 9.0", "Proton Hotfix", "Proton Experimental", "Steam Linux Runtime 3.0 (sniper)", "Steamworks Common Redistributables"] {
            assert!(is_tool(t), "{t}");
        }
        assert!(is_tool("Proton EasyAntiCheat Runtime") && is_tool("Proton BattlEye Runtime"));
        for g in ["Portal 2", "Proton Pulse", "Protonmail Simulator", "Steam Controller Configs"] {
            assert!(!is_tool(g), "{g}");
        }
        let r = Rig::new();
        r.put(&r.root, 228980, &acf(228980, "Steamworks Common Redistributables", 4, ""));
        r.put(&r.root, 620, &acf(620, "Portal 2", 4, ""));
        let mut s = r.scanner();
        s.refresh();
        let st = s.state(false);
        assert_eq!(st.apps.iter().filter(|a| a.is_tool).count(), 1);
        assert_eq!(st.libraries[0].app_count, 1);
    }

    #[test]
    fn steam_appearing_later_is_noticed() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("Steam");
        let r2 = root.clone();
        let mut s = Scanner::with_finder(Box::new(move || Some(r2.clone()).filter(|p| p.join("steamapps").is_dir())));
        assert!(!s.refresh());
        fs::create_dir_all(root.join("steamapps")).unwrap();
        assert!(s.refresh());
        assert!(s.state(false).installed);
        fs::remove_dir_all(&root).unwrap();
        assert!(s.refresh());
        assert!(!s.state(false).installed);
    }

    #[test]
    fn choosing_another_steam_folder_replaces_what_is_listed() {
        let (a, b) = (Rig::new(), Rig::new());
        a.put(&a.root, 1, &acf(1, "Alpha", 4, ""));
        a.game_dir(&a.root, "Alpha");
        b.put(&b.root, 2, &acf(2, "Beta", 4, ""));
        b.game_dir(&b.root, "Beta");
        let pick = std::sync::Arc::new(std::sync::Mutex::new(a.root.clone()));
        let p = pick.clone();
        let mut s = Scanner::with_finder(Box::new(move || Some(p.lock().unwrap().clone())));
        s.refresh();
        assert_eq!(names(&s.state(false)), ["Alpha"]);
        /* the folder it found stays in use until it is told to look again */
        *pick.lock().unwrap() = b.root.clone();
        s.refresh();
        assert_eq!(names(&s.state(false)), ["Alpha"]);
        s.forget_install();
        assert!(s.refresh());
        assert_eq!(names(&s.state(false)), ["Beta"]);
        assert_eq!(s.state(false).install_path.as_deref(), b.root.to_str());
    }

    #[test]
    fn state_serialises_with_the_names_the_ui_reads() {
        let r = Rig::new();
        r.put(&r.root, 1, &acf(1, "One", 1542, "\t\"BytesToDownload\"\t\t\"10\"\n\t\"BytesDownloaded\"\t\t\"5\"\n"));
        let mut s = r.scanner();
        s.refresh();
        let v = serde_json::to_value(s.state(true)).unwrap();
        let a = &v["apps"][0];
        assert_eq!(a["status"], "paused");
        assert_eq!(a["fullyInstalled"], true);
        assert_eq!(a["fraction"], 0.5);
        assert_eq!(a["autoUpdate"], "always");
        assert!(a["phase"].is_null());
        assert_eq!(v["installed"], true);
    }
}
