//! A game's achievements for the signed-in person, from three documented `ISteamUserStats` methods:
//!
//! * `GetPlayerAchievements/v1` (needs the person's own Web API key): which achievements are unlocked, and when.
//! * `GetSchemaForGame/v2` (needs the key): names, descriptions, icons and whether an achievement is hidden.
//! * `GetGlobalAchievementPercentagesForApp/v2` (no key): how many players have each one.
//!
//! Only the first is required. If the schema or the global percentages cannot be loaded the list still shows, with
//! `partial` set so the UI can say what is missing. The schema and percentages are public per-app data, cached on disk
//! (never the player's progress). The key stays in Rust: it is sent as `key=` and never returned, logged or put in an error.
//!
//! The Steamworks pages list the inputs of these methods but no output fields. The field names below come from the
//! Valve developer wiki and from how the API behaves in practice, and are covered by hand-written fixtures in
//! `tests/fixtures/ach_*.json`, not recordings. See the README note on unverified Steam payloads.

use std::{collections::HashMap, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::{
    account::Account,
    steam::{self, Fetch, SteamClient},
    webapi::{self, avatar_ok, ApiError},
};

const SCHEMA_TTL: Duration = Duration::from_secs(24 * 3600);
const GLOBAL_TTL: Duration = Duration::from_secs(6 * 3600);
/// Steam returns names and descriptions in this language. Piston's UI is English only for now.
const LANG: &str = "english";

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub apiname: String,
    pub name: String,
    /// Empty for a hidden achievement that is still locked: Steam does not describe those.
    pub description: String,
    pub hidden: bool,
    pub achieved: bool,
    /// Unix seconds, 0 when locked
    pub unlock_time: u64,
    /// Share of all players who have it, 0 to 100. None when Steam's global list could not be loaded.
    pub percent: Option<f64>,
    pub icon: String,
    pub icon_gray: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub appid: u32,
    pub unlocked: usize,
    pub total: usize,
    /// The schema or the global percentages could not be loaded, so some names, icons or rarities are missing.
    pub partial: bool,
    pub items: Vec<Achievement>,
}

fn num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
}
fn flag(v: &Value) -> bool {
    v.as_u64().map(|n| n != 0).or_else(|| v.as_bool()).unwrap_or(false)
}
fn icon(v: &Value) -> String {
    v.as_str().filter(|u| avatar_ok(u)).unwrap_or_default().to_string()
}

/// Turn Steam's answer to `GetPlayerAchievements` into the list, or the reason there is none.
fn player_list(v: &Value) -> Result<&Vec<Value>, ApiError> {
    let p = &v["playerstats"];
    if let Some(list) = p["achievements"].as_array() {
        return Ok(list);
    }
    let why = p["error"].as_str().unwrap_or_default().to_ascii_lowercase();
    if why.contains("no stats") || why.contains("no achievements") {
        Err(none())
    } else if why.contains("not public") || why.contains("private") {
        Err(private())
    } else if p["success"].as_bool() == Some(true) {
        Err(none()) /* a success without a list: the game has none */
    } else {
        Err(ApiError::new("steam", "Steam didn’t return achievements for this game."))
    }
}

fn none() -> ApiError {
    ApiError::new("none", "This game has no Steam achievements.")
}
fn private() -> ApiError {
    ApiError::new(
        "private",
        "Steam didn’t share your achievements for this game. Set “Game details” to Public in your Steam privacy settings (steamcommunity.com/my/edit/settings), and check the Web API key belongs to the account you signed in with.",
    )
}

/// HTTP status errors for `GetPlayerAchievements`. Steam answers 400 for a game without stats and 403 when the profile
/// or game details are not visible, so these differ from the generic mapping.
fn player_fetch_error(e: Fetch) -> ApiError {
    match e {
        Fetch::Status(400) => none(),
        Fetch::Status(403) => private(),
        other => other.into(),
    }
}

/// Join the player's list with the schema and the global percentages. The player's list decides what exists and in what
/// state; the schema decides order, wording, icons and hidden; the percentages are added where Steam has them.
pub fn build_report(appid: u32, player: &Value, schema: Option<&Value>, global: Option<&Value>) -> Result<Report, ApiError> {
    let list = player_list(player)?;

    let mut order: HashMap<&str, usize> = HashMap::new();
    let mut meta: HashMap<&str, &Value> = HashMap::new();
    if let Some(items) = schema.and_then(|s| s["game"]["availableGameStats"]["achievements"].as_array()) {
        for (i, a) in items.iter().enumerate() {
            if let Some(n) = a["name"].as_str() {
                order.insert(n, i);
                meta.insert(n, a);
            }
        }
    }
    let mut pct: HashMap<&str, f64> = HashMap::new();
    if let Some(items) = global.and_then(|g| g["achievementpercentages"]["achievements"].as_array()) {
        for a in items {
            if let (Some(n), Some(p)) = (a["name"].as_str(), num(&a["percent"])) {
                pct.insert(n, p.clamp(0.0, 100.0));
            }
        }
    }

    let mut items: Vec<Achievement> = list
        .iter()
        .filter_map(|a| {
            let api = a["apiname"].as_str()?;
            let m = meta.get(api);
            let pick = |k: &str, fallback: &Value| m.and_then(|m| m[k].as_str()).filter(|s| !s.is_empty()).or_else(|| fallback.as_str().filter(|s| !s.is_empty())).unwrap_or_default().to_string();
            let achieved = flag(&a["achieved"]);
            Some(Achievement {
                apiname: api.to_string(),
                name: { let n = pick("displayName", &a["name"]); if n.is_empty() { api.to_string() } else { n } },
                description: pick("description", &a["description"]),
                hidden: m.is_some_and(|m| flag(&m["hidden"])),
                achieved,
                unlock_time: if achieved { a["unlocktime"].as_u64().unwrap_or(0) } else { 0 },
                percent: pct.get(api).copied(),
                icon: m.map(|m| icon(&m["icon"])).unwrap_or_default(),
                icon_gray: m.map(|m| icon(&m["icongray"])).unwrap_or_default(),
            })
        })
        .collect();
    /* schema order when we have it (stable for ones it does not know), otherwise the order Steam gave */
    items.sort_by_key(|a| order.get(a.apiname.as_str()).copied().unwrap_or(usize::MAX));

    let unlocked = items.iter().filter(|a| a.achieved).count();
    let partial = (schema.is_none() || global.is_none()) && !items.is_empty();
    Ok(Report { appid, unlocked, total: items.len(), partial, items })
}

/// Public per-app JSON: fresh cache, then the network (saved), then a stale copy if the network fails.
async fn cached(app: &AppHandle, client: &SteamClient, file: &str, url: &str, ttl: Duration, ok: impl Fn(&Value) -> bool) -> Option<Value> {
    let path = steam::cache_file(app, file);
    if let Some(v) = path.as_ref().and_then(|p| steam::read_cache(p, Some(ttl))) {
        return Some(v);
    }
    match client.fetch_json(url).await {
        Ok(v) if ok(&v) => {
            if let Some(p) = &path {
                let _ = tokio::fs::write(p, v.to_string()).await;
            }
            Some(v)
        }
        _ => path.as_ref().and_then(|p| steam::read_cache(p, None)),
    }
}

pub fn player_url(base: &str, key: &str, steamid: &str, appid: u32) -> String {
    format!("{base}/ISteamUserStats/GetPlayerAchievements/v1/?key={key}&steamid={steamid}&appid={appid}&l={LANG}&format=json")
}
pub fn schema_url(base: &str, key: &str, appid: u32) -> String {
    format!("{base}/ISteamUserStats/GetSchemaForGame/v2/?key={key}&appid={appid}&l={LANG}&format=json")
}
pub fn global_url(base: &str, appid: u32) -> String {
    format!("{base}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid={appid}&format=json")
}

/// The signed-in person's achievements for one game.
#[tauri::command]
pub async fn steam_achievements(app: AppHandle, acct: State<'_, Account>, client: State<'_, SteamClient>, appid: u32) -> Result<Report, ApiError> {
    let key = acct.api_key().ok_or_else(|| ApiError::new("no_key", "Add your Steam Web API key to load your achievements."))?;
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    let base = webapi::BASE;
    let schema_file = format!("ach_schema_{appid}_{LANG}.json");
    let global_file = format!("ach_global_{appid}.json");
    let (player_u, schema_u, global_u) = (player_url(base, &key, &id, appid), schema_url(base, &key, appid), global_url(base, appid));
    let (player, schema, global) = tokio::join!(
        client.fetch_json(&player_u),
        cached(&app, &client, &schema_file, &schema_u, SCHEMA_TTL, |v| v["game"].is_object()),
        cached(&app, &client, &global_file, &global_u, GLOBAL_TTL, |v| v["achievementpercentages"].is_object()),
    );
    let player = player.map_err(player_fetch_error)?;
    build_report(appid, &player, schema.as_ref(), global.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fx(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }
    fn player() -> Value {
        fx(include_str!("../../tests/fixtures/ach_player.json"))
    }
    fn schema() -> Value {
        fx(include_str!("../../tests/fixtures/ach_schema.json"))
    }
    fn global() -> Value {
        fx(include_str!("../../tests/fixtures/ach_global.json"))
    }

    #[test]
    fn joins_player_schema_and_percentages() {
        let r = build_report(7, &player(), Some(&schema()), Some(&global())).unwrap();
        assert_eq!((r.total, r.unlocked, r.partial), (4, 2, false));
        /* schema order, not the player's order */
        let names: Vec<_> = r.items.iter().map(|a| a.apiname.as_str()).collect();
        assert_eq!(names, ["ACH_HIDDEN_DONE", "ACH_FIRST", "ACH_RARE", "ACH_SECRET"]);
        let first = &r.items[1];
        assert!(first.achieved && first.unlock_time == 1_700_000_000 && first.percent == Some(88.5));
        assert!(first.icon.ends_with("/a.jpg") && first.icon_gray.ends_with("/a_gray.jpg"));
        /* a percentage given as text still parses */
        assert_eq!(r.items[2].percent, Some(2.25));
    }

    #[test]
    fn hidden_locked_achievement_keeps_its_description_empty() {
        let r = build_report(7, &player(), Some(&schema()), Some(&global())).unwrap();
        let s = r.items.iter().find(|a| a.apiname == "ACH_SECRET").unwrap();
        assert!(s.hidden && !s.achieved && s.description.is_empty() && s.unlock_time == 0);
        let done = r.items.iter().find(|a| a.apiname == "ACH_HIDDEN_DONE").unwrap();
        assert!(done.hidden && done.achieved && done.description == "You found it");
    }

    #[test]
    fn icons_must_be_steam_cdn_images() {
        let r = build_report(7, &player(), Some(&schema()), None).unwrap();
        let rare = r.items.iter().find(|a| a.apiname == "ACH_RARE").unwrap();
        assert_eq!(rare.icon, "");
        assert!(rare.icon_gray.starts_with("https://cdn.akamai.steamstatic.com/"));
    }

    #[test]
    fn works_without_schema_or_percentages_and_says_so() {
        let r = build_report(7, &player(), None, None).unwrap();
        assert!(r.partial && r.total == 4 && r.unlocked == 2);
        /* player order, names and descriptions from the player's own response, no icons, no rarity */
        assert_eq!(r.items[0].apiname, "ACH_FIRST");
        assert_eq!(r.items[0].name, "First Steps");
        assert!(r.items.iter().all(|a| a.percent.is_none() && a.icon.is_empty() && !a.hidden));
    }

    #[test]
    fn games_without_achievements_and_private_profiles() {
        let none = fx(include_str!("../../tests/fixtures/ach_player_nostats.json"));
        assert_eq!(build_report(7, &none, None, None).unwrap_err().code, "none");
        let private = fx(include_str!("../../tests/fixtures/ach_player_private.json"));
        let e = build_report(7, &private, None, None).unwrap_err();
        assert_eq!(e.code, "private");
        assert!(e.message.contains("Game details"));
        assert_eq!(build_report(7, &serde_json::json!({}), None, None).unwrap_err().code, "steam");
        assert_eq!(build_report(7, &serde_json::json!({"playerstats":{"success":true}}), None, None).unwrap_err().code, "none");
        /* an empty list is a game with nothing to unlock, not an error */
        let empty = serde_json::json!({"playerstats":{"achievements":[],"success":true}});
        let r = build_report(7, &empty, None, None).unwrap();
        assert_eq!((r.total, r.partial), (0, false));
    }

    #[test]
    fn http_statuses_map_to_the_right_screen() {
        assert_eq!(player_fetch_error(Fetch::Status(400)).code, "none");
        assert_eq!(player_fetch_error(Fetch::Status(403)).code, "private");
        assert_eq!(player_fetch_error(Fetch::Status(429)).code, "rate_limited");
        assert_eq!(player_fetch_error(Fetch::Net("x".into())).code, "network");
    }

    #[test]
    fn urls_use_only_documented_methods_and_the_key_stays_out_of_the_global_one() {
        let b = "https://api.steampowered.com";
        assert!(player_url(b, "K", "1", 5).contains("/ISteamUserStats/GetPlayerAchievements/v1/?key=K&steamid=1&appid=5"));
        assert!(schema_url(b, "K", 5).contains("/ISteamUserStats/GetSchemaForGame/v2/?key=K&appid=5"));
        let g = global_url(b, 5);
        assert!(g.contains("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=5") && !g.contains("key"));
    }

    #[test]
    fn report_serialises_camel_case_and_never_carries_a_key() {
        let r = build_report(7, &player(), Some(&schema()), Some(&global())).unwrap();
        let j = serde_json::to_string(&r).unwrap();
        assert!(j.contains("\"unlockTime\"") && j.contains("\"iconGray\"") && !j.to_lowercase().contains("\"key\""));
    }
}
