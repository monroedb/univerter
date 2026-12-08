# Univerter for macOS: desktop app plan

**Status:** plan for approval (step 1). No app code exists yet. Work happens on the `desktop` branch, and nothing is
merged into `main` without the owner's approval.

**Approach:** Tauri 2 (Rust) wraps the existing SvelteKit UI and engines in a native macOS window, so the website and
the app share one codebase. Native Rust or macOS code is added only where it clearly beats the web version. macOS only
for now.

Statements marked **(verify)** are what we expect from Tauri and WebKit documentation and behaviour. The phase 0 spike
checks them before anything is built on top of them.

---

## 0. Summary

- **What the app is:** the same static build the website serves, embedded in the app and served to a WKWebView, the
  system WebKit that Safari also uses. Every converter runs the same engine code, so the app's output matches the website's
  in Safari. The app needs no server, makes no network requests, and works offline from the first launch. This also
  sidesteps the website's first-visit offline OCR problem, backlog 4.
- **Native code that is needed, not optional:** saving outputs. WKWebView has neither `showDirectoryPicker` nor
  working `<a download>` downloads, unless the host app implements them. So "Save to folder", and the single-file and zip
  save paths, go through Rust. This is also the biggest user-visible gain.
- **Native code that is worth it soon:** Dock drop, "Open With", and a Finder "Convert with Univerter" item. These
  are small and need no paid Apple account.
- **Native code to measure first:** Apple Vision OCR (likely much faster, but its output differs from tesseract's,
  so it would be an opt-in setting tuned under the hold-out protocol). AVFoundation and VideoToolbox (Safari's
  WebCodecs already uses VideoToolbox; the main gain would be for very large files).
- **Without the $99 Apple Developer Program:** the app builds, runs, updates itself and can be shared. Each new user
  has to approve it once in System Settings, because it isn't notarized. **With the program:** the app opens with
  the normal one-time "downloaded from the internet" prompt. Note that an individual membership puts the owner's
  legal name in the app's signature (section 7).
- **Effort:** a shareable beta (phases 0–3) takes about 10–16 days of focused work. Finder action, Vision OCR and
  native A/V are separate, optional phases.

## 1. Goals, non-goals, rules carried over

**Goals:** feature parity with the website, with output byte-identical to the website in Safari/WebKit for every
converter. Better file handling (folders, Finder, Dock). Fully offline. Self-updating.

**Non-goals for now:** Windows/Linux builds, the Mac App Store (it requires the App Sandbox and a paid account),
iOS, and a separate desktop UI.

**Rules that apply to the app exactly as to the website:**
- On-device, free, private. No uploads and no analytics. The only network request the app could make is the update
  check, and that needs the owner's decision (section 6).
- Private lecture material stays in git-ignored `fixtures/*/local/`. Private app tests are named `*.private.*`.
- The 14-day dependency rule and the licence rule extend to Rust crates, the Rust toolchain and CI actions
  (section 8).
- PDF output stays byte-identical on any change that isn't meant to touch the PDF engine (rule 7, D24). Changing the
  OCR engine is a PDF engine change and follows the hold-out protocol (section 5.1).

## 2. Architecture and repo layout

```
apps/web/                 unchanged website app; gains a small "platform" seam (below)
apps/desktop/src-tauri/   the Rust app: Cargo.toml, Cargo.lock, tauri.conf.json, capabilities/, icons/, src/
scripts/check-crates.mjs  14-day rule for crates (section 8)
deny.toml                 cargo-deny licence / advisory / source policy (section 8)
rust-toolchain.toml       pinned Rust version
```

- `apps/desktop/` has **no `package.json`**, so it isn't an npm workspace. The website's `npm ci`, lockfile and
  Cloudflare build don't change (verify: npm ignores a matched folder without a `package.json`; if it doesn't, move the
  app to a top-level `desktop/`). The Tauri CLI is installed with
  `cargo install tauri-cli --locked --version <pinned>`, not from npm.
- **Desktop build of the UI:** `UNIVERTER_TARGET=desktop npm run build -w @univerter/web` writes to
  `apps/web/build-desktop/`, which `tauri.conf.json` uses as `frontendDist`. A compile-time constant
  (`__DESKTOP__`, set through Vite `define`) switches four things:
  1. no service worker registration (`Shell.svelte`): WKWebView has no service workers on custom schemes, and the
     assets are already local;
  2. the page CSP's `connect-src` gains Tauri's IPC endpoints (`ipc: http://ipc.localhost`);
  3. a `platform` module chooses native save/open instead of the browser's;
  4. website-only items (PWA manifest, "install app" hints, SEO links) are hidden.
- **Platform seam:** `apps/web/src/lib/platform/` defines `saveOutputs`, `canSaveToFolder`, `onExternalFiles`,
  `openExternal` and an optional `ocrFactory`. The web implementation is today's code (`download/save.ts`) unchanged.
  The desktop implementation is imported only under `if (__DESKTOP__)`, so Rollup drops it from the web build, along
  with `@tauri-apps/api` (the only new npm runtime dependency, MIT/Apache-2.0).
- **Web build guard:** after the seam lands, the website's conversion outputs stay byte-identical. The full web
  suite, the shell budget (D9, ≤ 150 KB) and the live check must pass. The web build's JS should differ only where the
  seam moved code.
- **Engines are untouched.** The desktop app runs the same `packages/engines/*` in the same Comlink worker pool. The
  only engine-level hook is the existing injectable `OcrFactory`, used in section 5.1.

## 3. How the built app loads

1. `cargo tauri build` runs the desktop UI build, then **embeds every file of `build-desktop/` into the app
   binary** (brotli-compressed at build time, decompressed on request). There is no web server and no port. The app is
   one `.app` bundle, delivered in a `.dmg`.
2. Tauri registers a **custom URL scheme** with WKWebView (`WKURLSchemeHandler`), so the window loads
   `tauri://localhost/`. Every page, JS chunk, worker, `.wasm`, font and traineddata file is answered from the
   embedded assets with a MIME type chosen by file extension. Unknown paths fall back to `index.html`, and SvelteKit's
   client router takes over, like the website's `404.html`.
3. **Response headers:** Tauri 2 can add fixed headers to every asset response (`app.security.headers`). The app sets
   the same isolation headers as `static/_headers`: COOP `same-origin`, COEP `require-corp`, CORP `same-origin`, plus
   `X-Content-Type-Options: nosniff`.
4. **CSP:** the page keeps SvelteKit's hashed `<meta>` CSP (with the IPC endpoints added, section 2). `tauri.conf.json`
   sets the same policy in `app.security.csp`. Tauri adds hashes for its own injected scripts and its IPC origins.
   **(verify)** whether worker scripts get a CSP. On the website they get one from `_headers` (`/_app/*`, `/engines/*`).
   If Tauri doesn't add one, plan B below replays `_headers` per path.
5. **Tauri's JavaScript bridge** is injected as a WKWebView user script. Commands are allowed only through
   Tauri 2 capability files (`capabilities/main.json`). We grant the folder dialog and our own few commands, nothing
   broad: no shell, and no `fs` plugin with a wide scope.
6. **Navigation lock:** the window may only show `tauri://localhost`. Every other link (the footer's GitHub link,
   docs links) opens in the default browser through `tauri-plugin-opener`, and the webview never navigates away.
7. **Plan B, if the built-in protocol can't do what we need:** register our own scheme
   (`register_asynchronous_uri_scheme_protocol`) that serves the same embedded files and applies `static/_headers`
   path by path, the way `apps/web/scripts/serve-build.mjs` already does. That's about 150 lines of Rust and gives one
   source of truth for headers on both the website and the app.

**Known build hygiene item:** the local `apps/web/build/` and `apps/web/static/engines/` folders contain about 500
iCloud conflict copies (`index 2.html`, `worker.min 2.js`, …) from before the folder was moved out of iCloud. They're
git-ignored, so the website is unaffected. They would be embedded in an app built from this folder, so the
prototype starts from a clean build.

## 4. Cross-origin isolation (COOP/COEP, SharedArrayBuffer) in WKWebView

- **Why it matters:** D5 enables SharedArrayBuffer for multithreaded WASM. Our own code never uses SharedArrayBuffer
  directly (checked: no use in `apps/web/src` or `packages/`). The libraries that benefit are those with threaded
  builds, mainly the AVIF encoder. PDF → Markdown and PowerPoint → Markdown (pdf.js, tesseract.js) don't need it, as
  far as the code shows.
- **Expected:** WebKit has supported COOP/COEP-gated SharedArrayBuffer since Safari 15.2, and Tauri 2's
  `app.security.headers` exists to send exactly these headers from the custom protocol. We expect
  `crossOriginIsolated === true` in the app window. **(verify)** that WebKit treats `tauri://localhost` as a secure
  context with a real origin. Isolation requires both.
- **Spike test, the first thing phase 0 does:** in the app window, check `isSecureContext`, `crossOriginIsolated`,
  `typeof SharedArrayBuffer`, a module worker that starts a nested worker (pdf.js `.mjs`), `.wasm` streaming
  compilation (needs `application/wasm`), `.mjs` served as JavaScript (the website's deploy notes call this out),
  and the AVIF encoder actually using threads.
- **Fallbacks, in order:**
  1. Plan B protocol (section 3), if the problem is headers rather than the scheme.
  2. `tauri-plugin-localhost`: serve the embedded files on `http://127.0.0.1:<port>`. WebKit treats localhost as
     secure, and COOP/COEP behave exactly as on the website. Cost: an open local port that other programs on the Mac
     can read. It only serves the app's own static files and never user data, but it is still a port, so it's the last
     resort.
  3. Run without isolation. Everything works, but AVIF encoding runs single-threaded (slower), and AVIF bytes may then
     differ from the website's.

## 5. Native features: gain, cost and recommendation

| Feature | What changes for the user | Expected gain | Output still identical to website? | Effort | Phase |
|---|---|---|---|---|---|
| Save outputs natively (single file, zip, **to a folder**, next to originals) | Pick a folder once; each file is written as it finishes; no zip needed | **High** (and required: WKWebView has no folder picker and no default downloads) | Yes (same bytes, different way of saving) | 2–3 days | 1 (minimal), 2 (full) |
| Dock drop and "Open With → Univerter" | Drop files on the Dock icon, or right-click → Open With | Medium; small cost | Yes | 1–2 days | 2 |
| Finder "Convert with Univerter" | Right-click files → Quick Actions/Services → Convert with Univerter | Medium | Yes | 1–2 days | 4 |
| Apple Vision OCR | Much faster OCR, possibly better on photos | Likely high speed-up (to be measured); quality unknown until scored | **No** (different OCR engine), so it is opt-in | 4–7 days | 5 |
| AVFoundation / VideoToolbox | Large videos without loading them into the webview; native AAC | Low–medium for typical files, high for multi-GB files | **No** (different encoder) | 1 day benchmark, then 5–10 days if worth it | 6 |

### 5.1 Apple Vision OCR instead of tesseract

- **What it is:** Vision's text recognition (`VNRecognizeTextRequest`, "accurate" level) runs on the Mac's GPU and
  Neural Engine. It's called from Rust through the `objc2-vision` bindings (MIT/Apache/Zlib), so there's no Swift
  build step.
- **Expected gain:** tesseract runs as WASM in a worker and takes seconds per slide. Vision should be several times
  faster and handles photos and low-resolution text better, but neither claim is measured yet. Phase 5 starts with a
  timing and quality run on the tuning set.
- **Why it can't simply replace tesseract:** the PDF and PowerPoint engines use more than text from OCR. They use
  per-word boxes and 0–100 confidences (the table cutoff at 75, noise filtering below 50), per-symbol
  superscript/subscript flags, line/script page-segmentation modes and a character whitelist for equations
  (`packages/engines/pdf-md/src/ocr.ts`). Vision gives line results with coarse 0–1 confidence and word boxes on
  request, but no symbol-level super/subscript flags and no whitelist. The thresholds were tuned on tesseract, so
  swapping engines changes Markdown output.
- **Plan:** add a Vision adapter behind the existing `OcrFactory`/`OcrEngine` interface. The worker asks the main
  thread, which calls a Rust command with the grayscale crop as raw bytes; workers can't call Tauri directly. Offer it
  as a setting: **"OCR engine: Standard (same as website) / Apple Vision (faster)"**, default Standard. Tune its
  mapping only on the tuning set. Score the hold-out and blind sets at the start and end, post the scoreboard, and make
  it the default only if it wins on the hold-out set and the owner approves. Tesseract stays in the app either way: it
  is the parity path, and it's ~48 MB of the ~130 MB web build.

### 5.2 AVFoundation / VideoToolbox for audio and video

- **Today in WKWebView:** the A/V engine is Mediabunny plus WebCodecs. Safari's WebCodecs already decodes and encodes
  H.264/HEVC on VideoToolbox, so hardware acceleration is mostly there. Audio WebCodecs needs a recent Safari/WebKit
  (`docs/av-support-matrix.md`). On an older macOS, the existing per-file probe reports "not supported" exactly as Safari
  does.
- **What native would add:** disk-to-disk streaming (no multi-GB file read into the webview's memory), AAC through
  AudioToolbox instead of the LGPL FFmpeg AAC WASM file, faster MP4/MOV/M4A remux, and possibly ProRes/HEVC-alpha. It
  can't help WebM/Ogg/Opus (AVFoundation doesn't read WebM), so those stay on WebCodecs.
- **Cost:** a second A/V engine to maintain, a second support matrix, and outputs no longer byte-identical to the
  website.
- **Plan:** phase 6 starts with a one-day benchmark (largest real videos, time and peak memory, WKWebView WebCodecs vs
  `AVAssetReader`/`AVAssetWriter`). The full build happens only if the numbers show a clear win.

### 5.3 Writing outputs straight into a folder

- A native folder dialog (`tauri-plugin-dialog`) and two or three of our own Rust commands: open a file in the chosen
  folder, append a chunk, close. Bytes go from JS to Rust as **raw IPC bodies**, which Tauri 2 sends without JSON. Chunks
  of ~8–16 MB keep memory flat for large outputs.
- **Safety:** Rust only writes inside folders the user picked in the dialog. It rejects `..` and absolute names, and
  never overwrites: it creates files new, and the JS side already names collisions `name (1).ext`, using the logic in
  `packages/core`.
- **Options:** "Save to folder…" (always available in the app, unlike the website, where it's Chromium-only), "Save
  next to the originals" (only for files whose paths the app knows: opened via dialog, Dock, Finder or native drop),
  "Download all (.zip)" (zip written to a chosen path), and the last folder remembered.
- Phase 1 builds only what the prototype needs: "Save to folder" for the parity run.

### 5.4 Dock drop and "Open With"

- `bundle.fileAssociations` in `tauri.conf.json` declares the input types. Rank "Alternate" makes Univerter appear
  under Open With without becoming the default app for PDFs or images (add via a merged `Info.plist` if the config can't
  set the rank). Files dropped on the Dock icon or opened with the app arrive as Tauri's `RunEvent::Opened { urls }`.
  Files sent during a cold start are queued until the UI is ready.
- **Getting the bytes into the UI:** Rust registers a second scheme (e.g. `univerter-file://<one-time token>`) that
  streams the file. The UI `fetch`es it into a `File` and adds it to the batch. Tokens only exist for files the user
  handed over, so the webview can't read arbitrary paths. This response needs `Cross-Origin-Resource-Policy:
  cross-origin` (COEP), and CSP `connect-src` needs the scheme.
- **Drops into the window:** for the prototype, set the window's `dragDropEnabled: false` so the existing HTML drop
  zone keeps working unchanged (verify on macOS). Phase 2 can switch to native drop events, which provide paths and
  enable "save next to originals".

### 5.5 Finder "Convert with Univerter"

| Option | Paid account needed | Effort | Recommendation |
|---|---|---|---|
| **macOS Service** (`NSServices` in `Info.plist` plus a small `objc2` service provider in Rust) | No | 1–2 days | **Recommended.** Shows under right-click → Quick Actions / Services |
| Quick Action `.workflow` the app installs into `~/Library/Services` | No | ~1 day | Fallback; a script file in the user's Library is less tidy |
| Finder Sync / Action **app extension** (Swift target) | Effectively yes: extensions need proper signing to load reliably | 3–5 days | Later, only with Developer ID |

The item brings the app forward with the files queued, using the same path as the Dock drop. Preset submenus (e.g.
"→ Markdown") can come later.

### 5.6 Smaller native touches (inside phase 2)

A standard app menu (About, Open…, Check for Updates…, Window, Help → website), remembered window size, and the real core count passed to the worker pool if
WebKit under-reports `navigator.hardwareConcurrency` (verify).

## 6. Updates: Tauri updater with GitHub Releases

- **How it works:** `tauri-plugin-updater`. Each release build also produces `Univerter.app.tar.gz` and a signature
  file. A release workflow uploads them with a `latest.json` (version, notes, URL, signature) to a GitHub Release on
  `monroedb/univerter`, tagged e.g. `desktop-v0.1.0`. The app reads
  `https://github.com/monroedb/univerter/releases/latest/download/latest.json`, verifies the signature against the
  public key built into the app, replaces itself and restarts.
- **Update signing key (separate from Apple, free):** generated once with `cargo tauri signer generate`. The private
  key and its password are kept by the owner (password manager plus an offline backup) and stored as a GitHub Actions
  secret. It is never committed; add a pattern for it to the pre-push hook. **If it's lost, existing installs can't
  update** and users must reinstall by hand.
- **Works without the Apple program:** yes. The app downloads the update itself, so the update shouldn't get the
  quarantine flag that triggers Gatekeeper again (verify in phase 3). One limitation: an ad-hoc signature changes
  with every build, so macOS may re-ask for folder permissions (Desktop/Documents/Downloads) after each update.
- **Privacy, owner decision:** the update check is the app's only network request. It contacts GitHub, which sees
  the IP address, and sends no file data. Options: (a) **ask on first launch**, then check at most once a day
  (recommended); (b) manual "Check for Updates…" only; (c) automatic, with an off switch in settings. The privacy text
  states whichever is chosen.
- **Release builds:** a GitHub Actions macOS runner (free for public repos) builds a universal (Apple Silicon + Intel)
  app with `cargo tauri build --target universal-apple-darwin`. To keep the supply chain small, it uses first-party
  `actions/checkout` pinned by commit SHA and our own script that uploads with `gh release`, not a third-party release
  action. The owner's Mac can build the same thing locally.

## 7. Signing and notarization

| | Without the Apple Developer Program ($0) | With it ($99/year) |
|---|---|---|
| Build and run on the owner's Mac | ✅ ad-hoc signature (`signingIdentity: "-"`; Apple Silicon requires at least this) | ✅ |
| Share the `.dmg` | ⚠️ works, but macOS says it can't verify the app. On macOS 15 and later the user must open **System Settings → Privacy & Security → Open Anyway** (and enter their password) once per install. The old Control-click → Open shortcut is gone | ✅ notarized and stapled: only the normal one-time "downloaded from the internet" prompt |
| Self-update (section 6) | ✅ | ✅ |
| Folder permissions survive updates | ⚠️ may be asked again after each update | ✅ stable identity |
| Dock drop, Open With, Finder Service | ✅ | ✅ |
| Finder Sync / Action **extension** | ❌ not reliably | ✅ |
| Homebrew cask | ❌ Homebrew is removing casks that fail Gatekeeper checks | ✅ |
| Mac App Store | ❌ | Possible later (needs sandboxing; out of scope) |

**What the program needs from the owner** (all account actions): enroll with identity verification and payment,
create a *Developer ID Application* certificate, and create an App Store Connect API key for `notarytool`. Then store
the certificate (`.p12` plus password) and the API key as GitHub Actions secrets. Tauri then signs with the hardened
runtime, notarizes and staples automatically. We expect no extra entitlements, because WKWebView runs JavaScript in
WebKit's own process (verify at the first notarized build).

**Privacy note:** an **individual** membership signs as "Developer ID Application: *Legal Name* (TEAMID)". Anyone can
read that from the app with `codesign -dv`, and macOS shows it in places. The project currently keeps the owner's real
name out of public view. An **organization** membership shows the organization's name instead, but needs a legal
entity and a D-U-N-S number.

**Recommendation:** build phases 0–3 without the program and share a beta with written "Open Anyway" instructions.
Decide on the program when the app is ready for wider sharing. It adds about 1 day of work (certificate wiring in CI).

## 8. Extending the 14-day rule and the licence check to Rust

- **Toolchain:** `rust-toolchain.toml` pins a stable Rust release that is at least 14 days old. Installing it via
  rustup is user-level, with no admin password, about 1–2 GB in `~/.rustup` and `~/.cargo`. Xcode is already installed.
- **Lockfile:** `Cargo.lock` is committed, and every build uses `--locked` (the Cargo equivalent of `npm ci`). There
  are no git or path dependencies outside the repo, and only crates.io as a source.
- **`scripts/check-crates.mjs`** (new, mirrors `check-deps.mjs`): reads `Cargo.lock` and asks the crates.io API for
  each crate version's publish date and yanked status. It flags anything under 14 days old and prints the newest
  older release to pin (`cargo update -p <crate> --precise <version>`). Publish dates never change, so known dates go
  in a committed cache file and repeat runs are fast. That also respects crates.io's 1 request/second limit. It sends a
  generic User-Agent with the repo URL, never a personal contact. Run it in the release checklist next to
  `check-deps.mjs`.
- **`cargo-deny`** (`deny.toml`), run in the checklist and in CI:
  - *licences:* allow MIT, Apache-2.0 (incl. LLVM exception), BSD-2/3-Clause, ISC, Zlib, Unicode-3.0, CC0-1.0,
    BSL-1.0. **MPL-2.0** is allowed under the existing Mediabunny rule (used unmodified). Tauri's HTML tooling pulls in
    MPL-2.0 crates such as `cssparser`/`selectors`, to be confirmed on the real dependency tree. Allow
    CDLA-Permissive-2.0 only if the updater's TLS root certificates need it. **Any GPL, AGPL or LGPL crate fails the
    check** and needs the owner's approval, matching D11.
  - *advisories:* RustSec database (fetched at check time; advisory metadata only).
  - *sources:* crates.io only.
- **Licence notices:** `cargo-about` generates the crate licence texts, which are bundled in the app and summarized in
  `THIRD_PARTY.md`. `apps/web/scripts/licences.mjs` gets a crate counterpart.
- **Tools themselves** (`tauri-cli`, `cargo-deny`, `cargo-about`) are installed with
  `cargo install --locked <tool>@<version at least 14 days old>`.
- **Linked versions:** the `tauri` crate, its plugins and `@tauri-apps/api` / `@tauri-apps/plugin-*` move together,
  like Svelte + SvelteKit. The npm side is covered by the existing `check-deps.mjs`.
- **Expected size:** Tauri brings a few hundred crates (to be counted). That is a bigger surface than the npm tree,
  which is why the checks above come before Tauri is added, in phase 0.

## 9. Testing

**What runs unchanged:** every Vitest unit and engine test, the Node runners (`scripts/run-pdf-md.ts`,
`scripts/run-pptx.ts`), the scorer, and the Playwright web suites. The engines are the same code, so their output is
already covered.

**What is new:**
1. **Desktop build in WebKit:** the `prod-webkit` Playwright project also runs against `build-desktop/`, served by
   `serve-build.mjs`. Outside Tauri, the platform module falls back to web behaviour, so this catches anything the
   `__DESKTOP__` switch breaks.
2. **In-app parity harness:** Playwright can't drive a third-party WKWebView, and Tauri's WebDriver (`tauri-driver`)
   doesn't support macOS. So a debug-only build feature adds `Univerter --selftest <manifest.json> <out-dir>`. Rust
   loads the listed files, the UI runs them through the **same batch queue and options the user would use**, outputs are
   written through the native save path, and the app exits with a status code. Then
   `scripts/desktop-parity.mjs` compares SHA-256 hashes with the references:
   - **PDF byte-identical check:** the same 117-output set used for engine changes. The app must produce identical
     Markdown.
   - **Private lecture PDFs and decks** (`*.private.*` manifest, git-ignored fixtures): identical to the website run.
   - **Reference definition:** Markdown/text outputs must equal the engine runner and the website in all three browsers
     (as `apps/web/tests/pdf.prod.spec.ts` already asserts). Outputs that contain browser-encoded images (PNG/JPEG
     re-encoded by canvas, "Include images" assets) must equal the website in WebKit, because canvas encoders differ
     between browser engines.
3. **Manual checklist per release** (about 15 minutes; these steps can't be automated well): first launch from the
   downloaded `.dmg` (Gatekeeper path), Dock drop, Open With, Finder Service, a self-update from the previous release,
   save to folder, offline launch with Wi-Fi off.
4. **No network:** the app's CSP allows only its own scheme and Tauri IPC, so a stray request fails. The selftest
   also asserts that the update check is off in selftest mode.
5. **CI:** a macOS GitHub Actions job builds the app and runs the selftest on the **public** fixtures. Private fixtures
   run only locally, as today.
6. **Debugging:** debug builds can be inspected with Safari's Web Inspector (Develop menu).

## 10. Phases, effort and exit criteria

Effort is in days of focused agent work plus owner review, from a cold start on Tauri.

| Phase | Content | Effort | Exit criteria |
|---|---|---|---|
| **0. Toolchain and spike** | Owner OKs the Rust install. Add `rust-toolchain.toml`, `check-crates.mjs`, `deny.toml`. Empty Tauri app serving the current build: run the section 4 checks | 1–2 days | Section 4 checks reported (pass, or which fallback). Crate checks pass |
| **1. Prototype (step 2)** | `__DESKTOP__` build, platform seam, minimal native "Save to folder", selftest harness, parity script | 3–5 days | Current UI opens in a Tauri window, works offline, and converts the 9 lecture PDFs and the decks with output **identical to the website**. The 117-output PDF set is identical. The web build's outputs are unchanged and the web suites pass. Report with hashes |
| **2. Native file handling** | Full save options, native drop with paths, Dock drop, Open With, menu, external links, window state | 3–5 days | Manual checklist items pass. Selftest still identical |
| **3. Distribution (shareable beta)** | Icons, `.dmg`, universal build, ad-hoc signing, updater and key, GitHub Release workflow, crate licence notices, privacy text | 3–4 days (+1 with Developer ID) | A fresh Mac can install, open and self-update to a test release |
| 4. Finder action | macOS Service | 1–2 days | Right-click → Convert with Univerter queues the files |
| 5. Apple Vision OCR (opt-in) | Adapter, setting, tuning under the hold-out protocol, scoreboard | 4–7 days | Scoreboard posted. Owner decides on the default |
| 6. Native A/V | Benchmark first; build only on a clear win | 1 + (5–10) days | Benchmark table. Owner decides |

**Shareable beta (phases 0–3): about 10–16 days.** Phases 4–6 are optional and independent.

## 11. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Cross-origin isolation not available on the custom scheme | Low–medium | Medium (AVIF slower and possibly different bytes; PDF/PPTX unaffected) | Spike first; fallbacks in section 4 |
| WKWebView differs from Playwright's WebKit (codecs, limits) | Medium | Medium | Selftest runs in the real app; the A/V probe already reports unsupported cases plainly |
| Weak UI automation on macOS (no WebDriver) | Certain | Medium | Selftest harness plus a short manual checklist |
| Unsigned distribution friction ("Open Anyway"), no Homebrew | Certain without the program | Medium for sharing | Clear install instructions; buy the program when needed |
| Owner's legal name visible in a Developer ID signature | Certain with an individual membership | Privacy | Decide knowingly; an organization membership avoids it |
| Updater key lost or leaked | Low | High (no updates / forged updates) | Two backups, CI secret, never in the repo, pre-push pattern |
| Rust dependency surface and the 14-day rule vs Tauri's release pace | Medium | Low–medium | `check-crates.mjs`, `cargo-deny`, linked-version bumps on a schedule like backlog 3 |
| Large files and webview memory | Medium | Medium | Chunked native writes now; native file streaming and A/V later |
| App lags website fixes between releases | Certain | Low | Release the app from the same commit as the website; the updater makes catching up cheap |
| Vision OCR changes tuned output | Certain if enabled | Medium | Opt-in, with the hold-out protocol and owner approval for the default |
| Apple changes WebKit with OS updates | Medium | Low–medium | Same exposure as Safari users; re-run the selftest on each major macOS |
| Intel Macs untested | Medium | Low | Universal build; test the Intel half under Rosetta on Apple Silicon |

## 12. Owner decisions (2026-12-07)

1. **Plan approved,** phases in this order. Step 2 = phases 0 and 1.
2. **Rust toolchain** installed in the user folder: a stable release at least 14 days old (section 8).
3. **Update checks:** ask on first launch, then at most once a day if the user says yes.
4. **Apple Developer Program:** not for now; decided after the beta works.
5. **Bundle identifier:** a temporary dev ID (`dev.univerter.prototype`) for the prototype; the final one is chosen
   before phase 3.
6. **Minimum macOS:** 14 (Sonoma).
7. **Universal build** (Apple Silicon + Intel).
8. Later: **Vision OCR default** (after its scoreboard) and **native A/V** (after its benchmark).

## 13. Results: phase 0 and phase 1 (prototype)

Measured on 2026-12-07, macOS 27.2.1 (Apple Silicon, 10 cores), Rust 1.100.0, Tauri 2.12.7, Tauri CLI 2.12.6.

### Phase 0 results

**Toolchain:** rustup 1.29.3 (2026-11-03; checksum verified) with Rust **1.100.0** (2026-11-12), installed with
`--no-modify-path`. Rust 1.100.1 (2026-11-27) was too new. Pinned in `rust-toolchain.toml` with both macOS targets.

**Crates:** 433 packages in `Cargo.lock` (432 from crates.io). After `node scripts/check-crates.mjs --fix` plus two
manual pins, none is under 14 days old. Exceptions recorded in `deny.toml`, each with a date:
- `pin-project-lite` 0.2.16. Every release before 0.2.19 was yanked on 2026-12-02 (a soundness fix: the macro now
  rejects some invalid code). 0.2.19 is too new. Move on or after 2026-12-16.
- `serde_json` 1.0.154 with RUSTSEC-2026-0649 and -0650 (published 2026-12-06; fixed only in 1.0.157 from
  2026-12-07). The app parses JSON only from its own page and its own config, never from users' files. Move on or after
  2026-12-21, or earlier if the owner decides.
- `windows-sys` pinned back to 0.61.2. It's Windows-only and not compiled into the Mac app.

`cargo deny check` (0.22.0): advisories, bans, licences and sources pass. Licences in the tree: MIT, Apache-2.0,
BSD-3-Clause, Zlib, Unicode-3.0, CC0-1.0, and MPL-2.0 (cssparser, cssparser-macros and dtoa-short, via Tauri). No GPL,
AGPL or LGPL.

**WKWebView check** (the spike `src/spike.js`, current website build served from `tauri://localhost`):

| Check | App (WKWebView) | Website in WebKit |
|---|---|---|
| Secure context; origin `tauri://localhost` | ✅ | ✅ |
| `crossOriginIsolated` (page, and workers loaded from app URLs) | ✅ | ✅ |
| COOP / COEP / CORP / nosniff on every response | ✅ (`app.security.headers`) | ✅ |
| `.wasm` as `application/wasm` (streaming compile); `.mjs` as JavaScript | ✅ | ✅ |
| pdf.js module worker starts | ✅ | ✅ |
| Shared WASM memory really shared between page and worker | ✅ | ✅ |
| Global `SharedArrayBuffer` | ❌ hidden (the type exists, the global name doesn't) | ✅ |
| Blob-URL workers isolated | ❌ (`crossOriginIsolated` false inside) | ✅ |
| WebCodecs `VideoDecoder/Encoder`, `AudioDecoder/Encoder` | ✅ | ✅ |
| `showDirectoryPicker` / `showSaveFilePicker` | ❌ (native stand-ins, below) | ❌ |
| `navigator.hardwareConcurrency` | 8 (WebKit caps it; the Mac has 10) | 8 |
| CSP header on worker scripts | none (only the page's meta CSP) | ✅ from `_headers` |
| Unknown path | `index.html` with status 200 | `404.html` |

**Consequences:**
- No fallback was needed (own protocol or localhost server).
- The desktop build restores the `SharedArrayBuffer` global from a shared memory's buffer, in the page
  (`src/desktop.js`) and in the engine worker (`engine.worker.ts`, compiled out of the website build). This lets the
  AVIF encoder use threads as on the website.
- Worker-script CSP (`_headers` on the website) was the open gap; phase 2 closed it (below).

### Phase 1 results (prototype)

**How it works:**
- `npm run build:desktop` builds the same UI into `apps/web/build-desktop/`. `UNIVERTER_TARGET=desktop` adds Tauri's
  IPC endpoints to the page CSP and turns three `__UNIVERTER_DESKTOP__` branches on: no service worker, the
  `SharedArrayBuffer` shim in the engine worker, and the build folder.
- The app injects `src/desktop.js`, which provides `showDirectoryPicker` and `showSaveFilePicker` stand-ins backed by
  Rust (`src/files.rs`: native folder and save panels, writes in 8 MB raw-byte chunks, never overwrites inside a picked
  folder, refuses paths that leave it). So the website's own saving code runs unchanged in the app: "Save to folder…",
  and "Download all (.zip)" through a native Save panel.
- Single-file downloads go to `~/Downloads`, as in a browser. Links outside the app open in the default browser. The
  page's own drop zone receives dropped files. Background throttling is off, so conversions keep going while the
  window is hidden.

**Website build unchanged:** two website builds, before and after these changes, compared file by file: 556 files
identical, and 88 differ only by SvelteKit's per-build version stamp (HTML bootstrap, its CSP hash, `version.json`,
`service-worker.js`), the same as any two builds. `npm run check` passes. Unit tests pass (674 tests). The browser
suite's preview project passes (14 tests, including the private lecture batch in Chrome). The npm dependency check is
clean.

**Parity** (`node scripts/desktop-selftest.mjs`). The app's self-test drives the real UI: it adds files through the
file input, clicks "Convert all", accepts OCR offers when the scenario asks for them, and clicks "Save to folder…".
The same scenarios run on the website build in Playwright, and every file is compared by SHA-256:

| Scenario | Files | Identical to website in WebKit | Identical to website in Chrome |
|---|---|---|---|
| Public PDFs (`fixtures/pdf/public`) | 30 | ✅ 30/30 | ✅ 30/30 |
| Public PDFs, every OCR offer accepted (6) | 30 | ✅ 30/30 | ✅ 30/30 |
| Public decks (`fixtures/pptx/public`, minus damaged/password) | 11 | ✅ 11/11 | ✅ 11/11 |
| Public decks, every OCR offer accepted (1) | 11 | ✅ 11/11 | ✅ 11/11 |
| 9 private lecture PDFs | 9 | ✅ 9/9 | ✅ 9/9 |
| 9 private lecture PDFs, every OCR offer accepted (5) | 9 | ✅ 9/9 | ✅ 9/9 |
| 9 private lecture decks | 9 | ✅ 9/9 | ✅ 9/9 |
| 9 private lecture decks, every OCR offer accepted (2) | 9 | ✅ 9/9 | ✅ 9/9 |

All outputs were saved to a folder by the app's native "Save to folder…". The private manifest
(`apps/desktop/selftest/lectures.private.json`) and all outputs (`fixtures/desktop/local/`) are git-ignored.

### Phase 2 results (native file handling)

**Worker-script CSP (gap closed):** `src/headers.rs` applies the website's own `apps/web/static/_headers` to every
response through Tauri's per-request hook (`on_web_resource_request`). So the app needs no custom protocol, keeps
the `tauri://localhost` origin, and shares one header file with the website. Cache-Control is left out, because the
app's files only change with an app update. Checked in WKWebView: the strict policy arrives on worker scripts,
`.mjs`, `.wasm` and traineddata, and a probe worker under `/_app/` can't `eval` or reach the network. Unit tests cover
the rule matching.

**Dock drop, Open With, File → Open… (⌘O):**
- The bundle declares the input types (`bundle.fileAssociations`: PDF, PowerPoint, Word, HTML, Markdown, text,
  images, audio, video, data) with rank *Alternate*. So Univerter appears under Open With without becoming anyone's
  default app. Folders use rank *None* (accepted on the Dock icon, never offered as an opener). Checked with Launch
  Services on a registered copy: Univerter was offered for PDF, PPTX, images and MP3; Preview and PowerPoint stayed the
  defaults. The debug copy was unregistered afterwards.
- Files arrive as macOS "open documents" events (`RunEvent::Opened`) or from the ⌘O panel. `src/opened.rs` keeps them
  until a batch panel is on the page, so files sent during start-up aren't lost. Dropped folders are opened
  recursively with their structure, as on the website.
- The page gets a number per file, never a path.

**Save next to originals:** for files that came from a known place on disk, a "Save next to originals" button writes
results beside each original. It uses the website's `FolderSaver`, so it never overwrites anything, and collisions
become "name (1).ext". Rust allows writing only into the folder of a file the user handed over.

**App menu:**
- Univerter: About, Services, Hide, Quit.
- File: Open… ⌘O, Close Window.
- Edit: the standard text commands.
- View: Full Screen.
- Window: Minimize, Zoom.
- Help: Univerter Website and Source Code (open in the browser), and Privacy (in the app).

**Website build:** the desktop-only UI lives in `apps/web/src/lib/desktop/` and is rendered only under
`{#if __UNIVERTER_DESKTOP__}`. Compared with the build before phase 2, the website differs only in the batch panel's
chunk: two empty `{#if}` placeholders, plus the version stamp and the renamed chunks that follow from them. No desktop
code ships on the website (no desktop strings anywhere in the build).

**Parity:** the self-test gained scenarios that hand files to the running app through macOS
(`open -a Univerter.app …`, the same Apple Event as a Dock drop or Open With) and save next to the originals. It now
also fails when a scenario starts but never finishes. During phase 2 a page reload mid-scenario went unnoticed by the
app's harness and was caught only by the file comparison.

| Scenario | Files | Same as website in WebKit | Same as website in Chrome |
|---|---|---|---|
| Public PDFs / with every OCR offer (6) | 30 / 30 | ✅ 30/30 · 30/30 | ✅ 30/30 · 30/30 |
| Public decks / with every OCR offer (1) | 11 / 11 | ✅ 11/11 · 11/11 | ✅ 11/11 · 11/11 |
| Public PDFs and decks opened through macOS, saved next to the originals | 30 + 11 | ✅ 41/41 | ✅ 41/41 |
| 9 private lecture PDFs / with every OCR offer (5) | 9 / 9 | ✅ 9/9 · 9/9 | ✅ 9/9 · 9/9 |
| 9 private lecture decks / with every OCR offer (2) | 9 / 9 | ✅ 9/9 · 9/9 | ✅ 9/9 · 9/9 |
| Lecture PDFs and decks opened through macOS, saved next to the originals | 9 + 9 | ✅ 18/18 | ✅ 18/18 |

Other checks: `npm run check` passes. Unit tests pass (674). The browser suite's preview project passes (14). The
Rust tests pass (4). `check-deps`, `check-crates` and `cargo deny` are clean.

**Timing note:** app-side self-test times varied between 24 s and 82 s for the same lecture run and the same build.
An A/B run with the header hook switched off showed no difference (64 s and 64 s off, 63 s and 28 s on). The
variation came from two macOS background services, `mediaanalysisd` (Photos) and `fileproviderd` (iCloud Drive), using
about two cores during the runs.

**Left for phase 3 at the time:** final bundle ID, the `.dmg`, the universal release build, the updater and its
first-launch question, crate licence notices, and native window drops (all done in phase 3, below). Opened files are
read into memory whole, so very large videos are limited by memory, as on the website.

### Phase 3 results (packaging, updates, release builds, native window drops)

**Owner decisions:**
- Bundle ID `io.github.monroedb.univerter`, version 0.1.0.
- No GitHub Release until the owner approves; the release workflow only makes drafts.

**Packaging:**
- `node scripts/desktop-release.mjs` builds the universal app (x86_64 + arm64; `lipo -archs` checked) with an ad-hoc
  signature and the hardened runtime (`codesign --verify --deep --strict` passes), the `.dmg` (about 60 MB, with
  Univerter.app and an Applications shortcut), and the update archive.
- The update archive is signed with the update key, and its trusted comment binds `version:0.1.0`.
- The script writes `latest.json` (one universal archive for `darwin-aarch64` and `darwin-x86_64`) and
  `SHA256SUMS.txt`.
- Gatekeeper rejects the app (`spctl`), as expected for an app that isn't notarized: users take the one-time "Open
  Anyway" step, as `apps/desktop/release-notes.md` explains.
- The app now bundles `licenses/rust-crates.html` (generated by cargo-about 0.9.3, offline, failing on any unknown
  licence; 155 sections, no GPL, AGPL or LGPL), `THIRD_PARTY.md` and `LICENSE`. Help → Open-Source Licences opens them.
- Builds run outside `~/Desktop`: iCloud's file provider tags folders there with Finder attributes, and codesign
  refuses to sign an app that carries them.

**Updates (`src/updates.rs`):**
- First launch asks "Check for updates automatically?" (Check Automatically / Don't Check). The answer is stored in the
  app's settings and can be changed with *Univerter → Check for Updates Automatically*. *Check for Updates…* is always
  there.
- With automatic checks on, the app checks at most once a day. It looks hourly, so a Mac that stays awake still
  checks daily.
- An update is installed only after "Install and Restart", and only if its signature matches the key built into the
  app *and* was made for the version the manifest announces (`requireSignedVersion`).
- Test and spike runs never ask and never check.
- `scripts/desktop-update-test.mjs` runs the updater end to end against a local server (test builds only; release
  builds can't change where updates come from). Results:
  - 0.0.1 → 0.0.2 installs and restarts, and the updated app's signature verifies;
  - a tampered archive is refused ("signature verification failed");
  - a manifest announcing 0.0.3 for an archive signed as 0.0.2 is refused;
  - no test copy is left running.
- Not covered by automation: the first-launch question's window itself. It's on the manual checklist
  (`apps/desktop/README.md`).

**Update signing key:**
- The private key is at `~/.tauri/univerter-updater.key` (owner-only permissions, not in an iCloud-synced folder).
- Its random password is in the login Keychain (item "Univerter updater signing key").
- The public key is in `tauri.conf.json`.
- Backups and the two GitHub secrets are the owner's steps (README, "Update signing key").
- `.gitignore` excludes `*.key`. The local pre-push hook now refuses any pushed commit whose changes contain an
  encrypted Tauri key or a key/password assignment; tested with a fake key.

**GitHub Actions:**
- `desktop-check.yml` runs on every push to `desktop`:
  - npm and crate age checks, cargo-deny, the licence notices being up to date, and the Rust tests;
  - the universal app and `.dmg`;
  - the public parity self-test against the website in WebKit.
- `desktop-release.yml` runs on a pushed tag `desktop-vX.Y.Z`:
  - it checks that the tag matches the app version and that the signing secrets exist;
  - it runs the same checks, builds and signs, and runs the parity self-test;
  - then it creates a **draft** release; publishing is a manual step.
- Both use only GitHub's own actions, pinned to full commits of releases at least 14 days old (checkout 7.0.1,
  setup-node 7.1.0, cache 6.1.0), and Node 26.13.1.

**Native window drops:**
- Tauri's native drag and drop now handles drops on the window. The browser's own drop events no longer fire, because
  Tauri consumes the drag, so files can't arrive twice.
- Dropped files take the Dock-drop route, so their paths are known and "Save next to originals" works for them.
- The website's drop overlay ("Drop to add N files") is driven by enter/leave events that `src/desktop.js` replays.
- The self-test's `"via": "drop"` scenarios run the window's own drop handler and fail if the overlay never appears.
  A real mouse drag from Finder is on the manual checklist.

**Parity on this Mac** (macOS 27.2, system WebKit 22625; same self-test, final code). The public and lecture sets
each have 8 scenarios: file input, with every
OCR offer, opened through macOS, and dropped on the window, each saved to a folder or next to the originals.

| Build | Public (123 outputs) vs website WebKit / Chrome | Lectures (72 outputs) vs website WebKit / Chrome |
|---|---|---|
| Debug | ✅ 123/123 / ✅ 123/123 | ✅ 72/72 / ✅ 72/72 |
| Universal release | ✅ 123/123 / ✅ 123/123 | ✅ 72/72 / ✅ 72/72 |
| Universal release, Intel half under Rosetta | ✅ 123/123 / ✅ 123/123 | ✅ 72/72 / ✅ 72/72 |

**Found by the GitHub check (macOS 15), fixed on main (D26):**
- On the `macos-15` runner (macOS 15.8.2), the app turned **every PDF into an empty Markdown file**, with no error.
  Decks converted correctly. On that runner Safari.app is 27.2, but the system WebKit framework apps get is
  621.3.11, about Safari 18.6.
- Cause: pdf.js 6.5 (modern build) calls `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` directly. They are
  recent JavaScript built-ins this WebKit lacks. Every page failed, and the engine skipped failed pages, so the result
  was empty. The website ran the same code, so older Safari visitors got the same empty files.
- Fix (owner's decision): pdf.js's *legacy* build everywhere, same 6.5.438, website and app alike, plus a guard that
  shows an error instead of saving an empty file (`docs/DECISIONS.md` D26). Modern browsers were checked unchanged:
  465/465 outputs byte-identical in Chrome, Firefox and WebKit, timings within ±3.6%.
- The fix went to main (and the website) first, then main was merged into this branch.

**Incidents during phase 3 (fixed):**
- **iCloud copies again.** iCloud's file provider still manages the project folder despite its `.nosync` suffix, and it
  created 24 conflict copies ("name 2.ext") of files edited in this phase, plus `.git/index 2`. All were untracked and
  identical to, or older than, their originals; they were deleted. One of them (`capabilities/default 2.json`) broke a
  test build. Moving the project out of `~/Desktop` would stop this for good.
- **A stray app.** After that failed build, the runner started the plain release app (no test harness), which showed
  the first-launch question on the owner's screen. It was answered ("Check Automatically") and the app made one update
  check to GitHub. That settings file was removed, so the real first launch asks again. The runner now stops any app
  that doesn't announce the self-test within 60 seconds.

**Before 0.1.0 (2026-12-08):**
- **Icon:** design "A · Mint" (owner's choice): a full-bleed teal rounded square on Apple's grid (824 px body on a 1024 px
  canvas) with the website's ink "U". The old icon had transparent edges, so macOS 26+ showed it inside a grey bezel,
  and its 1024 px image had a cut-off second copy of the tile: Chrome tiles stale content into a screenshot when one page
  is resized between shots (the website's PWA icons had the same defect). Now every vector is rasterised by macOS's own
  SVG renderer (smooth, analytic antialiasing), sizes from 64 px up are area-filtered from the 1024 px master, and 16 and
  32 px use a hand-fitted drawing on whole pixels. The website's favicon and PWA icons use the same design.
- **.dmg window:** a Retina background (the icon, the wordmark, file-type chips, a curved arrow, "Drag to install") and
  icon positions in `tauri.conf.json`; `scripts/check-dmg.mjs` checks a built `.dmg` (both workflows run it).
- **Website:** a GitHub button and a "Mac app" link in the header, a /download/ page ("Coming soon" until the first
  release is public), Buy Me a Coffee links in the footer and on /download/. **App:** "Buy Me a Coffee…" in the Univerter
  menu and an About panel with clickable links. `.github/FUNDING.yml` shows a Sponsor button on the repository.

**Not done yet:**
- The GitHub secrets for the signing key, and a first draft release; both wait for the owner.
- A run of the release workflow; it needs those secrets.
- Opened files are read into memory whole.
