---
description: Find ways to fix Atlasmith architecture rule breaks and dependency cycles.
---

# Fix architecture findings

Run these steps from the repository root. Use repo-relative paths.

The Atlasmith MCP server reads the graph once at startup. Run `npx atlasmith scan .` to refresh it, and reconnect the Atlasmith MCP server afterward. If reconnecting is not possible, say that the MCP results may come from an earlier scan and use the CLI output for the current state.

1. Call `architecture_findings` and `project_health` to find rule breaks and cycles.
2. If the `suggest_fixes` MCP tool is available, call it for the relevant findings.
3. Otherwise run `npx atlasmith scan . --fixes` for deterministic fix suggestions, and use `file_deps` and `path_between` to trace the dependencies involved.
4. Check any replacement imports with `plan_imports`, and call `impact_lite` on each file a fix would change to find the `impactedTests`.
5. Present the suggested fixes and their trade-offs. Apply a fix only if the user asked you to change the code. Do not weaken or delete architecture rules just to silence a finding.

After an applied change, rescan and recheck the findings, then run the impacted tests.
