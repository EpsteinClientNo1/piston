//! In-app updates, inert until a build carries an updater public key.
//!
//! The updater is Tauri's own plugin. It checks a `latest.json` next to the GitHub release, downloads the installer and
//! refuses it unless its minisign signature matches the public key built into the app. That key pair is free and has
//! nothing to do with Windows code signing (Authenticode), which Piston does not do: the installer stays unsigned and
//! Windows SmartScreen will warn about it. The update signature protects the update channel, not the first download.
//!
//! "Inert" means: a build without `plugins.updater.pubkey` and `endpoints` in its config never starts the plugin, makes
//! no network request, and the commands below answer `configured: false`. The release workflow adds that config only when
//! the repository has the updater key set up (see docs/releasing.md).

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::webapi::ApiError;

/// Key of the plugin's section in tauri.conf.json.
pub const PLUGIN_KEY: &str = "updater";

/// True when the config section has what the plugin needs: a non-empty public key and at least one endpoint.
pub fn section_is_configured(section: Option<&serde_json::Value>) -> bool {
    let Some(s) = section else { return false };
    let key = s.get("pubkey").and_then(|v| v.as_str()).is_some_and(|k| !k.trim().is_empty());
    let endpoints = s.get("endpoints").and_then(|v| v.as_array()).is_some_and(|e| e.iter().any(|u| u.as_str().is_some_and(|u| !u.trim().is_empty())));
    key && endpoints
}

pub fn is_configured(config: &tauri::Config) -> bool {
    section_is_configured(config.plugins.0.get(PLUGIN_KEY))
}

pub struct Updates {
    configured: bool,
    /// The update found by the last check, kept so "Install" installs exactly what the person was told about.
    pending: Mutex<Option<Update>>,
}

impl Updates {
    pub fn new(configured: bool) -> Self {
        Self { configured, pending: Mutex::new(None) }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    configured: bool,
    current: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum UpdateCheck {
    Unconfigured,
    UpToDate,
    Available { version: String, notes: Option<String>, date: Option<String> },
}

#[tauri::command]
pub fn update_status(app: AppHandle, updates: State<'_, Updates>) -> UpdateStatus {
    UpdateStatus { configured: updates.configured, current: app.package_info().version.to_string() }
}

fn failed(what: &str, e: impl std::fmt::Display) -> ApiError {
    let detail: String = e.to_string().chars().take(160).collect();
    ApiError::new("update", format!("{what} {detail}"))
}

#[tauri::command]
pub async fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<UpdateCheck, ApiError> {
    if !updates.configured {
        return Ok(UpdateCheck::Unconfigured);
    }
    let updater = app.updater().map_err(|e| failed("Updates are set up wrongly in this build:", e))?;
    let found = updater.check().await.map_err(|e| failed("Couldn’t check for updates:", e))?;
    let result = match &found {
        None => UpdateCheck::UpToDate,
        Some(u) => UpdateCheck::Available {
            version: u.version.clone(),
            notes: u.body.clone().filter(|b| !b.trim().is_empty()),
            date: u.date.map(|d| d.to_string()),
        },
    };
    *updates.pending.lock().unwrap() = found;
    Ok(result)
}

/// Downloads the update found by the last check, verifies its signature, installs it and restarts the app. On Windows
/// the installer closes the app itself.
#[tauri::command]
pub async fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<(), ApiError> {
    let update = updates.pending.lock().unwrap().take().ok_or_else(|| ApiError::new("update", "Check for updates first."))?;
    update
        .download_and_install(|_chunk, _total| {}, || {})
        .await
        .map_err(|e| failed("The update could not be installed:", e))?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_build_without_updater_config_is_inert() {
        assert!(!section_is_configured(None));
        assert!(!section_is_configured(Some(&json!({}))));
    }

    #[test]
    fn it_needs_both_a_key_and_an_endpoint() {
        let url = "https://example.invalid/latest.json";
        assert!(!section_is_configured(Some(&json!({ "pubkey": "", "endpoints": [url] }))));
        assert!(!section_is_configured(Some(&json!({ "pubkey": "  ", "endpoints": [url] }))));
        assert!(!section_is_configured(Some(&json!({ "pubkey": "abc" }))));
        assert!(!section_is_configured(Some(&json!({ "pubkey": "abc", "endpoints": [] }))));
        assert!(!section_is_configured(Some(&json!({ "pubkey": "abc", "endpoints": [""] }))));
        assert!(section_is_configured(Some(&json!({ "pubkey": "abc", "endpoints": [url] }))));
    }

    #[test]
    fn the_shipped_config_leaves_the_updater_off() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(!section_is_configured(conf.get("plugins").and_then(|p| p.get(PLUGIN_KEY))));
    }

    #[test]
    fn an_unconfigured_check_serialises_for_the_ui() {
        assert_eq!(serde_json::to_value(UpdateCheck::Unconfigured).unwrap(), json!({ "state": "unconfigured" }));
        let a = UpdateCheck::Available { version: "0.2.0".into(), notes: None, date: None };
        assert_eq!(serde_json::to_value(a).unwrap()["state"], "available");
    }
}
