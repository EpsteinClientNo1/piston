//! Pure logic for the store: URL builders, response parsing and name search. Nothing here touches the network, the
//! disk or Tauri, so it is unit tested directly.
//!
//! Every endpoint used by the store is listed in `README.md` under "Store data" with the Steamworks page that
//! documents it. Anything not on that list does not belong in this file.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const API_HOST: &str = "https://api.steampowered.com";
pub const APP_LIST_PAGE: u32 = 50_000;
/// Hard stop for paging the app list, so a misbehaving response cannot loop forever (10 x 50,000 apps).
pub const APP_LIST_MAX_PAGES: usize = 10;

/* ---------- URLs ---------- */

/// `IStoreService/GetAppList/v1`: the one documented catalogue call. It needs any Web API key, which is why the key
/// never appears in a returned error (see `SteamClient`) and never leaves Rust.
pub fn app_list_url(key: &str, last_appid: u32) -> String {
    format!(
        "{API_HOST}/IStoreService/GetAppList/v1/?key={}&include_games=true&max_results={APP_LIST_PAGE}&last_appid={last_appid}",
        pct(key)
    )
}

/// `IUserReviewsService/GetAppReviews/v1`: no key needed. Service interfaces take their arguments as `input_json`.
/// Helpful reviews over all time, five of them, which also carries the score summary on the first page.
pub fn reviews_url(appid: u32) -> String {
    let input = json!({ "appid": appid, "filter": 0, "day_range": 0, "review_type": 0, "purchase_type": 0, "num_per_page": 5 });
    format!("{API_HOST}/IUserReviewsService/GetAppReviews/v1/?input_json={}", pct(&input.to_string()))
}

/// `ISteamUserStats/GetNumberOfCurrentPlayers/v1`: no key needed.
pub fn players_url(appid: u32) -> String {
    format!("{API_HOST}/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid={appid}")
}

/// Percent-encode everything outside the unreserved set.
fn pct(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/* ---------- the app list ---------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AppEntry {
    pub appid: u32,
    pub name: String,
}

pub struct ListPage {
    pub apps: Vec<AppEntry>,
    /// `Some(id)` when another page follows.
    pub next: Option<u32>,
}

/// One page of `GetAppList`. The Steamworks page does not print a response schema; this reads the fields it names
/// (`appid`) plus `name`, `have_more_results` and `last_appid`, and treats a short page as the last one.
pub fn parse_app_list_page(v: &Value, requested: u32) -> Result<ListPage, String> {
    let r = v.get("response").ok_or("steam returned no data")?;
    let raw = r.get("apps").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let apps: Vec<AppEntry> = raw
        .iter()
        .filter_map(|a| {
            let appid = u32::try_from(a.get("appid")?.as_u64()?).ok()?;
            let name = a.get("name")?.as_str()?.trim();
            (!name.is_empty()).then(|| AppEntry { appid, name: name.to_string() })
        })
        .collect();
    let last = r.get("last_appid").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).or_else(|| {
        raw.iter().filter_map(|a| a.get("appid")?.as_u64()).max().and_then(|n| u32::try_from(n).ok())
    });
    let more = r.get("have_more_results").and_then(Value::as_bool).unwrap_or(raw.len() as u32 >= requested);
    Ok(ListPage { apps, next: if more { last } else { None } })
}

/// Lower case, no trademark marks, punctuation folded to single spaces: "Marvel’s Spider-Man™" -> "marvel s spider man".
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut gap = true;
    for c in s.chars() {
        if matches!(c, '™' | '®' | '©') {
            continue;
        }
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
            gap = false;
        } else if !gap {
            out.push(' ');
            gap = true;
        }
    }
    out.truncate(out.trim_end().len());
    out
}

pub struct AppIndex {
    apps: Vec<AppEntry>,
    folded: Vec<String>,
}

impl AppIndex {
    pub fn new(mut apps: Vec<AppEntry>) -> Self {
        apps.sort_by_key(|a| a.appid);
        apps.dedup_by_key(|a| a.appid);
        let folded = apps.iter().map(|a| fold(&a.name)).collect();
        Self { apps, folded }
    }

    pub fn len(&self) -> usize {
        self.apps.len()
    }

    pub fn name_of(&self, appid: u32) -> Option<&str> {
        self.apps.binary_search_by_key(&appid, |a| a.appid).ok().map(|i| self.apps[i].name.as_str())
    }

    /// Name search, best first: the exact name, then names that start with the query, then names with a word that
    /// starts with it, then names that contain it. Within a rank shorter names win, then the lower app id (older,
    /// usually the original rather than a re-release). A number that is a known app id comes first.
    pub fn search(&self, query: &str, limit: usize) -> Vec<&AppEntry> {
        let q = fold(query);
        if q.is_empty() || limit == 0 {
            return Vec::new();
        }
        let mut hits: Vec<(u8, usize, u32, usize)> = Vec::new();
        for (i, f) in self.folded.iter().enumerate() {
            let rank = if *f == q {
                1
            } else if f.starts_with(&q) {
                2
            } else if f.contains(&format!(" {q}")) {
                3
            } else if f.contains(&q) {
                4
            } else {
                continue;
            };
            hits.push((rank, f.len(), self.apps[i].appid, i));
        }
        hits.sort_unstable();
        let mut out: Vec<&AppEntry> = Vec::with_capacity(limit);
        if let Ok(id) = query.trim().parse::<u32>() {
            if let Ok(i) = self.apps.binary_search_by_key(&id, |a| a.appid) {
                out.push(&self.apps[i]);
            }
        }
        for (_, _, _, i) in hits {
            if out.len() >= limit {
                break;
            }
            if !out.iter().any(|a| a.appid == self.apps[i].appid) {
                out.push(&self.apps[i]);
            }
        }
        out
    }
}

/* ---------- reviews ---------- */

const REVIEW_CHARS: usize = 600;

fn clip(s: &str, max: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() <= max {
        return s;
    }
    let cut: String = s.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

/// Shapes `GetAppReviews` into what the UI draws: the score summary and a few reviews. The author's Steam ID, name and
/// avatar are dropped on purpose; only the playtime when the review was written is kept.
pub fn parse_reviews(v: &Value) -> Result<Value, String> {
    let r = v.get("response").ok_or("steam returned no data")?;
    if r.get("success").and_then(Value::as_i64).is_some_and(|s| s != 1) {
        return Err("steam returned no data".into());
    }
    let q = r.get("query_summary").cloned().unwrap_or(Value::Null);
    let n = |k: &str| q.get(k).and_then(Value::as_u64).unwrap_or(0);
    let summary = json!({
        "total": n("total_reviews"),
        "positive": n("total_positive"),
        "negative": n("total_negative"),
        "score": n("review_score"),
        "label": q.get("review_score_desc").and_then(Value::as_str).unwrap_or(""),
    });
    let items: Vec<Value> = r
        .get("reviews")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|x| {
                    let text = clip(x.get("review")?.as_str()?, REVIEW_CHARS);
                    if text.is_empty() {
                        return None;
                    }
                    let u = |k: &str| x.get(k).and_then(Value::as_u64).unwrap_or(0);
                    let b = |k: &str| x.get(k).and_then(Value::as_bool).unwrap_or(false);
                    Some(json!({
                        "id": x.get("recommendationid").map(|i| i.to_string().trim_matches('"').to_string()),
                        "up": b("voted_up"),
                        "text": text,
                        "votesUp": u("votes_up"),
                        "votesFunny": u("votes_funny"),
                        "minutesAtReview": x.get("author").and_then(|a| a.get("playtime_at_review")).and_then(Value::as_u64).unwrap_or(0),
                        "created": u("timestamp_created"),
                        "earlyAccess": b("written_during_early_access"),
                        "free": b("received_for_free"),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(json!({ "summary": summary, "reviews": items }))
}

/* ---------- players ---------- */

/// `GetNumberOfCurrentPlayers` returns `{"response":{"player_count":N,"result":1}}`. The Steamworks page documents the
/// call but not these field names, so a reply in any other shape is an error, not a zero.
pub fn parse_players(v: &Value) -> Result<u64, String> {
    let r = v.get("response").ok_or("steam returned no data")?;
    if r.get("result").and_then(Value::as_i64).is_some_and(|s| s != 1) {
        return Err("steam has no player count for this app".into());
    }
    r.get("player_count").and_then(Value::as_u64).ok_or_else(|| "steam returned no data".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index() -> AppIndex {
        let e = |appid, name: &str| AppEntry { appid, name: name.into() };
        AppIndex::new(vec![
            e(1145360, "Hades"),
            e(1145350, "Hades II"),
            e(2200000, "Hades Star"),
            e(413150, "Stardew Valley"),
            e(1245620, "ELDEN RING"),
            e(10, "Counter-Strike"),
            e(1817070, "Marvel’s Spider-Man Remastered"),
            e(3000, "Return of the Hades Cult"),
            e(77, "Nighthades"),
        ])
    }

    #[test]
    fn fold_drops_marks_and_punctuation() {
        assert_eq!(fold("Marvel’s Spider-Man™ Remastered"), "marvel s spider man remastered");
        assert_eq!(fold("  ELDEN   RING! "), "elden ring");
        assert_eq!(fold("™"), "");
    }

    #[test]
    fn search_ranks_exact_then_prefix_then_word_then_substring() {
        let ix = index();
        let names: Vec<_> = ix.search("hades", 10).iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, ["Hades", "Hades II", "Hades Star", "Return of the Hades Cult", "Nighthades"]);
    }

    #[test]
    fn search_ignores_case_punctuation_and_marks() {
        let ix = index();
        assert_eq!(ix.search("spider man", 5)[0].appid, 1817070);
        assert_eq!(ix.search("COUNTER STRIKE", 5)[0].appid, 10);
        assert_eq!(ix.search("elden", 5)[0].name, "ELDEN RING");
    }

    #[test]
    fn search_respects_limit_and_empty_queries() {
        let ix = index();
        assert_eq!(ix.search("hades", 2).len(), 2);
        assert!(ix.search("   ", 5).is_empty());
        assert!(ix.search("zzzz", 5).is_empty());
    }

    #[test]
    fn a_known_app_id_comes_first_once() {
        let ix = index();
        let hits = ix.search("413150", 5);
        assert_eq!(hits[0].name, "Stardew Valley");
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn names_resolve_by_id() {
        let ix = index();
        assert_eq!(ix.name_of(1145360), Some("Hades"));
        assert_eq!(ix.name_of(5), None);
    }

    #[test]
    fn list_page_reads_apps_and_the_next_cursor() {
        let v = json!({"response": {"apps": [{"appid": 10, "name": "Counter-Strike", "last_modified": 1, "price_change_number": 2}, {"appid": 20, "name": ""}, {"appid": 30}], "have_more_results": true, "last_appid": 30}});
        let p = parse_app_list_page(&v, 50_000).unwrap();
        assert_eq!(p.apps, vec![AppEntry { appid: 10, name: "Counter-Strike".into() }]);
        assert_eq!(p.next, Some(30));
    }

    #[test]
    fn a_short_page_without_a_flag_is_the_last_page() {
        let v = json!({"response": {"apps": [{"appid": 10, "name": "A"}]}});
        assert_eq!(parse_app_list_page(&v, 50_000).unwrap().next, None);
        assert!(parse_app_list_page(&json!({}), 50_000).is_err());
    }

    #[test]
    fn urls_carry_the_key_only_where_documented_and_encode_json() {
        assert!(app_list_url("AB CD", 7).contains("key=AB%20CD") && app_list_url("k", 7).contains("last_appid=7"));
        let r = reviews_url(413150);
        assert!(!r.contains("key=") && r.contains("input_json=%7B") && r.contains("413150"));
        assert!(!players_url(5).contains("key="));
    }

    #[test]
    fn reviews_keep_the_summary_drop_the_author_and_clip_long_text() {
        let long = "word ".repeat(400);
        let v = json!({"response": {"success": 1,
            "query_summary": {"num_reviews": 2, "review_score": 9, "review_score_desc": "Overwhelmingly Positive", "total_positive": 90, "total_negative": 10, "total_reviews": 100},
            "reviews": [
                {"recommendationid": "123", "author": {"steamid": "76561198000000000", "playtime_at_review": 600}, "review": "Great\n\n game", "voted_up": true, "votes_up": 12, "votes_funny": 1, "timestamp_created": 1700000000, "written_during_early_access": false, "received_for_free": true},
                {"recommendationid": "124", "author": {"steamid": "76561198000000001"}, "review": long, "voted_up": false},
                {"recommendationid": "125", "review": "  "}
            ]}});
        let out = parse_reviews(&v).unwrap();
        assert_eq!(out["summary"]["total"], 100);
        assert_eq!(out["summary"]["label"], "Overwhelmingly Positive");
        let r = out["reviews"].as_array().unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r[0]["text"], "Great game");
        assert_eq!(r[0]["minutesAtReview"], 600);
        assert_eq!(r[0]["free"], true);
        assert!(r[1]["text"].as_str().unwrap().chars().count() <= REVIEW_CHARS && r[1]["text"].as_str().unwrap().ends_with('…'));
        assert!(!out.to_string().contains("7656119"), "no author id may reach the UI");
    }

    #[test]
    fn reviews_without_a_score_summary_are_still_valid() {
        let v = json!({"response": {"success": 1, "query_summary": {"num_reviews": 0}, "reviews": []}});
        let out = parse_reviews(&v).unwrap();
        assert_eq!(out["summary"]["total"], 0);
        assert!(parse_reviews(&json!({"response": {"success": 2}})).is_err());
    }

    #[test]
    fn player_count_must_be_present() {
        assert_eq!(parse_players(&json!({"response": {"player_count": 1234, "result": 1}})).unwrap(), 1234);
        assert!(parse_players(&json!({"response": {"result": 42}})).is_err());
        assert!(parse_players(&json!({"response": {"result": 1}})).is_err());
        assert!(parse_players(&json!({})).is_err());
    }

    /* The UI test serves `tests/fixtures/reviews_413150.json`; this keeps it equal to what the parser really produces. */
    #[test]
    fn fixtures_match_the_parsers() {
        let fx = |n: &str| std::fs::read_to_string(format!("{}/../tests/fixtures/{n}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let raw: Value = serde_json::from_str(&fx("reviews_413150.raw.json")).unwrap();
        let expect: Value = serde_json::from_str(&fx("reviews_413150.json")).unwrap();
        assert_eq!(parse_reviews(&raw).unwrap(), expect);
        let players: Value = serde_json::from_str(&fx("players_413150.raw.json")).unwrap();
        assert_eq!(parse_players(&players).unwrap(), 15234);
        let list: Value = serde_json::from_str(&fx("app_list_page.json")).unwrap();
        let page = parse_app_list_page(&list, APP_LIST_PAGE).unwrap();
        assert_eq!(page.apps.len(), 11);
        assert_eq!(page.next, None);
        assert_eq!(AppIndex::new(page.apps).search("hades", 5)[0].appid, 1145360);
    }
}
