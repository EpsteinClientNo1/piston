mod account;
mod achievements;
mod artcache;
mod bridge;
mod friends;
mod openid;
mod saved_library;
mod settings;
mod steam;
mod store;
mod store_core;
mod webapi;

use tauri::Manager;

pub fn run() {
    let settings = settings::Settings::new();
    let art = artcache::ArtCache::new(settings.clone());
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(steam::SteamClient::new())
        .manage(account::Account::default())
        .manage(store::Catalogue::default())
        .manage(settings.clone())
        .manage(art)
        .manage(bridge::Bridge::new(settings.clone()))
        .manage(friends::Friends::default())
        /* game art is asked for as piston-art://localhost/<cdn>/<appid>/<file> and answered from the art cache (artcache.rs) */
        .register_asynchronous_uri_scheme_protocol("piston-art", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let cache = app.state::<std::sync::Arc<artcache::ArtCache>>().inner().clone();
                responder.respond(artcache::respond(&cache, request.uri().path()).await);
            });
        })
        .setup(move |app| {
            settings::init_from(app.handle(), &settings);
            artcache::init_from(app.handle());
            bridge::start_watcher(app.handle().clone(), settings.clone());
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
            account::steam_saved_library,
            account::steam_forget_saved_library,
            account::steam_player_names,
            achievements::steam_achievements,
            friends::steam_friends,
            bridge::steam_bridge_status,
            bridge::steam_bridge_rescan,
            bridge::steam_bridge_open,
            settings::settings_get,
            settings::settings_set_steam_path,
            settings::settings_set_polling,
            settings::settings_set_art_cache,
            settings::art_cache_clear,
            settings::art_cache_reset_memory,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Piston");
}
