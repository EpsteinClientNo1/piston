//! EXPERIMENTAL, UNDOCUMENTED features. Everything in this folder uses Steam endpoints that no Steamworks page
//! documents, so each one is a feature the person has to switch on, off by default.
//!
//! Rules for adding a feature here:
//!   1. Add its id to `KNOWN` below and a matching entry in `src/data/experimental/index.js` (title, one-line risk
//!      note, the exact endpoints, consent text). The Settings page lists what that registry holds.
//!   2. Put the code in its own file in this folder and start every command with `gate.require(ID)?`, so the feature
//!      does nothing while its switch is off, even if the UI misbehaves.
//!   3. List the new endpoint names in `EXPERIMENTAL_ALLOWED` in `scripts/check-endpoints.mjs`. That check bans
//!      undocumented endpoints everywhere except this folder and `src/data/experimental/`.
//!
//! The UI owns the choice (localStorage) and tells Rust at start and on every change (`experimental_set`). Rust starts
//! with everything off.

use std::{collections::HashSet, sync::Mutex};

use tauri::State;

pub mod family;
pub mod store_plus;

/// Every feature id Rust knows. `experimental_set` refuses anything else.
pub const KNOWN: &[&str] = &[store_plus::ID, family::ID];

#[derive(Default)]
pub struct Gate {
    on: Mutex<HashSet<&'static str>>,
}

impl Gate {
    pub fn is_on(&self, id: &str) -> bool {
        self.on.lock().unwrap().contains(id)
    }
    /// Features call this first. The error text is shown to the person.
    pub fn require(&self, id: &str) -> Result<(), String> {
        if self.is_on(id) {
            Ok(())
        } else {
            Err("That experimental feature is switched off. Turn it on in Settings.".into())
        }
    }
    fn set(&self, id: &str, enabled: bool) -> Result<(), String> {
        let id = KNOWN.iter().copied().find(|k| *k == id).ok_or("unknown experimental feature")?;
        let mut on = self.on.lock().unwrap();
        if enabled {
            on.insert(id);
        } else {
            on.remove(id);
        }
        Ok(())
    }
}

/// The UI says whether a feature is switched on.
#[tauri::command]
pub fn experimental_set(gate: State<'_, Gate>, id: String, enabled: bool) -> Result<(), String> {
    gate.set(&id, enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_is_off_until_switched_on() {
        let g = Gate::default();
        for id in KNOWN {
            assert!(!g.is_on(id));
            assert!(g.require(id).is_err());
        }
    }

    #[test]
    fn a_switch_turns_one_feature_on_and_off() {
        let g = Gate::default();
        g.set(store_plus::ID, true).unwrap();
        assert!(g.require(store_plus::ID).is_ok());
        g.set(store_plus::ID, false).unwrap();
        assert!(g.require(store_plus::ID).is_err());
    }

    #[test]
    fn unknown_ids_are_refused() {
        let g = Gate::default();
        assert!(g.set("nope", true).is_err());
        assert!(g.set("", true).is_err());
        assert!(!g.is_on("nope"));
    }
}
