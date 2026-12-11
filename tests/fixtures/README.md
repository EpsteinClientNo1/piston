# Fixtures

Hand-written from the field lists on the Steamworks Web API pages, **not recorded from Steam**: the sandbox these were written in cannot reach `api.steampowered.com`. They exist so the parsing code and the UI can be tested offline. Replace them with recorded payloads from a machine that can reach Steam when the live checks in the README ("Store data") are done.

- `app_list_page.json`: one page of `IStoreService/GetAppList/v1` (response shape from practice; the Steamworks page prints no schema).
- `reviews_413150.raw.json`: `IUserReviewsService/GetAppReviews/v1` (fields from the Steamworks page); `reviews_413150.json` is what `parse_reviews` must turn it into, checked by a Rust test and served to the UI test.
- `players_413150.raw.json`: `ISteamUserStats/GetNumberOfCurrentPlayers/v1` (field names from practice; the Steamworks page lists none).
- `news.json`: hand-written items in the shape `ISteamNews/GetNewsForApp/v2` returns.
