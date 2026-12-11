//! `appmanifest_<appid>.acf`: what Steam knows about one installed (or installing) app.
//!
//! Everything here is derived from the file's text. The `StateFlags` bit meanings follow Steam's public `EAppState`
//! enumeration, which community tools (SteamKit and others) have documented; Valve does not publish a spec for the
//! manifest itself, so the mapping to a human state is best effort and is covered by fixtures, not by a contract.

use serde::Serialize;

use super::vdf;

#[allow(dead_code)]
pub mod flag {
    pub const UNINSTALLED: u32 = 1;
    pub const UPDATE_REQUIRED: u32 = 2;
    pub const FULLY_INSTALLED: u32 = 4;
    pub const FILES_MISSING: u32 = 32;
    pub const APP_RUNNING: u32 = 64;
    pub const FILES_CORRUPT: u32 = 128;
    pub const UPDATE_RUNNING: u32 = 256;
    pub const UPDATE_PAUSED: u32 = 512;
    pub const UPDATE_STARTED: u32 = 1024;
    pub const UNINSTALLING: u32 = 2048;
    pub const VALIDATING: u32 = 131_072;
    pub const ADDING_FILES: u32 = 262_144;
    pub const PREALLOCATING: u32 = 524_288;
    pub const DOWNLOADING: u32 = 1_048_576;
    pub const STAGING: u32 = 2_097_152;
    pub const COMMITTING: u32 = 4_194_304;
    pub const UPDATE_STOPPING: u32 = 8_388_608;
}

/// The one state the UI shows for an app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// installed and idle
    Installed,
    /// an install or update is waiting for Steam to start it
    Pending,
    /// Steam is working on it right now (see `Phase`)
    Working,
    /// an install or update that Steam has paused
    Paused,
    Uninstalling,
    /// Steam flagged missing or corrupt files
    NeedsRepair,
    /// flags Piston does not recognise, or a manifest for an app that is not installed
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Preallocating,
    Downloading,
    Validating,
    Staging,
    Committing,
    /// Steam says an update is running without saying which step
    Updating,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoUpdate {
    /// "Always keep this game up to date" (Steam's default)
    Always,
    /// "Only update this game when I launch it"
    OnLaunch,
    /// "High priority: always auto-update this game before others"
    HighPriority,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub appid: u32,
    pub name: String,
    pub installdir: String,
    pub state_flags: u32,
    pub size_on_disk: u64,
    /// unix seconds of the last completed install or update, 0 if absent
    pub last_updated: u64,
    pub build_id: u64,
    /// SteamID64 in the `LastOwner` field, 0 if absent. Piston only compares it with the signed-in SteamID; what Steam
    /// writes here for a game borrowed through Family Sharing has not been verified on a real install.
    pub last_owner: u64,
    pub target_build_id: u64,
    pub bytes_to_download: u64,
    pub bytes_downloaded: u64,
    pub bytes_to_stage: u64,
    pub bytes_staged: u64,
    pub auto_update: AutoUpdate,
    /// unix seconds Steam scheduled an update for, 0 if none
    pub scheduled_update: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    Syntax(vdf::ParseError),
    /// the file parsed but has no `AppState` block
    NotAManifest,
    /// no usable app id in the file or its name
    NoAppId,
}

impl std::fmt::Display for ManifestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ManifestError::Syntax(e) => write!(f, "unreadable: {e}"),
            ManifestError::NotAManifest => write!(f, "not an app manifest"),
            ManifestError::NoAppId => write!(f, "no app id"),
        }
    }
}

/// Lenient number: Steam writes plain decimals, but a blank, negative or garbled field must read as 0, not abort.
fn num(o: &vdf::Obj, key: &str) -> u64 {
    o.str(key).and_then(|s| s.trim().parse::<u64>().ok()).unwrap_or(0)
}

/// `appmanifest_620.acf` -> 620
pub fn appid_from_file_name(name: &str) -> Option<u32> {
    let id = name.strip_prefix("appmanifest_")?.strip_suffix(".acf")?;
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    id.parse().ok().filter(|&n| n != 0)
}

/// `appid_hint` is the id from the file name, used only when the file itself carries none.
pub fn parse(src: &str, appid_hint: Option<u32>) -> Result<Manifest, ManifestError> {
    let root = vdf::parse(src).map_err(ManifestError::Syntax)?;
    let s = root.obj("AppState").ok_or(ManifestError::NotAManifest)?;
    let appid = s.str("appid").and_then(|v| v.trim().parse::<u32>().ok()).filter(|&n| n != 0).or(appid_hint).ok_or(ManifestError::NoAppId)?;
    let installdir = s.str("installdir").unwrap_or("").trim().to_string();
    let name = s.str("name").map(str::trim).filter(|n| !n.is_empty()).unwrap_or(&installdir);
    let name = if name.is_empty() { format!("App {appid}") } else { name.to_string() };
    Ok(Manifest {
        appid,
        name,
        installdir,
        state_flags: num(s, "StateFlags").min(u32::MAX as u64) as u32,
        size_on_disk: num(s, "SizeOnDisk"),
        last_updated: num(s, "LastUpdated"),
        build_id: num(s, "buildid"),
        last_owner: num(s, "LastOwner"),
        target_build_id: num(s, "TargetBuildID"),
        bytes_to_download: num(s, "BytesToDownload"),
        bytes_downloaded: num(s, "BytesDownloaded"),
        bytes_to_stage: num(s, "BytesToStage"),
        bytes_staged: num(s, "BytesStaged"),
        auto_update: match num(s, "AutoUpdateBehavior") {
            1 => AutoUpdate::OnLaunch,
            2 => AutoUpdate::HighPriority,
            _ => AutoUpdate::Always,
        },
        scheduled_update: num(s, "ScheduledAutoUpdate"),
    })
}

impl Manifest {
    fn has(&self, f: u32) -> bool {
        self.state_flags & f != 0
    }

    /// The game's files are fully on disk (an update may still be pending or running on top of that).
    pub fn fully_installed(&self) -> bool {
        self.has(flag::FULLY_INSTALLED)
    }

    /// Steam's own bit for "this game is running right now".
    pub fn app_running(&self) -> bool {
        self.has(flag::APP_RUNNING)
    }

    pub fn status(&self) -> (Status, Option<Phase>) {
        use flag::*;
        if self.state_flags == 0 {
            return (Status::Unknown, None);
        }
        if self.has(UNINSTALLING) {
            return (Status::Uninstalling, None);
        }
        if self.has(UPDATE_PAUSED) {
            return (Status::Paused, None);
        }
        let working = UPDATE_RUNNING | PREALLOCATING | DOWNLOADING | STAGING | COMMITTING | VALIDATING | ADDING_FILES;
        if self.has(working) {
            /* Later steps win: an update that is staging has finished downloading. */
            let phase = if self.has(COMMITTING) { Phase::Committing }
                else if self.has(STAGING) { Phase::Staging }
                else if self.has(DOWNLOADING) { Phase::Downloading }
                else if self.has(PREALLOCATING) { Phase::Preallocating }
                else if self.has(VALIDATING) { Phase::Validating }
                else { Phase::Updating };
            return (Status::Working, Some(phase));
        }
        if self.has(FILES_MISSING | FILES_CORRUPT) {
            return (Status::NeedsRepair, None);
        }
        if self.has(UPDATE_REQUIRED | UPDATE_STARTED) {
            return (Status::Pending, None);
        }
        if self.has(FULLY_INSTALLED) {
            return (Status::Installed, None);
        }
        (Status::Unknown, None)
    }

    /// Progress of the step Steam is on, 0.0 to 1.0: the download until it is complete, then staging (copying the
    /// downloaded files into place). None when Steam has not sized the job yet.
    pub fn fraction(&self) -> Option<f64> {
        let ratio = |done: u64, total: u64| (done as f64 / total as f64).clamp(0.0, 1.0);
        if self.bytes_to_download > 0 && self.bytes_downloaded < self.bytes_to_download {
            Some(ratio(self.bytes_downloaded, self.bytes_to_download))
        } else if self.bytes_to_stage > 0 {
            Some(ratio(self.bytes_staged, self.bytes_to_stage))
        } else if self.bytes_to_download > 0 {
            Some(1.0)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INSTALLED: &str = include_str!("fixtures/appmanifest_installed.acf");
    const DOWNLOADING: &str = include_str!("fixtures/appmanifest_downloading.acf");
    const PAUSED_UPDATE: &str = include_str!("fixtures/appmanifest_paused_update.acf");
    const STAGING: &str = include_str!("fixtures/appmanifest_staging.acf");
    const ON_LAUNCH: &str = include_str!("fixtures/appmanifest_update_on_launch.acf");
    const UNINSTALLING: &str = include_str!("fixtures/appmanifest_uninstalling.acf");
    const MINIMAL: &str = include_str!("fixtures/appmanifest_minimal.acf");
    const TRUNCATED: &str = include_str!("fixtures/appmanifest_truncated.acf");

    fn with_flags(flags: u32) -> Manifest {
        let mut m = parse(INSTALLED, None).unwrap();
        m.state_flags = flags;
        m
    }

    #[test]
    fn an_idle_installed_game() {
        let m = parse(INSTALLED, Some(1245620)).unwrap();
        assert_eq!((m.appid, m.name.as_str(), m.installdir.as_str()), (1245620, "ELDEN RING", "ELDEN RING"));
        assert_eq!(m.status(), (Status::Installed, None));
        assert!(m.fully_installed());
        assert_eq!(m.size_on_disk, 49_837_011_968, "sizes past 4 GB must not wrap");
        assert_eq!(m.last_updated, 1_733_900_000);
        assert_eq!((m.build_id, m.target_build_id), (16_000_001, 16_000_001));
        assert_eq!(m.last_owner, 76_561_198_000_000_000);
        assert_eq!(m.auto_update, AutoUpdate::Always);
        assert_eq!(m.fraction(), None);
    }

    #[test]
    fn a_fresh_install_that_is_downloading() {
        let m = parse(DOWNLOADING, None).unwrap();
        assert_eq!(m.state_flags, 1_049_602);
        assert_eq!(m.status(), (Status::Working, Some(Phase::Downloading)));
        assert!(!m.fully_installed(), "an install in progress is not installed yet");
        assert_eq!((m.bytes_downloaded, m.bytes_to_download), (2_500_000_000, 10_000_000_000));
        assert_eq!(m.fraction(), Some(0.25));
    }

    #[test]
    fn a_paused_update_keeps_its_progress() {
        let m = parse(PAUSED_UPDATE, None).unwrap();
        assert_eq!(m.status(), (Status::Paused, None));
        assert!(m.fully_installed(), "the old build is still installed");
        assert_eq!(m.fraction(), Some(0.5));
        assert_ne!(m.build_id, m.target_build_id);
    }

    #[test]
    fn progress_follows_the_step_steam_is_on() {
        let m = parse(STAGING, None).unwrap();
        assert_eq!(m.status(), (Status::Working, Some(Phase::Staging)));
        /* download finished (1000 of 1000); staging is 250 of 1000 */
        assert_eq!(m.fraction(), Some(0.25));
    }

    #[test]
    fn an_update_waiting_for_launch_is_pending_not_downloading() {
        let m = parse(ON_LAUNCH, None).unwrap();
        assert_eq!(m.status(), (Status::Pending, None));
        assert_eq!(m.auto_update, AutoUpdate::OnLaunch);
        assert!(m.fully_installed());
        assert_eq!(m.scheduled_update, 1_734_000_000);
    }

    #[test]
    fn uninstalling() {
        assert_eq!(parse(UNINSTALLING, None).unwrap().status(), (Status::Uninstalling, None));
    }

    #[test]
    fn a_bare_manifest_still_reads() {
        let m = parse(MINIMAL, Some(4000)).unwrap();
        assert_eq!(m.appid, 4000);
        assert_eq!(m.name, "garrysmod", "falls back to the install folder when there is no name");
        assert_eq!((m.size_on_disk, m.last_updated, m.state_flags, m.last_owner), (0, 0, 0, 0));
        assert_eq!(m.status(), (Status::Unknown, None));
    }

    #[test]
    fn a_half_written_file_is_an_error() {
        assert!(matches!(parse(TRUNCATED, Some(620)), Err(ManifestError::Syntax(_))));
    }

    #[test]
    fn other_files_are_refused() {
        assert_eq!(parse("\"libraryfolders\" { }", None), Err(ManifestError::NotAManifest));
        assert_eq!(parse("\"AppState\" { \"name\" \"x\" }", None), Err(ManifestError::NoAppId));
        assert_eq!(parse("\"AppState\" { \"appid\" \"0\" }", None), Err(ManifestError::NoAppId));
    }

    #[test]
    fn the_file_name_gives_the_id_when_the_file_does_not() {
        assert_eq!(parse("\"AppState\" { \"name\" \"x\" }", Some(7)).unwrap().appid, 7);
        assert_eq!(parse("\"AppState\" { \"appid\" \"9\" }", Some(7)).unwrap().appid, 9, "the file wins");
    }

    #[test]
    fn garbled_numbers_read_as_zero() {
        let m = parse("\"AppState\" { \"appid\" \"5\" \"SizeOnDisk\" \"-3\" \"StateFlags\" \"abc\" \"BytesToDownload\" \"\" }", None).unwrap();
        assert_eq!((m.size_on_disk, m.state_flags, m.bytes_to_download), (0, 0, 0));
    }

    #[test]
    fn file_names() {
        assert_eq!(appid_from_file_name("appmanifest_620.acf"), Some(620));
        assert_eq!(appid_from_file_name("appmanifest_.acf"), None);
        assert_eq!(appid_from_file_name("appmanifest_12a.acf"), None);
        assert_eq!(appid_from_file_name("appmanifest_0.acf"), None);
        assert_eq!(appid_from_file_name("appmanifest_620.acf.bak"), None);
        assert_eq!(appid_from_file_name("libraryfolders.vdf"), None);
    }

    #[test]
    fn flag_combinations_steam_writes() {
        use flag::*;
        let s = |f| with_flags(f).status();
        assert_eq!(s(FULLY_INSTALLED), (Status::Installed, None));
        assert_eq!(s(FULLY_INSTALLED | UPDATE_REQUIRED), (Status::Pending, None));
        assert_eq!(s(UPDATE_REQUIRED | UPDATE_STARTED), (Status::Pending, None), "fresh install, queued");
        assert_eq!(s(FULLY_INSTALLED | UPDATE_REQUIRED | UPDATE_STARTED | UPDATE_PAUSED), (Status::Paused, None));
        assert_eq!(s(FULLY_INSTALLED | UPDATE_REQUIRED | UPDATE_RUNNING), (Status::Working, Some(Phase::Updating)));
        assert_eq!(s(UPDATE_REQUIRED | PREALLOCATING), (Status::Working, Some(Phase::Preallocating)));
        assert_eq!(s(FULLY_INSTALLED | VALIDATING), (Status::Working, Some(Phase::Validating)));
        assert_eq!(s(FULLY_INSTALLED | UPDATE_RUNNING | DOWNLOADING | STAGING | COMMITTING), (Status::Working, Some(Phase::Committing)));
        assert_eq!(s(FULLY_INSTALLED | FILES_MISSING), (Status::NeedsRepair, None));
        assert_eq!(s(FULLY_INSTALLED | FILES_CORRUPT), (Status::NeedsRepair, None));
        assert_eq!(s(UNINSTALLED), (Status::Unknown, None));
        assert_eq!(s(FULLY_INSTALLED | UNINSTALLING), (Status::Uninstalling, None));
        assert!(with_flags(FULLY_INSTALLED | APP_RUNNING).app_running());
        assert_eq!(s(FULLY_INSTALLED | APP_RUNNING), (Status::Installed, None), "a running game is still installed");
    }

    #[test]
    fn fraction_never_leaves_zero_to_one() {
        let mut m = with_flags(flag::FULLY_INSTALLED);
        m.bytes_to_download = 100;
        m.bytes_downloaded = 150;
        assert_eq!(m.fraction(), Some(1.0), "Steam can report more downloaded than planned");
        m.bytes_to_download = u64::MAX;
        m.bytes_to_stage = u64::MAX;
        m.bytes_downloaded = u64::MAX;
        m.bytes_staged = u64::MAX;
        assert_eq!(m.fraction(), Some(1.0));
        m.bytes_to_download = 0;
        m.bytes_to_stage = 0;
        assert_eq!(m.fraction(), None, "nothing sized yet");
        m.bytes_to_download = 50;
        m.bytes_downloaded = 50;
        assert_eq!(m.fraction(), Some(1.0), "downloaded, nothing to stage");
    }
}
