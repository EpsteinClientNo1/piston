//! Is the Steam client running? A read-only look at process names; nothing is opened, attached to or signalled.

use sysinfo::{ProcessesToUpdate, System};

use super::locate::Os;

/// The client's own process, not its helpers (`steamwebhelper`, `steamservice`, runtimes).
pub fn is_steam_process(os: Os, name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    match os {
        Os::Windows => n == "steam.exe",
        Os::MacOs => n == "steam_osx",
        Os::Linux => n == "steam",
    }
}

pub struct Probe {
    sys: System,
}

impl Probe {
    pub fn new() -> Probe {
        Probe { sys: System::new() }
    }

    pub fn steam_running(&mut self) -> bool {
        self.sys.refresh_processes(ProcessesToUpdate::All, true);
        let os = Os::current();
        self.sys.processes().values().any(|p| is_steam_process(os, &p.name().to_string_lossy()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_client_itself_counts() {
        assert!(is_steam_process(Os::Windows, "steam.exe") && is_steam_process(Os::Windows, "Steam.exe"));
        assert!(!is_steam_process(Os::Windows, "steamwebhelper.exe") && !is_steam_process(Os::Windows, "SteamService.exe"));
        assert!(is_steam_process(Os::MacOs, "steam_osx") && !is_steam_process(Os::MacOs, "steamwebhelper"));
        assert!(is_steam_process(Os::Linux, "steam") && !is_steam_process(Os::Linux, "steamwebhelper") && !is_steam_process(Os::Linux, "steam-runtime-launcher-service"));
        assert!(!is_steam_process(Os::Linux, ""));
    }

    #[test]
    fn probing_does_not_panic_here() {
        let _ = Probe::new().steam_running();
    }
}
