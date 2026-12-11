//! Steam web sign-in.
//!
//! Piston never sees a password. Sign-in opens Steam's own login page in a separate window that has no access to the
//! app's IPC and may only navigate within Steam's domains. When Steam sets its `steamLoginSecure` cookie, that cookie is
//! read from the window's cookie jar, the window is closed, and the cookie is used as the session.
//!
//! The session lives in memory and, when the OS offers one, in the OS credential store (Keychain, Credential Manager,
//! Secret Service). It is never written to a file, a log or an error message, and never sent to the UI. The UI only ever
//! receives the public profile: Steam ID, display name and avatar URL.

use std::{collections::BTreeSet, sync::Mutex, time::{Duration, Instant}};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

use crate::steam::SteamClient;

const SERVICE: &str = "dev.piston.client";
const ENTRY: &str = "steam-web-session";
const LOGIN_LABEL: &str = "steam-login";
const LOGIN_URL: &str = "https://store.steampowered.com/login/";
const COOKIE_SITES: [&str; 2] = ["https://store.steampowered.com/", "https://steamcommunity.com/"];
const COOKIE_NAME: &str = "steamLoginSecure";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(600);

/// The secret. No `Debug`, no `Serialize`, no `Clone` beyond what the request code needs.
struct Session {
    cookie: String,
    steamid: String,
}

#[derive(Default)]
pub struct Account {
    session: Mutex<Option<Session>>,
}

impl Account {
    fn set(&self, s: Option<Session>) {
        *self.session.lock().unwrap() = s;
    }
    fn get(&self) -> Option<(String, String)> {
        self.session.lock().unwrap().as_ref().map(|s| (s.cookie.clone(), s.steamid.clone()))
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    steamid: String,
    name: String,
    avatar: String,
    /// true when the session is also kept in the OS credential store, so it survives a restart
    persisted: bool,
}

/* ---------- pieces that can be tested without Steam ---------- */

/// `steamLoginSecure` looks like `<steamid64>%7C%7C<token>` (or with a literal `||`).
fn steamid_of(cookie_value: &str) -> Option<String> {
    let id = cookie_value.split("%7C%7C").next()?.split("||").next()?;
    (id.len() == 17 && id.bytes().all(|b| b.is_ascii_digit())).then(|| id.to_string())
}

/// The text of the first `<tag>…</tag>` in Steam's profile XML, unwrapping CDATA.
fn xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = start + xml[start..].find(&format!("</{tag}>"))?;
    let raw = xml[start..end].trim();
    let raw = raw.strip_prefix("<![CDATA[").and_then(|r| r.strip_suffix("]]>")).unwrap_or(raw);
    Some(raw.trim().to_string()).filter(|s| !s.is_empty())
}

fn diagnostics(seen: &BTreeSet<String>, read_failed: &Option<String>) -> String {
    let names = if seen.is_empty() { "none".to_string() } else { seen.iter().cloned().collect::<Vec<_>>().join(", ") };
    match read_failed {
        Some(e) => format!("Cookie read failed: {e}. Cookie names seen: {names}."),
        None => format!("Cookie names seen: {names}."),
    }
}

fn steam_host(host: &str) -> bool {
    ["steampowered.com", "steamcommunity.com"].iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

fn avatar_ok(u: &str) -> bool {
    u.strip_prefix("https://").and_then(|r| r.split('/').next()).is_some_and(|h| h.ends_with(".steamstatic.com") || h.ends_with(".akamaihd.net"))
}

/* ---------- credential store (best effort) ---------- */

fn entry() -> Option<keyring::Entry> {
    keyring::Entry::new(SERVICE, ENTRY).ok()
}
fn keep(cookie: &str) -> bool {
    entry().is_some_and(|e| e.set_password(cookie).is_ok())
}
fn recall() -> Option<String> {
    entry()?.get_password().ok()
}
fn forget() {
    if let Some(e) = entry() {
        let _ = e.delete_credential();
    }
}

/* ---------- profile ---------- */

async fn profile_of(client: &SteamClient, steamid: &str, persisted: bool) -> Profile {
    let url = format!("https://steamcommunity.com/profiles/{steamid}/?xml=1");
    let xml = client.get_text(&url, None).await.unwrap_or_default();
    Profile {
        steamid: steamid.to_string(),
        name: xml_tag(&xml, "steamID").unwrap_or_else(|| "Steam user".into()),
        avatar: xml_tag(&xml, "avatarFull").filter(|a| avatar_ok(a)).unwrap_or_default(),
        persisted,
    }
}

/* ---------- commands ---------- */

/// Restore a saved session at startup. Returns the profile if there is one.
#[tauri::command]
pub async fn steam_session(acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Option<Profile>, String> {
    let cookie = match acct.get() {
        Some((c, _)) => Some((c, false)),
        None => recall().map(|c| (c, true)),
    };
    let Some((cookie, persisted)) = cookie else { return Ok(None) };
    let Some(id) = steamid_of(&cookie) else { forget(); return Ok(None) };
    acct.set(Some(Session { cookie, steamid: id.clone() }));
    Ok(Some(profile_of(&client, &id, persisted).await))
}

/// Open Steam's login page and wait for the person to finish signing in.
#[tauri::command]
pub async fn steam_sign_in(app: AppHandle, acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Profile, String> {
    if let Some(w) = app.get_webview_window(LOGIN_LABEL) {
        let _ = w.set_focus();
        return Err("The sign-in window is already open".into());
    }
    let url: Url = LOGIN_URL.parse().map_err(|_| "bad login url")?;
    let win = WebviewWindowBuilder::new(&app, LOGIN_LABEL, WebviewUrl::External(url))
        .title("Sign in to Steam")
        .inner_size(520.0, 780.0)
        .center()
        .on_navigation(|u| u.as_str() == "about:blank" || (u.scheme() == "https" && u.host_str().is_some_and(steam_host)))
        .build()
        .map_err(|e| format!("Couldn't open the sign-in window: {e}"))?;

    let sites: Vec<Url> = COOKIE_SITES.iter().filter_map(|s| s.parse().ok()).collect();
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    /* cookie NAMES only (never values), so a failure can say what Steam did set */
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut read_failed: Option<String> = None;
    let cookie = loop {
        tokio::time::sleep(Duration::from_millis(800)).await;
        if app.get_webview_window(LOGIN_LABEL).is_none() {
            return Err(format!("The sign-in window was closed before Steam finished. {}", diagnostics(&seen, &read_failed)));
        }
        if Instant::now() > deadline {
            let _ = win.close();
            return Err(format!("Sign-in timed out. {}", diagnostics(&seen, &read_failed)));
        }
        let mut found = None;
        for u in &sites {
            match win.cookies_for_url(u.clone()) {
                Ok(cs) => for c in cs {
                    seen.insert(c.name().to_string());
                    if c.name() == COOKIE_NAME && steamid_of(c.value()).is_some() {
                        found = Some(c.value().to_string());
                    }
                },
                Err(e) => read_failed = Some(e.to_string()),
            }
        }
        if let Some(c) = found {
            break c;
        }
    };
    let _ = win.close();

    let id = steamid_of(&cookie).ok_or("Steam returned an unexpected session")?;
    let persisted = keep(&cookie);
    acct.set(Some(Session { cookie, steamid: id.clone() }));
    Ok(profile_of(&client, &id, persisted).await)
}

/// Forget the session everywhere: memory, credential store and the web cookies Steam set.
#[tauri::command]
pub async fn steam_sign_out(app: AppHandle, acct: State<'_, Account>) -> Result<(), String> {
    acct.set(None);
    forget();
    if let Some(w) = app.get_webview_window("main") {
        for site in COOKIE_SITES {
            if let Ok(u) = site.parse::<Url>() {
                for c in w.cookies_for_url(u).unwrap_or_default() {
                    let _ = w.delete_cookie(c);
                }
            }
        }
    }
    Ok(())
}

/// The signed-in person's owned games, with Steam's own playtime and last-played times.
#[tauri::command]
pub async fn steam_owned_games(acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Value, String> {
    let (cookie, id) = acct.get().ok_or("Not signed in")?;
    let cfg = client
        .get_json("https://store.steampowered.com/pointssummary/ajaxgetasyncconfig", Some(&cookie))
        .await
        .map_err(|e| if e.contains("401") || e.contains("403") { "Your Steam sign-in has expired".to_string() } else { e })?;
    let token = cfg["data"]["webapi_token"].as_str().filter(|t| !t.is_empty()).ok_or("Your Steam sign-in has expired")?;
    let url = format!(
        "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?access_token={token}&steamid={id}&include_appinfo=1&include_played_free_games=1&format=json"
    );
    let v = client.get_json(&url, None).await.map_err(|e| if e.contains("401") || e.contains("403") { "Your Steam sign-in has expired".to_string() } else { e })?;
    Ok(v["response"]["games"].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steamid_from_cookie() {
        assert_eq!(steamid_of("76561198000000000%7C%7Cabc.def.ghi").as_deref(), Some("76561198000000000"));
        assert_eq!(steamid_of("76561198000000000||abc").as_deref(), Some("76561198000000000"));
        assert_eq!(steamid_of("garbage%7C%7Cabc"), None);
        assert_eq!(steamid_of(""), None);
    }

    #[test]
    fn profile_xml() {
        let xml = "<profile><steamID64>1</steamID64><steamID><![CDATA[Some Name]]></steamID><avatarFull><![CDATA[https://avatars.steamstatic.com/x_full.jpg]]></avatarFull></profile>";
        assert_eq!(xml_tag(xml, "steamID").as_deref(), Some("Some Name"));
        assert_eq!(xml_tag(xml, "avatarFull").as_deref(), Some("https://avatars.steamstatic.com/x_full.jpg"));
        assert_eq!(xml_tag(xml, "missing"), None);
        assert_eq!(xml_tag("<a>plain</a>", "a").as_deref(), Some("plain"));
    }

    #[test]
    fn only_steam_pages_and_avatars() {
        assert!(steam_host("store.steampowered.com") && steam_host("steamcommunity.com") && steam_host("login.steampowered.com"));
        assert!(!steam_host("steampowered.com.evil.example") && !steam_host("evilsteamcommunity.com"));
        assert!(avatar_ok("https://avatars.steamstatic.com/a.jpg"));
        assert!(!avatar_ok("https://evil.example/a.jpg") && !avatar_ok("http://avatars.steamstatic.com/a.jpg"));
    }
}
