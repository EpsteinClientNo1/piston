//! "Plus" store data: price, discounts, featured rows, screenshots, description, tags and system requirements from
//! Steam's UNDOCUMENTED store endpoints (`/api/appdetails` and `/api/featuredcategories`).
//!
//! No Steamworks page documents these. They can change shape, throttle or disappear without notice, and no Valve
//! terms cover them, which is why they live in the experimental folder, behind a switch that is off by default and
//! that the person has to turn on after reading what it does. Everything else in the app uses documented calls only;
//! the `check:endpoints` script (scripts/check-endpoints.mjs) allows these two URLs in the experimental folders and
//! nowhere else.
//!
//! Both commands start with `gate.require(ID)` and refuse while the switch is off, so a UI bug cannot reach these
//! endpoints on its own. Each command builds its own URL from an integer app id: the UI never
//! supplies a URL. No account, cookie, key or token is sent; the request carries the app id, `cc=us` and `l=en`.

use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, State};

use super::Gate;
use crate::steam::{cached, SteamClient};

/// The feature id, the same string as in `src/data/experimental/index.js`.
pub const ID: &str = "store-plus";

const DETAILS_TTL: Duration = Duration::from_secs(24 * 3600);
const FEATURED_TTL: Duration = Duration::from_secs(3600);

pub fn details_url(appid: u32) -> String {
    format!("https://store.steampowered.com/api/appdetails?appids={appid}&cc=us&l=en")
}

pub const FEATURED_URL: &str = "https://store.steampowered.com/api/featuredcategories?cc=us&l=en";

/// The inner `data` object of an `appdetails` answer, or an error when Steam says `success: false` (not a store app,
/// removed, or region locked) or the shape is not what was expected.
pub fn extract_details(v: &Value, appid: u32) -> Result<Value, String> {
    let entry = v.get(appid.to_string()).ok_or("steam returned no data")?;
    if entry.get("success") != Some(&Value::Bool(true)) {
        return Err("steam has no store page data for this app".into());
    }
    match entry.get("data") {
        Some(d) if d.is_object() => Ok(d.clone()),
        _ => Err("steam returned no data".into()),
    }
}

/// `featuredcategories` is usable when at least one of the rows the UI reads is present.
pub fn featured_ok(v: &Value) -> bool {
    ["specials", "top_sellers", "new_releases", "coming_soon"].iter().any(|k| v.get(*k).is_some_and(|r| r.get("items").is_some_and(Value::is_array)))
}

/// Store page details for one app (price, description, screenshots, tags, requirements).
#[tauri::command]
pub async fn plus_app_details(app: AppHandle, client: State<'_, SteamClient>, gate: State<'_, Gate>, appid: u32) -> Result<Value, String> {
    gate.require(ID)?;
    let v = cached(&app, &client, &format!("plus_appdetails_{appid}.json"), &details_url(appid), DETAILS_TTL, |v| extract_details(v, appid).is_ok()).await?;
    extract_details(&v, appid)
}

/// The store's featured rows: specials, top sellers, new releases and coming soon.
#[tauri::command]
pub async fn plus_featured(app: AppHandle, client: State<'_, SteamClient>, gate: State<'_, Gate>) -> Result<Value, String> {
    gate.require(ID)?;
    cached(&app, &client, "plus_featured.json", FEATURED_URL, FEATURED_TTL, featured_ok).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn urls_are_built_from_an_integer_only() {
        assert_eq!(details_url(413150), "https://store.steampowered.com/api/appdetails?appids=413150&cc=us&l=en");
        assert!(FEATURED_URL.starts_with("https://store.steampowered.com/api/featuredcategories?"));
    }

    #[test]
    fn details_need_success_and_data() {
        let ok = json!({ "620": { "success": true, "data": { "name": "Portal 2" } } });
        assert_eq!(extract_details(&ok, 620).unwrap()["name"], "Portal 2");
        assert!(extract_details(&json!({ "620": { "success": false } }), 620).is_err());
        assert!(extract_details(&json!({ "620": { "success": true } }), 620).is_err());
        assert!(extract_details(&json!({ "10": { "success": true, "data": {} } }), 620).is_err(), "an answer for another app");
        assert!(extract_details(&json!([]), 620).is_err());
    }

    #[test]
    fn a_recorded_answer_parses() {
        let v: Value = serde_json::from_str(include_str!("../../../tests/fixtures/plus_appdetails_413150.json")).unwrap();
        let d = extract_details(&v, 413150).unwrap();
        assert_eq!(d["name"], "Stardew Valley");
        assert!(d["price_overview"]["final"].is_u64());
        let f: Value = serde_json::from_str(include_str!("../../../tests/fixtures/plus_featured.json")).unwrap();
        assert!(featured_ok(&f));
    }

    #[test]
    fn featured_needs_one_row() {
        assert!(featured_ok(&json!({ "specials": { "items": [] } })));
        assert!(featured_ok(&json!({ "top_sellers": { "items": [{ "id": 1 }] } })));
        assert!(!featured_ok(&json!({ "specials": {} })));
        assert!(!featured_ok(&json!({ "status": 1 })));
    }
}
