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
* A deleted or renamed-away file only has an impact radius if the graph still contains it. Point `--graph` at a graph scanned at the base commit to see who depended on a deleted file. `scan --report` uses the graph of the scanned tree, so deleted files show `inGraph: false` there.

## CLI

```sh
atlasmith change-scope [<path|glob>...] [--plan <file>] (--diff <file> | --range <base..head>)
                       [--graph <path>] [--depth <n>] [--top <n>] [--json] [--warn-only]
```

| Exit | Meaning |
| --- | --- |
| 0 | nothing changed outside the plan, or `--warn-only` was given (a warning goes to stderr) |
| 2 | usage error: no plan, no change set, both a diff and a range, unreadable file, bad range or option, unreadable graph |
| 5 | files changed outside the plan |

`--json` prints the result object. Human output lists each out-of-plan change with its dependents, then the untouched plan entries.

## MCP

`change_scope_check` takes `plan` (required), `diff` and/or `files` (at least one), and optional `depth` and `top`. It returns the result object. It does not run git: pass the diff text. Errors come back as tool errors.

## Report section

```sh
atlasmith scan . --report --scope-plan plan.txt --scope-range origin/main..HEAD
atlasmith scan . --report --scope-plan plan.json --scope-diff changes.diff
```

The section is present only when a plan and a change set were both given (giving one without the other is a usage error, as is giving either without `--report`). The report schema moves to 1.2.0 (additive; 1.0.0 and 1.1.0 reports stay valid). The section has `source` (`kind` and the range when one was used), `plan`, `changedFiles`, `depthLimit`, `inPlan`, `outOfPlan` and `untouchedPlan`. `graph.json` is unchanged: no schema bump.
