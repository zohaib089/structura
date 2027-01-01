---
description: Check the current change for Atlasmith architecture rule breaks and cycles, and list impacted tests.
---

# Check the current change

Run these steps from the repository root. Use repo-relative paths.

The Atlasmith MCP server reads the graph once at startup. Run `npx atlasmith scan .` to refresh it, and reconnect the Atlasmith MCP server afterward. If reconnecting is not possible, say that the MCP results may come from an earlier scan and use the CLI output for the current state.

1. Find the changed files with `git diff --name-only HEAD` (use `git diff --name-only` and `git diff --cached --name-only` in a repository without commits) plus `git ls-files --others --exclude-standard`. For a branch or pull request, include changes since the base branch, for example `git diff --name-only origin/main...HEAD`.
2. Run `npx atlasmith scan .` and note any reported rule breaks or cycles. Then call `architecture_findings` and `project_health` (`limit` up to 20). Separate findings that touch changed files from findings elsewhere in the project.
3. Call `impact_lite` for each changed file that still exists. Merge the returned `impactedTests.tests` entries and list each test once with its dependency path. Mention any deleted or untracked files the graph does not contain.
4. If the conversation agreed on a set of planned files, call `change_scope_check` with that `plan` and the changed `files`, and report files changed outside the plan.

Report rule breaks, cycles, out-of-scope changes, and the tests to run. Do not describe a truncated list as complete. This workflow only reports; do not change source files.
