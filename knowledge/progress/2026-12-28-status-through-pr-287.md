# Status: main through PR #287

**Date:** 2026-12-28 (Lisbon)  
**Product name:** Atlasmith (the GitHub repo is still [zohaib089/structura](https://github.com/zohaib089/structura))  
**`main` tip:** `86f8464` (merge of [#287](https://github.com/zohaib089/structura/pull/287))

**Later status:** PRs #288–#294 are in [`2026-12-29-status-through-pr-294.md`](./2026-12-29-status-through-pr-294.md).

This note follows [`2026-11-24-status-prs-110-122.md`](./2026-11-24-status-prs-110-122.md). It covers the 163 merged PRs from [#123](https://github.com/zohaib089/structura/pull/123) and [#125](https://github.com/zohaib089/structura/pull/125) (24 Nov) through #287 (28 Dec). An earlier note for PRs #126–#147 was written on branch `cursor/knowledge-dec12` but never landed on `main`; its facts are folded in here.

## What landed on main

Grouped by area. PR numbers link to GitHub.

| Area | PRs | What landed |
| --- | --- | --- |
| Knowledge | [#123](https://github.com/zohaib089/structura/pull/123), [#125](https://github.com/zohaib089/structura/pull/125) | The status note for PRs #110–#122, and the pause handoff [`knowledge/HANDOFF.md`](../HANDOFF.md). |
| Languages | #126, #127, #129, #133, #135, #136, #143, #145, #147 | C#, Kotlin, PHP, C and C++, Dart, Swift, Ruby, Scala and Lua. `graph.json` went from 1.9.0 to **1.17.0**, and the engine now parses **17 languages** (C and C++ are separate entries). |
| Reports and git insight | [#128](https://github.com/zohaib089/structura/pull/128), [#132](https://github.com/zohaib089/structura/pull/132), [#141](https://github.com/zohaib089/structura/pull/141) | Optional `gitInsight` in `report.json` (report schema 1.1.0). Scan receipts and `atlasmith verify` ([docs/scan-receipt.md](../../docs/scan-receipt.md)). The report schema is now **1.3.0**: 1.2.0 added `changeScope` (#140) and 1.3.0 added `impact.radiusFrom` to it. |
| Diff and change scope | #138, #140, #142, #148, #150, #156, #157, #159, #198, #201, #202, #203, #206, #207, #267, #270 | `atlasmith diff`, `atlasmith change-scope` (with a base graph for deleted files), the Compare scans page, offline `atlasmith compare`, project compare, trend and latest-scan API routes, scan health trend sparklines, and architecture drift since the previous scan. |
| MCP | #137, #195, #199, #220 | The MCP server now has 10 tools: `architecture_findings`, `change_scope_check`, `entry_points`, `file_deps`, `impact_lite`, `list_modules`, `path_between`, `plan_imports`, `project_health` and `symbol_lookup`. #199 also added `atlasmith init-config`. |
| Exports and fix suggestions | #197, #204, #205, #208, #209, #224, #226, #236, #237 | A starter `atlasmith.yml` generator, findings export as CSV and SARIF 2.1.0 (API, CLI and report UI), offline `export-html` and `export-docs`, and deterministic fix suggestions in the engine, `scan --fixes` and the scan report. |
| Local-first browser scan | #160, #161, #162, #164, #165, #166, #167, #172, #173, #184, #194, #196, #200 | A portable engine runtime (`@atlasmith/engine/browser-scan`) and scanning a folder or zip in the browser, with the result kept locally. #166 stopped listing secret files and skips installed-library folders. See [`knowledge/browser-scan.md`](../browser-scan.md). |
| Scale | [#152](https://github.com/zohaib089/structura/pull/152), #155 | A measured scale test on `microsoft/vscode` ([`knowledge/scale-test.md`](../scale-test.md)) and a fix for the worker memory budget at scale. |
| Modules and entry points | #179, #182, #183, #185, #186, #187, #190, #193 | Module-level graph rollup, module overview and drill-down, and better entry-point ranking for Python/Django, Go, Rust, Java and Kotlin. |
| Dashboard, plans and billing | #163, #168–#171, #175, #177, #178, #181, #188, #189, #192, #211, #213, #215, #217–#219, #221–#223, #225, #227–#235, #238, #240, #244, #246, #248, #249 | Postgres scan queue, pricing and entitlements, Stripe billing, seat limits, shareable read-only scan links, weekly health digest, workspace API tokens (`atm_`), scan deletion, workspace deletion, and workspace usage. [#229](https://github.com/zohaib089/structura/pull/229) removed self-hosting from the web app (the self-host section, calls to action, footer links and copy in all 10 locales). |
| Rules, webhooks and tokens | #250–#266, #269, #272 | Interactive rules builder with raw YAML mode, saved workspace rules and project rule overrides, workspace notification webhooks with delivery history and secret rotation, and API token scopes and rotation. |
| Health | #260, #265, #268, #271, #273, #274, #285, #287 | Workspace and project architecture health summary and cards, project health history API, the "Health trend over time" card, and CSV/JSON export of workspace health and project health history (API and UI). See below. |
| VS Code extension | #130, #149, #210, #214, #216 | Publish prep and a `v*` tag release workflow (not published; no release tags exist), editor theme in the webview, click-to-code, offline duplicate warnings, and guided project setup. |
| Viewer and dashboard polish | #151, #153, #154, #158, #174, #176, #180, #191, #239 | Graph label and layout fixes, a CLI fix that keeps newlines in human-readable output ([#212](https://github.com/zohaib089/structura/pull/212)), zip upload fixes, GPU-composited zoom, landing navbar cleanup, and mobile and dashboard polish. |
| Redesign (first pass) | #241, #242, #243, #245, #247 | Shell, auth, landing, dashboard home and project workspace redesign, plus motion polish. |
| i18n and RTL | #131, #132, #134, #139, #144, #159, #182, #242 | RTL back chevrons and phone label overlap (#131), engine-sourced text and viewer labels translated (#134, #139), Urdu graph panel overlap (#144), the guided tour of a scanned codebase ([#146](https://github.com/zohaib089/structura/pull/146)), and non-Latin typography rules (#242). |
| Redesign v2 | #275, #276, #277, #278, #279, #282 | See below. |
| Graph styles | #280, #281, #283, #284, #286 | See below. |

## Redesign v2 and the dashboard

- **#275** added the v2 lighting, frosted-glass surfaces, specular highlights and motion tokens. The persistent left sidebar is 220px on Home and a 68px icon rail in project workspaces and scan reports. Its surface uses the obsidian glass background with a backdrop blur (`apps/web/src/styles/redesign-v2.css`). Navigation is grouped into Work and Manage, in all 10 locales.
- **#276** redesigned the landing sections below the hero and the split-screen auth pages, with a rotating Nucleus visual and a local-first privacy band ("Your code never leaves your machine.").
- **#277** redesigned Dashboard Home: the "Scan a codebase" dropzone with Nucleus orbits, the Workspace Health strip as layered frosted glass with live totals, and glass project cards.
- **#278** redesigned the project Workspace: signal pulses along dependency links, a scan progress indicator, and feedback when a fix is copied or a finding is marked fixed.
- **#279** brought the Auth and Landing Nucleus animation into the Workspace graph: counter-rotating orbital rings, a breathing core glow and pulses along dependency links. Motion stops when reduced motion is preferred.
- **#282** centred the landing hero graph and removed duplicate Atlasmith logos on the auth pages and in the dashboard top bar.

## Graph styles

The Workspace has a Graph Style selector, and the choice is saved in `localStorage` (`atlasmith.viewer.graphStyle`). There are **8 styles**: `radial`, `linear`, `layered`, `tree` (Folder Tree), `cluster`, `matrix` (Dependency Matrix), `chord` (Circular / Chord) and `flow` (Flow / Sequence).

- **#280** added Layered and Folder Tree, kept Radial and Linear, and fixed flickering by moving animations to composited HTML layers that animate only `transform` and `opacity`.
- **#281** fixed a blank graph on large projects. `HARD_EDGE_CAP` is **1,000** (`apps/web/src/viewer/caps.ts`); above that, Radial and Linear show a notice such as "Showing 1,000 of 1,357 links". It also fixed "Show on map" and pinned the Workspace header.
- **#283** added Cluster / Force Map and Dependency Matrix. The PR describes GPU-composited Nucleus pulses and the 1,000-edge cap for Cluster. The Matrix is a two-axis table, not a node graph.
- **#284** added Circular / Chord and Flow / Sequence, completing the 8 styles.
- **#286** added file language and framework icons to graph nodes across the **7 node-based styles** (all except Matrix), and fixed an RTL fit bug when leaving Matrix.

## Health history and export

| PR | What it added |
| --- | --- |
| [#271](https://github.com/zohaib089/structura/pull/271) | `GET /api/workspaces/:workspaceId/projects/:projectId/health-history?limit=1..30` (default 10). Returns recent succeeded scans with health metrics and a `direction` of `insufficient_data`, `improving`, `worsening` or `stable`. |
| [#273](https://github.com/zohaib089/structura/pull/273) | `GET /api/workspaces/:workspaceId/health/export?format=csv\|json` (default `csv`). |
| [#274](https://github.com/zohaib089/structura/pull/274) | "Health trend over time" card on the Scan Report History tab, using #271. |
| [#285](https://github.com/zohaib089/structura/pull/285) | `GET /api/workspaces/:workspaceId/projects/:projectId/health/export?format=csv\|json&limit=1..30` (defaults `csv`, 30). |
| [#287](https://github.com/zohaib089/structura/pull/287) | Export menus (CSV / JSON) on the Workspace Health strip (#273) and on the Project Health History card (#285, `limit=10`). |

## Locales and positioning

- The web app has **10 locales** (`WEB_LOCALES` in `apps/web/src/services/locale.ts`): `en`, `pt`, `it`, `fr`, `nl`, `es`, `ja`, `zh-Hans`, `hi` and `ur`. Only `ur` is RTL.
- `apps/web/src/styles/i18n-typography.css` has rules that stop word overlap and broken letter joining in Urdu, and matra collisions in Hindi.
- Atlasmith is local-first: the engine, CLI, static viewer and browser scan work on the user's machine. The web dashboard is an optional hosted service. #229 removed self-hosting of the web app, so docs should not offer it.

## Open items

- The VS Code extension is prepared for release but not published. Publishing needs the `atlasmith` publisher on both stores and the `VSCE_PAT` and `OVSX_PAT` secrets, and only with zohaib's own approval.
- Old PRs still open: [#55](https://github.com/zohaib089/structura/pull/55) and [#59](https://github.com/zohaib089/structura/pull/59).
- The root README still says the scanner "Parses TypeScript, JavaScript/TSX, and Python sources" (line 67), but the engine parses 17 languages.
