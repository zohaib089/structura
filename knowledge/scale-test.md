# Scale test: microsoft/vscode

Measured on 12 Dec 2026 (Europe/Lisbon). Docker was not used.

## Corpus

| | |
| --- | --- |
| Repository | `microsoft/vscode` |
| Commit | `95eb928f220c6d1a7cec3ebb0d1a942f67ec1597` (tip of `main` when fetched) |
| Location | `/workspace/scale-corpus/vscode`, outside every worktree, never committed |
| Size on disk | 433 MiB, 22,611 files |

How it was obtained: the codeload tarball download was refused with HTTP 429 (rate limit) three times, including through `gh api`. So the commit was fetched with `git fetch --depth 1 origin <commit>` into a scratch repository, exported with `git archive --format=tar.gz --prefix=vscode/` and extracted. The resulting archive is `/workspace/scale-corpus/vscode-95eb928f….tar.gz` (sha256 `97abaa7b…7570207`). It is a `git archive`, not the codeload tarball, so its bytes differ from that download, but the tree is the same commit.

## Machine

| | |
| --- | --- |
| CPU | Intel Xeon Processor, 8 CPUs |
| Memory | 15.6 GiB RAM, no swap |
| OS | Linux 6.12.115+ x64 |
| Node | v24.22.3 |

## Method

- CLI scan of the extracted tree, offline, `--no-cache`, output written outside the corpus. Engine defaults (`jobs: 4`).
- Wall time, CPU time and peak RSS come from `scripts/scale-test/measure.py`, which uses `wait4`/`ru_maxrss`, the same source as GNU `/usr/bin/time -v`. GNU time is not installed on this machine.
- Node and edge counts, file counts and graph size come from the written `graph.json` and the CLI summary.
- The hotspot came from `node --cpu-prof` on a subset: `vscode/src/vs/platform` (3,992 TypeScript files), because the full tree did not finish in a reasonable time before the fix.
- Each measurement is a single run, so treat differences of a few percent as noise.

## Results

### Full vscode tree

| Metric | Before the fix | After the fix |
| --- | --- | --- |
| Completed | **No.** Killed by hand after 1,681.5 s wall (28 min); no `graph.json` was written | **Yes** |
| Wall time | > 1,681.5 s | **511.2 s** (engine `elapsedMs` 509.0 s) |
| CPU time (user + sys) | 1,917.3 + 122.5 s at the kill | 708.8 + 42.5 s |
| Peak RSS | 2,862 MiB at the kill (still growing) | **3,844 MiB** |
| Files discovered / parsed | not recorded | 21,929 / 12,738 |
| Nodes / edges | none written | 216,504 / 648,595 |
| `graph.json` size | none written | 381,990,381 bytes (364 MiB) |

The baseline cannot be given a finish time. At the kill the process was CPU-bound on one thread (the main thread, about 60% of one CPU, with parse workers idle), which fits the hotspot below.

Two caveats on the "after" numbers:

- The scan skipped 4,169 files with the reason `memory-limit` (4,172 TypeScript files skipped in total, plus other languages). The per-worker memory limit (`workerMaxMemoryBytes`, 768 MiB) was hit, so the graph does not contain everything in the tree. This is worth a separate look.
- The first attempt at the "after" run (511 s later on) failed with `produced graph failed validation`, see the next section.

### Subset `src/vs/platform` (used for profiling and the byte comparison)

| Metric | Before | After |
| --- | --- | --- |
| Wall time | 116.1 s | **47.7 s** |
| Peak RSS | 1,777 MiB | 1,857 MiB |
| Files discovered | 4,823 | 4,823 |
| Nodes / edges | 70,827 / 192,068 | 70,827 / 192,068 |
| `graph.json` size | 106,627,056 bytes | 106,627,056 bytes |
| `graph.json` sha256 | `f3e6335d…00a5c5a` | `f3e6335d…00a5c5a` (identical) |

Speed-up on the subset: about 2.4x. Peak RSS went up by about 4%, because the quality index keeps per-edge data that the old code recomputed.

## Hotspot

On the subset profile, of about 116 s total, 36% was idle (waiting on workers) and the rest was dominated by quality scoring:

| Function | Share of profiled time |
| --- | --- |
| `collectQualityInputs` (`quality.ts`) | 21.5% |
| `collectCycles` (`quality.ts`) | 19.7% |
| garbage collector | 4.6% |
| `attachQuality` (`quality.ts`) | 3.7% |

`attachQuality` scores the project and then every folder, and each call walked the whole graph again and re-ran the strongly connected component search for cycles. The cost grew with the number of folders times the size of the graph, which is why the full tree did not finish.

## Fix

`packages/engine/src/graph/quality.ts`:

- A quality index is built once per graph: files, large functions, architecture findings, import edges and the whole-graph cycles.
- Each folder then gets its items by adding each item to its own folder and every ancestor folder. The work is proportional to items times path depth instead of items times folders.
- A cycle belongs to a folder when any of its files is in that folder, as before. Output order and scores are unchanged.
- `collectQualityInputs(graph, folder)` still works on its own for callers such as `qa.ts`.

A test checks that each per-folder score equals scoring that folder on its own, and the subset `graph.json` is byte-identical before and after.

### Bug found by the full scan

The first full scan after the fix ended with `produced graph failed validation`: a folder's cycle tip had `params.files` with more than 64 entries, and the graph schema allows at most 64 items in a message-parameter list. The vscode graph has import cycles that large. The tip's `files` list is now capped at 64 entries; the tip text is unchanged. A test covers a 70-file cycle. This only shows up on graphs with very large cycles, so the small corpus never hit it.

## Reproduce

```bash
npm run build
python3 scripts/scale-test/measure.py --label run -- node packages/cli/dist/bin.js scan /workspace/scale-corpus/vscode --out /workspace/scale-corpus/out/run --no-cache
```

## Follow-up: the 4,169 `memory-limit` skips

Same corpus and machine as above (vscode `95eb928f…`, 8 CPUs, 15.6 GiB, Node 24.22.3), same command, one full run each. The "before" run is the "after the quality fix" run above (main at `7bcd85c`/`894368a`).

### Root cause

The skipped files were ordinary files, not oversized ones: median 8.7 KB (the largest 1.0 MB), 4,164 TypeScript and 5 JavaScript, 3,812 of them under `src/vs/workbench`. None came before position 10,653 in path order, and after that point 37% of files were skipped. What they had in common was timing, not content.

The worker's budget check read `process.memoryUsage().rss`. Inside a worker thread that is the RSS of the whole process: the main thread, every other worker and the graph being built. Once the main thread had grown past the 768 MiB default, every file parsed afterwards was reported as `memory-limit`. The pool made it worse: it recycled a worker whenever the reported figure passed the cap, so after that point every file got a freshly started worker with a fresh WASM runtime.

### Fix

- The budget now counts the worker's own isolate (`heapUsed + external`, which includes WASM memory), through `isolateMemoryBytes()` in `adapters/isolate-memory.ts`. Parsing and the pool's recycle check both use it. A worker is still limited by its own memory, and the default and ceiling are unchanged.
- With every file parsed, `graph.json` grew past V8's string limit (about 512 MiB), and the scan ended with `Invalid string length`. The scan now builds the graph text in 4 MiB pieces, hashes and writes it piece by piece, and `ScanOutput.graphJson` joins the pieces only when read (with a clear error naming `graphPath` if the graph is too large for one string). Output bytes are unchanged, so the graph schema version is unchanged.

### Results (full vscode tree)

| Metric | Before | After |
| --- | --- | --- |
| Skipped, `memory-limit` | 4,169 | **0** |
| Files parsed (+ partial) | 12,738 (+ 50) | 16,903 (+ 54) |
| Skipped in total | 9,089 | 4,920 |
| Wall time | 511.2 s | **221.5 s** |
| CPU time (user + sys) | 708.8 + 42.5 s | 278.9 + 22.0 s |
| Peak RSS | 3,844 MiB | 4,382 MiB |
| Nodes / edges | 216,504 / 648,595 | 307,108 / 1,052,025 |
| `graph.json` size | 381,990,381 bytes | 612,043,407 bytes (584 MiB) |

The time dropped by more than half because workers are no longer restarted for every file. Peak RSS is higher because the graph now holds the 4,169 files that used to be dropped. The "after" run also writes `receipt.json`; the "before" run did not.

### Skips that remain (4,920)

| Reason | Files | Why |
| --- | --- | --- |
| `unsupported-language` | 4,911 | JSON, Markdown, images, shell and other types the engine has no parser for |
| `too-large` | 8 | TypeScript files over the 1 MiB `maxFileSizeBytes` limit |
| `symlink` | 1 | symbolic links are never followed |
| `memory-limit` | 0 | |

Nothing is reported as failed (0 `failed`).
