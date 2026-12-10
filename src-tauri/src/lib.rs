mod steam;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .invoke_handler(tauri::generate_handler![
            steam::steam_app_details,
            steam::steam_featured,
            steam::steam_news,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}
