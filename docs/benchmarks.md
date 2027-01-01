# Public scale benchmark

`npm run bench` shallow-fetches a fixed list of real open-source repositories at pinned commits into a cache outside the repository (`../.scale-bench-cache` by default), then scans each one with the built CLI once cold and once warm.

- **Cold**: a fresh scan cache directory.
- **Warm**: the same cache directory, immediately after the cold run.
- Wall time and peak RSS come from `scripts/scale-test/measure.py`, which reports the scanned CLI process's `ru_maxrss`, the same "Maximum resident set size" as `/usr/bin/time -v`. GNU time is not installed on this machine.
- Files, nodes and edges come from `graph.json` (`summary.files`, `nodes`, `edges`). LOC is the sum of `lineCount` over file nodes; files the scanner skipped (unsupported languages, for example) have no line count and add nothing. Graph size is the byte size of `graph.json`.

## Results

| Repo | Size | Language | Files | LOC | Nodes | Edges | Cold wall | Warm wall | Cold peak RSS | Warm peak RSS | graph.json |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| pmndrs/zustand | small | TypeScript | 142 | 10,297 | 412 | 1,338 | 0.95 s | 0.59 s | 207 MiB | 149 MiB | 613,837 B |
| expressjs/express | medium | JavaScript | 222 | 22,824 | 925 | 1,576 | 1.28 s | 0.68 s | 204 MiB | 184 MiB | 865,792 B |
| psf/requests | medium | Python | 123 | 12,085 | 1,288 | 2,011 | 0.85 s | 0.64 s | 181 MiB | 149 MiB | 1,165,496 B |
| gin-gonic/gin | medium | Go | 134 | 27,483 | 217 | 966 | 0.55 s | 0.56 s | 160 MiB | 165 MiB | 408,977 B |

Machine:

| | |
| --- | --- |
| CPU | Intel(R) Xeon(R) Processor |
| Cores | 8 |
| RAM | 15.63 GiB |
| OS | linux 6.12.115+ |
| Node | v24.24.0 |

Atlasmith commit: `4ea264548ecd9687dd53e582cf175c905775f3d8`.

## Pinned repositories

| Name | Repository | Ref | Commit |
| --- | --- | --- | --- |
| zustand | pmndrs/zustand | v5.0.16 | `382d29c485e67018c06e75ec7235130d0968522c` |
| express | expressjs/express | HEAD@2027-01-01 | `2b40687138943154feb41dbf378b3c795db54c72` |
| requests | psf/requests | HEAD@2027-01-01 | `c184a0aa7339f34552864ca8adcd1b9b5191e9ea` |
| gin | gin-gonic/gin | HEAD@2027-01-01 | `1e0a90bbf5ab102f80f1a133fbe9bd7c2f1c4295` |

The zustand pin is the golden corpus pin (v5.0.16). The other three are the default-branch commits returned by `git ls-remote <repo> HEAD` on 1 Jan 2027.

## Reproduce

```bash
npm ci --ignore-scripts
npm run build
npm run bench
```

`npm run bench -- --only zustand` runs one repository, which is what the manual `bench` workflow does. `--cache <dir>` changes the cache location and `--out <file>` changes the results file.

## Caveats

- Timings are single cold and warm runs on one machine, not averages. Expect variation between runs and machines.
- Peak RSS is the CLI process including its worker threads.
- Only small and medium repositories are included. Large and very large repositories were left out to keep the run small.
- Java is supported by the engine but is not in this run.
- No comparison with other tools is made.
- Nothing here ran in Docker.
