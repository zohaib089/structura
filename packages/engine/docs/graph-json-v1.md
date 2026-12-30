# graph.json v1

`graph.json` is the deterministic, closed, brand-free output of a scan. It is source-text-free except for the optional sanitised `docSummary` field, a narrow named exception that may carry the first sentence of a doc comment or docstring (never source code).
Run metadata (time, tool version, absolute paths, memory) goes to `run.json` and to `--json` stdout, never into this file.

- Schema id: `urn:repo-graph:schema:graph:1` (brand-free).
- `schemaVersion`: semver string `1.17.0` (major 1). A greater major is refused (`GraphVersionUnsupported`, CLI exit 2). The same major with a higher minor is accepted: unknown properties are stripped, unknown kind/type values are kept as generic nodes or edges. A 1.17.0 reader accepts 1.0.0–1.16.0 documents (all new fields are optional). A 1.16.0 reader loading a 1.17.0 document sets `newerMinor`.
- UTF-8 without a BOM, 2-space indent, `\n` line endings, exactly one trailing `\n`.
- Property order is the order in this document. Nodes are sorted by `id`. Edges are sorted by `(source, type, target, span.start.line, span.start.col)` in UTF-16 code-unit order (`contains` edges have no span and sort as line 0, column 0). `localeCompare` is never used.
- `additionalProperties` is false everywhere. The only open object is optional `extensions`, whose keys match `^[a-z][a-z0-9-]*:[A-Za-z0-9._-]+$`.
- Maps are arrays of objects. There are no data-dependent object keys.
- The reader rejects `__proto__`, `constructor` and `prototype` keys, and nesting deeper than 64. Invalid documents fail as a whole. The first 20 problems are reported as JSON pointers.

## Document

```json
{
  "schemaVersion": "1.17.0",
  "summary": { "nodes": 4, "edges": 3, "files": 1 },
  "coverage": {
    "files": { "discovered": 1, "parsed": 1, "partial": 0, "failed": 0, "skipped": 0, "ignored": 0 },
    "byLanguage": [{ "language": "typescript", "parsed": 1, "partial": 0, "failed": 0, "skipped": 0 }],
    "skipped": [],
    "failed": [],
    "ignored": [],
    "unresolved": [{ "reason": "not-found", "count": 1 }],
    "accounting": { "discovered": 1, "accounted": 1 }
  },
  "nodes": [
    { "id": "dir:.", "kind": "directory", "path": ".", "label": "." },
    { "id": "file:app.ts", "kind": "file", "path": "app.ts", "label": "app.ts", "language": "typescript", "lineCount": 1, "parse": { "status": "parsed" } },
    { "id": "sym:app.ts#main", "kind": "symbol", "file": "file:app.ts", "label": "main", "symbolKind": "function", "exported": true, "span": { "start": { "line": 1, "col": 1 }, "end": { "line": 1, "col": 20 } } },
    { "id": "unresolved:app.ts::missing", "kind": "unresolved", "label": "missing", "reason": "not-found" }
  ],
  "edges": [
    { "source": "dir:.", "type": "contains", "target": "file:app.ts", "provenance": "EXTRACTED" },
    { "source": "file:app.ts", "type": "contains", "target": "sym:app.ts#main", "provenance": "EXTRACTED" },
    { "source": "file:app.ts", "type": "imports", "target": "unresolved:app.ts::missing", "provenance": "EXTRACTED", "span": { "start": { "line": 1, "col": 25 }, "end": { "line": 1, "col": 42 } }, "specifier": "missing" }
  ]
}
```

`summary.files` counts file nodes. `summary.nodes` and `summary.edges` count the arrays.

## Spans

`{ "start": { "line", "col" }, "end": { "line", "col" } }`. Line and column are 1-based. Column counts UTF-16 code units. `end` is exclusive.

`web-tree-sitter` 0.27 reports `startPosition.column` and `startIndex` in UTF-16 code units (the same index `String.prototype` uses), not UTF-8 bytes and not Unicode code points. The conversion into a graph span is `line = row + 1`, `col = column + 1`, applied after a leading BOM has been stripped. Fixtures under `schema-fixtures/spans/` lock this:

- an emoji (two UTF-16 code units, four UTF-8 bytes) advances the column by two;
- a CJK ideograph advances it by one;
- a combining mark advances it by one code unit of its own;
- a ZWJ family emoji advances it by the UTF-16 length, not the code-point length;
- `\r\n` is one line break;
- a lone `\r` is not a line break;
- a leading BOM is not counted once the decoder has stripped it. The raw parser does count a BOM that is left in the string, which is why the decoder strips it first.

`lineCount` is the number of `\n` bytes plus one, after the BOM strip. It is null when the file was not decoded. Invalid UTF-8 is decoded with U+FFFD and the file node gets `"decoding": "lossy"`.

## Identifiers

No hashes.

| Node | Id |
| --- | --- |
| directory | `dir:<relpath>` (root is `dir:.`) |
| file | `file:<relpath>` |
| symbol | `sym:<file relpath>#<Qualified.name>` |
| external | `ext:<ecosystem>:<package root>` (`ext:npm:@scope/pkg`, `ext:node:fs`, `ext:pypi:os`) |
| unresolved | `unresolved:<importer relpath>::<specifier>` |

`relpath` is POSIX, NFC, with no `.` or `..` segments and no backslash or control characters. A path that cannot be represented is skipped with reason `unrepresentable-path`. A second path that normalises to the same id is skipped with reason `id-collision`.

Symbol duplicates of the same qualified name in one file are `~2`, `~3`, … The first keeps the plain id. The default export uses `#default`. A symbol with no name uses `#<anonymous:N>`.

External names are package roots: `lodash/fp` is `lodash`, `fs/promises` and `node:fs` are `fs`.

## Nodes

Kinds: `directory`, `file`, `symbol`, `external`, `unresolved`.

- directory: `id`, `kind`, `path`, `label` (last segment, `.` for the root).
- file: `id`, `kind`, `path`, `label`, `language`, `lineCount`, `parse`, optional `decoding`, optional `entryCandidate`, optional `entryCandidates`, optional `module`, optional `docSummary`.
- symbol: `id`, `kind`, `file`, `label`, `symbolKind`, `exported`, `span`, optional `parent`, optional `paramCount`, optional `scope`, optional `mutable`, optional `stateKind`, optional `docSummary`.
- external: `id`, `kind`, `ecosystem`, `label`.
- unresolved: `id`, `kind`, `label`, `reason`.

`language` is `c`, `cpp`, `csharp`, `dart`, `go`, `java`, `javascript`, `kotlin`, `lua`, `php`, `python`, `ruby`, `rust`, `scala`, `swift`, `typescript`, `vue`, or `null`.

`parse.status` is `parsed`, `partial`, `failed`, or `skipped`. `parsed` has no reason. The other statuses require one.

### symbolKind

`class`, `default`, `enum`, `function`, `interface`, `namespace`, `type`, `unknown`, `variable`.

### Function inventory

- `parent`: optional symbol id of the enclosing class, namespace, or outer function. `contains` already links the child; the id is persisted so a viewer does not re-parse qualified names. Omitted at file top level.
- `paramCount`: optional integer ≥ 0, written only on `function` (and `default` when it is a function). Count formal parameters as written, including Python `self` / `cls` and optional or default parameters. Exclude a TypeScript `this` parameter. One destructured pattern counts as one.

Nested named functions and nested `const fn = () => {}` / `def` are emitted (qualifiedName `outer.inner`). Function-local non-function bindings are not.

### State annotations

Optional fields on state-bearing **symbol** nodes only (never directories or externals; functions do not carry them). `"local"` scope is reserved for a later minor and is not emitted in v1.1.

| Field | Values | When written |
| --- | --- | --- |
| `scope` | `module`, `class`, `instance`, `global` | State symbols only. |
| `mutable` | boolean | Binding mutability, not deep immutability of a `const` object. |
| `stateKind` | `binding`, `ref`, `reactive`, `computed`, `prop`, `store`, `provide`, `inject` | Written for Vue / Pinia / provide-inject. Omit for ordinary TS/JS/Python bindings (readers treat missing as `binding`). |

There are no `reads` or `writes` edges in v1.1.

### docSummary

Optional first sentence of a doc comment or docstring, on **file** nodes and on **function**, **class**, and **default** symbol nodes.

- Break on `. `, `? `, `! `, or a newline; never a second sentence.
- Hard cap of 160 Unicode code points (`truncateCodePoints`). If the cap would cut through a non-whitespace token, the field is omitted rather than stored mid-word.
- Secret detection (`looksSecret`) runs on the whole sanitised sentence **before** truncation, so a secret past the 160-code-point mark still causes omission.
- Bidi and C0/C1 controls, zero-width characters (U+200B, U+200C, U+200D, U+2060, U+FEFF) and the soft hyphen U+00AD are deleted; the text is NFKC-normalised. Both steps run before detection and again on the output.
- `<` and `>` are stripped. Summaries that contain an email address or a phone number are omitted.
- If `looksSecret` matches, the field is **omitted** (the graph never stores `[redacted]` as a summary).
- Sources: JSDoc/TSDoc immediately preceding the declaration; Python function, class, and module docstrings (the first statement); Vue: a leading `<!-- -->` in the SFC, then script-block JSDoc, then JSDoc on the default export. Not arbitrary mid-file comments, and not `@example` bodies.
- Off by default. `--doc-summaries` opts in and writes sanitised `docSummary` fields. `--no-doc-summaries` remains accepted as a no-op (summaries are already off unless `--doc-summaries` is set; if both flags are passed, summaries stay off). API / workspace scans never write `docSummary`, even if a caller asks for it.

This is the only named exception to the source-text-free rule: doc comments only, never code.

### parse reasons

Skipped (`parse.status: skipped`, and the same strings in `coverage.skipped`):

`binary`, `id-collision`, `locked`, `max-depth`, `memory-limit`, `not-regular-file`, `path-too-long`, `permission-denied`, `sensitive-file`, `symlink`, `symlink-outside-root`, `timeout`, `too-large`, `unrepresentable-path`, `unsupported-language`.

Failed (`parse.status: failed`, and the same strings in `coverage.failed`):

`changed-during-scan`, `parser-error`, `permission-denied`, `read-error`, `vanished`.

Partial:

`limit-exceeded`, `name-too-long`, `syntax-errors`, `too-many-edges`, `too-many-symbols`.

### unresolved reasons

`config-outside-root`, `non-literal-specifier`, `not-found`, `outside-root`, `target-ignored`, `unsupported-resolution`, `unsupported-specifier`.

`config-outside-root` is a configuration problem. It appears in `coverage.unresolved` and does not create edges. Bare package `extends` and unreadable in-root configs are ignored for coverage (paths already loaded still apply). `unsupported-resolution` is used for out-of-v1 features (`package.json` `imports`, self-`exports`) and may therefore exceed the number of edges. Project references are followed for config discovery; they are not `unsupported-resolution`.

A non-literal `import()` or `require()` is an **EXTRACTED** edge. The import site is a fact, so the edge has no `confidence` and no `reason`. `importKind` is `dynamic` for `import()` and `require` for `require()`. `specifier` is the marker `<non-literal>` (not source text). The edge targets an unresolved node with reason `non-literal-specifier`.

### entryCandidate.reason

`conventional-name`, `dockerfile-cmd`, `dockerfile-entrypoint`, `package-bin`, `package-exports`, `package-main`, `package-script`, `pyproject-gui-script`, `pyproject-script`, `python-name-main`, `setup-console-script`.

Several files may be entry candidates. The schema keeps the legacy single `entryCandidate` (reason plus provenance) for consumers that expect one winner. When a file has `entryCandidates`, that object must agree with the first list item. Optional `entryCandidates` is a deterministic list of `{ reason, evidence, confidence }` sorted by descending precedence, then reason, then evidence.

Each list item carries:

- `evidence.source`: repo-relative path of the config or source file (never file contents).
- `evidence.pointer`: optional location such as `package.json#/bin/cli` (JSON-pointer-like path after `#`).
- `evidence.span`: optional 1-based span when the evidence is read from source (for example `if __name__ == "__main__"` or a Dockerfile `CMD` line).

Exactly one of `pointer` or `span` must be present.

Confidence is fixed per reason (not inferred at read time):

| Reason | Confidence |
| --- | ---: |
| `package-exports`, `package-main`, `package-bin`, `pyproject-script` | 0.95 |
| `pyproject-gui-script` | 0.90 |
| `setup-console-script`, `python-name-main`, `dockerfile-entrypoint` | 0.85 |
| `dockerfile-cmd` | 0.80 |
| `package-script` | 0.75 |
| `conventional-name` | 0.65 |

Precedence when several reasons apply to one file (highest wins for `entryCandidate`):

1. `package-exports` (`EXTRACTED`)
2. `package-main` (`EXTRACTED`)
3. `package-bin` (`EXTRACTED`)
4. `pyproject-script`, `pyproject-gui-script`, `setup-console-script` (`EXTRACTED`)
5. `dockerfile-entrypoint`, `dockerfile-cmd` (`INFERRED`)
6. `package-script` (`INFERRED`; only literal `node`, `tsx`, or `ts-node` script commands)
7. `python-name-main` (`INFERRED`; `if __name__ == "__main__"` guard, parsed as text only)
8. `conventional-name` (`INFERRED`; `index`, `main`, `server`, `cli`, or `__main__.py` under a package directory)

`summary.entryCandidates` optionally reports `{ files, candidates }` counts. The scan CLI coverage summary line `entry candidates: …` mirrors those fields.

Package.json entry fields that point at build output are mapped to `src/` for entry detection only. Relative `./dist/...` import specifiers are **not** mapped (package export mapping is OK).

Sources scanned without execution: `package.json`, `pyproject.toml` (`[project.scripts]`, `[project.gui-scripts]`), `setup.cfg` (`console_scripts`), Dockerfiles (`CMD` / `ENTRYPOINT` when they name an in-repo file), and Python module guards.

### INFERRED edge reasons

`build-output-mapping`, `conventional-entry`, `src-root-guess`, `src-subpath`, `submodule-heuristic`.

`src-root-guess` and `submodule-heuristic` belong to the Python adapter (a later task). They are in the vocabulary so that adapter can emit them without a schema change. A non-literal import does not use an inferred reason; that edge is `EXTRACTED`.

## Edges

Types: `contains`, `imports`, `reexports`, `calls`. There is no `defines` edge; containment is `contains`.

Edges have no id. The uniqueness key is `(source, type, target, span.start.line, span.start.col)`. For `contains` the key is `(source, type, target)`.

`contains` is always `EXTRACTED` and has **no span**. It links a directory to its child directory or file, and a file or symbol to a symbol declared in that file.

`imports` and `reexports` require `span` and `specifier`. They start at a file and end at a file, an external, or an unresolved node.

`calls` requires `span` and has no `specifier`, `importKind`, or `typeOnly`. There is one edge per resolved call site; the count for a `(source, target)` pair is the number of such edges (no `count` field). The source is a function or method symbol, or the **file node** for module-scope and top-level calls (including Vue `<script setup>` top-level). A synthetic `#<module>` symbol is not used. The target is a function or method symbol. `new Foo()` targets `Foo.constructor` or `Foo.__init__` when that symbol exists; otherwise the `Foo` class symbol. Passing a function without calling it is not a call.

Unresolved, computed, or dynamic callees (`fn()` when `fn` is a parameter, `obj[key]()`, `obj.method()` when `obj` is not a resolved binding) produce **no call edge and no unresolved node**. They are counted only in optional `coverage.calls`. Intra-file static callees are `EXTRACTED`. A cross-file call resolved through an import binding inherits that import edge's provenance; if the import is `INFERRED`, the call is `INFERRED` with the same `reason` and `confidence`.

- `EXTRACTED` forbids `confidence` and `reason` (schema `if`/`then`, and a separate closed shape).
- `INFERRED` requires `confidence` in `(0, 1]` and a `reason`.

On `imports` and `reexports` only:

- `importKind`: `static` (default, omitted), `dynamic`, or `require`. Written only when it is not `static`.
- `typeOnly`: written only when `true`. Value wins: `typeOnly` is true only when every binding on that import site is type-only. A mixed site such as `import { type A, A } from './mod'` is one edge with `typeOnly` omitted. A type-only re-export is `reexports` plus `typeOnly: true`.

### Edge-key collision

The key does not include `importKind` or `typeOnly`, and the key is unchanged. Colliding edges at the same span merge flags: `typeOnly` is written only when every colliding site is type-only (value wins); `importKind` keeps the least-static kind when any site is `require` or `dynamic`. The TypeScript/JavaScript adapter emits a single edge for a mixed statement, and value wins, so that statement does not collide with itself. `run.json` records `collapsedEdges` when a scan merges a collision.

## Coverage

```text
discovered = parsed + partial + failed + skipped + ignored
```

`accounting.discovered` equals `files.discovered` and `accounting.accounted`. Breaking the invariant is a silent drop: the engine throws and the CLI exits 3. The exit code is not overridable.

`byLanguage` rows are sorted by language with `null` (reported as other languages) first. `skipped`, `failed`, `ignored` and `unresolved` are sorted by their key. `skipped` counts every skipped file, including entries that have no node (`unrepresentable-path`, `id-collision`, `max-depth`). Its counts sum to `files.skipped`. `failed` counts sum to `files.failed`. `ignored` counts sum to `files.ignored`. Rules look like `default:node_modules`, `gitignore:/dist`, `hard:.git`. Secret files are counted as `default:sensitive-file` (one per file) and have no node.

The configured `--out` directory (and in-root `--cache-dir` / `--meta` paths) are omitted before discovery and do not appear in coverage. Only `.git` is a name-based hard exclude (`hard:.git`). Another directory named like the product output folder elsewhere in the tree is scanned normally.

`files.parsed` / `partial` match the file nodes exactly. `files.skipped` and `files.failed` are greater than or equal to the file nodes in that status, because some skipped entries have no node.

Optional `coverage.calls` is `{ resolved, unresolved }` (integers ≥ 0), written after `unresolved` and before `accounting`. It is omitted when both counts are 0. These counts are not mixed into `coverage.unresolved`, which remains import-specifier reasons only.

## What v1 resolves

Extracted: tsconfig `paths` and `baseUrl` (a real JSONC parse, so `zustand/*` inside a string is not a comment), a `.js`/`.jsx`/`.mjs`/`.cjs` specifier that lands on `.ts`/`.tsx`/`.mts`/`.cts`, package.json `workspaces` names, relative files, `node:` and Node built-ins, literal `import()`, `require()`, non-literal `import()` and `require()` (specifier `<non-literal>`), static imports, re-exports, and type-only imports.

Python (same `imports` edge shape): `import pkg`, `import pkg as alias`, `from pkg.mod import name`, `from . import submodule`, and `from ..parent import name`. Module paths resolve to `module.py`, `module/__init__.py`, or `.pyi` stubs (`.py` wins when both exist). In-repo targets under the scan root are **EXTRACTED**; the same module path under `src/` is **INFERRED** (`src-root-guess`). `from . import submodule` is **INFERRED** (`submodule-heuristic`). CPython 3.14 stdlib roots and third-party roots become `ext:pypi:<root>`. `_typeshed` imports and any import under `if TYPE_CHECKING:` set `typeOnly`. Literal `importlib.import_module(...)` / `__import__(...)` use `importKind: dynamic` and resolve like static imports; non-literal arguments stay `EXTRACTED` with specifier `<non-literal>` and reason `non-literal-specifier`.

Config discovery reads `tsconfig.json` and `jsconfig.json`, then follows `extends` and `references` to any other in-root file (for example `tsconfig.app.json`). `paths` and `baseUrl` found that way are extracted. Only a target that leaves the root is `config-outside-root`.

Inferred: a `dist`/`build`/`lib`/`out` entry mapped back to `src`, a conventional `src/index`, and a `src/` subpath of a workspace package. Package.json entry fields that point at build output are mapped to `src/` for `entryCandidate` only. Relative `./dist/...` import specifiers are **not** mapped (package export mapping is OK).

Reported unresolved, never dropped: package `imports` (`#`) and self-`exports`, an `extends` or `references` target that leaves the root (node_modules is not read), non-literal specifiers.

Only workspace members listed in the root `package.json` `workspaces` field resolve as in-repo packages. Importing the containing package by name from its own tree is `unsupported-resolution`; other packages resolve as `ext:npm:<root>`.

Comments, JSDoc `@example` blocks and commented-out code never create edges. Only the syntax tree does.

## Strict mode

`--strict` exits 4 after writing the graph when the default thresholds fail. Those defaults fail on failed files (`maxFailed` 0), timeouts (`maxTimeout` 0), and when a recognised language (`c`, `cpp`, `csharp`, `dart`, `go`, `java`, `javascript`, `kotlin`, `lua`, `php`, `python`, `ruby`, `rust`, `scala`, `swift`, `typescript`, `vue`) has files in the scan but none were parsed because every file was skipped as `unsupported-language`. Partial files and unresolved imports are reported and do not fail the default thresholds (`maxPartial` and `maxUnresolved` are unbounded). The thresholds live in `packages/engine/src/report/strict.ts`.

## Tech Lead rulings (2026-11)

1. **`typeof import('…')` edges:** Any `import('…')` nested under a `type_query` (including `typeof import('…')` and generic instantiations such as `f<typeof import('…')>()`) is an **EXTRACTED** `imports` edge with `importKind: dynamic` and `typeOnly: true`. Value wins at mixed sites as usual.

2. **Workspace-only in-repo resolution:** Only packages matched by the root `workspaces` patterns are resolved inside the repository. The package's own name imported from within that package is `unsupported-resolution`, not an external.

3. **Module augmentation:** `declare module '…' { … }` blocks do not emit symbol nodes (the string module name is not a path-named symbol).

4. **Strict on recognised-but-unsupported:** With `--strict`, if the scan sees `c`, `cpp`, `csharp`, `dart`, `go`, `java`, `javascript`, `kotlin`, `lua`, `php`, `python`, `ruby`, `rust`, `scala`, `swift`, `typescript`, or `vue` files and every one is skipped as `unsupported-language` (so `parsed + partial` is 0), the CLI exits 4 after writing the graph.

### Symbol labels and ids

Symbol `label` values are capped at **4096 Unicode code points** in output (JSON Schema `maxLength: 4096`). Labels longer than that are truncated at a code-point boundary without splitting a surrogate pair.

When a symbol node id would exceed **8192 UTF-16 code units** (including a `~n` overload suffix), the symbol is not emitted. Its file becomes `partial` with reason `limit-exceeded`, and `coverage.files.partial` reflects that.

### CLI usage errors (exit 2)

The CLI exits **2** for: an unknown option or command, `--cache-dir` combined with `--no-cache`, a scan root that does not exist or is unreadable, exceeding `--max-files`, an unreadable or invalid `graph.json`, an unknown node id in `explain`, and other usage or output-refusal errors documented above. Human-readable stdout/stderr (summaries, errors, paths) escapes bidi controls, zero-width/invisible characters, and C0/C1 controls as `\\u{...}` so terminals cannot be spoofed by malicious paths or specifiers.

### Read-only graph commands

- **`atlasmith query <graph.json>`** lists nodes (sorted by id). Use **`--kind`**, **`--path <glob>`**, and **`--limit`**. When **`--type`**, **`--from`**, or **`--to`** is set, lists matching edges instead (sorted by source, type, target, span). **`--json`** prints the result object; endpoints accept a node id or repo-relative path.
- **`atlasmith explain <graph.json> <id|path>`** prints one node: kind, label, span (symbols), entry/unresolved metadata, inbound and outbound edges grouped by type, and the declaring file’s parse status. **`--json`** prints the same structure for tools.

Python stdlib data pins CPython 3.14 module names; `_typeshed` is listed as typing-only (like stubs). `winreg` is platform-independent in the pinned list for documentation purposes.

## Declared architecture (optional)

When the scan loads a repo config file with an `architecture` section (or top-level `layers` / `modules`), the engine validates it with a strict JSON Schema (Ajv), assigns each **file node** a `module` name (first matching glob wins), and adds a top-level `architecture` object to `graph.json`. Scans **without** architecture config are unchanged (no `module` fields, no `architecture` object).

Repo config example:

```yaml
architecture:
  defaultPolicy: deny-undeclared   # optional: deny-undeclared | allow-undeclared (default)
  modules:
    - name: api
      paths:
        - src/api/**
      allow:
        - core
      deny:                            # optional
        - legacy
    - name: core
      paths:
        - src/core/**
```

Top-level `layers:` is accepted as an alias for `modules:` (merged in order). Each module name must match `^[a-z][a-z0-9-]*$`. Path globs use the same gitignore-style rules as `--path`. Invalid config makes the CLI exit **2** before writing output.

`graph.json` fields (additive, same `schemaVersion`):

- **`file.module`**: assigned module name (omitted when the file matches no glob).
- **`architecture.config`**: repo-relative path of the config file used.
- **`architecture.modules`**: declared modules (name, paths, optional allow/deny/policy).
- **`architecture.unassigned`**: sorted repo-relative paths of file nodes with no module.
- **`architecture.findings`**: optional drift violations (see below).
- **`architecture.summary`**: `{ violations, unassignedFiles }`.

Drift findings (when rules fail) come from `imports` / `reexports` edges only (`calls` edges are ignored in v1.1): every **EXTRACTED** edge, plus **INFERRED** edges whose reason is a workspace-package resolution (`build-output-mapping`, `src-subpath`, `conventional-entry`), so `@scope/pkg` imports between workspace packages are checked. Other INFERRED edges (for example the Python `src-root-guess` and `submodule-heuristic`) are never checked. Each finding has:

`from`, `to` (module names; unassigned files use `unassigned`), `edgeKind`, `file`, `line`, `rule` (`deny-list`, `allow-list`, `deny-undeclared`), `provenance` (`EXTRACTED` or `INFERRED`, copied from the edge). Findings carry no inference reason or confidence.

`--strict-architecture` exits **4** after writing the graph when `architecture.findings` is non-empty (same exit code as `--strict` coverage failures).

Pass `--config <path>` to use a config file other than the default at the scan root.

`run.json` may be written outside `--out` with `--meta`. That path uses the same output safety as `graph.json`: a symlink is never followed, and an existing file is overwritten only when its JSON shape is a previous run (`command` `"scan"` plus the run counters). Any other file is refused.

## Hotspots (1.2.0)

Optional. A scan may attach:

- `nodes[]` of kind `file` may include `hotspot: { score }` where `score` is an integer 0–100. The field is omitted when the score is 0.
- `hotspots`: the top 10 files by score (ties broken by path), each `{ path, score, why }`. `why` is a short plain-English phrase such as `Used by 42 files and has 3 findings`. The list is omitted when every file scores 0.

The score is a documented, deterministic weighted sum of signals already in the graph (no git history): fan-in, impact radius (walkFileImpact default depth 3, both directions), architecture-finding count, fan-out, and function count or `lineCount`. See `src/graph/hotspots.ts`.

Property order: `hotspot` sits on a file node after `docSummary` and before `extensions`. Graph-level `hotspots` sits after `architecture` and before `extensions`.


## Quality scores (1.3.0)

Optional. A scan may attach `quality`:

- `quality.project`: `{ score, grade, breakdown, tips }`. `score` is an integer 0–100. `grade` is `A` | `B` | `C` | `D` | `F`. `breakdown` is the five penalty categories with a plain-English `label` and the `penalty` subtracted. `tips` are at most three `{ text, gain }` items; `gain` is the score increase from re-running the formula after that fix.
- `quality.folders`: the same shape plus a repo-relative `path`, for every folder that contains files, worst score first then by path. Omitted when there are no subfolders with files. The root is the project score and is not repeated here.

Weights, caps, and grade bands are documented in `docs/quality-scores.md`. Property order: `quality` sits after `hotspots` and before `extensions`.


## Duplicate code (1.4.0)

Optional. A scan may attach `duplicates` when at least one group is found:

- `duplicates.summary`: `{ groups, duplicatedLines, percentage }`. `groups` is the total number of groups after sub-span suppression (not just the listed cap). `duplicatedLines` counts unique source lines covered by any occurrence span. `percentage` is that count over the raw line total of the files that were scanned for duplicates, rounded to an integer 0–100.
- `duplicates.groups`: at most 20 groups, longest first (then by occurrence count, then id). Each group is `{ id, lineCount, occurrences, description }`. `id` is the first 12 hex characters of the sha256 of the normalised block. `lineCount` is the number of meaningful lines. `occurrences` are `{ path, startLine, endLine }` (1-based, inclusive raw line numbers). `description` is a short plain-English phrase such as `6 identical lines in src/a.ts and src/b.ts`.

Detection is deterministic and offline; see `docs/duplicate-detection.md`. Property order: `duplicates` sits after `quality` and before `extensions`. The field is omitted when no groups are found.

## Changelog

- **2026-12-15, schemaVersion 1.17.0 (unchanged)**: secret files (`.env*`, private keys, certificates, credentials) no longer get a `skipped: sensitive-file` node or any edge. They are decided on the name alone, before `lstat`, and counted only as the aggregate ignore rule `default:sensitive-file` in `coverage.ignored`; their paths appear nowhere in `graph.json` or the receipt. The default ignore list also gains installed-library and dependency folders: `site-packages/`, `dist-packages/`, `__pypackages__/`, `.eggs/`, `*.egg-info/`, `bower_components/`, `jspm_packages/`, `.pnpm-store/`, `.yarn/`, `/vendor/` (top level only), `Pods/`, `Carthage/`, `.bundle/`, `.gradle/`, `.m2/`, `.cargo/`, `elm-stuff/`, `.dart_tool/`, `.pub-cache/`, `.stack-work/`, `_build/`. No field, enum or shape changed, so `schemaVersion` stays 1.17.0; `sensitive-file` stays in the skip-reason enum so older documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.

- **2026-11-23, schemaVersion 1.4.0**: optional `duplicates` (summary counts and top-20 groups with deterministic ids, line ranges, and a plain-English description). Additive; 1.0.0–1.3.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.3.0.graph.json` are unchanged; `schema-fixtures/v1.4.0.graph.json` covers the new minor.
- **2026-11-23, schemaVersion 1.5.0**: `language` enum adds `go`. Additive; 1.0.0–1.4.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-11-23, schemaVersion 1.6.0**: `language` enum adds `java`. Additive; 1.0.0–1.5.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-11-23, schemaVersion 1.7.0**: optional `code` and `params` on quality factor details (`label`), quality tips (`text`), hotspot explanations (`why`), and duplicate group descriptions. English fields stay required. Codes are documented in `docs/message-codes.md`. Additive; 1.0.0–1.6.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.

- **2026-12-12, schemaVersion 1.10.0**: `language` enum adds `kotlin` (`.kt`, `.kts`). Additive; 1.0.0–1.9.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-11-24, schemaVersion 1.8.0**: `language` enum adds `rust`. Additive; 1.0.0–1.7.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.9.0**: `language` enum adds `csharp`. Additive; 1.0.0–1.8.0 documents still read. C# `using` directives (plain, `static`, alias, `global`) resolve through declared namespaces, scoped by `.csproj` `ProjectReference`; unknown namespaces are externals with ecosystem `nuget`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.11.0**: `language` enum adds `php`. Additive; 1.0.0–1.10.0 documents still read. PHP namespace `use` statements (including grouped, function and const forms) resolve through `composer.json` `autoload` and `autoload-dev` PSR-4 mappings; literal `require`/`include` (and `_once`) paths resolve relative to the file, then the project root. Names outside the mappings are externals with ecosystem `composer`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.12.0**: `language` enum adds `c` and `cpp` (one shared `#include` adapter). Additive; 1.0.0–1.11.0 documents still read (1.10.0 is Kotlin, 1.11.0 is PHP). Quote includes resolve relative to the including file, then `-iquote` and `-I`/`-isystem` directories; angle includes resolve to `-I`/`-isystem` directories, and otherwise become externals with ecosystem `system`. Directories come from `compile_commands.json` (entries with `arguments` or `command`; directories outside the repository are ignored). With no compilation database, `include/` (in the file's directory and each ancestor), the root and `src/` are tried and a match is INFERRED (`src-root-guess`). Computed includes (`#include MACRO`) are unresolved `non-literal-specifier`; preprocessor conditionals are not evaluated. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.13.0**: `language` enum adds `swift` (`.swift`). Additive; 1.0.0–1.12.0 documents still read. Swift `import` declarations (including `@testable` and other attributes, access modifiers, and kinded imports such as `import struct Foundation.Date`) resolve a module name to the files of the SwiftPM target of that name, found by statically reading `Package.swift` (name, path, sources, exclude, dependencies; `swift` is never run) or the default `Sources/<Target>` and `Tests/<Target>` layout. Unknown modules are externals (ecosystem `swiftpm` for declared product dependencies, `swift` otherwise). Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.14.0**: `language` enum adds `dart` (`.dart`). Additive; 1.0.0–1.13.0 documents still read. Dart `import`, `export`, `part` and `part of` directives resolve statically: `package:<own name>/…` (name from `pubspec.yaml`) maps to that package's `lib/`, other `package:` URIs are externals (ecosystem `pub`) when listed in the nearest pubspec's dependencies and unresolved `not-found` when not, `dart:` libraries are externals (ecosystem `dart`), relative URIs resolve from the importing file, and only the default URI of a conditional import is used. `export` is a `reexports` edge; `deferred` imports have `importKind` `dynamic`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged. Versions 1.11.0 to 1.13.0 added PHP, C/C++ and Swift.
- **2026-12-12, schemaVersion 1.15.0**: `language` enum adds `ruby` (`.rb`, plus `Gemfile` and `Rakefile`). Additive; 1.0.0–1.14.0 documents still read. Ruby `require`, `require_relative`, `load` and `autoload` calls with a plain string literal are extracted by a text scan that skips comments, string contents, percent and regex literals and heredocs; dynamic arguments are ignored, and no symbols are extracted. `require_relative` resolves against the requiring file's folder, adding `.rb`. `require`, `load` and `autoload` resolve against `lib/` and then the repository root (adding `.rb`), then against the project's own gem name from a `*.gemspec`. Otherwise the first path segment is an external with ecosystem `rubygems` when it is a gem declared in a `Gemfile` or gemspec (read as text; Ruby and Bundler are never run), or with ecosystem `ruby` when it is a standard library feature; anything else is unresolved `not-found`. `require` and `require_relative` edges have `importKind` `require`; `load` and `autoload` edges have `importKind` `dynamic`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.16.0**: `language` enum adds `scala` (`.scala` and `.sc`). Additive; 1.0.0–1.15.0 documents still read. Scala `package` clauses (including chained and nested clauses) give the file's package, and `import` clauses are extracted by a text scan that skips comments, plain strings and triple-quoted strings. `import a.b._` and Scala 3 `import a.b.*` become `a.b.*`; selectors such as `{A, B => C, _}` give one reference per selected name (the renamed source name, plus `prefix.*` for `_`); `given` imports count as `prefix.*`; comma-separated imports on one line are all read; imports nested in blocks count as file-level imports. No symbols are extracted. Names resolve like Java and Kotlin: to a Scala file named after the type under the `src/main/scala` or `src/test/scala` source sets or a package-derived root, to a file declaring a top-level type of that name in the package, to the enclosing type's file, or, for wildcards and package members, to the files of the package. Imports under `scala.`, `java.` and `javax.`, and imports whose prefix is an organisation or artifact declared in `libraryDependencies` in `build.sbt` (read as text; sbt is never run), are externals with ecosystem `maven`, as for Java and Kotlin. Other unresolved names are `not-found`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-12-12, schemaVersion 1.17.0**: `language` enum adds `lua` (`.lua`). Additive; 1.0.0–1.16.0 documents still read. Lua `require` calls with a literal argument (`require "x"`, `require 'x'`, `require("x")`, `require [[x]]`) and `dofile`/`loadfile` calls with a literal path are extracted by a text scan that skips `--` and `--[[ ]]` comments (including `--[=[ ]=]` levels) and string contents. Dynamic arguments are ignored, and no symbols are extracted. Dotted module names map to `a/b.lua` and `a/b/init.lua`, tried from the repository root, then `src/`, then `lua/`. `dofile`/`loadfile` paths, and `require` arguments written as paths, resolve relative to the file and then the repository root. Otherwise the module is an external with ecosystem `lua` when it is a standard library (`string`, `table`, `math`, `io`, `os`, `coroutine`, `debug`, `utf8`, `package`), or with ecosystem `luarocks` when it or its first segment is a dependency declared in a `*.rockspec` (read as text; LuaRocks is never run). Anything else is unresolved `not-found`. Frozen `schema-fixtures/v1.0.0.graph.json` through `v1.4.0.graph.json` are unchanged.
- **2026-11-23, schemaVersion 1.3.0**: optional project and per-folder `quality` scores (letter grade, plain-English breakdown, top-3 tips with formula-based gains). Additive; 1.0.0, 1.1.0, and 1.2.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json`, `v1.1.0.graph.json`, and `v1.2.0.graph.json` are unchanged; `schema-fixtures/v1.3.0.graph.json` covers the new shapes.

- **2026-11-23, schemaVersion 1.2.0**: optional per-file `hotspot` and top-N `hotspots` list (plain-English `why`). Additive; 1.0.0 and 1.1.0 documents still read. Frozen `schema-fixtures/v1.0.0.graph.json` and `v1.1.0.graph.json` are unchanged; `schema-fixtures/v1.2.0.graph.json` covers the new shapes.

- **2026-11-16, schemaVersion 1.1.0** (Security review): `docSummary` is **off by default** and opt-in via `--doc-summaries` (`--no-doc-summaries` is a no-op). Detection runs on the full sanitised sentence before the 160-code-point cap; mid-token truncation drops the field. Zero-width characters and U+00AD are stripped and the text is NFKC-normalised before detection and on the output. `looksSecret` also matches GitLab token prefixes, AWS / base64 blobs that contain `/` or `+`, and credential prose. API scans never persist `docSummary`.
- **2026-11-15, schemaVersion 1.1.0** (Tech Lead sign-off): additive file-insights contract. New optional edge type `calls` (file or function/method symbol → function/method or class symbol; module-scope caller is the file node). Optional symbol fields `parent`, `paramCount`, `scope`, `mutable`, `stateKind`, and `docSummary`; optional `docSummary` on file nodes; optional `coverage.calls`. `docSummary` is a narrow, named exception to source-text-free (sanitised first sentence of a doc comment or docstring only, 160 code-point cap, omitted when `looksSecret` matches; default on, `--no-doc-summaries` to opt out). No `reads` / `writes` edges and no function-local variable symbols. Architecture drift stays `imports` / `reexports` only. The frozen `schema-fixtures/v1.0.0.graph.json` canary is unchanged; `schema-fixtures/v1.1.0.graph.json` covers the new shapes. A 1.0.0 reader loading 1.1.0 sets `newerMinor` and strips unknown properties, keeping `calls` as a generic edge. A 1.1.0 reader accepts 1.0.0 documents because every new field is optional.
- **2026-11-12, minor contract change, still schemaVersion 1.0.0** (Tech Lead sign-off): `architecture.findings[].provenance` widened from `EXTRACTED` to `EXTRACTED|INFERRED`. `INFERRED` is used only for workspace-package resolutions. No new fields. Every graph reader accepts any 1.x version (engine `readGraph`, viewer `read-graph.ts`), so the version was not bumped. The viewer reader and its types accept both values.
