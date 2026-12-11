mod account;
mod achievements;
mod bridge;
mod friends;
mod openid;
mod steam;
mod store;
mod store_core;
mod updater;
mod webapi;

pub fn run() {
    let context = tauri::generate_context!();
    /* Updates stay off, and the updater plugin is never started, unless this build's config carries a public key and an
     * endpoint. The plugin refuses to start with a bad section, so an unset build must not register it at all. */
    let updates_configured = updater::is_configured(context.config());
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    if updates_configured {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(updater::Updates::new(updates_configured))
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .manage(store::Catalogue::default())
        .manage(bridge::Bridge::new())
        .manage(friends::Friends::default())
        .setup(|app| {
            bridge::start_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            steam::steam_news,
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
            updater::update_status,
            updater::update_check,
            updater::update_install,
        ])
        .run(context)
        .expect("error while running Piston");
}
