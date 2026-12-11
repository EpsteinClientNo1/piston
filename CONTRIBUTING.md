# Contributing

Short version: keep changes small, keep `npm run check` green, never commit secrets.

## Set up

Follow the one-command setup in the [README](README.md#run-it) for your system, or `npm install` if you already have Node.js 20.19+, Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

## Before you open a pull request

- `npm run check` passes (lint, build, browser smoke test, clippy, Rust tests). CI runs the same on Linux, Windows and macOS.
- One concern per pull request, with a description of what changed and how you checked it.
- Do not reformat files you are not otherwise changing.

## Ground rules

- **No secrets in the repository.** That includes Steam Web API keys, session cookies, the Tauri updater private key and any signing certificate or password. They belong in the OS credential store, a password manager, or GitHub Actions secrets. `.gitignore` blocks common key file names as a backstop, not a plan.
- **No invented data.** The UI shows what Steam reports, or an honest empty state.
- **Real Steam stays in charge.** Play, install, purchase and community actions hand off to Steam (`steam://`) or the web. Piston does not patch Steam, replace its files or ask for a Steam password.
- Prefer documented Steam interfaces; anything that relies on an undocumented one is called out in the pull request.

## Licence

No licence has been chosen yet; see the README. By contributing you agree your work can be licensed under whatever the owner picks.
