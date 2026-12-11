//! The only ways Piston acts on Steam: opening `steam://` links. Steam does the launching, installing and uninstalling
//! itself, and asks the person to confirm where it wants to. Nothing else about the client is touched.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// `steam://rungameid/<id>`
    Play,
    /// `steam://install/<id>`: Steam shows its own install dialog
    Install,
    /// `steam://uninstall/<id>`: Steam shows its own confirmation
    Uninstall,
    /// `steam://nav/games/details/<id>`: the game's page in the Steam library
    Details,
    /// `steam://open/downloads`
    Downloads,
    /// `steam://open/main`: start Steam or bring it forward
    Main,
    /// `steam://store/<id>`: "Opens up the store for an app" in the Steam client (Valve's browser protocol page). This is
    /// where the Add to Wishlist and Add to Cart buttons are; Steam has no documented link that adds to either directly.
    Store,
    /// `steam://url/StoreCart`: the named page for the cart, in the Steam client
    Cart,
    /// `steam://url/StoreFrontPage`: the store's home page, in the Steam client
    StoreHome,
}

impl Action {
    pub fn parse(s: &str) -> Option<Action> {
        Some(match s {
            "play" => Action::Play,
            "install" => Action::Install,
            "uninstall" => Action::Uninstall,
            "details" => Action::Details,
            "downloads" => Action::Downloads,
            "main" => Action::Main,
            "store" => Action::Store,
            "cart" => Action::Cart,
            "storehome" => Action::StoreHome,
            _ => return None,
        })
    }

    fn needs_app(self) -> bool {
        matches!(self, Action::Play | Action::Install | Action::Uninstall | Action::Details | Action::Store)
    }
}

/// Build the link. The app id is a number or the call fails, so nothing from the UI is ever pasted into a URL as text.
pub fn url(action: Action, appid: Option<u32>) -> Result<String, String> {
    let id = match (action.needs_app(), appid) {
        (true, Some(n)) if n != 0 => n,
        (true, _) => return Err("That isn't a valid Steam app.".into()),
        (false, _) => 0,
    };
    Ok(match action {
        Action::Play => format!("steam://rungameid/{id}"),
        Action::Install => format!("steam://install/{id}"),
        Action::Uninstall => format!("steam://uninstall/{id}"),
        Action::Details => format!("steam://nav/games/details/{id}"),
        Action::Downloads => "steam://open/downloads".into(),
        Action::Main => "steam://open/main".into(),
        Action::Store => format!("steam://store/{id}"),
        Action::Cart => "steam://url/StoreCart".into(),
        Action::StoreHome => "steam://url/StoreFrontPage".into(),
    })
}

/// What to tell the person when the system refused to open a `steam://` link. Which program owns that link scheme is
/// the system's business: Steam registers itself the first time it runs, so the usual fix is to start it once.
pub fn open_failure_hint(os: super::locate::Os, steam_installed: bool) -> &'static str {
    use super::locate::Os;
    match (os, steam_installed) {
        (_, false) => "Steam doesn't seem to be installed on this device.",
        (Os::Linux, true) => "Linux has no program set for steam:// links. Start Steam once so it registers itself, and check that xdg-utils is installed.",
        (Os::MacOs, true) => "macOS has no app set for steam:// links. Open Steam once so it registers itself.",
        (Os::Windows, true) => "Windows has no program set for steam:// links. Start Steam once so it registers itself.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_hints_name_the_system_and_the_fix() {
        use crate::bridge::locate::Os;
        assert!(open_failure_hint(Os::Linux, true).contains("xdg-utils"));
        assert!(open_failure_hint(Os::MacOs, true).starts_with("macOS"));
        assert!(open_failure_hint(Os::Windows, true).starts_with("Windows"));
        for os in [Os::Linux, Os::MacOs, Os::Windows] {
            assert!(open_failure_hint(os, false).contains("isn't installed") || open_failure_hint(os, false).contains("doesn't seem to be installed"));
        }
    }

    #[test]
    fn builds_the_documented_links() {
        assert_eq!(url(Action::Play, Some(1245620)).unwrap(), "steam://rungameid/1245620");
        assert_eq!(url(Action::Install, Some(620)).unwrap(), "steam://install/620");
        assert_eq!(url(Action::Uninstall, Some(620)).unwrap(), "steam://uninstall/620");
        assert_eq!(url(Action::Details, Some(620)).unwrap(), "steam://nav/games/details/620");
        assert_eq!(url(Action::Downloads, None).unwrap(), "steam://open/downloads");
        assert_eq!(url(Action::Main, Some(5)).unwrap(), "steam://open/main", "an id is ignored where none is needed");
        assert_eq!(url(Action::Store, Some(1245620)).unwrap(), "steam://store/1245620");
        assert_eq!(url(Action::Cart, None).unwrap(), "steam://url/StoreCart");
        assert_eq!(url(Action::StoreHome, None).unwrap(), "steam://url/StoreFrontPage");
    }

    #[test]
    fn an_app_action_needs_a_real_id() {
        for a in [Action::Play, Action::Install, Action::Uninstall, Action::Details, Action::Store] {
            assert!(url(a, None).is_err());
            assert!(url(a, Some(0)).is_err());
        }
    }

    #[test]
    fn only_known_actions_parse() {
        assert_eq!(Action::parse("play"), Some(Action::Play));
        assert_eq!(Action::parse("uninstall"), Some(Action::Uninstall));
        assert_eq!(Action::parse("store"), Some(Action::Store));
        assert_eq!(Action::parse("cart"), Some(Action::Cart));
        assert_eq!(Action::parse("storehome"), Some(Action::StoreHome));
        for bad in ["", "Play", "run", "validate", "steam://rungameid/1", "play/1", "../"] {
            assert_eq!(Action::parse(bad), None, "{bad}");
        }
    }
}
