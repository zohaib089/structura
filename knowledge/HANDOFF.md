# Atlasmith handoff

**Date:** 2026-12-30 (Lisbon)  
**Product name:** Atlasmith (the GitHub repo is still [zohaib089/structura](https://github.com/zohaib089/structura))  
**`main` tip:** `a528823` (merge of [#300](https://github.com/zohaib089/structura/pull/300))  
**Current `graph.json` schema:** 1.17.0  
**Current `report.json` schema:** 1.3.0

This is a pause handoff. It points at existing docs rather than repeating them.

## What Atlasmith is

A local-first tool for understanding code architecture. The engine and CLI write a deterministic, source-text-free `graph.json`. There is a static offline graph viewer, a local browser scan (folder or zip, result kept in the browser), and an optional hosted dashboard (Fastify API + Postgres) for workspaces, sign-in, and project scans. Self-hosting of the web dashboard is not offered; [#229](https://github.com/zohaib089/structura/pull/229) removed it from the web app.

Supported languages today (17): TypeScript, JavaScript, Vue, Python, Go, Java, Rust, C#, Kotlin, PHP, C, C++, Swift, Dart, Ruby, Scala, and Lua. Schema 1.8.0 added Rust; 1.7.0 added structured message codes (`code` and `params`). Schemas 1.9.0 to 1.17.0 added the languages after Rust.

Other commands and tools: `atlasmith diff` ([docs/architecture-diff.md](../docs/architecture-diff.md)), `atlasmith change-scope` ([docs/change-scope.md](../docs/change-scope.md)), `atlasmith compare`, `atlasmith verify` with scan receipts ([docs/scan-receipt.md](../docs/scan-receipt.md)), `atlasmith export-html`, `export-sarif`, `export-docs`, and `init-config`. The MCP server has 10 tools, including `plan_imports`, `change_scope_check`, and `project_health`.

## Web dashboard and viewer

- **Redesign v2** (#275–#279, #282): frosted obsidian-glass surfaces, a persistent left sidebar (220px on Home, 68px icon rail in workspaces), redesigned landing, auth, Dashboard Home with the Workspace Health strip, and the project Workspace. The Living Nucleus animation from Auth and Landing also runs in the Workspace graph (#279).
- **8 graph styles** (#280, #283, #284): Radial, Linear, Layered, Folder Tree, Cluster, Dependency Matrix, Circular / Chord, and Flow / Sequence. Graph animations use composited layers (#280). Large graphs are capped at 1,000 edges (`HARD_EDGE_CAP`, #281). Language and framework icons appear on nodes in the 7 node-based styles (#286).
- **Graph link direction** (#300): hovering a node shows outgoing links as amber solid lines and incoming links as blue dashed lines. Clicking a node pins the highlight. The legend shows full-graph counts and notes links not shown in the current view. In Dependency Matrix, clicking a header highlights its row and column.
- **Health**: workspace and project health summaries, project health history (#271) with a trend card (#274), and CSV/JSON export of workspace health (#273) and project health history (#285), with export menus in the UI (#287).
- **Browser scans**: `POST /api/workspaces/:workspaceId/scans/browser` checks the structure and integrity of browser-submitted graphs (#290).
- **Sign-in providers** (#297, #298): optional GitHub, Google and GitLab sign-in. Each is enabled by setting `GITHUB_OAUTH_CLIENT_ID`/`_CLIENT_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`/`_CLIENT_SECRET` or `GITLAB_OAUTH_CLIENT_ID`/`_CLIENT_SECRET`. Each also has an optional `<PROVIDER>_OAUTH_REDIRECT_URI`, and GitLab has an optional `GITLAB_OAUTH_BASE_URL`. Routes are `GET /api/auth/<provider>/start` and `/callback`; `GET /api/auth/config` reports enabled providers and `GET /api/auth/me` returns the signed-in user.
- **Connected accounts** (#299): the Settings card lists, links and unlinks providers through `GET /api/auth/identities`, `GET /api/auth/<provider>/link/start` and `DELETE /api/auth/identities/:provider`. Unlinking the last sign-in method returns `409 LAST_SIGN_IN_METHOD`.
- **Database migrations**: the latest is `034_connected_accounts` in `apps/api/src/db/migrations.ts` (032 added user identities and 033 added Google and GitLab sign-in events).
- **Locales**: 10 (`en`, `pt`, `it`, `fr`, `nl`, `es`, `ja`, `zh-Hans`, `hi`, `ur`). Only `ur` is RTL. `apps/web/src/styles/i18n-typography.css` keeps Urdu and Hindi text from overlapping.

## How to run it

Follow the root [README](../README.md). It covers Node.js 22+, `npm ci` / `npm run build`, the CLI (`npx atlasmith scan .`), the static viewer, and Docker Compose for running the dashboard and API locally during development (`http://localhost:5173` and `http://localhost:4100`).

- Web / viewer detail: [apps/web/README.md](../apps/web/README.md)
- VS Code extension: [packages/vscode-extension/README.md](../packages/vscode-extension/README.md)
- Package layout, tests, and engine/CLI rules: [CONTRIBUTING.md](../CONTRIBUTING.md)

The VS Code extension shows architecture rule breaks and cycles in the Problems panel (#291), and has a Redesign v2 webview, a status bar health indicator, an "Open in Atlasmith Graph" QuickFix and local CSV/JSON health export (#292). A four-step walkthrough opens on first activation (#293). Its graph uses the same animation as the web app and refreshes quietly when reopened after an edit (#296).

The extension package is `atlasmith` (renamed from `@atlasmith/vscode-extension` in #130), publisher `atlasmith`, version `0.1.0`, no longer `private`. #130 added a `v*` tag release workflow. No release tag exists, so it is not published. Do not publish without zohaib's own approval.

## Plan and progress

- Plan page (private): [Atlasmith competitor comparison and feature plan](https://cursor.com/canvas/store-99ca53d4-ef87-4dc3-acb8-ced305d5ac67/89e45de6-cab1-4362-be92-175fc2428055). The Progress section lists merge commits for PRs #110–#122. Older sections of that page (competitor facts, open-PR status for #64–#69) may be stale.
- Repo knowledge base: [`knowledge/`](./). Decisions, architecture, skills, and dated progress notes live here.
- Latest progress note: [`knowledge/progress/2026-12-30-status-through-pr-300.md`](./progress/2026-12-30-status-through-pr-300.md), covering PRs #295–#300.

## Current main

`a528823` is the merge of [#300](https://github.com/zohaib089/structura/pull/300), which added graph link direction on hover and click-to-pin. Everything listed in the latest progress note is on `main`.

## Pending

1. **Publish the VS Code extension.** Needs the `atlasmith` publisher on the Marketplace and Open VSX, the `VSCE_PAT` and `OVSX_PAT` secrets, then a `v0.1.0` tag. Publish only with zohaib's own approval.
2. **IDE extension plan beyond VS Code** (E2–E8, and JetBrains later).
3. **A few allow-listed cognates:** French `Actions`, Dutch `Filters`, and `Info`. Not rechecked in this refresh.
4. **Old PRs to close or rebase:** [#55](https://github.com/zohaib089/structura/pull/55) (workspace settings / members form) and [#59](https://github.com/zohaib089/structura/pull/59) (dashboard graph vs landing hero radial). Both are still open.
5. **Launch work:** benchmark post, launch, interviews, remaining RBAC, and a trademark check.

Resolved since the 2026-11-24 handoff: the large-project scale test (#152, [`knowledge/scale-test.md`](./scale-test.md)), engine-sourced English strings (#134), the Urdu report back chevron and phone graph label overlap (#131), the extension's `private: true` flag (#130), and the root README language list (#289).

Do not push or merge to `main` without zohaib's own explicit yes, in his own words.
