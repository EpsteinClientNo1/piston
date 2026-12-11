//! Friends and what they are doing right now, for the signed-in person, from two documented `ISteamUser` methods:
//!
//! * `GetFriendList/v1` (needs the person's own Web API key): the SteamIDs on their friends list. Steam answers 401
//!   when the account's friends list is not public.
//! * `GetPlayerSummaries/v2` (needs the key): name, avatar, `personastate` and the game being played, for up to 100
//!   SteamIDs per request.
//!
//! The friends list rarely changes, so the SteamIDs are kept in memory for ten minutes. Presence is always asked for
//! fresh. Nothing about a friend is written to disk or logged, and the key stays in Rust (it is sent as `key=` and
//! never returned or put in an error).
//!
//! The Steamworks pages list the inputs of these methods but no output fields. The field names below come from the
//! Valve developer wiki and are covered by hand-written fixtures in `tests/fixtures/friends_*.json`, not recordings.

use std::{sync::Mutex, time::{Duration, Instant}};

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::{
    account::Account,
    steam::{Fetch, SteamClient},
    webapi::{self, avatar_ok, valid_steamid, ApiError},
};

const LIST_TTL: Duration = Duration::from_secs(600);
/// `GetPlayerSummaries` takes at most 100 SteamIDs per request.
const CHUNK: usize = 100;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Friend {
    pub steamid: String,
    pub name: String,
    pub avatar: String,
    /// "ingame", "online", "away" or "offline"
    pub status: &'static str,
    /// The app being played, 0 when none (or when the friend keeps their game private).
    pub game_id: u64,
    /// The game's name as Steam reports it for the friend; empty when none.
    pub game: String,
    /// Unix seconds of the last time the friend was seen online, 0 when Steam does not say.
    pub last_seen: u64,
    /// Unix seconds since when they have been friends, 0 when Steam does not say.
    pub since: u64,
}

/// SteamID and the Unix time since which they have been friends.
type Ids = Vec<(String, u64)>;

/// The friend list as last fetched, kept in memory for the person it belongs to: (owner, fetched at, list).
#[derive(Default)]
pub struct Friends {
    held: Mutex<Option<(String, Instant, Ids)>>,
}

impl Friends {
    pub fn clear(&self) {
        *self.held.lock().unwrap() = None;
    }
    fn fresh(&self, owner: &str) -> Option<Ids> {
        let h = self.held.lock().unwrap();
        h.as_ref().filter(|(o, at, _)| o == owner && at.elapsed() < LIST_TTL).map(|(_, _, l)| l.clone())
    }
    fn keep(&self, owner: &str, list: Ids) {
        *self.held.lock().unwrap() = Some((owner.to_string(), Instant::now(), list));
    }
}

fn private_list() -> ApiError {
    ApiError::new(
        "friends_private",
        "Steam didn’t share your friends list. Set “Friends List” to Public in your Steam privacy settings (steamcommunity.com/my/edit/settings), and make sure the Web API key belongs to the same Steam account you signed in with.",
    )
}

/// `{"friendslist":{"friends":[{"steamid":"…","relationship":"friend","friend_since":1234}]}}`. A missing
/// `friendslist` is how Steam answers for a list it will not share.
pub fn parse_friend_list(v: &Value) -> Result<Vec<(String, u64)>, ApiError> {
    let list = v["friendslist"]["friends"].as_array().ok_or_else(private_list)?;
    Ok(list
        .iter()
        .filter_map(|f| {
            let id = f["steamid"].as_str().filter(|s| valid_steamid(s))?;
            Some((id.to_string(), f["friend_since"].as_u64().unwrap_or(0)))
        })
        .collect())
}

/// Steam's `personastate`: 0 offline, 1 online, 2 busy, 3 away, 4 snooze, 5 looking to trade, 6 looking to play.
/// Playing a game wins over any of them, except offline (a friend shown offline is not in a game).
fn status_of(state: i64, playing: bool) -> &'static str {
    match state {
        0 => "offline",
        _ if playing => "ingame",
        2..=4 => "away",
        _ => "online",
    }
}

pub fn parse_players(v: &Value, since: &dyn Fn(&str) -> u64) -> Vec<Friend> {
    v["response"]["players"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or_default()
        .iter()
        .filter_map(|p| {
            let steamid = p["steamid"].as_str().filter(|s| valid_steamid(s))?.to_string();
            let game = p["gameextrainfo"].as_str().unwrap_or_default().to_string();
            let game_id = p["gameid"].as_str().and_then(|s| s.parse::<u64>().ok()).or_else(|| p["gameid"].as_u64()).unwrap_or(0);
            let playing = game_id != 0 || !game.is_empty();
            Some(Friend {
                name: p["personaname"].as_str().filter(|s| !s.is_empty()).unwrap_or("Steam user").to_string(),
                avatar: p["avatarmedium"].as_str().filter(|a| avatar_ok(a)).unwrap_or_default().to_string(),
                status: status_of(p["personastate"].as_i64().unwrap_or(0), playing),
                game_id,
                game,
                last_seen: p["lastlogoff"].as_u64().unwrap_or(0),
                since: since(&steamid),
                steamid,
            })
        })
        .collect()
}

async fn friend_list(client: &SteamClient, base: &str, key: &str, steamid: &str) -> Result<Vec<(String, u64)>, ApiError> {
    let url = format!("{base}/ISteamUser/GetFriendList/v1/?key={key}&steamid={steamid}&relationship=friend&format=json");
    match client.fetch_json(&url).await {
        Ok(v) => parse_friend_list(&v),
        /* a private friends list is a 401; a bad key is a 403 */
        Err(Fetch::Status(401)) => Err(private_list()),
        Err(e) => Err(e.into()),
    }
}

async fn presence(client: &SteamClient, base: &str, key: &str, list: &[(String, u64)]) -> Result<Vec<Friend>, ApiError> {
    let mut out = Vec::with_capacity(list.len());
    let since = |id: &str| list.iter().find(|(i, _)| i == id).map_or(0, |(_, t)| *t);
    for chunk in list.chunks(CHUNK) {
        let ids = chunk.iter().map(|(i, _)| i.as_str()).collect::<Vec<_>>().join(",");
        let url = format!("{base}/ISteamUser/GetPlayerSummaries/v2/?key={key}&steamids={ids}&format=json");
        out.extend(parse_players(&client.fetch_json(&url).await?, &since));
    }
    Ok(out)
}

/// The signed-in person's friends with their current presence.
#[tauri::command]
pub async fn steam_friends(acct: State<'_, Account>, client: State<'_, SteamClient>, cache: State<'_, Friends>) -> Result<Vec<Friend>, ApiError> {
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    let key = acct.api_key().ok_or_else(|| ApiError::new("no_key", "Add your Steam Web API key to see your friends."))?;
    let list = match cache.fresh(&id) {
        Some(l) => l,
        None => {
            let l = friend_list(&client, webapi::BASE, &key, &id).await?;
            cache.keep(&id, l.clone());
            l
        }
    };
    presence(&client, webapi::BASE, &key, &list).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn friend_list_from_fixture() {
        let l = parse_friend_list(&fixture(include_str!("../../tests/fixtures/friends_list.json"))).unwrap();
        assert_eq!(l.len(), 5);
        assert_eq!(l[0], ("76561198000000001".to_string(), 1500000000));
    }

    #[test]
    fn invalid_ids_are_dropped_and_a_missing_list_is_private() {
        let l = parse_friend_list(&json!({"friendslist":{"friends":[{"steamid":"nope"},{"steamid":"76561198000000009"}]}})).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(parse_friend_list(&json!({})).unwrap_err().code, "friends_private");
        assert!(parse_friend_list(&json!({"friendslist":{"friends":[]}})).unwrap().is_empty());
        assert!(parse_friend_list(&json!({})).unwrap_err().message.contains("Friends List"));
    }

    #[test]
    fn presence_from_fixture() {
        let v = fixture(include_str!("../../tests/fixtures/friends_summaries.json"));
        let f = parse_players(&v, &|id| if id == "76561198000000001" { 1500000000 } else { 0 });
        let by = |n: &str| f.iter().find(|x| x.name == n).unwrap();
        assert_eq!(by("Ada").status, "ingame");
        assert_eq!(by("Ada").game, "Hades");
        assert_eq!(by("Ada").game_id, 1145360);
        assert_eq!(by("Ada").since, 1500000000);
        assert_eq!(by("Ben").status, "online");
        assert_eq!(by("Cleo").status, "away");
        assert_eq!(by("Dev").status, "offline");
        assert_eq!(by("Dev").last_seen, 1796000000);
        /* busy and snooze are away, looking to play is online */
        assert_eq!(by("Eli").status, "away");
        /* an avatar from a foreign host is dropped, a missing name falls back */
        assert_eq!(by("Ben").avatar, "");
        assert_eq!(by("Steam user").status, "online");
    }

    #[test]
    fn status_rules() {
        assert_eq!(status_of(0, true), "offline");
        assert_eq!(status_of(1, true), "ingame");
        assert_eq!(status_of(3, true), "ingame");
        assert_eq!(status_of(1, false), "online");
        assert_eq!(status_of(5, false), "online");
        assert_eq!(status_of(6, false), "online");
        assert_eq!(status_of(2, false), "away");
        assert_eq!(status_of(4, false), "away");
    }

    #[test]
    fn the_list_is_kept_per_person_and_can_be_cleared() {
        let c = Friends::default();
        c.keep("a", vec![("1".into(), 2)]);
        assert!(c.fresh("a").is_some());
        assert!(c.fresh("b").is_none());
        c.clear();
        assert!(c.fresh("a").is_none());
    }

    #[test]
    fn friend_json_has_no_key_and_uses_camel_case() {
        let f = Friend { steamid: "76561198000000001".into(), name: "A".into(), avatar: String::new(), status: "online", game_id: 0, game: String::new(), last_seen: 0, since: 0 };
        let s = serde_json::to_string(&f).unwrap();
        assert!(s.contains("\"lastSeen\"") && s.contains("\"gameId\""));
        assert!(!s.to_lowercase().contains("\"key\""));
    }
}
