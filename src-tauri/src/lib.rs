mod account;
mod openid;
mod steam;
mod webapi;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .invoke_handler(tauri::generate_handler![
            steam::steam_app_details,
            steam::steam_featured,
            steam::steam_news,
            account::steam_session,
            account::steam_sign_in,
            account::steam_cancel_sign_in,
            account::steam_save_api_key,
            account::steam_remove_api_key,
            account::steam_sign_out,
            account::steam_owned_games,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}
