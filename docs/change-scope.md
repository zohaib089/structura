# Agent change-scope check

Did an agent stay inside its plan? The check compares a **plan** (the files it said it would touch) with a **change set** (what actually changed) and uses the scanned import graph to say how far each surprise reaches. It is deterministic, offline and read-only: no model, no network, and the only subprocess is a read-only `git diff` when a git range is given.

One core function, `checkChangeScope` in `packages/engine/src/graph/change-scope.ts`, backs three surfaces:

| Surface | Use |
| --- | --- |
| CLI `atlasmith change-scope` | local runs and CI gates |
| MCP tool `change_scope_check` | an agent checks itself before it reports done |
| `report.json` section `changeScope` | `atlasmith scan --report` with a plan and a change set |

## Plan

Entries are repo-relative and anchored at the repo root, so `index.ts` means the root file only, not every `index.ts`.

* a literal file: `src/auth/login.ts`
* a directory (covers everything below it): `src/auth` or `src/auth/`
* a glob: `src/**/*.test.ts`, `docs/*.md`, `src/a.t?`

A plan file is plain text (one entry per line, lines starting with `#` are comments) or JSON (an array of strings, or an object with a `plan` or `files` array). Entries are normalised, de-duplicated and sorted. Negations (`!x`) and entries that leave the repo (`../x`) are usage errors.

## Change set

* `--diff <file>` or the MCP `diff` argument: a unified diff. `git diff` output is fully understood: added and deleted files, renames and copies (including 100% renames with no hunks), mode-only and binary changes, quoted paths with escapes. Plain `diff -u` output (with or without `a/` `b/` prefixes and timestamps) works too. Hunks are skipped by line count, so a removed line that starts with `--- ` is not mistaken for a file header.
* `--range base..head` (or `base...head`): read with `git diff --name-status -z -M` in the current directory. The range may contain only ref characters; options and whitespace are refused.
* MCP only: `files`, a plain list of changed paths, each counted as modified.

## Result

* `outOfPlan`: changes not covered by the plan, each with its `impact`
  * `direct`: files that import the changed file (count, and the first paths by depth then name)
  * `transitive`: files reached through two or more import hops, within `--depth` (default 3, max 16)
  * `inGraph`: false when the path is not a file node in the graph (a new file, or a graph from the other side of the change)
* `inPlan`: changes the plan covers
* `untouchedPlan`: plan entries that matched no changed path (information only, never a failure)

Impact reuses the existing import and reexport walk behind `atlasmith impact` and `impact_lite`. Other changed files are not counted as dependents of each other. Ordering is stable: changes by path, plan entries in code-unit order, dependents by depth then path.

### Renames and deletes

* A rename is **in plan only if both** its old and new path are covered. Moving `a.ts` to `b.ts` with only `b.ts` planned is reported (as `R a.ts -> b.ts`).
* A rename's impact is the union of the dependents of the old and the new path.
* A deleted or renamed-away file is missing from the graph of the tree after the change, so without more input it shows `inGraph: false` and no dependents.
* **Base graph.** Give the graph of the tree *before* the change and those files get a real radius. For each path of a change, the head graph is used when it has that file; otherwise the base graph is used when it has it. Dependents are then walked on that graph. Each `impact` has `radiusFrom`: `head`, `base`, or `head+base` (a rename whose new path is in the head graph and whose old path is only in the base graph). `inGraph` is true when either graph has the file. Without a base graph, `radiusFrom` is always `head`, as before.
  * CLI: `--base-graph <graph.json>`, or `--base <ref>` to export the ref with a read-only `git archive` into a temporary directory, scan it and remove it. Nothing is checked out.
  * MCP: `baseGraphPath` (a path to a graph.json). No git.
  * Report: `scan --report --scope-base-graph <file>` or `--scope-base <ref>`.

## CLI

```sh
atlasmith change-scope [<path|glob>...] [--plan <file>] (--diff <file> | --range <base..head>)
                       [--graph <path>] [--base-graph <graph.json> | --base <ref>]
                       [--depth <n>] [--top <n>] [--json] [--warn-only]
```

| Exit | Meaning |
| --- | --- |
| 0 | nothing changed outside the plan, or `--warn-only` was given (a warning goes to stderr) |
| 2 | usage error: no plan, no change set, both a diff and a range, both `--base-graph` and `--base`, unknown `--base` ref, unreadable file, bad range or option, unreadable graph |
| 5 | files changed outside the plan |

`--json` prints the result object. Human output lists each out-of-plan change with its dependents, then the untouched plan entries. A radius taken from the base graph says "from the base graph" (or "from the head and base graph").

## MCP

`change_scope_check` takes `plan` (required), `diff` and/or `files` (at least one), and optional `depth`, `top` and `baseGraphPath` (graph.json from before the change). It returns the result object. It does not run git: pass the diff text. Errors come back as tool errors.

## Report section

```sh
atlasmith scan . --report --scope-plan plan.txt --scope-range origin/main..HEAD
atlasmith scan . --report --scope-plan plan.json --scope-diff changes.diff
```

The section is present only when a plan and a change set were both given (giving one without the other is a usage error, as is giving either without `--report`). The report schema moved to 1.2.0 for this section and to 1.3.0 when `impact.radiusFrom` was added (both additive; older reports stay valid, and 1.2.0 sections simply lack `radiusFrom`). Add `--scope-base-graph <file>` or `--scope-base <ref>` to get base-graph radii for deleted or renamed-away files. The section has `source` (`kind` and the range when one was used), `plan`, `changedFiles`, `depthLimit`, `inPlan`, `outOfPlan` and `untouchedPlan`. `graph.json` is unchanged: no schema bump.
