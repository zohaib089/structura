---
description: Propose Atlasmith architecture rules from the project's current dependencies.
---

# Propose architecture rules

Run these steps from the repository root. Use repo-relative paths.

The Atlasmith MCP server reads the graph once at startup. Run `npx atlasmith scan .` to refresh it, and reconnect the Atlasmith MCP server afterward. If reconnecting is not possible, say that the MCP results may come from an earlier scan and use the CLI output for the current state.

1. Call `propose_rules` with no arguments.
2. Show the proposed YAML and summarize the rationale, including dependencies flagged as likely violations.
3. If `atlasmith.yml` already exists, compare the proposal with it and point out differences. `list_modules` shows the modules already declared.
4. Write or replace `atlasmith.yml` only after the user approves. Do not overwrite an existing file otherwise.
