# Univerter for macOS (prototype)

The website's UI and engines in a native macOS window (Tauri 2). Plan, decisions and results:
[docs/desktop-plan.md](../../docs/desktop-plan.md).

## Requirements

- Xcode (or the Command Line Tools) and Node as for the website (`npm ci` at the repo root).
- Rust from rustup, at the version in `rust-toolchain.toml` (picked automatically), plus the Tauri CLI and cargo-deny
  at pinned versions, installed with their own lockfiles:

  ```sh
  cargo install tauri-cli --version 2.12.6 --locked
  cargo install cargo-deny --version 0.22.0 --locked
  ```

## Build and run

Build outside `~/Desktop`: with iCloud "Desktop & Documents", the file provider tags new folders there with Finder
attributes, and codesign refuses to sign an app that carries them. The scripts use
`~/Library/Caches/univerter-desktop/target` unless `CARGO_TARGET_DIR` is set.

```sh
export CARGO_TARGET_DIR=~/Library/Caches/univerter-desktop/target
cd apps/desktop/src-tauri
cargo tauri build --debug --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
open "$CARGO_TARGET_DIR/debug/bundle/macos/Univerter.app"
```

The bundled `.app` is what macOS knows for Dock drops and "Open With" (its Info.plist declares the file types).

## Release

`node scripts/desktop-release.mjs` builds the universal app (Apple Silicon + Intel), the `.dmg` and the signed update
archive, and writes the release files with `latest.json` to `$CARGO_TARGET_DIR/desktop-release/<version>/`. It doesn't
publish anything. The `.dmg` is also saved as `Univerter.dmg` (a version-free name), so the website's download link
`/releases/latest/download/Univerter.dmg` always gets the newest published version. `scripts/check-dmg.mjs` fails the
build if the `.dmg` window lost its background or icon layout (Tauri skips that styling on CI unless
`TAURI_BUNDLER_DMG_IGNORE_CI=true`, which both workflows set).

After the **first** release is published, set `DESKTOP_AVAILABLE = true` in `apps/web/src/lib/site.ts` and deploy: the
website's /download/ button stops saying "Coming soon". (The site never asks GitHub, so it can't know by itself.)

**Icons and the .dmg window:** `node scripts/desktop-art.mjs` (on a Mac) redraws `src-tauri/icons/*` and
`src-tauri/dmg/background.tiff` from the shared design in `scripts/lib/app-icon.mjs`; `node apps/web/scripts/make-icons.mjs`
redraws the website's favicon and PWA icons from the same design. The .dmg window size and icon positions are in
`tauri.conf.json` (`bundle.macOS.dmg`).

Release builds on GitHub: bump `version` in `tauri.conf.json` (and `Cargo.toml`), update `release-notes.md`, commit,
then push a tag `desktop-v<version>`. `.github/workflows/desktop-release.yml` runs the checks, builds and signs, runs the
parity self-test, and creates a **draft** release. Nothing is public until the draft is published on GitHub.
`.github/workflows/desktop-check.yml` runs the checks, the universal build and the public self-test on every push to
`desktop`.

### Update signing key

Updates are accepted only if they're signed with the update key. Its public half is in `tauri.conf.json`
(`plugins.updater.pubkey`). The private half must never enter the repository; `.gitignore` excludes `*.key`, and the
local pre-push hook refuses pushes that contain it.

- **Private key:** `~/.tauri/univerter-updater.key` on the owner's Mac (folder and file readable only by the owner;
  not in an iCloud-synced folder).
- **Its password:** the login Keychain, item "Univerter updater signing key" (account `univerter-updater`).
  `security find-generic-password -s "Univerter updater signing key" -w` prints it.
- **Backups (owner):** keep the key file *and* its password in a password manager (as a secure note with the file
  attached), plus one offline copy (an encrypted USB drive, for example). If both are lost, installed apps can't be
  updated any more and every user has to download the app again by hand.
- **Release workflow:** the owner adds two secrets to the `desktop-release` environment (Settings → Environments →
  desktop-release): `TAURI_SIGNING_PRIVATE_KEY` (the contents of the key file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
  For example:

  ```sh
  gh secret set TAURI_SIGNING_PRIVATE_KEY --env desktop-release < ~/.tauri/univerter-updater.key
  security find-generic-password -s "Univerter updater signing key" -w | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env desktop-release
  ```

  The environment only accepts runs for `desktop-v*` tags and needs the owner (`monroedb`) to approve each run, so the
  key is never available to any other workflow, branch or pull request.

### Manual checks before publishing a release

Things the self-tests can't do for a person:

1. Download the `.dmg` from the draft and open it. Drag Univerter to Applications and open it, then use "Open Anyway"
   in System Settings → Privacy & Security.
2. The first-launch question appears. "Check Automatically" ticks *Univerter → Check for Updates Automatically*; "Don't
   Check" leaves it unticked. Either answer can be changed in the menu.
3. Drag files from Finder onto the window: the overlay says "Drop to add N files", the files join the queue, and "Save
   next to originals" writes results beside them.
4. Drop files on the Dock icon, use "Open With → Univerter" in Finder, and File → Open… (⌘O).
5. *Univerter → Check for Updates…* says "up to date" (or offers the update) without freezing the window.

`npm run build:desktop` (repo root) builds the UI into `apps/web/build-desktop/`, which is built into the app.

## Checks

```sh
node scripts/check-crates.mjs                     # 14-day rule for crates (--fix pins back)
(cd apps/desktop/src-tauri && cargo deny --config ../../../deny.toml check)   # licences, advisories, sources
npm run build:desktop && (cd apps/desktop/src-tauri && cargo test)   # the app embeds the desktop UI build
node scripts/desktop-selftest.mjs                 # app vs website, file by file (public fixtures)
node scripts/desktop-selftest.mjs --release       # the same with the universal release build (--intel: under Rosetta)
node scripts/desktop-update-test.mjs              # updater end to end against a local server
node scripts/desktop-selftest.mjs --manifest apps/desktop/selftest/lectures.private.json   # private files, local only
```

The self-test builds the app with `--features selftest` (never in release builds). It drives the real UI with the
scenarios in a manifest, saves results through the native "Save to folder…" or "Save next to originals", runs the same
scenarios on the website in Playwright, and compares every output by SHA-256. Scenarios with `"via": "open"` hand
their files to the app through macOS (`open -a Univerter.app …`, the same Apple Event as a Dock drop or Open With).

## Layout

- `src/main.rs`: window, app menu (About, Check for Updates, Buy Me a Coffee…, File → Open… ⌘O, Help links), files
  handed over by macOS, navigation lock (outside links open in the browser), downloads, background throttling off.
- `src/about.rs`: the About panel with clickable credits (website, source, Buy Me a Coffee). The coffee link is
  `DONATE_URL` from the website's `site.ts`, read at build time by `build.rs`.
- `src/headers.rs`: applies the website's `apps/web/static/_headers` to every response (worker scripts get their
  strict CSP, as on the website).
- `src/opened.rs`: files and folders from the Dock icon, "Open With", ⌘O and drops on the window, waiting until the
  page takes them, and the original's folder for "Save next to originals".
- `src/updates.rs`: the first-launch question, daily checks, "Check for Updates…", install and restart.
- `release-notes.md`: the text of the next GitHub Release (install steps for an app that isn't notarized).
- `src/files.rs`: native folder and save panels and file writing behind the page's `showDirectoryPicker` /
  `showSaveFilePicker` stand-ins (`src/desktop.js`).
- `src/selftest.rs`, `src/selftest.js`: the parity harness. `src/spike.js`: the phase 0 WKWebView check
  (`UNIVERTER_SPIKE=1`, selftest builds only).
- `capabilities/default.json`: core events only; the app's own commands are the only other thing the page can call.
