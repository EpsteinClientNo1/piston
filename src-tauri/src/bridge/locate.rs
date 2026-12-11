//! Finding the Steam client's files: the install folder and every library folder.
//!
//! Read only. On Windows the install path comes from the registry values Steam itself keeps there; elsewhere from the
//! folders Steam installs to (macOS: Application Support; Linux: the XDG data folder, the `~/.steam` links Steam makes,
//! and the Flatpak and Snap folders). A folder counts as a Steam install when it holds a `steamapps` folder.
//!
//! `PISTON_STEAM_DIR` names a Steam folder explicitly. It is tried first on every system, for installs in places no
//! default covers (a custom Flatpak data folder, a second Steam on another drive) and for choosing between two installs.

use std::path::{Path, PathBuf};

use super::vdf;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(clippy::enum_variant_names)]
pub enum Os {
    Windows,
    MacOs,
    Linux,
}

impl Os {
    pub const fn current() -> Os {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::MacOs
        } else {
            Os::Linux
        }
    }
}

/// What the machine tells us about where Steam might be, gathered by the caller so the rest stays testable.
#[derive(Debug, Clone, Default)]
pub struct Hints {
    pub home: Option<PathBuf>,
    /// Linux: `$XDG_DATA_HOME`, where native Steam installs when it is set
    pub xdg_data: Option<PathBuf>,
    /// `PISTON_STEAM_DIR`: a Steam folder the person chose
    pub forced: Option<PathBuf>,
    /// Windows: values Steam keeps in the registry (`SteamPath`, `InstallPath`)
    pub registry: Vec<PathBuf>,
    /// Windows: `%ProgramFiles(x86)%` and `%ProgramFiles%`
    pub program_files: Vec<PathBuf>,
}

impl Hints {
    pub fn gather() -> Hints {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).filter(|p| p.is_absolute());
        let program_files = ["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
        /* the XDG spec says a relative $XDG_DATA_HOME must be ignored; the same goes for a relative override */
        let abs = |name: &str| std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
        Hints { home, xdg_data: abs("XDG_DATA_HOME"), forced: abs("PISTON_STEAM_DIR"), registry: registry_paths(), program_files }
    }
}

#[cfg(windows)]
fn registry_paths() -> Vec<PathBuf> {
    use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};
    let mut out = Vec::new();
    let mut add = |root, sub: &str, value: &str| {
        if let Ok(k) = RegKey::predef(root).open_subkey(sub) {
            if let Ok(v) = k.get_value::<String, _>(value) {
                if !v.trim().is_empty() {
                    out.push(PathBuf::from(v.trim()));
                }
            }
        }
    };
    add(HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath");
    add(HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath");
    add(HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath");
    out
}
#[cfg(not(windows))]
fn registry_paths() -> Vec<PathBuf> {
    Vec::new()
}

/// Where a Steam install may live on this OS, most likely first.
pub fn candidates(os: Os, h: &Hints) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    out.extend(h.forced.iter().cloned());
    match os {
        Os::Windows => {
            out.extend(h.registry.iter().cloned());
            out.extend(h.program_files.iter().map(|p| p.join("Steam")));
            out.push(PathBuf::from(r"C:\Program Files (x86)\Steam"));
            out.push(PathBuf::from(r"C:\Program Files\Steam"));
        }
        Os::MacOs => {
            if let Some(home) = &h.home {
                out.push(home.join("Library/Application Support/Steam"));
            }
        }
        Os::Linux => {
            if let Some(xdg) = &h.xdg_data {
                out.push(xdg.join("Steam"));
            }
            if let Some(home) = &h.home {
                out.push(home.join(".steam/steam"));
                out.push(home.join(".local/share/Steam"));
                out.push(home.join(".steam/root"));
                out.push(home.join(".steam/debian-installation"));
                out.push(home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"));
                out.push(home.join("snap/steam/common/.local/share/Steam"));
            }
        }
    }
    out
}

/// A folder Steam uses for games: its `steamapps` directory, under either spelling Steam has used.
pub fn steamapps_dir(root: &Path) -> Option<PathBuf> {
    ["steamapps", "SteamApps"].iter().map(|n| root.join(n)).find(|p| p.is_dir())
}

/// The first candidate that looks like a Steam install.
pub fn first_install(cands: &[PathBuf]) -> Option<PathBuf> {
    cands.iter().find(|p| steamapps_dir(p).is_some()).cloned()
}

pub fn find_install() -> Option<PathBuf> {
    first_install(&candidates(Os::current(), &Hints::gather()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Library {
    /// the folder Steam was told to use, as written in `libraryfolders.vdf`
    pub path: PathBuf,
    pub label: String,
    /// false when the folder is not there right now (an unplugged drive, a deleted folder)
    pub online: bool,
}

impl Library {
    pub fn steamapps(&self) -> Option<PathBuf> {
        if self.online { steamapps_dir(&self.path) } else { None }
    }
}

/// Key for comparing two spellings of one folder. Windows paths are case-insensitive and may use either slash.
pub fn path_key(p: &str, case_insensitive: bool) -> String {
    let mut k = p.replace('\\', "/");
    while k.len() > 1 && k.ends_with('/') {
        k.pop();
    }
    if case_insensitive {
        k = k.to_lowercase();
    }
    k
}

fn key_of(p: &Path) -> String {
    /* Resolve symlinks when the folder exists, so ~/.steam/steam and the folder it points to count as one. */
    let resolved = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    path_key(&resolved.to_string_lossy(), cfg!(windows))
}

/// Parse `libraryfolders.vdf` text into the folder paths it lists. Handles both layouts Steam has written: numbered
/// blocks with a `path` (current) and numbered plain strings (before 2021). Entries that are not numbered are metadata.
pub fn parse_library_folders(src: &str) -> Result<Vec<(PathBuf, String)>, vdf::ParseError> {
    let root = vdf::parse(src)?;
    let Some((_, vdf::Value::Obj(list))) = root.iter().find(|(k, _)| k.eq_ignore_ascii_case("libraryfolders")) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for (k, v) in list.iter() {
        if k.is_empty() || !k.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let (path, label) = match v {
            vdf::Value::Obj(o) => (o.str("path"), o.str("label").unwrap_or("")),
            vdf::Value::Str(s) => (Some(s.as_str()), ""),
        };
        if let Some(p) = path.map(str::trim).filter(|p| !p.is_empty()) {
            out.push((PathBuf::from(p), label.trim().to_string()));
        }
    }
    Ok(out)
}

/// The library list of an install: its own folder first, then every other folder `libraryfolders.vdf` names, each once.
/// Returns the libraries and a note when the list file exists but could not be read.
pub fn libraries(root: &Path) -> (Vec<Library>, Option<String>) {
    let mut out = vec![Library { path: root.to_path_buf(), label: String::new(), online: steamapps_dir(root).is_some() }];
    let mut seen = vec![key_of(root)];
    let mut problem = None;
    let listing = [steamapps_dir(root).map(|d| d.join("libraryfolders.vdf")), Some(root.join("config").join("libraryfolders.vdf"))];
    if let Some(file) = listing.into_iter().flatten().find(|f| f.is_file()) {
        match std::fs::read_to_string(&file).map_err(|e| e.to_string()).and_then(|t| parse_library_folders(&t).map_err(|e| e.to_string())) {
            Ok(list) => {
                for (path, label) in list {
                    let key = key_of(&path);
                    if seen.contains(&key) {
                        /* the install's own folder is usually listed as entry 0; keep its label if it has one */
                        if !label.is_empty() {
                            if let Some(l) = out.iter_mut().find(|l| key_of(&l.path) == key) {
                                l.label = label;
                            }
                        }
                        continue;
                    }
                    seen.push(key);
                    let online = steamapps_dir(&path).is_some();
                    out.push(Library { path, label, online });
                }
            }
            Err(e) => problem = Some(format!("Couldn't read Steam's library list: {e}")),
        }
    }
    (out, problem)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const MULTI: &str = include_str!("fixtures/libraryfolders_multi.vdf");
    const OLD: &str = include_str!("fixtures/libraryfolders_old.vdf");

    #[test]
    fn candidates_per_os() {
        let h = Hints {
            home: Some("/home/me".into()),
            registry: vec![r"d:/steam".into()],
            program_files: vec![r"C:\Program Files (x86)".into()],
            ..Hints::default()
        };
        let win = candidates(Os::Windows, &h);
        assert_eq!(win[0], PathBuf::from("d:/steam"), "the registry wins on Windows");
        assert!(win.iter().any(|p| p.ends_with("Steam") && p.starts_with(r"C:\Program Files (x86)")));
        let mac = candidates(Os::MacOs, &h);
        assert_eq!(mac, vec![PathBuf::from("/home/me/Library/Application Support/Steam")]);
        let lin = candidates(Os::Linux, &h);
        assert_eq!(lin[0], PathBuf::from("/home/me/.steam/steam"));
        assert!(lin.contains(&PathBuf::from("/home/me/.var/app/com.valvesoftware.Steam/.local/share/Steam")), "Flatpak");
        assert!(lin.contains(&PathBuf::from("/home/me/snap/steam/common/.local/share/Steam")), "Snap");
        assert!(candidates(Os::Linux, &Hints::default()).is_empty(), "no home, nothing to guess");
    }

    #[test]
    fn linux_honours_xdg_data_home_and_the_override_wins_everywhere() {
        let h = Hints { home: Some("/home/me".into()), xdg_data: Some("/data/xdg".into()), forced: Some("/games/steam".into()), ..Hints::default() };
        for os in [Os::Windows, Os::MacOs, Os::Linux] {
            assert_eq!(candidates(os, &h)[0], PathBuf::from("/games/steam"), "{os:?}: the explicit folder is tried first");
        }
        let lin = candidates(Os::Linux, &Hints { forced: None, ..h.clone() });
        assert_eq!(lin[0], PathBuf::from("/data/xdg/Steam"));
        assert!(lin.contains(&PathBuf::from("/home/me/.local/share/Steam")), "the default stays as a fallback");
        let mac = candidates(Os::MacOs, &Hints { forced: None, ..h });
        assert_eq!(mac, vec![PathBuf::from("/home/me/Library/Application Support/Steam")], "XDG means nothing on macOS");
    }

    #[test]
    fn an_install_is_a_folder_with_steamapps() {
        let t = tempfile::tempdir().unwrap();
        let (a, b, c) = (t.path().join("nothing"), t.path().join("empty"), t.path().join("steam"));
        fs::create_dir_all(&b).unwrap();
        fs::create_dir_all(c.join("steamapps")).unwrap();
        assert_eq!(first_install(&[a.clone(), b.clone(), c.clone()]), Some(c.clone()));
        assert_eq!(first_install(&[a, b]), None, "Steam not installed");
        assert_eq!(first_install(&[]), None);
    }

    #[test]
    fn the_old_steamapps_spelling_is_found() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir_all(t.path().join("SteamApps")).unwrap();
        assert!(steamapps_dir(t.path()).is_some());
    }

    #[test]
    fn current_layout_lists_every_folder_with_labels() {
        let l = parse_library_folders(MULTI).unwrap();
        let paths: Vec<_> = l.iter().map(|(p, _)| p.to_string_lossy().into_owned()).collect();
        assert_eq!(paths, vec![r"C:\Program Files (x86)\Steam", r"D:\SteamLibrary", r"E:\Unplugged", r"d:\steamlibrary\"]);
        assert_eq!(l[1].1, "Games SSD");
        assert_eq!(l[0].1, "");
    }

    #[test]
    fn old_layout_and_its_metadata_entries() {
        let l = parse_library_folders(OLD).unwrap();
        assert_eq!(l.iter().map(|(p, _)| p.to_string_lossy().into_owned()).collect::<Vec<_>>(), vec!["/mnt/games/SteamLibrary", "/home/me/Games/Steam"]);
    }

    #[test]
    fn a_file_without_the_block_lists_nothing() {
        assert!(parse_library_folders("\"something\" { }").unwrap().is_empty());
        assert!(parse_library_folders("").unwrap().is_empty());
        assert!(parse_library_folders("\"libraryfolders\" { \"0\" { \"label\" \"no path\" } }").unwrap().is_empty());
    }

    #[test]
    fn other_spellings_of_one_windows_folder_match() {
        let a = path_key(r"D:\SteamLibrary", true);
        assert_eq!(a, path_key(r"d:\steamlibrary\", true));
        assert_eq!(a, path_key("D:/SteamLibrary//", true));
        assert_ne!(path_key("/Games", false), path_key("/games", false), "Linux paths are case-sensitive");
    }

    #[test]
    fn several_libraries_one_offline_and_duplicates_collapsed() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("Steam");
        let ssd = t.path().join("ssd");
        let gone = t.path().join("unplugged");
        fs::create_dir_all(root.join("steamapps")).unwrap();
        fs::create_dir_all(ssd.join("steamapps")).unwrap();
        let vdf = format!(
            "\"libraryfolders\"\n{{\n\"0\" {{ \"path\" \"{root}\" \"label\" \"Main\" }}\n\"1\" {{ \"path\" \"{ssd}\" \"label\" \"SSD\" }}\n\"2\" {{ \"path\" \"{gone}\" }}\n\"3\" {{ \"path\" \"{ssd}/\" }}\n}}\n",
            root = root.display().to_string().replace('\\', "\\\\"),
            ssd = ssd.display().to_string().replace('\\', "\\\\"),
            gone = gone.display().to_string().replace('\\', "\\\\"),
        );
        fs::write(root.join("steamapps/libraryfolders.vdf"), vdf).unwrap();
        let (libs, problem) = libraries(&root);
        assert_eq!(problem, None);
        assert_eq!(libs.len(), 3, "install folder, ssd, unplugged; the repeat of ssd is dropped");
        assert_eq!((libs[0].label.as_str(), libs[0].online), ("Main", true));
        assert_eq!((libs[1].label.as_str(), libs[1].online), ("SSD", true));
        assert!(!libs[2].online);
        assert!(libs[2].steamapps().is_none());
        assert!(libs[1].steamapps().is_some());
    }

    #[test]
    fn the_install_folder_counts_even_without_a_list_file() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir_all(t.path().join("steamapps")).unwrap();
        let (libs, problem) = libraries(t.path());
        assert_eq!((libs.len(), problem), (1, None));
        assert!(libs[0].online);
    }

    #[test]
    fn a_broken_list_file_is_reported_and_the_default_library_survives() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir_all(t.path().join("steamapps")).unwrap();
        fs::write(t.path().join("steamapps/libraryfolders.vdf"), "\"libraryfolders\" { \"0\" {").unwrap();
        let (libs, problem) = libraries(t.path());
        assert_eq!(libs.len(), 1);
        assert!(problem.unwrap().contains("library list"));
    }

    #[test]
    fn the_older_config_location_is_read_too() {
        let t = tempfile::tempdir().unwrap();
        let extra = t.path().join("extra");
        fs::create_dir_all(t.path().join("steamapps")).unwrap();
        fs::create_dir_all(t.path().join("config")).unwrap();
        fs::create_dir_all(extra.join("steamapps")).unwrap();
        fs::write(t.path().join("config/libraryfolders.vdf"), format!("\"LibraryFolders\" {{ \"1\" \"{}\" }}", extra.display().to_string().replace('\\', "\\\\"))).unwrap();
        assert_eq!(libraries(t.path()).0.len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_to_the_install_is_not_a_second_library() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        fs::create_dir_all(real.join("steamapps")).unwrap();
        let link = t.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        fs::write(real.join("steamapps/libraryfolders.vdf"), format!("\"libraryfolders\" {{ \"0\" {{ \"path\" \"{}\" }} }}", link.display())).unwrap();
        assert_eq!(libraries(&real).0.len(), 1);
    }
}
