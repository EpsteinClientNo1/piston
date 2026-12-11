# Releasing Piston

Piston releases are **unsigned Windows installers** on a GitHub release. There is no code signing certificate, on purpose: it costs money and nobody needs it yet. The in-app updater is built but switched off until the repository has an update key. Both are described below, with what is untested.

## Cut a release

1. Pick the version. Set it in all three places and keep them equal: `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` (then run `cargo check --manifest-path src-tauri/Cargo.toml` so `Cargo.lock` follows). `node scripts/check-release-version.mjs` tells you if they disagree.
2. Merge that to `main` and wait for CI to be green. The release workflow does not run the checks again.
3. Tag the commit and push the tag: `git tag v0.1.0 && git push origin v0.1.0`. A tag with a dash, such as `v0.1.0-alpha.1`, is marked as a pre-release.
4. The **Release** workflow (`.github/workflows/release.yml`) checks the tag against the app version, builds the installer on a Windows runner and attaches `Piston_<version>_x64-setup.exe` to a **draft** release.
5. Open the draft, read it, and publish it.

To try the build without releasing, run the workflow by hand from the Actions tab. It builds the same installer and keeps it as a workflow artifact for 14 days. It creates no release.

## What people see

The installer is not signed, so Windows SmartScreen shows "Windows protected your PC" on first run. The release notes tell people to choose **More info**, then **Run anyway**. Some browsers and antivirus tools may also flag a new unsigned download. That is the cost of not signing. If it ever starts to matter, signing can be added to this workflow later without changing anything else here.

## In-app updates (off until you set up a key)

Piston has a **Check for updates** item in the account menu. In a build without an update key it reads **Updates are off in this build**, the updater is never started, and nothing is fetched. Nothing checks by itself even when updates are on: a check happens only when the person chooses it.

The update key is a free signature key pair made by Tauri. It is **not** a code signing certificate and does not stop SmartScreen warnings. It makes the app refuse any update that was not signed by you, so a hijacked download location cannot push code to existing installs.

To switch updates on:

1. On your own machine, generate the pair: `npx tauri signer generate -w ~/.tauri/piston.key`. Choose a password or leave it empty.
2. In the repository's **Settings > Secrets and variables > Actions**, add:
   - variable `TAURI_UPDATER_PUBKEY`: the contents of `piston.key.pub` (a public key, safe to show);
   - secret `TAURI_SIGNING_PRIVATE_KEY`: the contents of `piston.key`;
   - secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password, only if you set one.
3. Cut the next release as usual. With both halves present the workflow builds with updates on, signs the installer, and uploads `latest.json` next to it.

Rules that follow from how it works:

- **Never commit the private key**, and keep a copy in a password manager. If it is lost, nobody can be updated again; people would have to reinstall by hand. `.gitignore` blocks `*.key` as a backstop only.
- Updates are read from `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. GitHub's "latest" ignores drafts and pre-releases, so an update reaches people only once its release is published and is not a pre-release.
- A version installed before the key existed has no updater. People need to install the first update-enabled version by hand; after that it updates itself.
- Only one half set (variable without secret, or the reverse) is reported as a warning and the build goes ahead without updates.

## Not verified

None of this has run on GitHub or on a real Windows machine yet; the sandbox that built it has neither.

- The release workflow itself, including the tauri-action upload, the draft release and the NSIS bundle step. The first tag, or a manual run, is the test.
- A real update from one installed version to the next, with a real key pair. The Rust side starts with an updater config (checked on Linux with a throwaway key), but the download, signature check and install were not exercised.
- The installer on Windows: SmartScreen wording, install location, and whether the app restarts after an update.
- Windows on ARM, macOS and Linux installers (milestones 10 and 11) are not built here.
