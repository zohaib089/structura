---
description: Find ways to fix Atlasmith architecture rule breaks and dependency cycles.
---

# Fix architecture findings

Run these steps from the repository root. Use repo-relative paths.

The Atlasmith MCP server reads the graph once at startup. Run `npx atlasmith scan .` to refresh it, and reconnect the Atlasmith MCP server afterward. If reconnecting is not possible, say that the MCP results may come from an earlier scan and use the CLI output for the current state.

1. Call `architecture_findings` and `project_health` to find rule breaks and cycles.
2. Call the `suggest_fixes` MCP tool. Call it with no arguments to get all fix plans, or pass `kind` set to `rule-break`, `cycle`, or `hotspot` to filter them. Review the returned `plans` and `patches`; the tool is read-only and never writes files.
3. Use `file_deps` and `path_between` as needed to trace the dependencies involved in each plan.
4. Check any replacement imports with `plan_imports`, and call `impact_lite` on each file a fix would change to find the `impactedTests`.
5. Present the suggested fixes and their trade-offs. Apply a suggested plan, including any returned diff, only if the user asked you to change the code. Do not weaken or delete architecture rules just to silence a finding.

After an applied change, rescan and recheck the findings, then run the impacted tests.
