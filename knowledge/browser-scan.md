# Browser scanning: the portable runtime (step two)

Step one (#160) put every source read behind `SourceFs`. Step two removes the remaining Node dependencies from
the scan path, so `@atlasmith/engine/browser-scan` can scan an in-memory tree with no `node:` import.

## Shape

- `scan/scan-core.ts` holds the whole scan (`scanWithPlatform(platform, root, options)`) and imports no `node:`
  module. `scan/scan.ts` is the Node entry: `scanRepository` = core + `nodeScanPlatform`. Deep imports of
  `dist/scan/scan.js` keep working.
- `runtime/platform.ts`: `EnginePlatform` = default `SourceFs`, path ops, grammar source, optional parse-worker
  host, engine version, memory usage, and optional Node services (caches, schema hash, output writes).
  - Node (`runtime/node-platform.ts` + `scan/node-scan-services.ts`): disk, native `node:path` (Windows unchanged),
    grammars from this package's dependencies, `worker_threads`, caches and atomic output writes as before.
  - Browser (`runtime/browser-platform.ts`): caller's `SourceFs`, POSIX paths, caller's grammar source, optional
    Web Workers, no caches and no files written.
  - Defaults (walk, safe-fs, `TreeSitterRuntime`, `ParsePool`) come from the installed platform. Node entry points
    install Node on import (package index, scan module, parse worker; the engine test script `--import`s it).
    The browser scan passes everything explicitly and never touches the default.
- Hashing: `runtime/hash.ts`. Pure-TS SHA-256 (`runtime/sha256.ts`) by default; Node installs `node:crypto`.
  Digests are identical (tested against `node:crypto`). WebCrypto is not used: its digest is async and every
  caller is sync.
- Parse pool: `ParsePool(size, limits, host)`; `ParseWorkerHost` is `worker_threads` on Node
  (`adapters/node-worker-host.ts`) or `webWorkerHost(() => new Worker(...))`. The worker loop is shared
  (`parse-worker-core.ts`); a Web Worker module calls `startBrowserParseWorker(source)`. Without a host the browser
  scan parses in-process (time budget still applies; memory budget is 0 = off outside Node).
- Grammars: `GrammarSource` supplies bytes (`nodeGrammarSource`, `bytesGrammarSource`, `urlGrammarSource`).
  `TreeSitterRuntime` checks every buffer against the SHA-256 pin before instantiating it, whatever the source.
  The browser pins are `adapters/grammar-pins.ts`, kept equal to `grammars.manifest.json` by a test (as are the
  bundled data lists in `src/data/` and `src/version.ts`).

## Checks

- `npm run check:browser-bundle` (CI job "Engine browser-scan bundle"): esbuild bundles `dist/browser-scan.js` for
  the browser and fails on any Node built-in import; then runs the bundle in a `vm` context with web globals only
  and compares its graph with the Node scan on every golden-corpus fixture (byte-identical).
- web-tree-sitter's own Node-only branch imports `module` and `fs/promises`; its `browser` field stubs them. The
  check lists these and allows them only from dependencies, never from engine code.

## Left for step three

- A real browser host: a `SourceFs` over the File System Access API or a dropped folder, a Web Worker module that
  calls `startBrowserParseWorker`, serving the WASM files, and a UI. None of it is in apps/web yet.
- Receipts in the browser (signing needs keys; `receipt-core.ts` is already portable) and a browser cache.
- A memory budget for browser workers (no per-isolate measure; only the time budget applies).
- A browser smoke test in a real engine (the CI check uses Node `vm` with web globals only).

## Step three: the web host (apps/web, `/{locale}/scan`)

The page scans a picked folder or a .zip entirely in the browser and opens the graph in the existing viewer. Nothing is uploaded (that is P5).

- Input (`apps/web/src/browser-scan/`): a folder from `showDirectoryPicker` (fallback: `<input webkitdirectory>`) or a .zip read with fflate. File names are filtered before any file is opened or unpacked: `.git`, the engine's default ignore list, and the sensitive-file names (`.env*`, keys, certificates). `tests/unit/browser-scan-paths-filters.test.ts` fails if these lists drift from the engine's. Project rules (`.gitignore`, the Atlasmith ignore file) are applied by the engine while it walks the tree; for a zip, files matched only by those rules are unpacked but never read by the engine.
- Zip safety: refuses absolute paths, `..`, drive letters and control characters (the whole archive); caps entries (250,000), archive size, files and source bytes; refuses a large entry that claims to shrink by more than 200x; decides everything from the zip index before unpacking, so skipped entries cost nothing.
- Limits: 50,000 files or 1 GiB of source. Above that the page stops before reading and points to `npx atlasmith scan .`.
- Worker: `scan.worker.ts` lists the input, builds a `SourceFs` over the picked files (bytes are read when the engine opens a file) and calls `browserScan`. Parsing runs in that same worker. The wasm files are served by Vite (`?url` imports from `web-tree-sitter` and `@vscode/tree-sitter-wasm`) and are still checked against the engine's SHA-256 pins. Cancel terminates the worker.
- Progress is the number of files the engine has opened out of the files that passed the filters. The engine has no progress callback.
- Not in the browser scan: receipts, caches, and a memory budget (as in step two).
