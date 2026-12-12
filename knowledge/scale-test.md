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
