mod account;
mod bridge;
mod steam;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .manage(bridge::Bridge::new())
        .setup(|app| {
            bridge::start_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            steam::steam_app_details,
            steam::steam_featured,
            steam::steam_news,
            account::steam_session,
            account::steam_sign_in,
            account::steam_sign_out,
            account::steam_owned_games,
            bridge::steam_bridge_status,
            bridge::steam_bridge_rescan,
            bridge::steam_bridge_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}
