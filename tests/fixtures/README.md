# Fixtures

Hand-written from the field lists on the Steamworks Web API pages, **not recorded from Steam**: the sandbox these were written in cannot reach `api.steampowered.com`. They exist so the parsing code and the UI can be tested offline. Replace them with recorded payloads from a machine that can reach Steam when the live checks in the README ("Store data") are done.

- `app_list_page.json`: one page of `IStoreService/GetAppList/v1` (response shape from practice; the Steamworks page prints no schema).
- `reviews_413150.raw.json`: `IUserReviewsService/GetAppReviews/v1` (fields from the Steamworks page); `reviews_413150.json` is what `parse_reviews` must turn it into, checked by a Rust test and served to the UI test.
- `players_413150.raw.json`: `ISteamUserStats/GetNumberOfCurrentPlayers/v1` (field names from practice; the Steamworks page lists none).
- `news.json`: hand-written items in the shape `ISteamNews/GetNewsForApp/v2` returns, including Russian ones so the language filter in `src/lib/news.js` is exercised.
- `webapi_owned.json`: `IPlayerService/GetOwnedGames/v1` (field names from practice; the Steamworks page lists none). Includes `playtime_2weeks` and the per-platform playtimes, which Steam leaves out when zero.
- `ach_player.json`, `ach_player_nostats.json`, `ach_player_private.json`: `ISteamUserStats/GetPlayerAchievements/v1` for a normal game, a game without stats and a profile that is not public. The error texts are what the Valve developer wiki and community reports show, not recordings.
- `ach_schema.json`: `ISteamUserStats/GetSchemaForGame/v2`. `ach_global.json`: `ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2` (`percent` is a number in some responses and text in others; the parser takes both).
- `plus_appdetails_413150.json`, `plus_featured.json`: RECORDED from Steam's undocumented store endpoints (`/api/appdetails`, `/api/featuredcategories`) on 2026-12-11, then trimmed (long description HTML cut to a few hundred characters, rows cut to six items). They serve the plus-mode UI test and a Rust test of the plus parser.
- `friends_list.json`: `ISteamUser/GetFriendList/v1`. `friends_summaries.json`: `ISteamUser/GetPlayerSummaries/v2` for friends (an in-game friend, online, away, offline, busy, a friend with no name and a foreign avatar host). Field names and `personastate` values (0 offline, 1 online, 2 busy, 3 away, 4 snooze, 5 trade, 6 play) are from the Valve developer wiki, not recordings.
