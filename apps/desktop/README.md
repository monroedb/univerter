# Univerter for macOS

The website's UI and converter engines in a native macOS window, built with Tauri 2. How it works (architecture,
security, updates, signing, testing): [docs/desktop.md](../../docs/desktop.md).

Download: [univerter.app/download](https://univerter.app/download/) · macOS 14 or newer, Apple Silicon and Intel.

## Requirements

- macOS with Xcode or the Command Line Tools.
- Node and npm as for the website (`npm ci` at the repository root).
- Rust from [rustup](https://rustup.rs). The version in `rust-toolchain.toml` is picked automatically.
- The Tauri CLI, cargo-deny and cargo-about at pinned versions, installed with their own lockfiles:

  ```sh
  cargo install tauri-cli --version 2.12.6 --locked
  cargo install cargo-deny --version 0.22.0 --locked
  cargo install cargo-about --version 0.9.3 --locked --features cli
  ```

## Build and run

```sh
npm run build:desktop                     # repository root: the app's UI → apps/web/build-desktop/
cd apps/desktop/src-tauri
cargo tauri build --debug --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
open "$CARGO_TARGET_DIR/debug/bundle/macos/Univerter.app"
```

The repository's scripts put Rust build output in `~/Library/Caches/univerter-desktop/target` unless
`CARGO_TARGET_DIR` is set. Run the bundled `.app` (not the bare binary) to try Dock drops and "Open With": macOS
learns the file types from its `Info.plist`.

## Checks

```sh
node scripts/check-crates.mjs                     # crates at least 14 days old (--fix pins back)
(cd apps/desktop/src-tauri && cargo deny --config ../../../deny.toml check)   # licences, advisories, sources
npm run build:desktop && (cd apps/desktop/src-tauri && cargo test --locked)   # the app embeds the UI build
node scripts/desktop-selftest.mjs                 # the app vs the website, file by file (public fixtures)
node scripts/desktop-selftest.mjs --release       # the same with the universal release build (--intel: under Rosetta)
node scripts/desktop-update-test.mjs              # the updater end to end against a local server
```

The self-test builds the app with `--features selftest` (never in release builds), drives the real UI with the
scenarios in `apps/desktop/selftest/public.json`, runs the same scenarios on the website in Playwright and compares
every output by SHA-256. To run it on your own files, write a manifest named `*.private.json` (git-ignored) pointing at
files in `fixtures/*/local/` and pass it with `--manifest`.

## Release

1. Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and update `release-notes.md` (the text of
   the GitHub Release and the update prompt).
2. Commit, then push a tag `desktop-v<version>` on that commit.
3. `.github/workflows/desktop-release.yml` checks that the tag matches the version, runs the supply-chain checks and
   tests, builds the universal app, signs the update archive, runs the parity self-test and creates a **draft** release.
   It runs in the `desktop-release` environment, which only `desktop-v*` tags can use and which needs a maintainer to
   approve each run.
4. Check the draft's files: `Univerter_<version>_universal.dmg`, `Univerter.dmg` (the same image under a version-free
   name, for `/releases/latest/download/Univerter.dmg`), `Univerter_<version>_universal.app.tar.gz` and its `.sig`,
   `latest.json`, `SHA256SUMS.txt`. Do the manual checks below, then publish the draft.
5. After the first release, `DESKTOP_AVAILABLE` in `apps/web/src/lib/site.ts` is `true`, so the website's /download/
   button points at the latest release. (The website never asks GitHub, so this is set by hand once.)

`node scripts/desktop-release.mjs` builds the same release files locally into
`$CARGO_TARGET_DIR/desktop-release/<version>/` without publishing anything. It checks the `.dmg` with
`scripts/check-dmg.mjs`, which fails if the install window lost its background or icon layout.

### Manual checks before publishing

1. Download the `.dmg` from the draft, open it, drag Univerter to Applications and open it. macOS says it can't verify
   the app: choose Done, then System Settings → Privacy & Security → Open Anyway.
2. The first-launch question appears. "Check Automatically" ticks *Univerter → Check for Updates Automatically*; "Don't
   Check" leaves it unticked.
3. Univerter → Settings… (⌘,), also after ⌘M: the window comes back with Settings open; the update switch matches the
   menu; Appearance switches the page and the title bar.
4. Drag files from Finder onto the window: the overlay says "Drop to add N files", the files join the queue, and "Save
   next to originals" writes results beside them.
5. Drop files on the Dock icon, use Open With → Univerter in Finder, and File → Open… (⌘O).
6. Univerter → Check for Updates… says "up to date" (or offers the update) without freezing the window.

### Update signing key

Updates are accepted only if they're signed with the update key. Its public half is in `tauri.conf.json`
(`plugins.updater.pubkey`); the private half never enters the repository (`.gitignore` excludes `*.key`).

- Generate a key once with `cargo tauri signer generate`, protected by a password. Keep the key file and its password
  in a password manager and in an offline backup: without them, installed apps can't be updated any more.
- The release workflow reads two secrets from the `desktop-release` environment: `TAURI_SIGNING_PRIVATE_KEY` (the key
  file's contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. For example, with the password in the macOS Keychain:

  ```sh
  gh secret set TAURI_SIGNING_PRIVATE_KEY --env desktop-release < ~/.tauri/univerter-updater.key
  security find-generic-password -s "Univerter updater signing key" -w | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env desktop-release
  ```

- `node scripts/desktop-release.mjs` uses `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`) when set, otherwise
  `~/.tauri/univerter-updater.key` with its password from the Keychain item "Univerter updater signing key".

### Icons and the .dmg window

`node scripts/desktop-art.mjs` (on a Mac) redraws `src-tauri/icons/*` and `src-tauri/dmg/background.tiff` from the
shared design in `scripts/lib/app-icon.mjs`; `node apps/web/scripts/make-icons.mjs` redraws the website's favicon, PWA
icons and logo from the same design. The `.dmg` window size and icon positions are in `tauri.conf.json`
(`bundle.macOS.dmg`).

## Layout

- `src/main.rs`: the main window, the app menu, files handed over by macOS, the navigation lock (outside links open in
  the browser), downloads.
- `src/settings.rs`: opening Settings (⌘,) in the main window and its commands; the panel is
  `apps/web/src/lib/settings-panel/`.
- `src/about.rs`: the About panel with clickable links. The coffee link is `DONATE_URL` from the website's `site.ts`,
  read at build time by `build.rs`.
- `src/headers.rs`: applies the website's `apps/web/static/_headers` to every response.
- `src/files.rs`: native folder and save panels and file writing behind the page's `showDirectoryPicker` /
  `showSaveFilePicker` stand-ins (`src/desktop.js`).
- `src/opened.rs`: files and folders from the Dock icon, Open With, ⌘O and window drops, kept until the page takes
  them, and the original's folder for "Save next to originals".
- `src/updates.rs`: the first-launch question, daily checks, Check for Updates…, install and restart.
- `src/selftest.rs`, `src/selftest.js`: the parity harness; `src/spike.js`: the WKWebView capability report (test
  builds only).
- `capabilities/default.json`: Tauri's core permissions only; the pages can call nothing else but the app's own
  commands.
- `release-notes.md`: the text of the next GitHub Release.
