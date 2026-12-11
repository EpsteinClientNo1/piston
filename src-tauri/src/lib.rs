mod account;
mod steam;
mod store;
mod store_core;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .manage(store::Catalogue::default())
        .invoke_handler(tauri::generate_handler![
            steam::steam_news,
            store::store_search,
            store::store_names,
            store::store_reviews,
            store::store_players,
            account::steam_session,
            account::steam_sign_in,
            account::steam_sign_out,
            account::steam_owned_games,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}
