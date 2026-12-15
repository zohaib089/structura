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

## Benchmark of the in-browser scan (P6, main 939e569)

### Method

- Each repo was exported at a pinned commit as a zip with one top-level folder (`git archive --prefix=<name>/`, the
  GitHub download layout) and fed to the real page `/{locale}/scan` through the zip input
  (`[data-testid="zip-input"]`), in Playwright Chromium, Firefox and WebKit. The zip path and the folder path share
  the same worker, filters and `browserScan` call.
- The script is `scripts/browser-scan-bench/bench.mjs`. It is manual only; no npm script or workflow runs it.
  It wraps `window.Worker` before the page loads and records the scan worker's reply, so the raw `graphJson`
  can be saved even when the page cannot show it.
- Wall time: `workerMs`, from the page posting the request to the worker to the worker's final reply (listing,
  unpacking, reading and scanning). `uiWallMs` also includes the viewer's parse of the result. The page's own
  "Took" figure (`stats.elapsedMs`) starts after listing.
- Peak memory: summed RSS of all browser processes started by the run (descendants of the script, read from
  `/proc/<pid>/status`), sampled every 200 ms. The same method is used for all three browsers, so the numbers
  compare across browsers; they include the browser's baseline (shown separately). `performance.measureUserAgentSpecificMemory`
  is not available because the dev server is not cross-origin isolated. The CDP `Performance.getMetrics` heap
  value covers only the page's main isolate, not the scan worker, so it is not used.
- One run per repo and browser (repeats capped to keep the run lean).
- Server reference: `atlasmith scan <dir> --no-cache` from the CLI built at 939e569. Because the browser drops
  sensitive files and default-ignored files before the engine sees them (the CLI lists them as skipped nodes), a
  second CLI scan was run on a copy with exactly those files removed by the page's own `skipReason`
  (`apps/web/src/browser-scan/filters.ts`).

### Environment

- Box: 8 CPUs (Intel Xeon), 15.6 GiB RAM, no swap, Debian 13, Node 24.22.3.
- Playwright 1.64: Chromium 156.0.8078.4 (headless shell), Firefox 157.0, WebKit 27.2 (Playwright's Safari engine,
  not Safari itself). WebKit needed extra system libraries (`playwright install-deps webkit`).
- Web app: Vite dev server (`apps/web`, port 4173).

### Repos

| Size | Repo | Commit | Files in tree | Bytes in tree | Files after browser pre-filter | Bytes after pre-filter |
|---|---|---|---|---|---|---|
| small | pallets/flask | `49943b5a94413a530761350f04e896f76e8d620e` | 236 | 1,787,493 | 235 | 1,787,460 |
| ~5k (actually 7.1k) | django/django | `976cd713ffcff77d5b51a445c52d17818ff56b6e` | 7,109 | 46,506,571 | 7,103 | 46,176,611 |
| ~20–50k | microsoft/vscode | `95eb928f220c6d1a7cec3ebb0d1a942f67ec1597` (cached from the #152 scale test) | 22,611 | 381,240,487 | 21,876 | 365,117,981 |

No cached repo of about 5k files was on the box, so django (7.1k) was used as the middle size.

### Results

| Repo | Browser | Scan time (worker) | Until shown (UI) | RSS baseline | Peak RSS | Files read (page) | graph.json bytes | Outcome |
|---|---|---|---|---|---|---|---|---|
| flask | Chromium | 0.83 s | 1.30 s | 497 MiB | 575 MiB | 91 | 1,793,885 | shown |
| flask | Firefox | 1.20 s | 1.56 s | 873 MiB | 1,037 MiB | 91 | 1,793,885 | shown |
| flask | WebKit | 0.89 s | 1.33 s | 569 MiB | 795 MiB | 91 | 1,793,885 | shown |
| django | Chromium | 16.1 s | 18.6 s | 494 MiB | 1,485 MiB | 3,085 | 68,558,663 | scan ok, viewer refused the graph |
| django | Firefox | 23.2 s | 25.0 s | 877 MiB | 1,783 MiB | 3,085 | 68,558,663 | scan ok, viewer refused the graph |
| django | WebKit | 17.2 s | 20.1 s | 565 MiB | 2,357 MiB | 3,085 | 68,558,663 | scan ok, viewer refused the graph |
| vscode | Chromium | 197.0 s | 197.1 s | 501 MiB | 5,687 MiB | n/a | 612,042,737 (CLI) | failed: graph too large for one string |
| vscode | Firefox | skipped | | | | | | same hard failure expected; usage budget |
| vscode | WebKit | skipped | | | | | | same hard failure expected; usage budget |

"Files read (page)" is the page's own count of files the engine opened (source files it parsed or checked).

vscode input notes:
- A deflated vscode zip was refused in 0.3 s with "This zip unpacks to far more than its size": at least one entry
  over 1 MiB compresses better than 200:1, so the zip-bomb guard fires on a genuine repository. The run above used a
  stored (uncompressed) zip, 386 MB.
- The failure message says "read /vscode/.atlasmith/graph.json instead", a CLI hint that means nothing in the browser.

### Byte identity

| Repo | Browser output sha256 | CLI, full tree | CLI, tree minus browser pre-filter |
|---|---|---|---|
| flask | `0f1b9723…cee813` (Chromium, Firefox, WebKit identical) | `05449065…fa11da` | `0f1b9723…cee813` |
| django | `04fa48a2…43eb10` (Chromium, Firefox, WebKit identical) | `508d1b56…652cc9e` | `04fa48a2…43eb10` |
| vscode | none (scan failed before returning a graph) | `f08a178e…8907b` | `74055c52…d5a4c8` |

- Against the full tree the browser output differs, but only by design: flask loses the skipped node for
  `tests/test_apps/.env` and its `contains` edge (plus the matching coverage counts); django loses 6 default-ignored
  or sensitive files (`.min.js`, `.map`, one sensitive file).
- Against the same tree minus those pre-filtered files, flask and django are byte-identical in all three browsers.
- vscode could not be compared: the engine builds the graph as pieces but `ScanOutput.graphJson` joins them into one
  string, and 612 MB is over the JS string limit (about 512 MiB, `0x1fffffe8` characters).

### Bugs found (not fixed here)

1. **Viewer rejects import self-edges.** django's graph has 7 `imports` edges whose source equals its target
   (for example `django/conf/__init__.py` importing `django.conf`). `apps/web/src/viewer/read-graph.ts` treats every
   self-edge except a `calls` self-edge as invalid, so the page says "The scan finished, but the result could not be
   shown." The engine accepts these edges (its quality code counts self loops as cycles). Any repo with a module that
   imports itself hits this, in the browser scan and when such a graph.json is opened in the viewer.
2. **Large graphs cannot leave the worker.** `graphJson` is one string, so graphs over about 512 MiB fail, as vscode
   did after 197 s and 5.7 GiB peak RSS.
3. **Zip-bomb guard false positive** on a real deflated vscode zip (above).

### Recommended browser limits

- **50,000 files / 1 GiB is not right.** vscode, at 21.9k files and 365 MB after the pre-filter (well inside both
  limits), already fails, and it peaked at 5.7 GiB RSS. Peak memory grows much faster than input size: about
  0.1 GiB over baseline for flask (1.8 MB), about 1–1.8 GiB for django (46 MB), 5.2 GiB for vscode (365 MB).
- The binding constraint is the graph size and memory, not the file count. graph.json was about 1.0x the source
  bytes for flask and 1.5x for django, 1.7x for vscode.
- Suggested limits until bugs 1 and 2 are fixed and the viewer path is measured again:
  - Chromium: 5,000 files or 32 MiB of source.
  - Firefox: 5,000 files or 32 MiB of source.
  - WebKit/Safari: 4,000 files or 24 MiB of source (highest memory of the three on django: 2.4 GiB peak).
  These keep a typical scan under about 1.5 GiB peak and the graph well under the viewer's 150 MiB cap, and they
  leave room for phones and laptops with less memory than this box.
- Even inside those limits, a repo with an import self-edge cannot be shown until bug 1 is fixed.

### Caveats

- One run per cell; timings vary with box load (other agents share the box).
- Headless Playwright browsers on Linux; real Safari and real desktop Chrome/Firefox may differ, and phones are not measured.
- RSS sums processes and includes shared pages, so it overstates unique memory somewhat.
- Only the zip input was measured. The folder input (`webkitdirectory`) and File System Access go through the same
  worker after listing, but listing cost can differ.
- Vite dev server, not the production build.
- vscode on Firefox and WebKit was skipped: Chromium already showed a hard failure that does not depend on the
  browser, each run takes over 3 minutes and about 6 GiB, and weekly usage was close to the stop.
