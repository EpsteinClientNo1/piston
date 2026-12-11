//! Settings the Rust side acts on: where Steam lives when auto-detection is wrong, how often Piston looks at Steam's
//! files, and how much disk the art cache may use. Preferences that only change what the UI shows (news scripts) live in
//! the UI's own storage, not here.
//!
//! Stored as one small JSON file in the app's config folder. Nothing secret goes in it: the Web API key stays in the OS
//! credential store (see `account.rs`). A missing, unreadable or hand-edited file falls back to the defaults per field,
//! so a bad file can never stop the app from starting.

use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::{artcache::ArtCache, bridge, bridge::locate};

/// The values the UI offers. The UI sends one of these; anything else is refused.
pub const BUSY_CHOICES_MS: [u64; 4] = [500, 1000, 2000, 5000];
pub const IDLE_CHOICES_MS: [u64; 4] = [3000, 10_000, 30_000, 60_000];
pub const CACHE_CHOICES_MB: [u64; 4] = [200, 500, 1000, 2000];

const FILE: &str = "settings.json";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Values {
    /// A Steam folder the person chose instead of auto-detection (the folder that holds `steamapps`).
    pub steam_path: Option<String>,
    /// How often Steam's manifests are read while something is downloading.
    pub poll_busy_ms: u64,
    /// ...and when nothing is.
    pub poll_idle_ms: u64,
    /// The most disk the art cache may use.
    pub art_cache_mb: u64,
}

impl Default for Values {
    fn default() -> Self {
        Values { steam_path: None, poll_busy_ms: 1000, poll_idle_ms: 3000, art_cache_mb: 500 }
    }
}

impl Values {
    /// Replace anything that is not one of the offered choices with the default, so a hand-edited file stays harmless.
    fn normalized(mut self) -> Values {
        let d = Values::default();
        if !BUSY_CHOICES_MS.contains(&self.poll_busy_ms) {
            self.poll_busy_ms = d.poll_busy_ms;
        }
        if !IDLE_CHOICES_MS.contains(&self.poll_idle_ms) {
            self.poll_idle_ms = d.poll_idle_ms;
        }
        if !CACHE_CHOICES_MB.contains(&self.art_cache_mb) {
            self.art_cache_mb = d.art_cache_mb;
        }
        self.steam_path = self.steam_path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty() && p.len() <= 500);
        self
    }
}

#[derive(Default)]
pub struct Settings {
    file: Mutex<Option<PathBuf>>,
    values: Mutex<Values>,
    /// Bumped on every change so the watcher thread can cut a long wait short.
    version: AtomicU64,
}

impl Settings {
    pub fn new() -> Arc<Settings> {
        Arc::new(Settings::default())
    }

    /// Point at the config folder and read whatever is saved there. Called once at startup.
    pub fn init(&self, dir: &Path) {
        let file = dir.join(FILE);
        let loaded = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Values>(&b).ok()).unwrap_or_default().normalized();
        *self.values.lock().unwrap() = loaded;
        *self.file.lock().unwrap() = Some(file);
        self.version.fetch_add(1, Ordering::SeqCst);
    }

    pub fn get(&self) -> Values {
        self.values.lock().unwrap().clone()
    }
    pub fn version(&self) -> u64 {
        self.version.load(Ordering::SeqCst)
    }
    /// The folder the person chose, if any. It is not checked here; the scanner checks it every time it looks.
    pub fn steam_path(&self) -> Option<PathBuf> {
        self.values.lock().unwrap().steam_path.as_ref().map(PathBuf::from)
    }
    pub fn poll(&self) -> (Duration, Duration) {
        let v = self.values.lock().unwrap();
        (Duration::from_millis(v.poll_busy_ms), Duration::from_millis(v.poll_idle_ms))
    }
    pub fn art_cache_bytes(&self) -> u64 {
        self.values.lock().unwrap().art_cache_mb * 1024 * 1024
    }

    /// Change one thing and save. The old values stay if the file cannot be written.
    pub(crate) fn update(&self, change: impl FnOnce(&mut Values)) -> Result<Values, String> {
        let mut next = self.get();
        change(&mut next);
        let next = next.normalized();
        if let Some(file) = self.file.lock().unwrap().clone() {
            write_atomic(&file, &serde_json::to_vec_pretty(&next).map_err(|e| e.to_string())?).map_err(|_| "Couldn’t save your settings. Check that the folder Piston keeps its settings in is writable.".to_string())?;
        }
        *self.values.lock().unwrap() = next.clone();
        self.version.fetch_add(1, Ordering::SeqCst);
        Ok(next)
    }
}

/// Write to a temporary file next to the target and rename it over, so a crash never leaves half a file.
fn write_atomic(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, file)
}

/// Check a folder the person typed: it has to be a real folder that holds Steam's `steamapps` folder. A path copied with
/// Windows' "Copy as path" arrives in quotes, so quotes are removed.
pub fn check_steam_path(raw: &str) -> Result<PathBuf, String> {
    let t = raw.trim().trim_matches(|c| c == '"' || c == '\'').trim();
    if t.is_empty() {
        return Err("Type the folder that holds Steam’s steamapps folder.".into());
    }
    if t.len() > 500 {
        return Err("That path is too long.".into());
    }
    let p = PathBuf::from(t);
    if !p.is_absolute() {
        return Err("Use the full path, such as C:\\Program Files (x86)\\Steam or /home/you/.local/share/Steam.".into());
    }
    if !p.is_dir() {
        return Err("That folder doesn’t exist on this device.".into());
    }
    if locate::steamapps_dir(&p).is_none() {
        return Err("That folder has no steamapps folder in it. Pick the Steam folder itself (the one that holds steamapps), not a game or a drive.".into());
    }
    Ok(p)
}

/* ---------- commands ---------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Choices {
    poll_busy_ms: [u64; 4],
    poll_idle_ms: [u64; 4],
    art_cache_mb: [u64; 4],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    #[serde(flatten)]
    values: Values,
    /// The chosen folder still looks like a Steam install (false when a drive is unplugged, say)
    steam_path_ok: bool,
    choices: Choices,
    art_files: u64,
    art_bytes: u64,
}

fn view(values: Values, art: &ArtCache) -> View {
    let steam_path_ok = values.steam_path.as_ref().map_or(true, |p| locate::steamapps_dir(Path::new(p)).is_some());
    let (art_files, art_bytes) = art.stats();
    View { values, steam_path_ok, choices: Choices { poll_busy_ms: BUSY_CHOICES_MS, poll_idle_ms: IDLE_CHOICES_MS, art_cache_mb: CACHE_CHOICES_MB }, art_files, art_bytes }
}

#[tauri::command]
pub async fn settings_get(settings: State<'_, Arc<Settings>>, art: State<'_, Arc<ArtCache>>) -> Result<View, String> {
    let (s, a) = (settings.inner().clone(), art.inner().clone());
    tauri::async_runtime::spawn_blocking(move || view(s.get(), &a)).await.map_err(|e| e.to_string())
}

/// Use this folder as the Steam install, or `None` to go back to auto-detection. Steam is looked at again straight away.
#[tauri::command]
pub async fn settings_set_steam_path(
    app: AppHandle,
    settings: State<'_, Arc<Settings>>,
    art: State<'_, Arc<ArtCache>>,
    bridge: State<'_, bridge::Bridge>,
    path: Option<String>,
) -> Result<View, String> {
    let chosen = match path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => Some(check_steam_path(p)?.to_string_lossy().into_owned()),
        None => None,
    };
    let v = settings.update(|v| v.steam_path = chosen)?;
    bridge::reload_and_emit(&app, bridge.inner());
    Ok(view(v, &art))
}

fn pick(value: u64, allowed: &[u64], what: &str) -> Result<u64, String> {
    if allowed.contains(&value) {
        Ok(value)
    } else {
        Err(format!("That isn’t one of the {what} choices."))
    }
}

#[tauri::command]
pub async fn settings_set_polling(settings: State<'_, Arc<Settings>>, art: State<'_, Arc<ArtCache>>, busy_ms: u64, idle_ms: u64) -> Result<View, String> {
    let (b, i) = (pick(busy_ms, &BUSY_CHOICES_MS, "download check")?, pick(idle_ms, &IDLE_CHOICES_MS, "idle check")?);
    let v = settings.update(|v| {
        v.poll_busy_ms = b;
        v.poll_idle_ms = i;
    })?;
    Ok(view(v, &art))
}

/// A smaller limit trims the cache straight away, oldest files first.
#[tauri::command]
pub async fn settings_set_art_cache(settings: State<'_, Arc<Settings>>, art: State<'_, Arc<ArtCache>>, mb: u64) -> Result<View, String> {
    let mb = pick(mb, &CACHE_CHOICES_MB, "cache size")?;
    let v = settings.update(|v| v.art_cache_mb = mb)?;
    let a = art.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        a.trim();
        view(v, &a)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Delete every saved cover. They are fetched again, from Steam's CDN, the next time they are shown.
#[tauri::command]
pub async fn art_cache_clear(settings: State<'_, Arc<Settings>>, art: State<'_, Arc<ArtCache>>) -> Result<View, String> {
    let (s, a) = (settings.inner().clone(), art.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        a.clear();
        view(s.get(), &a)
    })
    .await
    .map_err(|e| e.to_string())
}

/// The connection came back: forget which covers were found missing and that Steam was unreachable.
#[tauri::command]
pub async fn art_cache_reset_memory(art: State<'_, Arc<ArtCache>>) -> Result<(), String> {
    art.reset_memory();
    Ok(())
}

/// Where this app keeps its settings file.
pub fn init_from(app: &AppHandle, settings: &Settings) {
    if let Ok(dir) = app.path().app_config_dir() {
        settings.init(&dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn steam_like(dir: &Path) -> PathBuf {
        let root = dir.join("Steam");
        std::fs::create_dir_all(root.join("steamapps")).unwrap();
        root
    }

    #[test]
    fn defaults_when_there_is_no_file() {
        let d = tempdir().unwrap();
        let s = Settings::default();
        s.init(d.path());
        assert_eq!(s.get(), Values::default());
        assert!(s.steam_path().is_none());
    }

    #[test]
    fn saved_values_survive_a_restart() {
        let d = tempdir().unwrap();
        let s = Settings::default();
        s.init(d.path());
        s.update(|v| {
            v.poll_busy_ms = 2000;
            v.art_cache_mb = 1000;
            v.steam_path = Some("/opt/steam".into());
        })
        .unwrap();
        let again = Settings::default();
        again.init(d.path());
        let v = again.get();
        assert_eq!((v.poll_busy_ms, v.poll_idle_ms, v.art_cache_mb), (2000, 3000, 1000));
        assert_eq!(again.steam_path(), Some(PathBuf::from("/opt/steam")));
        /* no half-written file is left behind */
        assert!(!d.path().join("settings.tmp").exists());
    }

    #[test]
    fn a_garbled_or_hand_edited_file_falls_back_per_field() {
        let d = tempdir().unwrap();
        std::fs::write(d.path().join(FILE), "not json").unwrap();
        let s = Settings::default();
        s.init(d.path());
        assert_eq!(s.get(), Values::default());
        std::fs::write(d.path().join(FILE), r#"{"pollBusyMs":5,"pollIdleMs":10000,"artCacheMb":7,"steamPath":"   ","future":1}"#).unwrap();
        s.init(d.path());
        let v = s.get();
        assert_eq!((v.poll_busy_ms, v.poll_idle_ms, v.art_cache_mb), (1000, 10_000, 500));
        assert_eq!(v.steam_path, None);
    }

    #[test]
    fn the_version_moves_on_every_change() {
        let d = tempdir().unwrap();
        let s = Settings::default();
        s.init(d.path());
        let before = s.version();
        s.update(|v| v.poll_idle_ms = 60_000).unwrap();
        assert!(s.version() > before);
    }

    #[test]
    fn a_steam_folder_must_hold_steamapps() {
        let d = tempdir().unwrap();
        let root = steam_like(d.path());
        assert_eq!(check_steam_path(root.to_str().unwrap()).unwrap(), root);
        /* quotes from "Copy as path" and stray spaces are fine */
        assert_eq!(check_steam_path(&format!("  \"{}\" ", root.display())).unwrap(), root);
        for bad in ["", "   ", "relative/steam", "/definitely/not/here/steam"] {
            assert!(check_steam_path(bad).is_err(), "{bad}");
        }
        let empty = d.path().join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert!(check_steam_path(empty.to_str().unwrap()).unwrap_err().contains("steamapps"));
        assert!(check_steam_path(&"/x".repeat(300)).is_err());
    }

    #[test]
    fn only_offered_choices_are_accepted() {
        assert!(pick(1000, &BUSY_CHOICES_MS, "x").is_ok());
        assert!(pick(1, &BUSY_CHOICES_MS, "x").is_err());
        assert!(pick(3000, &BUSY_CHOICES_MS, "x").is_err());
    }
}
