# Architecture diff

A before-and-after comparison of two graphs: what a pull request changed about the structure of the code, not just its text. The engine computes it, the CLI prints it, and the API serves it to the dashboard.

## What it reports

| Section | Meaning |
| --- | --- |
| `edges` | Import and reexport dependencies added and removed. An edge is identified by (importing path, type, target path or `<ecosystem>:<package>`), so a line move or a renumbered node id is not a change. Calls between symbols are not included. |
| `cycles` | File-level import cycles (strongly connected components) that exist only in head (`introduced`) or only in base (`resolved`). A cycle is identified by its full set of member files, so a cycle that gains or loses a member shows up as one resolved and one introduced. |
| `violations` | Architecture findings from `graph.architecture.findings` that are only in head (`introduced`) or only in base (`fixed`). Identified by (from module, to module, edge kind, file, rule); the line number is reported but never decides identity. `base.architecture` and `head.architecture` say whether each side had a config; without one on a side, every finding on the other side counts as new or fixed. |
| `modules` | Coupling per module, only for modules whose numbers changed (or that appeared or disappeared). `fanIn` is the number of other modules that depend on this one, `fanOut` the number it depends on, `instability` is `fanOut / (fanIn + fanOut)` (0 when isolated, 4 decimals). Each metric has `base`, `head` (`null` when the module is missing on that side) and `delta`. |
| `summary` | Counts for all of the above. They stay exact even when the edge lists are capped. |

Modules are the declared architecture modules (`file.module`, files outside every module are `(unassigned)`) when either graph has any; otherwise the top-level folder of each file (`.` for files at the root). `moduleSource` says which.

The output is deterministic: every list is sorted by code-unit order, there are no timestamps, and the same two graphs always give byte-identical JSON. `format` is the version of this document's shape (currently `1`); it is independent of the graph.json schema version, and no graph.json change was needed.

## CLI

```
atlasmith diff --base <ref|dir|graph.json> [--head <ref|dir|graph.json>]
               [--json] [--max-edges <n>] [--fail-on-new-cycles] [--fail-on-new-violations]
```

- Each side is, in order: an existing **graph.json** file, an existing **directory** (scanned in place), or a **git ref** in the repository at the current directory. A ref is exported with `git archive` into a temporary directory and scanned there; nothing is checked out and the working tree is not touched.
- `--head` defaults to the current directory. Scans made by `diff` do not use caches and honour the declared architecture config found in each tree.
- `--json` prints the diff object on one line. The default is a plain-text report (the first 50 added and removed edges, then "N more").
- `--fail-on-new-cycles` / `--fail-on-new-violations` exit `4` (after printing) when the diff introduced a cycle or a rule violation. Without them the exit code is `0`. Usage errors, unreadable graphs and unknown refs exit `2`.

Example:

```
atlasmith diff --base origin/main --head HEAD --fail-on-new-cycles
```

## PR check action

`atlasmith-check` already scans the base and the head of a pull request; it now also runs `atlasmith diff` on those two graphs and appends the report to the job summary. Set `fail-on-new-cycles: true` to fail the job on a new import cycle (the output `diff_exit` is `4` then). If the CLI has no `diff` command or the base scan failed, the diff is skipped with a warning.

## API

`GET /api/workspaces/:workspaceId/scans/:scanId/diff?base=<baseScanId>[&maxEdges=<n>]`

`:scanId` is the **head** scan. Needs a session (`401` without one). Both scans must be readable by the caller under the project access rule used by every scan route (workspace member; restricted projects only for owners, admins and listed members). Denied access, an unknown scan and a workspace you are not in all answer `404`.

| Status | When |
| --- | --- |
| `200` | Diff computed. |
| `400` | `base` is missing, `maxEdges` is not an integer from 1 to 100000, or the scans are not both attached to the same project. |
| `404` | Workspace or either scan not found or not accessible; or a scan has no graph (failed). |
| `409` | A scan is still `queued` or `running` (`scanId` and `status` in the body). |

Response:

```jsonc
{
  "success": true,
  "projectId": "…",
  "base": { "scanId": "…", "createdAt": "2026-12-01T00:00:00.000Z" },
  "head": { "scanId": "…", "createdAt": "…" },
  "diff": { /* GraphDiff, see above */ }
}
```

`diff` is the object documented above; the TypeScript types are `GraphDiff` and friends, exported from `@atlasmith/engine`.

## Golden fixture

`packages/test-fixtures/diff-mini/{base,head}` are two tiny repositories with an `atlasmith.yml`; `expected/diff.json` is the diff between them (schema versions are masked). It covers a resolved cycle, a new cycle, a fixed and two new violations, and coupling changes. After an intended change, regenerate it with `UPDATE_DIFF_GOLDEN=1 node --import tsx --test packages/engine/src/graph/diff.test.ts` (run from `packages/engine`).
