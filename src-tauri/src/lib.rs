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

pub fn run() {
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
