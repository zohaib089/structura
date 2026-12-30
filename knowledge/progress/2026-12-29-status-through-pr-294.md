# Status: main through PR #294

**Date:** 2026-12-29 (Lisbon)  
**Product name:** Atlasmith (the GitHub repo is still [zohaib089/structura](https://github.com/zohaib089/structura))  
**`main` tip:** `7bad2c0` (merge of [#293](https://github.com/zohaib089/structura/pull/293))

**Later status:** PRs #295–#300 are in [`2026-12-30-status-through-pr-300.md`](./2026-12-30-status-through-pr-300.md).

This note follows [`2026-12-28-status-through-pr-287.md`](./2026-12-28-status-through-pr-287.md). It covers the 7 PRs merged after #287, including [#288](https://github.com/zohaib089/structura/pull/288), which landed that earlier knowledge refresh. [#293](https://github.com/zohaib089/structura/pull/293) merged after [#294](https://github.com/zohaib089/structura/pull/294), so the `main` tip is the merge of #293.

## What landed on main

| PR | Merged (UTC) | What it did |
| --- | --- | --- |
| [#288](https://github.com/zohaib089/structura/pull/288) | 2026-12-28 22:17 | Refreshed `knowledge/` through #287 and added the Dec 28 status note. |
| [#289](https://github.com/zohaib089/structura/pull/289) | 2026-12-28 23:37 | Refreshed the root [README](../../README.md) with all 17 supported languages, current CLI commands, the 10 MCP tools, graph styles, health exports, 10 UI locales and the unpublished VS Code extension. |
| [#291](https://github.com/zohaib089/structura/pull/291) | 2026-12-28 23:58 | Showed architecture rule breaks and circular dependencies from local scans in the VS Code Problems panel. |
| [#290](https://github.com/zohaib089/structura/pull/290) | 2026-12-29 02:07 | Added server-side structure and integrity checks to browser-submitted scans on `POST /api/workspaces/:workspaceId/scans/browser`. |
| [#292](https://github.com/zohaib089/structura/pull/292) | 2026-12-29 07:46 | Redesigned the VS Code webview and added a status bar health indicator, an "Open in Atlasmith Graph" QuickFix and local CSV/JSON health export. |
| [#294](https://github.com/zohaib089/structura/pull/294) | 2026-12-29 11:22 | Fixed intermittent E2E test timeouts by splitting the large-graph tests into separate tests for Cluster, Matrix, Chord and Flow, and made the billing test wait for the Stripe redirect (test-only change). |
| [#293](https://github.com/zohaib089/structura/pull/293) | 2026-12-29 12:01 | Added a four-step "Get started with Atlasmith" walkthrough to the VS Code extension. |

## Browser graph attestation

- `POST /api/workspaces/:workspaceId/scans/browser` (`apps/api/src/routes/browser-scan-routes.ts`) is the existing upload route; #290 added checks to it rather than adding a new route. An optional `project_id` query parameter selects the project.
- The route still accepts a raw `graph.json` body, with an optional `X-Atlasmith-Graph-Sha256` header. It also accepts an envelope with `graph` and optional `report`, `receipt`, `graphSha256`, `inputHash`, `stats`, `summary` and `findings`.
- `apps/api/src/services/browser-graph-attestation.ts` checks the graph and compares any submitted data with it. Invalid graphs or envelopes get `400 INVALID_GRAPH_ATTESTATION`; mismatched data or hashes get `400 GRAPH_INTEGRITY_MISMATCH`. Verified receipts are stored in `workspace_scans.receipt_json`.
- The PR reports that the full real-Postgres API test suite passed: **308/308 tests**, with no failures or skips.

## VS Code extension

- **#291:** the `atlasmith` diagnostic collection (`packages/vscode-extension/src/rule-diagnostics.ts`) marks rule breaks and cycles with source `Atlasmith`. It refreshes after each scan and clears when the workspace changes or the extension is disposed.
- **#292:** the webview uses the Redesign v2 dark and light colours, supports all 8 graph styles with language icons, and remembers the chosen style. The status bar shows the project health score or the number of rule breaks and cycles; clicking it opens the project graph. The QuickFix opens the file graph for an Atlasmith diagnostic. `atlasmith.exportHealth` saves the latest scan's health locally as CSV or JSON.
- **#293:** `contributes.walkthroughs` in `packages/vscode-extension/package.json` defines four steps: scan the project locally, open the Project Graph and pick a graph style, review problems and project health, and export project health. It opens once on first activation, and **Atlasmith: Open Walkthrough** (`atlasmith.openWalkthrough`) opens it again.

## Open items

- None of these PR descriptions lists open items. The descriptions of #291 and #292 note that the VS Code extension is still unpublished (version 0.1.0).
