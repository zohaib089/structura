# Living docs

`atlasmith docs [dir] [--out docs/architecture] [--check] [--json]` writes deterministic Markdown architecture docs:

- `index.md`: overview of modules and the dependencies between them.
- `modules/<module>.md`: one page per module. Modules come from the declared rules in `atlasmith.yml`; when no rules are declared, they come from the top-level folders, the same way `rules suggest` groups them (monorepo folders such as `packages/x` stay together).

Each module page covers:

- **Purpose**: the first paragraph of the module README, otherwise the file doc summaries in the module, otherwise a neutral description.
- **Public entry points and exports**: files imported from another module or detected as entry points, with their exported top-level symbols.
- **Allowed vs actual dependencies**: the modules the rules allow, the modules actually imported, and rule breaks.
- **Hotspots**: files with a hotspot score of 80 or more.

Owners are not included: they would need a git-history pass, and history output identifies authors only by hashed ids.

## Freshness

Each generated page starts with an HTML comment `<!-- atlasmith-docs-freshness sha256:... -->`. The hash is a sha256 of the canonical graph slice the page describes. The generated docs directory itself is left out of the slice, so writing the docs never makes them stale.

`atlasmith docs --check` regenerates the pages in memory and compares stamps. It lists stale or missing pages, and generated pages for modules that no longer exist. It exits 0 when everything is fresh and 4 when something is stale or drifted.

`--check` also scans hand-written Markdown (pages without a stamp) under the docs directory for drift. To avoid false positives it only checks backticked references that clearly point into the repository:

- `path/to/file.ext`, which must exist;
- `path/to/file.ext#Symbol`, whose symbol must exist in that file.

Bare words, globs, URLs and paths outside the repository are ignored.

The MCP tool `docs_status` returns the same freshness report. It is read-only and needs the repository root.

```sh
atlasmith docs .
atlasmith docs . --check
atlasmith docs . --out docs/architecture --json
```
