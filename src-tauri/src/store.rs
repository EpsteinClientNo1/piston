//! Store data from Steam's documented Web API only. See `README.md`, "Store data", for the list of endpoints and the
//! Steamworks page behind each. The undocumented store API is not used anywhere in this app.
//!
//! Everything the UI may ask for is a command in this file or `steam_news`; each builds its own URL (`store_core`).

use std::{
    sync::{Arc, RwLock},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use tokio::sync::Mutex;

use crate::{
    steam::{cache_file, cached, SteamClient},
    store_core::{
        app_list_url, parse_app_list_page, parse_players, parse_reviews, players_url, reviews_url, AppEntry, AppIndex,
        APP_LIST_MAX_PAGES, APP_LIST_PAGE,
    },
};

const APP_LIST_TTL: Duration = Duration::from_secs(24 * 3600);
const REVIEWS_TTL: Duration = Duration::from_secs(600);
const PLAYERS_TTL: Duration = Duration::from_secs(300);
const APP_LIST_FILE: &str = "store_app_list.json";
const MAX_QUERY: usize = 80;
const MAX_RESULTS: usize = 40;
const MAX_NAME_LOOKUPS: usize = 200;

/// The user's own Web API key. Milestone 1 (sign-in with the user's own key) replaces this with the OS credential
/// store entry; until then it reads `PISTON_WEB_API_KEY`, which is only meant for development. The key is read here
/// and used in `GetAppList` requests only. It is never returned to the UI, logged, or put in an error (errors from
/// `SteamClient` are built without the request URL).
fn web_api_key() -> Option<String> {
    std::env::var("PISTON_WEB_API_KEY").ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty())
}

#[derive(Default)]
pub struct Catalogue {
    index: RwLock<Option<Arc<AppIndex>>>,
    /// One load at a time, so typing in the search box does not start a download per keystroke.
    loading: Mutex<()>,
}

#[derive(Serialize, Deserialize)]
struct ListFile {
    apps: Vec<AppEntry>,
}

impl Catalogue {
    fn current(&self) -> Option<Arc<AppIndex>> {
        self.index.read().unwrap().clone()
    }
    fn set(&self, ix: AppIndex) -> Arc<AppIndex> {
        let ix = Arc::new(ix);
        *self.index.write().unwrap() = Some(ix.clone());
        ix
    }
}

fn read_list_file(app: &AppHandle, max_age: Option<Duration>) -> Option<AppIndex> {
    let path = cache_file(app, APP_LIST_FILE)?;
    if let Some(ttl) = max_age {
        let age = std::time::SystemTime::now().duration_since(std::fs::metadata(&path).ok()?.modified().ok()?).ok()?;
        if age > ttl {
            return None;
        }
    }
    let file: ListFile = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    (!file.apps.is_empty()).then(|| AppIndex::new(file.apps))
}

async fn download_list(app: &AppHandle, client: &SteamClient, key: &str) -> Result<AppIndex, String> {
    let mut apps: Vec<AppEntry> = Vec::new();
    let mut last = 0u32;
    for _ in 0..APP_LIST_MAX_PAGES {
        let page = parse_app_list_page(&client.get_json(&app_list_url(key, last), None).await?, APP_LIST_PAGE)?;
        apps.extend(page.apps);
        match page.next {
            Some(n) if n > last => last = n,
            _ => break,
        }
    }
    if apps.is_empty() {
        return Err("steam returned an empty app list".into());
    }
    if let Some(path) = cache_file(app, APP_LIST_FILE) {
        if let Ok(bytes) = serde_json::to_vec(&ListFile { apps: apps.clone() }) {
            let _ = tokio::fs::write(path, bytes).await;
        }
    }
    Ok(AppIndex::new(apps))
}

/// What the UI is told about the catalogue.
/// `ready`: searched the catalogue. `needs_key`: no key and no saved copy. `unavailable`: Steam did not answer and
/// there is no saved copy.
async fn catalogue(app: &AppHandle, client: &SteamClient, cat: &Catalogue) -> Result<Arc<AppIndex>, &'static str> {
    if let Some(ix) = cat.current() {
        return Ok(ix);
    }
    let _one = cat.loading.lock().await;
    if let Some(ix) = cat.current() {
        return Ok(ix);
    }
    if let Some(ix) = read_list_file(app, Some(APP_LIST_TTL)) {
        return Ok(cat.set(ix));
    }
    let Some(key) = web_api_key() else {
        // no key: a stale copy from an earlier run still answers
        return read_list_file(app, None).map(|ix| cat.set(ix)).ok_or("needs_key");
    };
    match download_list(app, client, &key).await {
        Ok(ix) => Ok(cat.set(ix)),
        Err(_) => read_list_file(app, None).map(|ix| cat.set(ix)).ok_or("unavailable"),
    }
}

/// Name search over the documented catalogue (games only). The answer always says which state it is in, so the UI
/// can show the right empty state instead of a blank list.
#[tauri::command]
pub async fn store_search(
    app: AppHandle,
    client: State<'_, SteamClient>,
    cat: State<'_, Catalogue>,
    query: String,
    limit: usize,
) -> Result<Value, String> {
    let q: String = query.chars().take(MAX_QUERY).collect();
    match catalogue(&app, &client, &cat).await {
        Ok(ix) => {
            let hits: Vec<Value> =
                ix.search(&q, limit.clamp(1, MAX_RESULTS)).into_iter().map(|a| json!({ "appid": a.appid, "name": a.name })).collect();
            Ok(json!({ "status": "ready", "results": hits, "known": ix.len() }))
        }
        Err(status) => Ok(json!({ "status": status, "results": [], "known": 0 })),
    }
}

/// Names for app ids, from the catalogue if it is already loaded or saved. Never starts a download, so it is cheap to
/// call while a page draws. Ids it does not know are left out.
#[tauri::command]
pub async fn store_names(app: AppHandle, cat: State<'_, Catalogue>, appids: Vec<u32>) -> Result<Value, String> {
    let ix = match cat.current() {
        Some(ix) => Some(ix),
        None => read_list_file(&app, None).map(|ix| cat.set(ix)),
    };
    let mut out = serde_json::Map::new();
    if let Some(ix) = ix {
        for id in appids.into_iter().take(MAX_NAME_LOOKUPS) {
            if let Some(n) = ix.name_of(id) {
                out.insert(id.to_string(), Value::String(n.to_string()));
            }
        }
    }
    Ok(Value::Object(out))
}

/// Review score summary and a few helpful reviews, from `IUserReviewsService/GetAppReviews` (no key).
#[tauri::command]
pub async fn store_reviews(app: AppHandle, client: State<'_, SteamClient>, appid: u32) -> Result<Value, String> {
    let v = cached(&app, &client, &format!("reviews_{appid}.json"), &reviews_url(appid), REVIEWS_TTL, |v| {
        parse_reviews(v).is_ok()
    })
    .await?;
    parse_reviews(&v)
}

/// Players in game right now, from `ISteamUserStats/GetNumberOfCurrentPlayers` (no key).
#[tauri::command]
pub async fn store_players(app: AppHandle, client: State<'_, SteamClient>, appid: u32) -> Result<u64, String> {
    let v = cached(&app, &client, &format!("players_{appid}.json"), &players_url(appid), PLAYERS_TTL, |v| {
        parse_players(v).is_ok()
    })
    .await?;
    parse_players(&v)
}
