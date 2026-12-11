mod account;
mod achievements;
mod bridge;
mod experimental;
mod friends;
mod openid;
mod steam;
mod store;
mod store_core;
mod webapi;

/// Linux only. WebKitGTK 2.42+ can show a blank window, or exit with a Wayland protocol error, on the proprietary NVIDIA
/// driver; turning off its DMA-BUF renderer is the known workaround (tauri-apps/tauri#9394). Applied only when that
/// driver is loaded and the person has not set the variable themselves, so everyone else keeps the faster path.
#[cfg(target_os = "linux")]
fn webview_env(nvidia_driver_loaded: bool, already_set: bool) -> Option<(&'static str, &'static str)> {
    (nvidia_driver_loaded && !already_set).then_some(("WEBKIT_DISABLE_DMABUF_RENDERER", "1"))
}

#[cfg(target_os = "linux")]
fn linux_webview_workarounds() {
    let nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists();
    if let Some((k, v)) = webview_env(nvidia, std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some()) {
        /* before any thread or window exists, so nothing else can be reading the environment */
        std::env::set_var(k, v);
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    linux_webview_workarounds();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .manage(store::Catalogue::default())
        .manage(experimental::Gate::default())
        .manage(bridge::Bridge::new())
        .manage(friends::Friends::default())
        .setup(|app| {
            bridge::start_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            steam::steam_news,
            experimental::experimental_set,
            experimental::store_plus::plus_app_details,
            experimental::store_plus::plus_featured,
            store::store_search,
            store::store_names,
            store::store_reviews,
            store::store_players,
            account::steam_session,
            account::steam_sign_in,
            account::steam_cancel_sign_in,
            account::steam_save_api_key,
            account::steam_remove_api_key,
            account::steam_sign_out,
            account::steam_owned_games,
            account::steam_player_names,
            achievements::steam_achievements,
            friends::steam_friends,
            bridge::steam_bridge_status,
            bridge::steam_bridge_rescan,
            bridge::steam_bridge_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::webview_env;

    #[test]
    fn dmabuf_is_turned_off_only_on_the_nvidia_driver_and_only_if_unset() {
        assert_eq!(webview_env(true, false), Some(("WEBKIT_DISABLE_DMABUF_RENDERER", "1")));
        assert_eq!(webview_env(true, true), None, "the person's own setting wins");
        assert_eq!(webview_env(false, false), None, "Mesa and others keep the default");
    }
}
