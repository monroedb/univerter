# @univerter/core

UI-free, engine-agnostic contracts and runtime. Everything else builds on this package; change it only through
the app (docs/DECISIONS.md D3).

## Adding or implementing a converter (engine agents)

1. **Spec** (`packages/engines/<engine>/src/specs.ts`): light metadata only. `import type` and `defineConverter`
   from `@univerter/core`, and a lazy loader: `engine: () => import('./engine.ts').then((m) => m.createX('png'))`.
   Never import engine code or libraries at the top of `specs.ts`: the registry is in the app shell.
2. **Engine** (`packages/engines/<engine>/src/**`): implement `Engine.convert(input, options, ctx)`.
   - Read bytes with `await input.blob.arrayBuffer()` or stream with `input.blob.stream()`.
   - Call `ctx.onProgress(fraction, label?)` often (it is throttled for you); check `ctx.signal` /
     `ctx.throwIfAborted()` in every long loop so cancel is prompt.
   - Return `OutputFile[]`: `{ path: replaceExtension(input.name, 'md'), type, blob }`. Several outputs are fine
     (`images/figure-1.png`); mark the main one `primary: true`.
   - Throw `new ConversionError(code, message?, { detail })` for expected failures (`password-protected`,
     `corrupt-input`, `unsupported-input`, `unsupported-browser`, `out-of-memory`…). The message is shown to users:
     plain words, no stack traces. Anything else you throw becomes `internal`.
   - **No network.** Load WASM, workers, fonts and models from our own origin (Vite `?url` imports, or files under
     `apps/web/static/engines/<engine>/` that the service worker caches on first use).
   - Engines run in a Web Worker: no `document`, no `window`. Use `OffscreenCanvas`, `createImageBitmap`, WebCodecs.
     If an engine truly needs the DOM, set `runsOn: 'main'` on its spec.
3. **Capability**: `spec.available()` for cheap browser checks; `engine.probe(input, options)` for per-file checks
   (e.g. `VideoEncoder.isConfigSupported`). Return `{ kind: 'fallback', engineId, downloadBytes }` when a larger
   fallback engine would be needed, so the UI can say so instead of failing.
4. **Memory**: give `estimatePeakMemory(bytes, options)` so the UI can warn before a file is too large.

## Modules

| Module | What it is |
|---|---|
| `formats.ts` | Format catalogue (`FormatId`, MIME, extensions, categories) and `detectFormat(name, mime, head?)` |
| `options.ts` | `OptionSchema` (select / multiselect / number / boolean / text, `visibleWhen`, `advanced`), `resolveOptions`, `parsePageRange` |
| `errors.ts` | `ConversionError`, `ErrorCode`, user-facing `ERROR_MESSAGES`, (de)serialisation across workers |
| `converter.ts` | `ConverterSpec`, `Engine`, `InputFile`, `OutputFile`, `ConvertContext`, `Support`, `defineConverter` |
| `registry.ts` | `Registry`: validation, `/convert/<from>-to-<to>/` routes, lookups by format/category |
| `naming.ts` | `replaceExtension`, `sanitizeFileName`, `NameAllocator` (`report (1).md`), `planOutputs` (single file vs folder per input) |
| `memory.ts` | `assessMemory`, `formatBytes` |
| `engine-host.ts` | `EngineHost`: loads/caches engines, resolves options, progress, cancel, output validation |
| `worker-runtime.ts` | `exposeEngineHost(registry)`: the worker side (Comlink) |
| `pool.ts` | `WorkerPool`: lazy workers up to `concurrency`, warm-engine reuse, cooperative → hard cancel, timeout, crash isolation |
| `executor.ts` | `Executor` interface (what the queue talks to), `MainThreadExecutor`, `RoutingExecutor`, `defaultConcurrency()` |

A future desktop app (Tauri) implements `Executor` with native engines; the queue and UI don't change.

## Tests

`npm test -w @univerter/core` (Vitest). `pool.test.ts` runs the real engine-host protocol over in-process
MessageChannel "workers", covering concurrency, progress, cancel (queued, cooperative, hard kill), timeout, crash,
engine-load retry and failure isolation.
