# Atlasmith

Atlasmith is a local-first tool for understanding code architecture: a TypeScript scan engine and CLI that write a deterministic `graph.json`, a static graph viewer, in-browser scanning, and an optional hosted dashboard. The source is on [GitHub](https://github.com/zohaib089/structura).

The engine and CLI write `graph.json` **1.17.0** and `report.json` **1.3.0**.

## Quick start

Requires Node.js 22+ and npm.

Install workspace dependencies and build the engine and CLI from the repo root:

```sh
npm ci
npm run build
```

Run a scan of the current directory (output defaults to `.atlasmith/graph.json`):

```sh
npx atlasmith scan .
npx atlasmith scan . --report          # also writes report.json (offline analysis)
npx atlasmith scan . --strict-architecture
```

If `atlasmith` is not on your `PATH`, use `node packages/cli/dist/bin.js` instead of `npx atlasmith`.

Open the graph in the static viewer (no account, no upload):

```sh
npm --prefix apps/web run dev:viewer
```

Build the viewer and open `apps/web/dist-viewer/index.html` via `file://`, or open `/viewer` in the hosted dev app (sample graph). GitHub Pages still ships the single-file viewer under `/structura/viewer/`.

You can also scan a folder or zip entirely in the browser at `/scan` in the web app. The result stays in your browser and nothing is uploaded.

### Docker Compose (local development only)

Use this stack only to run the dashboard and API on your own machine during development. From the repo root (requires Docker):

```sh
docker compose up --build
```

| Service | URL | Notes |
| --- | --- | --- |
| web | http://localhost:5173 | Vite dev server, dashboard, marketing app, `/viewer` sample |
| api | http://localhost:4100 | Fastify API (Postgres + Mailpit) |
| Mailpit | http://localhost:8025 | Dev SMTP inbox (verification, OTP, password reset) |
| Postgres | localhost:5432 | DB `structuradb`, user `structura` |

Compose defaults use placeholder dev credentials (`POSTGRES_PASSWORD` defaults to `structura-dev-password`). Override via environment variables; do not commit real secrets.

**Sign in:** open http://localhost:5173, choose **Log in** or **Sign up**, and complete email verification or email OTP. Messages appear in Mailpit at http://localhost:8025. Google, Microsoft, and GitHub SSO are not configured on this stack.

Build context is the repository root so `npm ci -w <workspace>` uses the root `package-lock.json`.

Further detail: [apps/web/README.md](apps/web/README.md) (viewer and hosted UI).

## CLI commands

Run `atlasmith --help` for the full option list. Exit codes: `0` ok, `1` runtime, `2` usage or unsupported graph version, `3` accounting failure, `4` strict failure, `5` changes outside the plan, `6` verification mismatch, `130` interrupted.

### `scan`

```sh
atlasmith scan [path|git-url] [options]
```

Walks a repository (or shallow-clones an `https://github.com/…` or `https://gitlab.com/…` URL; optional `--branch`). Writes `graph.json` and `run.json` under `.atlasmith/` by default. Parses **17 languages**: TypeScript (including TSX), JavaScript, Vue, Python, Go, Java, Rust, C#, Kotlin, PHP, C, C++, Swift, Dart, Ruby, Scala, and Lua.

Notable flags:

- `--out`, `--meta`, `--no-meta`, `--json` — output paths and run metadata
- `--strict` — exit `4` when coverage rules fail (failed parses or timeouts)
- `--strict-architecture` — exit `4` when declared architecture rules fail
- `--config <path>` — architecture/limit config (default: `<root>/atlasmith.yml`)
- `--report` — write `report.json` next to `graph.json` (offline scan analysis)
- `--fixes` — show deterministic fix suggestions for findings
- `--doc-summaries` — write sanitised `docSummary` fields (off by default)
- `--include`, cache flags, and limit overrides (`--max-files`, `--jobs`, …)

Private Git clones may use `GITHUB_TOKEN` or `GITLAB_TOKEN` in the environment.

Graph contract: [packages/engine/docs/graph-json-v1.md](packages/engine/docs/graph-json-v1.md). Engine behaviour and limits: [docs/inputs/engine-inputs.md](docs/inputs/engine-inputs.md).

### `query` and `explain`

```sh
atlasmith query .atlasmith/graph.json --kind file --limit 20
atlasmith query .atlasmith/graph.json --type imports --from src/app.ts
atlasmith explain .atlasmith/graph.json src/app.ts [--json]
```

`query` lists nodes or edges from an existing graph. `explain` prints one node’s kind, span, provenance, edges, and coverage.

### `export`

```sh
atlasmith export --format mermaid --graph .atlasmith/graph.json > deps.mmd
atlasmith export --format structurizr --graph .atlasmith/graph.json
atlasmith export --format likec4 --graph .atlasmith/graph.json
atlasmith export --format svg --graph .atlasmith/graph.json --out graph.svg
atlasmith export --format obsidian --graph .atlasmith/graph.json --out ./notes
```

Formats: `mermaid`, `structurizr`, `likec4`, `obsidian`, `svg`. Default graph path: `./.atlasmith/graph.json`. Obsidian export requires `--out` as a directory; other formats write to stdout unless `--out` is set.

### `verify`

Every scan writes `.atlasmith/receipt.json`: the input file hashes, a Merkle root, the settings hash and the output hashes (no contents, no secrets), optionally signed (HMAC or ed25519). `verify` re-hashes the inputs, re-runs the scan and exits 6 on any mismatch.

```bash
atlasmith verify .atlasmith/receipt.json [--path dir] [--key-file key] [--require-signature]
```

See [docs/scan-receipt.md](docs/scan-receipt.md).

### `impact`

```sh
atlasmith impact src/app.ts --graph .atlasmith/graph.json
atlasmith impact MySymbol --depth 5 --json
```

Resolves a repo-relative file path or symbol name and walks import/reexport paths upstream and downstream up to `--depth` (default 3, max 16). Exit `2` if the target is missing or ambiguous.

### `diff` and `compare`

```sh
atlasmith diff --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--json] [--max-edges <n>] [--fail-on-new-cycles] [--fail-on-new-violations]
atlasmith compare <base> <head> [--format markdown|json] [--fail-on-new-findings]
```

`diff` compares two graphs and reports changes in dependencies, cycles, rule violations and coupling. `--head` defaults to the current directory. See [docs/architecture-diff.md](docs/architecture-diff.md).

`compare` compares two scans offline: file and edge changes in `graph.json`, and finding changes in `report.json`. A directory argument reads that directory's `graph.json` and optional `report.json`; a file argument is treated as a graph only.

`ci` renders a plain-English pull request feedback comment (new and resolved rule breaks, circular links and hotspots, quality score change). To post it on pull requests from your own GitHub Actions, see [docs/pr-feedback.md](docs/pr-feedback.md).

### `export-html`, `export-sarif` and `export-docs`

```sh
atlasmith export-html <scan-dir|graph.json> [--out <file.html>] [--stdout]
atlasmith export-sarif <scan-dir|report.json> [--out <file.sarif.json>] [--stdout]
atlasmith export-docs <scan-dir|graph.json> [--out <file.md>]
```

These commands work offline. `export-html` writes a single-file HTML architecture report, `export-sarif` exports findings from `report.json` as SARIF 2.1.0, and `export-docs` writes a Markdown architecture guide.

### `init-config`

```sh
atlasmith init-config [dir] [--out <path>] [--stdout] [--force]
```

Scans the directory (default: current directory) and writes a starter `atlasmith.yml` that locks the current architecture: undeclared imports are denied, each top-level folder is a module, and the imports seen in the scan are allowed. `--stdout` prints the config; use `--force` to overwrite an existing file.

### `change-scope`

Check an agent's work against its plan. Give the planned files (paths, directories or globs, anchored at the repo root) and the change set (a unified diff or a git range), and get the files changed outside the plan with their impact radius, plus the plan entries that were never touched.

```sh
atlasmith change-scope 'src/auth/**' docs/auth.md --range main..HEAD
atlasmith change-scope --plan plan.txt --diff changes.diff --json
atlasmith change-scope --plan plan.json --range origin/main...HEAD --warn-only
```

The plan comes from positional arguments, from one or more --plan files (one entry per line, "#" comments, or JSON: an array or an object with a plan array), or both. The change set is --diff (a git or plain unified diff) or --range base..head (read with a read-only git diff). Impact radius is the direct and transitive importers of each out-of-plan file from graph.json (default `./.atlasmith/graph.json`, --depth up to 16, --top example paths per bucket). A rename counts as in plan only when both its old and new path are planned. Deleted or renamed-away files are missing from the current graph; pass `--base-graph <graph.json>` or `--base <ref>` (exported read-only with `git archive`, scanned, removed) to take their dependents from the graph before the change. Each impact says which graph it came from in `radiusFrom` (`head`, `base` or `head+base`). Exit 5 when files changed outside the plan, 0 otherwise (also 0 with --warn-only, which prints a warning); exit 2 for usage errors. The same check is available to agents as the MCP tool `change_scope_check` and, for report.json, as the changeScope section below. See [docs/change-scope.md](docs/change-scope.md).

### `bench`

Compare model answers with and without `graph.json` in the prompt (token counts and scoring). See [packages/cli/docs/bench.md](packages/cli/docs/bench.md).

```sh
atlasmith bench --questions packages/cli/fixtures/bench/example-questions.json \
  --graph .atlasmith/graph.json --dry-run --out bench-results.json
```

### `mcp`

Read-only MCP server over stdio on a scanned `graph.json`:

```sh
npm run build -w @atlasmith/cli
atlasmith mcp --graph path/to/.atlasmith/graph.json [--root path/to/repo]
```

Default graph: `./.atlasmith/graph.json`. The server has 10 tools: `list_modules`, `file_deps`, `symbol_lookup`, `entry_points`, `path_between`, `architecture_findings`, `impact_lite`, `change_scope_check`, `plan_imports`, `project_health`. No writes and no network after startup.

`--root` names the scanned repository. It is only used by `plan_imports`, to read `package.json` and `tsconfig.json` files that are already nodes in the graph. It defaults to the parent of the graph's `.atlasmith` folder.

#### `plan_imports`: check imports before writing them

Give it a file (existing or planned) and the imports you intend to add. It answers before any code exists:

```json
{ "file": "packages/engine/src/graph/qa.ts", "imports": ["../../../cli/src/run.js", "./quality.js", "fs"] }
```

| Result field | Meaning |
| --- | --- |
| `imports[]` | One entry per distinct planned import: `status` is `resolved` (with `target`, `module`, `provenance`), `external` (npm or stdlib, never rule-checked) or `unresolved` (with `reason`). `alreadyImported` marks an edge the file already has. |
| `violations[]` | Declared architecture rules the new edges would break (`deny-list`, `allow-list`, `deny-undeclared`). It runs the same rule code as the scan, so results match `architecture_findings`. |
| `cycles[]` | New import cycles: the planned edge plus the existing import path back to the file, as `path` (`file -> target -> ... -> file`; a self import is `[file, file]`). |
| `layerBreaks[]` | Wrong-direction dependencies: the target's module already depends, through `allow` lists, on the file's module, and not the other way round. `declaredPath` shows that chain. |
| `summary.ok` | True only when there are no violations, cycles, layer breaks or unresolved entries. |

Each entry is a module specifier as written in source or a repo-relative target path. A target path that is a file in the graph is taken as is. Other specifiers go through the scanner's resolver for the file's language: TypeScript, JavaScript and Vue use the TS/JS resolver (with `tsconfig` paths and workspace packages when the repo root is known); Python uses the Python resolver. For other languages, pass target paths. A specifier that cannot be resolved is reported as `unresolved` with `not-found` or `unsupported-resolution`, never dropped. Output is deterministic: entries are de-duplicated and sorted, and there are no model calls. Without a declared architecture (`atlasmith.yml`) only cycles are reported. The graph is never modified, so `graph.json` is unchanged.

**Claude Code** — `~/.claude/settings.json` or project `.mcp.json`:

```json
{
  "mcpServers": {
    "atlasmith": {
      "command": "atlasmith",
      "args": ["mcp", "--graph", "/absolute/path/to/.atlasmith/graph.json"]
    }
  }
}
```

**Cursor** — `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "atlasmith": {
      "command": "atlasmith",
      "args": ["mcp", "--graph", "${workspaceFolder}/.atlasmith/graph.json"]
    }
  }
}
```

For the Claude Code plugin and automatic setup, see [Claude Code and Cursor integrations](docs/agent-plugins.md).

**Codex CLI** — `~/.codex/config.toml`:

```toml
[mcp_servers.atlasmith]
command = "atlasmith"
args = ["mcp", "--graph", "/absolute/path/to/.atlasmith/graph.json"]
```

Use `node /path/to/atlasmith/packages/cli/dist/bin.js` when the CLI is not on your `PATH`. Point `--graph` at a new file after each rescan.

## Declared architecture (`atlasmith.yml`)

Place `atlasmith.yml` at the repository root (or pass `--config`). The scan reads an `architecture` section and attaches module assignments and drift findings to `graph.json`. With `--strict-architecture`, any violation fails the command with exit code `4`.

Example:

```yaml
architecture:
  defaultPolicy: deny-undeclared
  modules:
    - name: api
      paths: ["src/api/**"]
      allow: [core]
    - name: core
      paths: ["src/core/**"]
```

Module names match `^[a-z][a-z0-9-]*$`. Each module has required `paths` globs; optional `allow` and `deny` lists name other modules that may or may not be imported. Per-module or top-level `policy` / `defaultPolicy` may be `deny-undeclared` or `allow-undeclared`. You may use `layers` instead of `modules` with the same entry shape.

The same file may also list numeric limits (`maxFileSizeBytes: 1048576`, and similar keys) that **lower** engine defaults only; they cannot raise ceilings or change hard excludes. CLI flags can override limits upward within the ceiling.

## Dashboard: open project and report

In the hosted dashboard, sign in and open a workspace. For local development, use Compose or `npm --prefix apps/web run dev` with the API running. Choose **Scan codebase** in the left sidebar to open the **Open project** page:

- **Local** — choose a folder (or zip upload in browsers without directory picker support); build folders such as `node_modules` and `.git` are skipped when zipping.
- **GitHub** / **GitLab** — paste an `https://github.com/…` or `https://gitlab.com/…` URL and an optional branch; the server ingests the remote source.

When a scan succeeds, the hub loads graph insights and a **Project report** view: folder tree, severity badges, category tabs aligned with `report.json` v1, filters, optional architecture graph preview, analyser run status, and client-side export of the filtered view as JSON or Markdown. The CLI `--report` flag produces the same `report.json` shape locally without the dashboard.

**Git-history insight (report.json 1.1.0).** When the scanned directory is a full git clone, `report.json` gains an optional `gitInsight` section computed offline from `git log` (no network): busiest files and folders by commits and lines changed over a window (default 365 days, capped at 5000 commits), the top three owners per file and folder with their share, and the bus factor (fewest authors covering more than 50% of commits) per folder and overall. Authors are merged by email with `.mailmap` applied. Only display names and a 12-character hash of the email are stored; raw author emails are never written to `report.json`. For non-git directories and shallow clones the section is present with `available: false` and a `reason`. Reports from 1.0.0 stay valid.

**Change scope (report.json 1.2.0, `radiusFrom` in 1.3.0).** When `--report` is combined with `--scope-plan <file>` and either `--scope-diff <file>` or `--scope-range base..head`, `report.json` gains an optional `changeScope` section: the same result as `atlasmith change-scope` (files outside the plan with dependents, files inside the plan, untouched plan entries) computed against the graph of the scan. `--scope-base-graph <file>` or `--scope-base <ref>` adds the graph from before the change, so deleted or renamed-away files get their dependents from it (`impact.radiusFrom`). Without both a plan and a change set the section is absent, and 1.0.0 and 1.1.0 reports stay valid.

### Graph styles

The **Graph style** menu offers 8 interactive styles: **Radial**, **Linear**, **Layered**, **Folder Tree**, **Cluster**, **Dependency Matrix**, **Circular / Chord**, and **Flow / Sequence**. The browser remembers your choice. Graph animations and zoom use GPU-composited rendering. Large graphs are capped at 1,000 visible edges. Nodes in the 7 node-based styles show language and framework icons; Dependency Matrix is a table and does not show node icons.

### Workspace health and project health history

The **Workspace Health** strip on Dashboard Home summarises the latest completed scan of each project you can access. The **Health trend over time** card on the scan report's History tab shows recent successful scans of a project and whether its health is improving, worsening or stable. Both have menus to download the data as CSV or JSON. The project card shows and exports the latest 10 scans.

```http
GET /api/workspaces/:workspaceId/health
GET /api/workspaces/:workspaceId/health/export?format=csv|json
GET /api/workspaces/:workspaceId/projects/:projectId/health-history?limit=1..30
GET /api/workspaces/:workspaceId/projects/:projectId/health/export?format=csv|json&limit=1..30
```

Exports default to CSV. Project health history defaults to 10 scans, and the project export defaults to 30. These routes accept a session token or a workspace API token with the `scans:read` scope.

### UI languages

The web app is available in 10 locales: English (`en`), Portuguese (`pt`), Italian (`it`), French (`fr`), Dutch (`nl`), Spanish (`es`), Japanese (`ja`), Simplified Chinese (`zh-Hans`), Hindi (`hi`) and Urdu (`ur`). Urdu uses a right-to-left layout. Typography rules for Urdu and Hindi prevent overlapping text and preserve Urdu letter joining.

### Hosted scan API (file summaries)

`graph.json` (graph.v1) stays source-text-free and is unchanged by this feature. Leading file comments are computed during the hosted scan (`scanRepository` in the API worker), stored in Postgres migration `009_workspace_scan_file_meta`, and served separately:

```http
GET /api/workspaces/:workspaceId/scans/:scanId/file-meta?path=src/app.ts
GET /api/workspaces/:workspaceId/scans/:scanId/file-meta?paths=src/app.ts,src/util.ts
Authorization: Bearer <session token>
```

Response shape:

```json
{
  "success": true,
  "files": [
    { "path": "src/app.ts", "summary": "Application entry." },
    { "path": "src/util.ts", "summary": null }
  ]
}
```

Each `summary` is the first header block or line comment (JS/TS block or `//` lines, Python module docstring or `#` lines), whitespace-collapsed, capped at 300 characters. Auth and readiness match the existing scan graph/report routes (`401` without a session, `404` for unknown workspace or scan, `409` while the scan is queued or running, `404` when the scan failed).

## VS Code extension

The [Atlasmith extension](packages/vscode-extension/README.md) works in VS Code, Cursor and VSCodium 1.101 or newer. It shows the graph for one file or the whole project, and the files affected by a change. Scans run on your computer.

The extension is not published yet. To build a `.vsix` locally:

```sh
npm run package:vsix -w packages/vscode-extension
```

This writes `packages/vscode-extension/atlasmith-<version>.vsix`.

## Privacy

The scan **engine** and **CLI** do not send telemetry and do not make network calls during a normal directory scan (see [docs/inputs/engine-inputs.md](docs/inputs/engine-inputs.md)). Scanning a remote Git URL uses HTTPS clone. Optional `bench` adapters may call external model APIs unless you use `--dry-run`.

The **static viewer** loads `graph.json` locally and does not upload it. The **browser scan** at `/scan` also keeps your files in the browser. The **hosted dashboard** uploads only the sources you explicitly open for server-side scanning; use the CLI and viewer for fully local workflows.

## Licence

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).

`rules suggest` proposes a starter `atlasmith.yml` from the current code. See [docs/rules-suggest.md](docs/rules-suggest.md).

`fix` prints fix plans for rule breaks, cycles and hotspots, and mechanical patches with `--diff` or `--apply`. See [docs/fix-suggestions.md](docs/fix-suggestions.md).

`docs` writes living Markdown architecture docs with a freshness stamp per page, and `docs --check` lists stale pages and hand-written references that no longer exist. See [docs/living-docs.md](docs/living-docs.md).

Public scale benchmark results on pinned open-source repositories: [docs/benchmarks.md](docs/benchmarks.md). Reproduce with `npm run bench`.
