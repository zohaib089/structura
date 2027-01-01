# Suggest architecture rules

`atlasmith rules suggest [dir]` scans a repository locally and prints a starter `atlasmith.yml` with plain-English comments. It is deterministic and makes no model or network calls.

```sh
atlasmith rules suggest .
atlasmith rules suggest . --write          # writes atlasmith.yml; refuses if it already exists
atlasmith rules suggest . --write --force  # overwrites an existing atlasmith.yml
```

What it derives:

- **Modules** from the folder structure: one module per top-level folder, or per `apps/<name>` / `packages/<name>` in a monorepo. Repository-root files form a `root` module, listed last.
- **Allowed dependencies**: each module may depend on itself and on the modules it imports today (`defaultPolicy: deny-undeclared`).
- **Layers**: modules are ordered so that allowed dependencies point from a higher layer to a lower one. The layers are listed in comments.
- **Likely violations**: a dependency is flagged when it is a minority reverse edge (at most one third of the edges between the two modules go that way) or when it is the weakest link that closes a cycle between modules. Flagged dependencies go into a `deny` list and are explained in comments.

Exit codes: 0 on success, 2 when `--write` would overwrite an existing file or the arguments are invalid.

The MCP server (`atlasmith mcp`) exposes the same proposal as the read-only tool `propose_rules`, which returns the YAML plus a structured rationale: the modules, the layers, the allowed dependencies, and the flagged dependencies with reasons.

The output is a suggestion. Review it before committing.

## Limitation

In v1, modules are top-level folders only, or the direct subfolders of monorepo container folders such as `apps/<name>` and `packages/<name>`. Nested dependencies inside one module, such as `src/ui` to `src/db`, get no module rules.
