//! The documented Steam Web API calls Piston makes with the signed-in person's own Web API key (achievements are in
//! `achievements.rs`).
//!
//! * `ISteamUser/GetPlayerSummaries` for the display name and avatar.
//! * `IPlayerService/GetOwnedGames` for the library, with Steam's own playtime and last-played times.
//!
//! The key is the person's own (Steam's Web API Terms do not allow shipping one shared key). It is sent as `key=` in
//! the query string, which is how Steam wants it, so every error built here leaves the URL out. The key is never
//! returned, logged or put in a message.

use serde::Serialize;
use serde_json::{json, Value};

use crate::steam::{Fetch, SteamClient};

pub const BASE: &str = "https://api.steampowered.com";

/// An error the UI can show as is. `code` lets the UI pick a screen; `message` is plain language and never holds a secret.
#[derive(Debug, Serialize, PartialEq)]
pub struct ApiError {
    pub code: &'static str,
    pub message: String,
}

impl ApiError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

impl From<Fetch> for ApiError {
    fn from(e: Fetch) -> Self {
        match e {
            Fetch::Status(401 | 403) => ApiError::new(
                "bad_key",
                "Steam rejected your Web API key. Check that you copied the whole key from steamcommunity.com/dev/apikey, and that the account is not limited.",
            ),
            Fetch::Status(429) => ApiError::new("rate_limited", "Steam says there have been too many requests. Wait a minute and try again."),
            Fetch::Status(c) => ApiError::new("steam", format!("Steam answered with an error ({c}). Try again in a moment.")),
            Fetch::Net(_) => ApiError::new("network", "Couldn’t reach Steam. Check your connection and try again."),
        }
    }
}

/// A Web API key is 32 hex digits. Returns it trimmed and upper-cased, or says what is wrong without echoing the input.
pub fn clean_key(raw: &str) -> Result<String, ApiError> {
    let k = raw.trim();
    if k.len() == 32 && k.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(k.to_ascii_uppercase())
    } else {
        Err(ApiError::new("bad_key_format", "That doesn’t look like a Steam Web API key. It is 32 letters and digits (0–9, A–F)."))
    }
}

/// A SteamID64 is 17 digits and starts with 7656119 for ordinary accounts.
pub fn valid_steamid(id: &str) -> bool {
    id.len() == 17 && id.starts_with("7656") && id.bytes().all(|b| b.is_ascii_digit())
}

#[derive(Debug, PartialEq)]
pub struct Summary {
    pub name: String,
    pub avatar: String,
    /// Steam's `communityvisibilitystate` as seen by this key: 3 is public, 1 is "not visible to you".
    pub visibility: Option<i64>,
}

/// Avatars are only ever Steam CDN images.
pub fn avatar_ok(u: &str) -> bool {
    u.strip_prefix("https://").and_then(|r| r.split('/').next()).is_some_and(|h| h.ends_with(".steamstatic.com") || h.ends_with(".akamaihd.net"))
}

pub fn parse_summary(v: &Value) -> Result<Summary, ApiError> {
    let p = v["response"]["players"].get(0).ok_or_else(|| ApiError::new("steam", "Steam has no profile for this account."))?;
    Ok(Summary {
        name: p["personaname"].as_str().filter(|s| !s.is_empty()).unwrap_or("Steam user").to_string(),
        avatar: p["avatarfull"].as_str().filter(|a| avatar_ok(a)).unwrap_or_default().to_string(),
        visibility: p["communityvisibilitystate"].as_i64(),
    })
}

/// Steam answers `{"response":{"game_count":N,"games":[…]}}`. When it will not share the list (Game details are not
/// public for the account this key can see) the response is an empty object, with neither `games` nor `game_count`.
pub fn parse_owned(v: &Value) -> Result<Vec<Value>, ApiError> {
    let r = &v["response"];
    if let Some(games) = r["games"].as_array() {
        return Ok(games
            .iter()
            .filter_map(|g| {
                let appid = g["appid"].as_u64()?;
                Some(json!({
                    "appid": appid,
                    "name": g["name"].as_str().unwrap_or_default(),
                    "playtime_forever": g["playtime_forever"].as_u64().unwrap_or(0),
                    "rtime_last_played": g["rtime_last_played"].as_u64().unwrap_or(0),
                    /* the hash of the small app icon, kept only when it looks like one (40 hex digits) */
                    "img_icon_url": g["img_icon_url"].as_str().filter(|h| h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())).unwrap_or_default(),
                    /* Steam leaves these out when they are zero */
                    "playtime_2weeks": g["playtime_2weeks"].as_u64().unwrap_or(0),
                    "playtime_windows_forever": g["playtime_windows_forever"].as_u64().unwrap_or(0),
                    "playtime_mac_forever": g["playtime_mac_forever"].as_u64().unwrap_or(0),
                    "playtime_linux_forever": g["playtime_linux_forever"].as_u64().unwrap_or(0),
                    "playtime_deck_forever": g["playtime_deck_forever"].as_u64().unwrap_or(0),
                }))
            })
            .collect());
    }
    if r["game_count"].as_u64() == Some(0) {
        return Ok(vec![]);
    }
    Err(ApiError::new(
        "private",
        "Steam didn’t share your game list. Set “Game details” to Public in your Steam privacy settings (steamcommunity.com/my/edit/settings), and make sure the Web API key belongs to the same Steam account you signed in with.",
    ))
}

/// `GetPlayerSummaries` for several people at once (Steam takes up to 100 ids): `steamid` and display name for each
/// profile Steam returned. Ids Steam does not know are simply absent.
pub fn parse_names(v: &Value) -> Vec<Value> {
    v["response"]["players"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    let id = p["steamid"].as_str().filter(|i| valid_steamid(i))?;
                    let name = p["personaname"].as_str().filter(|n| !n.is_empty())?;
                    Some(json!({ "steamid": id, "name": name }))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub async fn player_names(client: &SteamClient, base: &str, key: &str, ids: &[String]) -> Result<Vec<Value>, ApiError> {
    let url = format!("{base}/ISteamUser/GetPlayerSummaries/v2/?key={key}&steamids={}&format=json", ids.join(","));
    Ok(parse_names(&client.fetch_json(&url).await?))
}

pub async fn player_summary(client: &SteamClient, base: &str, key: &str, steamid: &str) -> Result<Summary, ApiError> {
    let url = format!("{base}/ISteamUser/GetPlayerSummaries/v2/?key={key}&steamids={steamid}&format=json");
    parse_summary(&client.fetch_json(&url).await?)
}

pub async fn owned_games(client: &SteamClient, base: &str, key: &str, steamid: &str) -> Result<Vec<Value>, ApiError> {
    let url = format!("{base}/IPlayerService/GetOwnedGames/v1/?key={key}&steamid={steamid}&include_appinfo=1&include_played_free_games=1&format=json");
    parse_owned(&client.fetch_json(&url).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_skip_bad_ids_and_empty_names() {
        let v = json!({"response":{"players":[
            {"steamid":"76561198000000001","personaname":"Lender"},
            {"steamid":"nope","personaname":"X"},
            {"steamid":"76561198000000002","personaname":""},
        ]}});
        assert_eq!(parse_names(&v), vec![json!({"steamid":"76561198000000001","name":"Lender"})]);
        assert!(parse_names(&json!({})).is_empty());
    }

    #[test]
    fn key_format() {
        assert_eq!(clean_key("  0123456789abcdef0123456789ABCDEF\n").unwrap(), "0123456789ABCDEF0123456789ABCDEF");
        for bad in ["", "short", "0123456789abcdef0123456789abcdeg", "0123456789abcdef0123456789abcdef0", "key=0123456789abcdef0123456789abcd"] {
            assert_eq!(clean_key(bad).unwrap_err().code, "bad_key_format", "{bad}");
        }
        /* the message never repeats what was typed */
        assert!(!clean_key("hunter2hunter2").unwrap_err().message.contains("hunter2"));
    }

    #[test]
    fn steamids() {
        assert!(valid_steamid("76561198000000000"));
        assert!(!valid_steamid("1234") && !valid_steamid("7656119800000000x") && !valid_steamid("86561198000000000"));
    }

    #[test]
    fn summary_from_fixture() {
        let v: Value = serde_json::from_str(include_str!("../../tests/fixtures/webapi_summary.json")).unwrap();
        let s = parse_summary(&v).unwrap();
        assert_eq!(s.name, "Test Player");
        assert_eq!(s.avatar, "https://avatars.steamstatic.com/test_full.jpg");
        assert_eq!(s.visibility, Some(3));
    }

    #[test]
    fn summary_rejects_foreign_avatar_hosts_and_missing_players() {
        let v = json!({"response":{"players":[{"personaname":"X","avatarfull":"https://evil.example/a.jpg"}]}});
        assert_eq!(parse_summary(&v).unwrap().avatar, "");
        assert_eq!(parse_summary(&json!({"response":{"players":[]}})).unwrap_err().code, "steam");
    }

    #[test]
    fn owned_games_from_fixture() {
        let v: Value = serde_json::from_str(include_str!("../../tests/fixtures/webapi_owned.json")).unwrap();
        let g = parse_owned(&v).unwrap();
        assert_eq!(g.len(), 3);
        assert_eq!(g[0]["appid"], 413150);
        assert_eq!(g[0]["playtime_forever"], 5400);
        assert_eq!(g[0]["playtime_2weeks"], 120);
        assert_eq!(g[0]["playtime_windows_forever"], 5000);
        assert_eq!(g[0]["playtime_deck_forever"], 400);
        /* absent fields are zero, not missing */
        assert_eq!(g[2]["playtime_2weeks"], 0);
        /* only the fields the UI uses are passed on, and an icon hash only when it is 40 hex digits ("abc" is not) */
        assert_eq!(g[0]["img_icon_url"], "");
        assert!(g[0].get("has_community_visible_stats").is_none());
        let with_icon = json!({"response":{"games":[{"appid":7,"name":"X","img_icon_url":"0123456789abcdef0123456789ABCDEF01234567"},{"appid":8,"name":"Y","img_icon_url":"../../evil"}]}});
        let g = parse_owned(&with_icon).unwrap();
        assert_eq!(g[0]["img_icon_url"], "0123456789abcdef0123456789ABCDEF01234567");
        assert_eq!(g[1]["img_icon_url"], "");
    }

    #[test]
    fn owned_games_private_and_empty() {
        let private: Value = serde_json::from_str(include_str!("../../tests/fixtures/webapi_owned_private.json")).unwrap();
        let e = parse_owned(&private).unwrap_err();
        assert_eq!(e.code, "private");
        assert!(e.message.contains("Game details"));
        /* a public profile that owns nothing is not an error */
        assert_eq!(parse_owned(&json!({"response":{"game_count":0}})).unwrap(), Vec::<Value>::new());
        assert_eq!(parse_owned(&json!({})).unwrap_err().code, "private");
    }

    #[test]
    fn http_errors_become_ui_codes() {
        assert_eq!(ApiError::from(Fetch::Status(403)).code, "bad_key");
        assert_eq!(ApiError::from(Fetch::Status(401)).code, "bad_key");
        assert_eq!(ApiError::from(Fetch::Status(429)).code, "rate_limited");
        assert_eq!(ApiError::from(Fetch::Status(500)).code, "steam");
        let n = ApiError::from(Fetch::Net("dns error for https://api.steampowered.com/?key=SECRET".into()));
        assert_eq!(n.code, "network");
        assert!(!n.message.contains("SECRET"));
    }
}
