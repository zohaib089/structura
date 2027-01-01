# Claude Code and Cursor integrations

Both integrations run the existing Atlasmith local MCP server. Run commands below from the root of the project you want to analyze, with the CLI installed and the `atlasmith` command on your `PATH`.

## Claude Code

```sh
atlasmith scan .
atlasmith init-agent --claude .
claude
```

Approve the project's `atlasmith` MCP server in Claude Code when prompted (check `/mcp`), then run `/atlasmith-check`, `/atlasmith-fix`, or `/atlasmith-rules`.

Alternatively, load the plugin from an Atlasmith checkout with `claude --plugin-dir /path/to/atlasmith/integrations/claude-code`. Its skills are `/atlasmith:check`, `/atlasmith:fix`, and `/atlasmith:rules`. Use either the plugin or the project setup in a given project to avoid registering the server twice.

## Cursor

```sh
atlasmith scan .
atlasmith init-agent --cursor .
```

Open the project in Cursor, enable the `atlasmith` server from `.cursor/mcp.json`, and keep `.cursor/rules/atlasmith.mdc`. The rule tells the agent to check Atlasmith before cross-module edits.

To configure Cursor manually, merge this into `.cursor/mcp.json` (also in [integrations/cursor/mcp.json](../integrations/cursor/mcp.json)):

```json
{
  "mcpServers": {
    "atlasmith": {
      "type": "stdio",
      "command": "atlasmith",
      "args": ["mcp", "--graph", "${workspaceFolder}/.atlasmith/graph.json"]
    }
  }
}
```

The corresponding rule is [integrations/cursor/rules/atlasmith.mdc](../integrations/cursor/rules/atlasmith.mdc).

## Workflows

| Project command | Behavior |
| --- | --- |
| `/atlasmith-check` | Reports architecture rule breaks and cycles for the current change, and lists `impactedTests` from `impact_lite`. |
| `/atlasmith-fix` | Calls `suggest_fixes`, optionally filtered by `kind` (`rule-break`, `cycle`, or `hotspot`), and reviews the returned fix plans and patches. See [fix suggestions](fix-suggestions.md). |
| `/atlasmith-rules` | Shows the result of `propose_rules` for review. |

The MCP server loads its graph at startup. After changing code, run `atlasmith scan .` and reconnect the server to see the new graph. There is no automatic post-edit hook: each current check needs a rescan, and `change_scope_check` needs the agent's original plan. The check workflow calls `change_scope_check` when that plan is known.

## Installation behavior

`atlasmith init-agent --cursor --claude [dir]` installs both integrations; `dir` defaults to the current directory and is created if missing. Identical files are reported as unchanged. Differing files stop the command with a non-zero exit unless you pass `--force`. Existing `.cursor/mcp.json` and Claude Code `.mcp.json` files keep their other servers and settings; replacing a different `atlasmith` entry requires `--force`. Invalid JSON is refused even with `--force`. The command also refuses symbolic links below the target directory.

The CLI bundles copies in `packages/cli/agent-templates/`. When editing files under [integrations/claude-code](../integrations/claude-code/) or [integrations/cursor](../integrations/cursor/), update the bundled copies to match; a CLI test checks that they are identical.

If you prefer npx, set `command` to `npx` and prepend `atlasmith` to `args` in the generated MCP configuration.

## Local CLI build

From a source build of Atlasmith, replace the server configuration in `.mcp.json` or `.cursor/mcp.json` with, for example:

```json
{
  "command": "node",
  "args": ["/absolute/path/to/atlasmith/packages/cli/dist/bin.js", "mcp", "--graph", "/absolute/path/to/project/.atlasmith/graph.json"]
}
```

Use that object as the `atlasmith` entry inside `mcpServers`. For the Claude Code plugin, edit its `.mcp.json` the same way.

## Format references

- [Claude Code plugin components](https://code.claude.com/docs/en/plugins/components), [manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference), [skills](https://code.claude.com/docs/en/skills), and [MCP](https://code.claude.com/docs/en/mcp).
- Cursor [MCP](https://cursor.com/docs/context/mcp) and [rules](https://cursor.com/docs/context/rules).
