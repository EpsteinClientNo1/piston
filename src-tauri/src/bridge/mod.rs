//! The local Steam bridge: a strictly read-only view of the installed Steam client, plus `steam://` hand-offs.
//!
//! What Piston does here, and all it does:
//!
//! * reads `libraryfolders.vdf` and `appmanifest_*.acf` to learn what is installed, how big it is and what state its
//!   install or update is in;
//! * looks at the process list to tell whether Steam is running;
//! * opens `steam://` links so the real Steam client launches, installs and uninstalls.
//!
//! It never writes, patches, replaces or injects into anything that belongs to Steam or a game, and it does not speak
//! to Steam over any private protocol.

pub mod launch;
pub mod locate;
pub mod manifest;
pub mod process;
pub mod scan;
pub mod vdf;

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use crate::settings::Settings;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use scan::{BridgeState, Scanner};

/// The UI listens for this event; its payload is a full `BridgeState`.
const EVENT: &str = "steam-bridge-changed";
/// How often the manifests are checked while Steam is downloading something, and when it is idle, is a setting
/// (`settings.rs`); these are only the slices a long wait is cut into so a change of setting takes effect quickly.
const NAP: Duration = Duration::from_millis(250);
/// The process list is a bigger read than the manifests, so it is checked less often.
const PROBE_EVERY: Duration = Duration::from_secs(5);

struct Shared {
    scanner: Scanner,
    probe: process::Probe,
    running: bool,
    probed_at: Option<Instant>,
    state: Option<BridgeState>,
}

impl Shared {
    /// Look at the disk (and, when due, the process list). Returns true if the state the UI sees changed.
    fn refresh(&mut self, force_probe: bool) -> bool {
        let mut changed = self.scanner.refresh();
        if force_probe || self.probed_at.map_or(true, |t| t.elapsed() >= PROBE_EVERY) {
            let running = self.probe.steam_running();
            self.probed_at = Some(Instant::now());
            changed |= running != self.running;
            self.running = running;
        }
        if changed || self.state.is_none() {
            self.state = Some(self.scanner.state(self.running));
            return true;
        }
        false
    }
}

#[derive(Clone)]
pub struct Bridge(Arc<Mutex<Shared>>);

impl Bridge {
    /// `settings` can name a Steam folder to use instead of auto-detection. A folder that stops looking like Steam
    /// (an unplugged drive) is reported as "Steam not found", never silently replaced by another one.
    pub fn new(settings: Arc<Settings>) -> Bridge {
        let find: scan::Finder = Box::new(move || match settings.steam_path() {
            Some(p) => locate::first_install(&[p]),
            None => locate::find_install(),
        });
        Bridge(Arc::new(Mutex::new(Shared { scanner: Scanner::with_finder(find), probe: process::Probe::new(), running: false, probed_at: None, state: None })))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Shared> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Forget what was found and look again (after the Steam folder setting changed).
    fn reload(&self) -> BridgeState {
        let mut s = self.lock();
        s.scanner.forget_install();
        s.refresh(true);
        s.state.clone().expect("refresh always sets the state")
    }

    fn current(&self, force: bool) -> BridgeState {
        let mut s = self.lock();
        if force || s.state.is_none() {
            s.refresh(force);
        }
        s.state.clone().expect("refresh always sets the state")
    }
}

/// Start watching. A manifest changing on disk is the signal; the UI gets a fresh state event when one does.
pub fn start_watcher(app: AppHandle, settings: Arc<Settings>) {
    let bridge = app.state::<Bridge>().inner().clone();
    std::thread::Builder::new()
        .name("steam-bridge".into())
        .spawn(move || loop {
            let (changed, busy, state) = {
                let mut s = bridge.lock();
                let changed = s.refresh(false);
                (changed, s.scanner.any_working(), if changed { s.state.clone() } else { None })
            };
            if let Some(state) = state.filter(|_| changed) {
                let _ = app.emit(EVENT, state);
            }
            let (poll_busy, poll_idle) = settings.poll();
            nap(if busy { poll_busy } else { poll_idle }, &settings);
        })
        .ok();
}

/// Sleep for `total`, in short slices, and wake early if a setting changed.
fn nap(total: Duration, settings: &Settings) {
    let (start, v) = (Instant::now(), settings.version());
    while start.elapsed() < total && settings.version() == v {
        std::thread::sleep(NAP.min(total.saturating_sub(start.elapsed())));
    }
}

/// The Steam folder setting changed: look again and tell the UI what is there now.
pub fn reload_and_emit(app: &AppHandle, bridge: &Bridge) {
    let state = bridge.reload();
    let _ = app.emit(EVENT, state);
}

#[tauri::command]
pub async fn steam_bridge_status(bridge: State<'_, Bridge>) -> Result<BridgeState, String> {
    let b = bridge.inner().clone();
    tauri::async_runtime::spawn_blocking(move || b.current(false)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn steam_bridge_rescan(bridge: State<'_, Bridge>) -> Result<BridgeState, String> {
    let b = bridge.inner().clone();
    tauri::async_runtime::spawn_blocking(move || b.current(true)).await.map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Handoff {
    /// Steam was found on this device
    steam_installed: bool,
    /// the Steam client was running when the link was opened; if not, opening the link starts it
    steam_running: bool,
}

/// Hand an action to the real Steam client by opening its `steam://` link.
#[tauri::command]
pub async fn steam_bridge_open(app: AppHandle, bridge: State<'_, Bridge>, action: String, appid: Option<u32>) -> Result<Handoff, String> {
    let act = launch::Action::parse(&action).ok_or("That isn't something Steam can be asked to do from here.")?;
    let url = launch::url(act, appid)?;
    let b = bridge.inner().clone();
    let st = tauri::async_runtime::spawn_blocking(move || b.current(true)).await.map_err(|e| e.to_string())?;
    app.opener().open_url(&url, None::<&str>).map_err(|e| {
        let why = e.to_string();
        let why: String = why.chars().take(140).collect();
        if st.installed { format!("Steam didn't take the request. {why}") } else { format!("Steam doesn't seem to be installed on this device. {why}") }
    })?;
    Ok(Handoff { steam_installed: st.installed, steam_running: st.running })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_chosen_steam_folder_is_the_only_one_used() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("Steam");
        std::fs::create_dir_all(root.join("steamapps")).unwrap();
        let settings = Settings::new();
        settings.init(&t.path().join("cfg"));
        let b = Bridge::new(settings.clone());
        settings.update(|v| v.steam_path = Some(root.to_string_lossy().into_owned())).unwrap();
        let st = b.reload();
        assert!(st.installed);
        assert_eq!(st.install_path.as_deref(), root.to_str());
        /* the folder goes away (an unplugged drive): Steam is reported missing, not swapped for a guess */
        std::fs::remove_dir_all(root.join("steamapps")).unwrap();
        assert!(!b.reload().installed);
    }
}
