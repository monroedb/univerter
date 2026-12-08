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

```sh
cd apps/desktop/src-tauri
cargo tauri build --debug --bundles app   # runs `npm run build:desktop`, then builds Univerter.app
open target/debug/bundle/macos/Univerter.app
```

The bundled `.app` is what macOS knows for Dock drops and "Open With" (its Info.plist declares the file types).

`npm run build:desktop` (repo root) builds the UI into `apps/web/build-desktop/`, which is built into the app.

## Checks

```sh
node scripts/check-crates.mjs                     # 14-day rule for crates (--fix pins back)
(cd apps/desktop/src-tauri && cargo deny --config ../../../deny.toml check)   # licences, advisories, sources
(cd apps/desktop/src-tauri && cargo test)
node scripts/desktop-selftest.mjs                 # app vs website, file by file (public fixtures)
node scripts/desktop-selftest.mjs --manifest apps/desktop/selftest/lectures.private.json   # private files, local only
```

The self-test builds the app with `--features selftest` (never in release builds). It drives the real UI with the
scenarios in a manifest, saves results through the native "Save to folder…" or "Save next to originals", runs the same
scenarios on the website in Playwright, and compares every output by SHA-256. Scenarios with `"via": "open"` hand
their files to the app through macOS (`open -a Univerter.app …`, the same Apple Event as a Dock drop or Open With).

## Layout

- `src/main.rs`: window, app menu (File → Open… ⌘O, Help links), files handed over by macOS, navigation lock (outside
  links open in the browser), downloads, background throttling off.
- `src/headers.rs`: applies the website's `apps/web/static/_headers` to every response (worker scripts get their
  strict CSP, as on the website).
- `src/opened.rs`: files and folders from the Dock icon, "Open With" and ⌘O, waiting until the page takes them, and the
  original's folder for "Save next to originals".
- `src/files.rs`: native folder and save panels and file writing behind the page's `showDirectoryPicker` /
  `showSaveFilePicker` stand-ins (`src/desktop.js`).
- `src/selftest.rs`, `src/selftest.js`: the parity harness. `src/spike.js`: the phase 0 WKWebView check
  (`UNIVERTER_SPIKE=1`, selftest builds only).
- `capabilities/default.json`: core events only; the app's own commands are the only other thing the page can call.
