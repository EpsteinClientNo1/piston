//! The saved library: the last owned-games list Steam answered with, kept on this device so the library still shows,
//! with its playtime as of that moment, when Steam cannot be reached.
//!
//! One file per SteamID in the app's cache folder. It holds only what `GetOwnedGames` already returned to this person
//! (names, app ids, playtime), never the Web API key. It is deleted on sign-out and when the key is removed, because
//! those say the person no longer wants that account's data here, and the settings page can delete it too.

use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::webapi::valid_steamid;

const PREFIX: &str = "owned_";

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// Unix seconds when Steam gave this list
    pub saved_at: u64,
    pub games: Vec<Value>,
}

fn file(dir: &Path, steamid: &str) -> Option<PathBuf> {
    valid_steamid(steamid).then(|| dir.join(format!("{PREFIX}{steamid}.json")))
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

pub fn save(dir: &Path, steamid: &str, games: &[Value], at: u64) -> bool {
    let Some(f) = file(dir, steamid) else { return false };
    let Ok(bytes) = serde_json::to_vec(&Saved { saved_at: at, games: games.to_vec() }) else { return false };
    let tmp = f.with_extension("part");
    std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, &f).is_ok()
}

pub fn load(dir: &Path, steamid: &str) -> Option<Saved> {
    let saved: Saved = serde_json::from_slice(&std::fs::read(file(dir, steamid)?).ok()?).ok()?;
    /* a list with nothing usable in it is no better than none */
    (saved.saved_at > 0).then_some(saved)
}

/// Delete the saved list of every account. Returns how many files went.
pub fn clear(dir: &Path) -> usize {
    let Ok(rd) = std::fs::read_dir(dir) else { return 0 };
    rd.flatten()
        .filter(|e| {
            let n = e.file_name();
            let n = n.to_string_lossy();
            n.starts_with(PREFIX) && (n.ends_with(".json") || n.ends_with(".part"))
        })
        .filter(|e| std::fs::remove_file(e.path()).is_ok())
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    const ME: &str = "76561198000000000";

    #[test]
    fn a_list_round_trips() {
        let d = tempdir().unwrap();
        let games = vec![json!({"appid": 413150, "name": "Stardew Valley", "playtime_forever": 5400})];
        assert!(save(d.path(), ME, &games, 1_796_000_000));
        let s = load(d.path(), ME).unwrap();
        assert_eq!((s.saved_at, s.games), (1_796_000_000, games));
        assert!(!d.path().join(format!("owned_{ME}.part")).exists());
    }

    #[test]
    fn accounts_do_not_see_each_others_lists() {
        let d = tempdir().unwrap();
        assert!(save(d.path(), ME, &[json!({"appid": 1})], 5));
        assert!(load(d.path(), "76561198000000001").is_none());
    }

    #[test]
    fn only_a_real_steamid_makes_a_file_name() {
        let d = tempdir().unwrap();
        for bad in ["", "../../x", "76561198000000000/../y", "1234"] {
            assert!(!save(d.path(), bad, &[], 5), "{bad}");
            assert!(load(d.path(), bad).is_none());
        }
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_damaged_file_is_no_list() {
        let d = tempdir().unwrap();
        std::fs::write(d.path().join(format!("owned_{ME}.json")), "{\"savedAt\":").unwrap();
        assert!(load(d.path(), ME).is_none());
        std::fs::write(d.path().join(format!("owned_{ME}.json")), r#"{"savedAt":0,"games":[]}"#).unwrap();
        assert!(load(d.path(), ME).is_none());
    }

    #[test]
    fn clearing_removes_every_saved_list_and_nothing_else() {
        let d = tempdir().unwrap();
        save(d.path(), ME, &[], 5);
        save(d.path(), "76561198000000001", &[], 5);
        std::fs::write(d.path().join("news_1_9.json"), "[]").unwrap();
        assert_eq!(clear(d.path()), 2);
        assert!(d.path().join("news_1_9.json").exists());
        assert!(load(d.path(), ME).is_none());
        assert_eq!(clear(&d.path().join("missing")), 0);
    }
}
