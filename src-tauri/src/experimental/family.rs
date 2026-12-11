//! EXPERIMENTAL, UNDOCUMENTED: the Steam Family library (feature id `family`, see `src/data/experimental/index.js`).
//!
//! Neither method below is on a Steamworks Web API page, so Piston's normal rule (documented calls only) does not
//! cover them. Master allowed this one exception on 2026-12-11, on the condition that it sits behind an opt-in switch
//! (Settings, Experimental) that is off by default. The command starts with `gate.require(ID)`, so it does nothing
//! while the switch is off.
//!
//! * `IFamilyGroupsService/GetFamilyGroupForUser/v1`  which family group the signed-in account is in
//! * `IFamilyGroupsService/GetSharedLibraryApps/v1`   the apps other members of that group share
//!
//! Both are called with the person's own Web API key, the only credential Piston holds. Reports say Steam's own
//! clients use a web access token for these, which Piston will not collect (no cookies, no login handling). If Steam
//! turns the key away, the user gets a plain message and the local Family list keeps working.
//!
//! Response shapes below come from community notes, not from Valve, and the fixtures are hand-written. UNVERIFIED
//! against the real service. Parsing is tolerant: unknown fields are ignored and a missing field is skipped.

use serde_json::{json, Value};
use tauri::State;

use super::Gate;
use crate::account::Account;
use crate::steam::{Fetch, SteamClient};
use crate::webapi::{valid_steamid, ApiError, BASE};

/// The feature id, the same string as in `src/data/experimental/index.js`.
pub const ID: &str = "family";

fn denied() -> ApiError {
    ApiError::new(
        "family_denied",
        "Steam would not share the family library with your Web API key. These calls are undocumented and may need a sign-in that Piston does not use. Turn the experiment off, or look at your family library in Steam.",
    )
}

fn map_err(e: Fetch) -> ApiError {
    match e {
        Fetch::Status(400 | 401 | 403) => denied(),
        other => other.into(),
    }
}

/// The group id as a string of digits, or None when the account is in no family group.
pub fn parse_group(v: &Value) -> Option<String> {
    let r = &v["response"];
    if r["is_not_member_of_any_group"].as_bool() == Some(true) {
        return None;
    }
    let id = match &r["family_groupid"] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    (!id.is_empty() && id != "0" && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

/// `{ appid, name, owners: [steamid, ...] }` for each shared app, without the signed-in person's own games.
pub fn parse_shared(v: &Value, me: &str) -> Vec<Value> {
    v["response"]["apps"]
        .as_array()
        .map(|apps| {
            apps.iter()
                .filter_map(|a| {
                    let appid = a["appid"].as_u64()?;
                    let owners: Vec<String> = a["owner_steamids"]
                        .as_array()
                        .map(|o| o.iter().filter_map(|s| s.as_str().map(str::to_string)).filter(|s| valid_steamid(s)).collect())
                        .unwrap_or_default();
                    /* an app the signed-in account owns itself is not "shared with" it */
                    if !owners.is_empty() && owners.iter().all(|o| o == me) {
                        return None;
                    }
                    Some(json!({
                        "appid": appid,
                        "name": a["name"].as_str().unwrap_or_default(),
                        "owners": owners.into_iter().filter(|o| o != me).collect::<Vec<_>>(),
                    }))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub async fn family_library(client: &SteamClient, base: &str, key: &str, me: &str) -> Result<Vec<Value>, ApiError> {
    let url = format!("{base}/IFamilyGroupsService/GetFamilyGroupForUser/v1/?key={key}&steamid={me}&format=json");
    let Some(group) = parse_group(&client.fetch_json(&url).await.map_err(map_err)?) else {
        return Ok(vec![]);
    };
    let url = format!("{base}/IFamilyGroupsService/GetSharedLibraryApps/v1/?key={key}&family_groupid={group}&steamid={me}&include_own=false&include_free=false&include_non_games=false&format=json");
    Ok(parse_shared(&client.fetch_json(&url).await.map_err(map_err)?, me))
}

/// Games other members of the signed-in person's family group share. Refused while the switch is off.
#[tauri::command]
pub async fn steam_family_library(gate: State<'_, Gate>, acct: State<'_, Account>, client: State<'_, SteamClient>) -> Result<Vec<Value>, ApiError> {
    gate.require(ID).map_err(|m| ApiError::new("off", m))?;
    let id = acct.steamid().ok_or_else(|| ApiError::new("not_signed_in", "Sign in with Steam first."))?;
    let key = acct.key().ok_or_else(|| ApiError::new("no_key", "Add your Steam Web API key first."))?;
    family_library(&client, BASE, &key, &id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn group_ids() {
        assert_eq!(parse_group(&json!({"response":{"family_groupid":"123456789"}})).as_deref(), Some("123456789"));
        assert_eq!(parse_group(&json!({"response":{"family_groupid":42}})).as_deref(), Some("42"));
        assert_eq!(parse_group(&json!({"response":{"is_not_member_of_any_group":true}})), None);
        assert_eq!(parse_group(&json!({"response":{"family_groupid":"0"}})), None);
        assert_eq!(parse_group(&json!({"response":{"family_groupid":"12;drop"}})), None);
        assert_eq!(parse_group(&json!({})), None);
    }

    #[test]
    fn shared_apps_skip_own_and_bad_rows() {
        let me = "76561198000000000";
        let v: Value = serde_json::from_str(include_str!("../../../tests/fixtures/family_shared.json")).unwrap();
        let apps = parse_shared(&v, me);
        let ids: Vec<u64> = apps.iter().map(|a| a["appid"].as_u64().unwrap()).collect();
        assert_eq!(ids, vec![620, 1245620, 999]);
        assert_eq!(apps[0]["owners"], json!(["76561198000000001"]));
        /* a malformed owner id is dropped, the app stays */
        assert_eq!(apps[2]["owners"], json!([]));
        assert_eq!(parse_shared(&json!({"response":{}}), me).len(), 0);
    }

    #[test]
    fn the_command_id_is_known_to_the_gate() {
        assert!(crate::experimental::KNOWN.contains(&ID));
    }

    #[test]
    fn keys_are_never_in_errors() {
        let e = map_err(Fetch::Status(403));
        assert_eq!(e.code, "family_denied");
        assert!(!e.message.contains("key="));
        assert_eq!(map_err(Fetch::Status(429)).code, "rate_limited");
    }
}
