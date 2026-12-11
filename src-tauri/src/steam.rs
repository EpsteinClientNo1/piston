//! Read-only access to Steam's public store endpoints.
//!
//! The webview cannot call these hosts directly (no CORS headers), so the
//! frontend asks Rust through three narrow commands. Each command builds its
//! own URL, so the frontend can never make this process fetch an arbitrary
//! address. Responses are cached on disk and served stale if the network is
//! unavailable. No credentials are involved anywhere.

use std::{
    path::PathBuf,
    time::{Duration, SystemTime},
};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Semaphore;

const APP_DETAILS_TTL: Duration = Duration::from_secs(24 * 3600);
const FEATURED_TTL: Duration = Duration::from_secs(3600);
const NEWS_TTL: Duration = Duration::from_secs(1800);

pub struct SteamClient {
    http: reqwest::Client,
    /// Steam rate-limits the store API, so keep concurrent requests low.
    gate: Semaphore,
}

impl SteamClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Piston/0.1")
            .timeout(Duration::from_secs(20))
            .build()
            .expect("http client");
        Self { http, gate: Semaphore::new(4) }
    }

    /// GET a URL. Errors are built without the request URL, because the URL can carry a Web API key.
    async fn request(&self, url: &str) -> Result<reqwest::Response, Fetch> {
        let _permit = self.gate.acquire().await.map_err(|e| Fetch::Net(e.to_string()))?;
        let res = self.http.get(url).send().await.map_err(|e| Fetch::Net(e.without_url().to_string()))?;
        if !res.status().is_success() {
            return Err(Fetch::Status(res.status().as_u16()));
        }
        Ok(res)
    }

    /// Like `get_json`, but keeps the HTTP status apart from network failures so callers can react to a 403.
    pub async fn fetch_json(&self, url: &str) -> Result<Value, Fetch> {
        self.request(url).await?.json::<Value>().await.map_err(|e| Fetch::Net(e.without_url().to_string()))
    }

    pub async fn get_json(&self, url: &str) -> Result<Value, String> {
        self.fetch_json(url).await.map_err(|e| e.to_string())
    }

    /// POST a form (used to ask Steam to verify an OpenID assertion). Returns the response body.
    pub async fn post_form(&self, url: &str, form: &[(String, String)]) -> Result<String, Fetch> {
        let _permit = self.gate.acquire().await.map_err(|e| Fetch::Net(e.to_string()))?;
        let res = self.http.post(url).form(form).send().await.map_err(|e| Fetch::Net(e.without_url().to_string()))?;
        if !res.status().is_success() {
            return Err(Fetch::Status(res.status().as_u16()));
        }
        res.text().await.map_err(|e| Fetch::Net(e.without_url().to_string()))
    }
}

/// Why a request failed: Steam answered with a status, or it never got that far.
#[derive(Debug, PartialEq)]
pub enum Fetch {
    Status(u16),
    Net(String),
}

impl std::fmt::Display for Fetch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Fetch::Status(c) => write!(f, "steam answered {c}"),
            Fetch::Net(e) => write!(f, "{e}"),
        }
    }
}

fn cache_file(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let dir = app.path().app_cache_dir().ok()?.join("steam");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join(name))
}

fn read_cache(path: &PathBuf, ttl: Option<Duration>) -> Option<Value> {
    if let Some(ttl) = ttl {
        let age = SystemTime::now().duration_since(std::fs::metadata(path).ok()?.modified().ok()?).ok()?;
        if age > ttl {
            return None;
        }
    }
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Fresh cache first, then the network, then a stale cache as a last resort.
async fn cached(
    app: &AppHandle,
    client: &SteamClient,
    file: &str,
    url: &str,
    ttl: Duration,
    accept: impl Fn(&Value) -> bool,
) -> Result<Value, String> {
    let path = cache_file(app, file);
    if let Some(v) = path.as_ref().and_then(|p| read_cache(p, Some(ttl))) {
        return Ok(v);
    }
    match client.get_json(url).await {
        Ok(v) if accept(&v) => {
            if let Some(p) = &path {
                let _ = tokio::fs::write(p, v.to_string()).await;
            }
            Ok(v)
        }
        Ok(_) => Err("steam returned no data".into()),
        Err(e) => path
            .as_ref()
            .and_then(|p| read_cache(p, None))
            .ok_or(e),
    }
}

/// Raw `appdetails` payload for one app (the inner `data` object).
#[tauri::command]
pub async fn steam_app_details(app: AppHandle, client: State<'_, SteamClient>, appid: u32) -> Result<Value, String> {
    let url = format!("https://store.steampowered.com/api/appdetails?appids={appid}&cc=us&l=en");
    let key = appid.to_string();
    let v = cached(&app, &client, &format!("appdetails_{appid}.json"), &url, APP_DETAILS_TTL, |v| {
        v[&key]["success"] == Value::Bool(true)
    })
    .await?;
    Ok(v[&key]["data"].clone())
}

/// Raw `featuredcategories`: specials, top sellers, new releases, coming soon.
#[tauri::command]
pub async fn steam_featured(app: AppHandle, client: State<'_, SteamClient>) -> Result<Value, String> {
    let url = "https://store.steampowered.com/api/featuredcategories?cc=us&l=en";
    cached(&app, &client, "featuredcategories.json", url, FEATURED_TTL, |v| v.get("specials").is_some()).await
}

/// Recent news items for one app, from Steam's public news endpoint.
#[tauri::command]
pub async fn steam_news(app: AppHandle, client: State<'_, SteamClient>, appid: u32, count: u8) -> Result<Value, String> {
    let count = count.clamp(1, 20);
    let url = format!(
        "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid={appid}&count={count}&maxlength=0&format=json"
    );
    let v = cached(&app, &client, &format!("news_{appid}_{count}.json"), &url, NEWS_TTL, |v| {
        v["appnews"]["newsitems"].is_array()
    })
    .await?;
    Ok(v["appnews"]["newsitems"].clone())
}
