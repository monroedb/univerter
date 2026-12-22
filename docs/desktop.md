# Univerter for macOS

Univerter for macOS is the website's UI and converter engines in a native window. It's built with
[Tauri 2](https://tauri.app) (Rust) around the system WebKit (WKWebView, the engine Safari uses), so the app and the
website share one codebase and the app's output matches the website's in Safari byte for byte. The app needs no
server, makes no network requests except an optional update check, and works offline from the first launch.

Building and releasing: [apps/desktop/README.md](../apps/desktop/README.md).

## Contents

1. [Architecture](#architecture)
2. [How the app loads](#how-the-app-loads)
3. [WebKit specifics](#webkit-specifics)
4. [Native features](#native-features)
5. [Security](#security)
6. [Updates](#updates)
7. [Signing and distribution](#signing-and-distribution)
8. [Supply chain](#supply-chain)
9. [Testing](#testing)
10. [Limitations and possible additions](#limitations-and-possible-additions)

## Architecture

```
apps/web/                     the website (SvelteKit); also builds the app's UI into apps/web/build-desktop/
apps/desktop/src-tauri/       the Rust app: Cargo.toml, Cargo.lock, tauri.conf.json, capabilities/, icons/, dmg/, src/
apps/desktop/selftest/        parity self-test manifests (public.json; your own *.private.json stay local)
scripts/desktop-*.mjs         self-test, update test, release build, artwork; check-crates.mjs, check-dmg.mjs
deny.toml                     cargo-deny policy (licences, advisories, sources)
rust-toolchain.toml           the pinned Rust release
```

- `apps/desktop/` has no `package.json`, so it isn't an npm workspace: the website's `npm ci`, lockfile and hosting
  build don't know about it. The Tauri CLI is a Rust tool (`cargo install tauri-cli --locked`).
- **The app's UI build:** `npm run build:desktop` (`UNIVERTER_TARGET=desktop`) builds the same SvelteKit app into
  `apps/web/build-desktop/`, which `tauri.conf.json` uses as `frontendDist`. A compile-time constant,
  `__UNIVERTER_DESKTOP__` (Vite `define`), turns a few branches on: no service worker, Tauri's IPC endpoints in the
  page CSP, the `SharedArrayBuffer` shim in the engine worker (below), the app-only UI in `apps/web/src/lib/desktop/`
  ("Save next to originals", files opened through macOS), the Updates section of Settings, and website-only links (the
  "Mac app" link) hidden. In the website build the constant is `false` and those branches are removed, so no desktop code ships
  on the website.
- **Engines are unchanged.** The app runs the same `packages/engines/*` in the same worker pool as the website.

## How the app loads

1. `cargo tauri build` runs the UI build, then embeds every file of `build-desktop/` into the app binary. There is no
   web server and no open port.
2. Tauri serves the embedded files to WKWebView through its custom scheme, so the window loads `tauri://localhost/`.
   WebKit treats that origin as a secure context.
3. **Response headers:** `src/headers.rs` applies the website's own `apps/web/static/_headers` to every response
   through Tauri's per-request hook, rule by rule, the way the website's host does: cross-origin isolation (COOP
   `same-origin`, COEP `require-corp`, CORP `same-origin`), `nosniff`, and the strict CSP for worker scripts under
   `/_app/` and `/engines/`. One header file serves both the website and the app. Cache-Control is left out, because
   the app's files only change with an app update.
4. **Page CSP:** the page keeps SvelteKit's hashed `<meta>` CSP, with Tauri's IPC endpoints (`ipc:`,
   `http://ipc.localhost`) added in the desktop build.
5. **Injected glue:** `src/desktop.js` runs in the main window before the page. It provides native stand-ins for
   `showDirectoryPicker` / `showSaveFilePicker`, receives files opened through macOS, and replays native drag events to
   the page's drop overlay.

## WebKit specifics

Checked in WKWebView (`src/spike.js`, a capability report that runs in self-test builds only):

| Capability | In the app | Notes |
|---|---|---|
| Secure context, origin `tauri://localhost` | ✅ | |
| `crossOriginIsolated` (page and workers loaded from app URLs) | ✅ | from the `_headers` rules |
| `.wasm` as `application/wasm` (streaming compile), `.mjs` as JavaScript | ✅ | |
| Module workers, nested workers (pdf.js) | ✅ | |
| WebCodecs video and audio | ✅ | depends on the macOS version, as in Safari |
| Global `SharedArrayBuffer` | hidden | the type exists; see below |
| `crossOriginIsolated` inside blob-URL workers | ❌ | engines load workers from app URLs |
| `showDirectoryPicker` / `showSaveFilePicker` | ❌ | native stand-ins (below) |
| `navigator.hardwareConcurrency` | capped at 8 | WebKit's cap, as in Safari |

- **`SharedArrayBuffer`:** WKWebView's isolated pages have shared WebAssembly memory but no global
  `SharedArrayBuffer` name. The desktop build restores the global from a shared memory's buffer, in the page
  (`src/desktop.js`) and in the engine worker (`apps/web/src/lib/engine/engine.worker.ts`), so the threaded AVIF
  encoder runs with threads, as on the website.
- **System WebKit, not Safari's:** apps get the WebKit framework of the installed macOS, which can be older than the
  Safari.app on the same Mac (for example, macOS 15 ships a WebKit at about Safari 18.6 even with a newer Safari
  installed). The converters target that WebKit: pdf.js runs its legacy build everywhere for this reason
  ([DECISIONS.md](DECISIONS.md), D26).

## Native features

### Saving

WKWebView has no folder picker and no `<a download>` downloads of its own, so saving goes through Rust:

- `src/desktop.js` implements the File System Access calls the website already uses ("Save to folder…", and "Download
  all (.zip)" through a Save panel), backed by `src/files.rs`: native folder and save panels, and writes in 8 MB
  raw-byte chunks (Tauri sends them without JSON), so memory stays flat for large outputs. The website's saving code
  runs unchanged.
- Single-file downloads of the page's own results (`blob:` URLs) go to `~/Downloads`, as in a browser. Any other
  download is refused.

### Opening files

- **Dock, Open With, File → Open… (⌘O), drops on the window.** The bundle declares the input types
  (`bundle.fileAssociations`: PDF, PowerPoint, Word, HTML, Markdown, text, images, audio, video, data) with rank
  *Alternate*, so Univerter appears under Open With without becoming the default app for any type. Folders use rank
  *None*: accepted on the Dock icon, never offered as an opener.
- Files arrive as macOS "open documents" events (`RunEvent::Opened`), from the ⌘O panel, or from Tauri's native window
  drop. `src/opened.rs` keeps them until a batch panel is on the page, so files sent during start-up aren't lost.
  Dropped folders are read recursively with their structure, as on the website.
- The page gets a number per file, never a path. It reads the file's bytes through a command that only knows the
  files the user handed over.
- Because Tauri handles drops natively, the browser's own drop events don't fire, so a file can't arrive twice. The
  website's drop overlay ("Drop to add N files") is driven by the drag events `src/desktop.js` replays.

### Save next to originals

For files that came from a known place on disk, a "Save next to originals" button writes the results beside each
original. It uses the website's `FolderSaver`, so it never overwrites anything and names collisions "name (1).ext".

### App menu, Settings and About

- **Univerter:** About Univerter, Check for Updates…, Check for Updates Automatically, Settings… (⌘,), Buy Me a
  Coffee…, Services, Hide, Quit.
- **File:** Open… (⌘O), Close Window. **Edit:** the standard text commands. **View:** Full Screen. **Window:** Minimize,
  Zoom. **Help:** Univerter Website, Privacy, Source Code on GitHub, Open-Source Licences.
- **Settings** (`src/settings.rs`; the panel is `apps/web/src/lib/settings-panel/`, the same one the website opens
  from its gear button): Univerter → Settings… (⌘,) or the gear brings the main window back if it's minimized or hidden
  and opens the panel in it; there is no separate Settings window. The app adds an Updates section: *Check for updates
  automatically* is the same setting as the menu's checkbox and the first-launch question (the two stay in step), and
  *Check now* runs the same check as Check for Updates…. About shows the app's version. *Appearance* (System / Light /
  Dark) is the website's theme setting; when it changes, the app sets its own appearance to match (title bars, alerts).
- **About** (`src/about.rs`): AppKit's standard About panel with clickable links to the website, the source code and
  Buy Me a Coffee. The coffee address is `DONATE_URL` in `apps/web/src/lib/site.ts`, read at build time by `build.rs`.
- Conversions keep running at full speed while the window is hidden (background throttling is off).

## Security

- **Capabilities:** the windows get Tauri's `core:default` permissions and the app's own commands, nothing else: no
  shell, no file-system plugin, no HTTP plugin (`capabilities/default.json`).
- **Navigation lock:** a window may only show the app's own pages (`tauri://localhost`, `blob:`, `about:`). Every other
  link opens in the default browser, and new windows are refused.
- **File access:** Rust writes only inside folders the user picked in a panel, or into the folder of a file the user
  handed over ("Save next to originals"). It rejects `..` and absolute names and never overwrites an existing file.
- **Untrusted data:** names and paths from the user's files only reach Rust as JSON string values, never as object keys
  or code (`src/files.rs` has a test with hostile file names).
- **Network:** the page CSP allows only the app's own origin and Tauri's IPC. The only network request the app can
  make is the update check, from Rust, and only when it's turned on or the user chooses "Check for Updates…".
- **Self-test code** (`--features selftest`) is never compiled into release builds.

## Updates

- `tauri-plugin-updater` reads
  `https://github.com/monroedb/univerter/releases/latest/download/latest.json`. It sends no file data, names or
  settings; GitHub sees the request like any web request.
- **Asking first:** on first launch the app asks "Check for updates automatically?" (Check Automatically / Don't
  Check). The answer can be changed in Settings or in the Univerter menu. With checks on, the app checks at most once a
  day (it looks hourly, so a Mac that stays awake still checks daily). *Check for Updates…* always checks when chosen.
- **Installing:** an update is installed only after the user chooses "Install and Restart", and only if its signature
  matches the public key built into the app (`plugins.updater.pubkey`) *and* was made for the version the manifest
  announces (`requireSignedVersion`). A tampered archive or a mismatched version is refused.
- **Release files:** each release has the universal `.dmg` (also as `Univerter.dmg`, a version-free name for
  `/releases/latest/download/` links), the update archive `Univerter_<v>_universal.app.tar.gz` with its `.sig`,
  `latest.json` (one universal archive for `darwin-aarch64` and `darwin-x86_64`) and `SHA256SUMS.txt`.
- **The update key** is separate from any Apple certificate. Its private half never enters the repository
  (`.gitignore` excludes `*.key`); the release workflow gets it from a GitHub environment that only `desktop-v*` tags
  can use and that needs a maintainer's approval per run. If the key were lost, installed apps couldn't update any more
  and users would have to download the app again.
- `scripts/desktop-update-test.mjs` runs the updater end to end against a local server (test builds only; release
  builds can't change where updates come from): an update installs and restarts, a tampered archive is refused, and a
  manifest announcing a different version than the signature is refused.

## Signing and distribution

- The app is **ad-hoc signed** with the hardened runtime (`signingIdentity: "-"`) and **not notarized** by Apple.
  macOS therefore says it can't verify the app on first launch; the user opens it once with **System Settings →
  Privacy & Security → Open Anyway**. The install steps are in the release notes and on
  [univerter.app/download](https://univerter.app/download/).
- The app updates itself without asking Gatekeeper again, because it downloads the update itself.
- Because an ad-hoc signature changes with every build, macOS may ask again for access to protected folders
  (Desktop, Documents, Downloads) after an update.
- Notarization would need an Apple Developer ID certificate; Tauri can then sign with it and notarize in the release
  workflow. An individual Developer ID shows the developer's legal name in the app's signature.
- **Release builds** run on GitHub's macOS runners (`desktop-release.yml`): one universal binary for Apple Silicon and
  Intel, minimum macOS 14. The workflow only creates a **draft** release; publishing is a manual step.
- **The .dmg window:** a Retina background with the icon and "Drag to install" (`src-tauri/dmg/background.tiff`) and
  icon positions from `tauri.conf.json`. Tauri skips this Finder styling on CI unless `TAURI_BUNDLER_DMG_IGNORE_CI` is
  set, so both workflows set it, and `scripts/check-dmg.mjs` fails a build whose `.dmg` lacks the background or
  layout.
- **Icons:** `scripts/desktop-art.mjs` draws the app icon and the `.dmg` background from `scripts/lib/app-icon.mjs`
  (a full-bleed rounded square on Apple's icon grid, rasterised by macOS's own SVG renderer, with hand-fitted 16 and
  32 px versions). The website's favicon, PWA icons and logo come from the same design
  (`apps/web/scripts/make-icons.mjs`).

## Supply chain

The website's rules extend to Rust:

- **Toolchain:** `rust-toolchain.toml` pins a stable Rust release that was at least 14 days old when chosen, with both
  macOS targets.
- **Lockfile:** `Cargo.lock` is committed and every build uses `--locked`. crates.io is the only source.
- **14-day rule:** `scripts/check-crates.mjs` reads `Cargo.lock`, asks crates.io for each version's publish date and
  yanked status, and flags anything under 14 days old (`--fix` pins back). Known dates are cached in the repository,
  and requests respect crates.io's rate limit.
- **cargo-deny** (`deny.toml`): permissive licences only (plus MPL-2.0 for crates used unmodified, as for npm); any
  GPL, AGPL or LGPL crate fails the check. RustSec advisories, crates.io only. Exceptions are listed in `deny.toml` with
  a reason and a date to revisit.
- **Licence notices:** `cargo-about` generates `licenses/rust-crates.html`, bundled in the app with `THIRD_PARTY.md` and
  `LICENSE` (Help → Open-Source Licences). The check fails if the committed notices are out of date.
- **Tools** (`tauri-cli`, `cargo-deny`, `cargo-about`) are installed at pinned versions with `--locked`.
- **CI actions** are GitHub's own, pinned to full commit SHAs of releases at least 14 days old.

## Testing

- **Shared code:** the engines are the website's, so every engine test, the Node runners, the scorer and the website's
  Playwright suites cover the app's converters too.
- **Parity self-test** (`scripts/desktop-selftest.mjs`): Playwright can't drive a WKWebView inside another app, so a
  test-only build (`--features selftest`) carries a harness that drives the real UI the way a person would: it adds
  files (through the file input, through macOS like a Dock drop, or as a native window drop), clicks "Convert all",
  accepts OCR offers when asked, and saves through the native "Save to folder…" or "Save next to originals". The same
  scenarios then run on the website build in Playwright, and every output is compared by SHA-256. The reference is the
  website in WebKit (canvas-encoded images can differ between browser engines). `--release` tests the universal
  release build; `--intel` runs its Intel half under Rosetta.
- **Manifests:** `apps/desktop/selftest/public.json` uses the public fixtures. Your own files can go in a
  `*.private.json` manifest with fixtures under `fixtures/*/local/`; both are git-ignored.
- **CI:** `desktop-check.yml` runs the supply-chain checks, the Rust tests, the universal build and `.dmg` (checked by
  `check-dmg.mjs`), and the public self-test against the website in WebKit, on a macOS runner whose system WebKit is
  older than the newest Safari. `desktop-release.yml` runs the same before it builds a release.
- **Manual checks** before publishing a release are listed in [apps/desktop/README.md](../apps/desktop/README.md):
  first launch from the downloaded `.dmg`, a real drag from Finder, the Dock, Open With, Settings, and Check for
  Updates.
- **Debugging:** debug builds can be inspected with Safari's Web Inspector (Develop menu).

## Limitations and possible additions

- Opened files are read into memory whole, so very large videos are limited by memory, as on the website.
- The app isn't notarized (above).
- Not built: a Finder "Convert with Univerter" service, Apple Vision OCR (faster, but its output would differ from
  tesseract's, so it could only be an opt-in setting), and native audio/video through AVFoundation (useful mainly for
  multi-gigabyte files; output would differ from the website's). Windows and Linux builds and the Mac App Store are
  out of scope for now.
