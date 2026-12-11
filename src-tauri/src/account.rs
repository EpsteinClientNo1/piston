//! The signed-in Steam account: who it is, and the person's own Web API key.
//!
//! Sign-in is Steam OpenID (see `openid.rs`): Steam's own login page, in the person's own browser, hands back the SteamID
//! and nothing else. Steam's Web API Terms do not allow shipping one shared key in an app, so each person pastes their
//! own free key; with it Piston calls the documented `GetPlayerSummaries` and `GetOwnedGames` (see `webapi.rs`).
//!
//! The SteamID and the key live in memory and, when the OS offers one, in the OS credential store (Credential Manager,
//! Keychain, Secret Service). They are never written to a file or a log, and the key never reaches the UI: the UI only
//! learns whether one is saved. Sign-out removes both from memory and from the credential store.

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use tokio::sync::Notify;

use crate::{
    openid, saved_library,
    steam::{cache_dir, SteamClient},
    webapi::{self, ApiError},
};

const SERVICE: &str = "dev.piston.client";
const ID_ENTRY: &str = "steam-id";
const KEY_ENTRY: &str = "steam-web-api-key";
/// The cookie session kept by the earlier cookie-based sign-in. It is deleted, never read.
const LEGACY_ENTRY: &str = "steam-web-session";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(600);

/// The secret. No `Debug`, no `Serialize`, no `Clone`.
struct ApiKey(String);

#[derive(Default)]
struct Held {
    steamid: Option<String>,
    key: Option<ApiKey>,
}

#[derive(Default)]
pub struct Account {
    held: Mutex<Held>,
    /// Cancels the sign-in that is waiting for the browser, if any.
    signing: Mutex<Option<Arc<Notify>>>,
    purged: AtomicBool,
}

impl Account {
    pub fn steamid(&self) -> Option<String> {
        self.held.lock().unwrap().steamid.clone()
    }
    fn key(&self) -> Option<String> {
        self.held.lock().unwrap().key.as_ref().map(|k| k.0.clone())
    }
    fn has_key(&self) -> bool {
        self.held.lock().unwrap().key.is_some()
    }

    /// Load a saved SteamID and key from the OS credential store if nothing is held yet. Returns whether an account is held.
    fn ensure_loaded(&self) -> bool {
        if self.steamid().is_some() {
            return true;
        }
        let Some(id) = recall(ID_ENTRY) else { return false };
        if !webapi::valid_steamid(&id) {
            forget(ID_ENTRY);
            forget(KEY_ENTRY);
            return false;
        }
        let key = recall(KEY_ENTRY).and_then(|k| webapi::clean_key(&k).ok());
        let mut h = self.held.lock().unwrap();
        if h.steamid.is_none() {
            h.steamid = Some(id);
            h.key = key.map(ApiKey);
        }
        true
    }

    /// The person's own Web API key, for Rust-side callers such as the store catalogue. It stays in Rust: it is never
    /// returned to the UI, logged or put in an error.
    pub fn api_key(&self) -> Option<String> {
        self.ensure_loaded();
        self.key()
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    steamid: String,
    name: String,
    avatar: String,
    /// true when the SteamID (and key, if any) are also in the OS credential store, so they survive a restart
    persisted: bool,
    /// whether a Web API key is saved. The key itself is never sent to the UI.
    has_key: bool,
}

/* ---------- credential store (best effort) ---------- */

fn entry(name: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(SERVICE, name).ok()
}
fn keep(name: &str, value: &str) -> bool {
    entry(name).is_some_and(|e| e.set_password(value).is_ok())
}
fn recall(name: &str) -> Option<String> {
    entry(name)?.get_password().ok()
}
fn forget(name: &str) {
    if let Some(e) = entry(name) {
        let _ = e.delete_credential();
    }
}

/// Remove the credential-store entry the earlier cookie-based sign-in left behind. Nothing reads it, only deletes it.
/// Once per run.
fn purge_legacy(acct: &Account) {
    if !acct.purged.swap(true, Ordering::SeqCst) {
        forget(LEGACY_ENTRY);
    }
}

/* ---------- profile ---------- */

fn generic(steamid: &str, persisted: bool, has_key: bool) -> Profile {
    Profile { steamid: steamid.to_string(), name: "Steam user".into(), avatar: String::new(), persisted, has_key }
}

/// Name and avatar need the key. Without one, or if Steam can't be reached, the profile is the plain SteamID.
async fn profile_of(client: &SteamClient, base: &str, id: &str, key: Option<&str>, persisted: bool) -> Profile {
    let Some(key) = key else { return generic(id, persisted, false) };
    match webapi::player_summary(client, base, key, id).await {
        Ok(s) => Profile { steamid: id.to_string(), name: s.name, avatar: s.avatar, persisted, has_key: true },
        Err(_) => generic(id, persisted, true),
    }
}

fn persisted_now(acct: &Account) -> bool {
    let h = acct.held.lock().unwrap();
    let id_ok = h.steamid.as_deref().is_some_and(|id| recall(ID_ENTRY).as_deref() == Some(id));
    let key_ok = h.key.as_ref().map_or(true, |k| recall(KEY_ENTRY).as_deref() == Some(k.0.as_str()));
    id_ok && key_ok
}

/* ---------- commands ---------- */

/// Restore a saved account at startup. Returns the profile if there is one.
#[tauri::command]
pub async fn steam_session(acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Option<Profile>, ApiError> {
    purge_legacy(&acct);
    if !acct.ensure_loaded() {
        return Ok(None);
    }
    let (id, key) = (acct.steamid().unwrap(), acct.key());
    let persisted = persisted_now(&acct);
    Ok(Some(profile_of(&client, webapi::BASE, &id, key.as_deref(), persisted).await))
}

/// Send the person to Steam's login page in their browser and wait for them to come back signed in.
#[tauri::command]
pub async fn steam_sign_in(app: AppHandle, acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Profile, ApiError> {
    let fail = |m: String| ApiError::new("sign_in", m);
    let cancel = Arc::new(Notify::new());
    if let Some(old) = acct.signing.lock().unwrap().replace(cancel.clone()) {
        old.notify_one(); /* a second click replaces the first attempt */
    }
    let result = async {
        let pending = openid::begin(openid::OP_ENDPOINT).await.map_err(&fail)?;
        tauri_plugin_opener::open_url(pending.login_url.clone(), None::<&str>)
            .map_err(|_| fail("Couldn’t open your browser. Is a default browser set on this device?".into()))?;
        openid::complete(pending, &client, openid::OP_ENDPOINT, cancel.clone(), SIGN_IN_TIMEOUT).await.map_err(&fail)
    }
    .await;
    {
        let mut s = acct.signing.lock().unwrap();
        if s.as_ref().is_some_and(|c| Arc::ptr_eq(c, &cancel)) {
            *s = None;
        }
    }
    let id = result?;

    /* a key belongs to the account it was made on: a different account starts without one */
    let previous = acct.steamid().or_else(|| recall(ID_ENTRY));
    if previous.as_deref() != Some(id.as_str()) {
        acct.held.lock().unwrap().key = None;
        forget(KEY_ENTRY);
        forget_saved_library(&app); /* the other account's saved library does not stay behind */
    } else if !acct.has_key() {
        let saved = recall(KEY_ENTRY).and_then(|k| webapi::clean_key(&k).ok());
        acct.held.lock().unwrap().key = saved.map(ApiKey);
    }
    acct.held.lock().unwrap().steamid = Some(id.clone());
    keep(ID_ENTRY, &id);
    let key = acct.key();
    let persisted = persisted_now(&acct);
    Ok(profile_of(&client, webapi::BASE, &id, key.as_deref(), persisted).await)
}

/// Stop waiting for the browser.
#[tauri::command]
pub async fn steam_cancel_sign_in(acct: State<'_, Account>) -> Result<(), ApiError> {
    if let Some(c) = acct.signing.lock().unwrap().take() {
        c.notify_one();
    }
    Ok(())
}

/// Check the pasted key against Steam, and keep it only if Steam accepts it.
#[tauri::command]
pub async fn steam_save_api_key(acct: State<'_, Account>, client: State<'_, SteamClient>, key: String) -> Result<Profile, ApiError> {
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    let key = webapi::clean_key(&key)?;
    let s = webapi::player_summary(&client, webapi::BASE, &key, &id).await?;
    acct.held.lock().unwrap().key = Some(ApiKey(key.clone()));
    keep(KEY_ENTRY, &key);
    keep(ID_ENTRY, &id);
    Ok(Profile { steamid: id, name: s.name, avatar: s.avatar, persisted: persisted_now(&acct), has_key: true })
}

/// Forget the key but stay signed in.
#[tauri::command]
pub async fn steam_remove_api_key(app: AppHandle, acct: State<'_, Account>, friends: State<'_, crate::friends::Friends>) -> Result<Profile, ApiError> {
    friends.clear();
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    acct.held.lock().unwrap().key = None;
    forget(KEY_ENTRY);
    /* without a key the library is hidden, so its saved copy goes too */
    forget_saved_library(&app);
    Ok(generic(&id, persisted_now(&acct), false))
}

/// Forget the account everywhere: memory and the credential store.
#[tauri::command]
pub async fn steam_sign_out(app: AppHandle, acct: State<'_, Account>, friends: State<'_, crate::friends::Friends>) -> Result<(), ApiError> {
    friends.clear();
    if let Some(c) = acct.signing.lock().unwrap().take() {
        c.notify_one();
    }
    *acct.held.lock().unwrap() = Held::default();
    forget(ID_ENTRY);
    forget(KEY_ENTRY);
    forget(LEGACY_ENTRY);
    forget_saved_library(&app);
    Ok(())
}

/// The signed-in person's owned games (id, name, playtime, last played), from the documented Web API.
#[tauri::command]
pub async fn steam_owned_games(app: AppHandle, acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Vec<Value>, ApiError> {
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    let key = acct.key().ok_or_else(|| ApiError::new("no_key", "Add your Steam Web API key to load your games."))?;
    let games = webapi::owned_games(&client, webapi::BASE, &key, &id).await?;
    /* keep what Steam just said, for the next time Steam cannot be reached (best effort: a full disk must not hide the list) */
    if let Some(dir) = cache_dir(&app) {
        saved_library::save(&dir, &id, &games, saved_library::now());
    }
    Ok(games)
}

/// The list saved by the last successful load, for the signed-in account only. The UI asks for it when Steam cannot be
/// reached, and says plainly that it is an older copy.
#[tauri::command]
pub async fn steam_saved_library(app: AppHandle, acct: State<'_, Account>) -> Result<Option<saved_library::Saved>, ApiError> {
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    if !acct.has_key() {
        return Ok(None);
    }
    Ok(cache_dir(&app).and_then(|d| saved_library::load(&d, &id)))
}

/// Delete the saved library from this device (the settings page offers this).
#[tauri::command]
pub async fn steam_forget_saved_library(app: AppHandle) -> Result<(), ApiError> {
    forget_saved_library(&app);
    Ok(())
}

fn forget_saved_library(app: &AppHandle) {
    if let Some(dir) = cache_dir(app) {
        saved_library::clear(&dir);
    }
}

/// Display names for other people's SteamIDs (the owners of games borrowed through Family Sharing), from the documented
/// `GetPlayerSummaries`. Only well-formed SteamID64s are sent, at most 100 of them.
#[tauri::command]
pub async fn steam_player_names(acct: State<'_, Account>, client: State<'_, SteamClient>, ids: Vec<String>) -> Result<Vec<Value>, ApiError> {
    let key = acct.key().ok_or_else(|| ApiError::new("no_key", "Add your Steam Web API key to look up names."))?;
    let mut ids: Vec<String> = ids.into_iter().filter(|i| webapi::valid_steamid(i)).collect();
    ids.sort();
    ids.dedup();
    ids.truncate(100);
    if ids.is_empty() {
        return Ok(vec![]);
    }
    webapi::player_names(&client, webapi::BASE, &key, &ids).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_never_carries_the_key() {
        let p = Profile { steamid: "76561198000000000".into(), name: "N".into(), avatar: String::new(), persisted: true, has_key: true };
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"hasKey\":true"));
        assert!(!json.to_lowercase().contains("\"key\""));
    }

    #[test]
    fn holding_and_clearing() {
        let a = Account::default();
        assert!(a.steamid().is_none() && !a.has_key());
        {
            let mut h = a.held.lock().unwrap();
            h.steamid = Some("76561198000000000".into());
            h.key = Some(ApiKey("0123456789ABCDEF0123456789ABCDEF".into()));
        }
        assert!(a.has_key());
        *a.held.lock().unwrap() = Held::default();
        assert!(a.steamid().is_none() && a.key().is_none());
    }
}
