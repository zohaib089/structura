# Fix plans

`atlasmith fix [dir] [--rule <id>|--cycle] [--diff|--apply] [--json]` scans a repository locally and prints a deterministic fix plan for each architecture rule break, import cycle, and hotspot. It extends the existing `scan --fixes` suggestions.

- **Rule break**: names the modules the source module may depend on, and any allowed barrel that already re-exports the forbidden target.
- **Cycle**: points to the weakest edge in the cycle (fewest imports between the two files), with the file and line to change.
- **Hotspot**: lists the largest top-level symbols in files with a hotspot score of 80 or more.

`--diff` prints unified diffs for mechanical cases only: an import of a forbidden module is rewritten to an allowed barrel that re-exports the same file. It never writes. `--apply` writes those patches and is the only way files change. `--json` returns plans and patches.

The MCP server has a read-only `suggest_fixes` tool that returns plans and diffs. It never writes files; an agent applies a diff itself after review.

```sh
atlasmith fix .
atlasmith fix . --cycle
atlasmith fix . --diff
atlasmith fix . --apply
```

`atlasmith ci` adds a "Suggested fix" line under each new rule break, circular link and hotspot in the pull request feedback comment.
