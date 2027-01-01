import { resolve } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CLI_BIN, CONFIG_FILE, GRAPH_FILE, PRODUCT_NAME, buildFixPlans, rulesSuggestionRationale, suggestRules, type Graph } from '@atlasmith/engine'
import { z } from 'zod'
import { buildHistoryInsights } from '../history-command.js'
import { buildFixPatches } from '../fix-command.js'
import { DEFAULT_DOCS_DIR, docsStatus } from '../docs-command.js'
import { PLAN_IMPORTS_MAX_ENTRIES, planImports } from './plan-imports.js'
import {
  architectureFindings,
  changeScopeCheck,
  ENTRY_POINTS_MAX_LIMIT,
  entryPoints,
  fileDeps,
  impactLite,
  listModules,
  McpToolError,
  PATH_BETWEEN_MAX_HOPS,
  PATH_BETWEEN_MAX_PATHS,
  pathBetween,
  PROJECT_HEALTH_MAX_LIMIT,
  projectHealth,
  symbolLookup,
  toolErrorFromUnknown
} from './tools.js'

function jsonText(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }]
  }
}

function toolError(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true as const
  }
}

const readOnly = { readOnlyHint: true as const, destructiveHint: false as const, openWorldHint: false as const }

export interface GraphMcpServerOptions {
  /** Repository root, so planned specifiers can be resolved with the repo's package.json / tsconfig files. */
  root?: string
}

export function createGraphMcpServer(graph: Graph, options: GraphMcpServerOptions = {}): McpServer {
  const root = options.root
  const server = new McpServer(
    { name: `${CLI_BIN}-graph`, version: '0.1.0' },
    {
      instructions:
        `Read-only access to a ${PRODUCT_NAME} scan (${GRAPH_FILE} v1). ` +
        `Use these tools to inspect modules, imports, symbols, architecture drift, lightweight impact, and whether a change stayed inside its plan, ` +
        `and plan_imports to check imports you intend to add before writing code. ` +
        `Edge provenance is EXTRACTED (from source) or INFERRED (heuristic).`
    }
  )

  server.registerTool(
    'list_modules',
    {
      description: 'List declared architecture modules and file counts from the loaded graph.',
      annotations: readOnly,
      inputSchema: {}
    },
    async () => jsonText(listModules(graph))
  )

  server.registerTool(
    'file_deps',
    {
      description: 'List import and reexport edges for a file (imports outbound, importers inbound) with provenance.',
      annotations: readOnly,
      inputSchema: {
        file: z.string().describe('Repo-relative file path or graph node id')
      }
    },
    async ({ file }) => {
      try {
        return jsonText(fileDeps(graph, file))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'symbol_lookup',
    {
      description:
        'Find symbol nodes by label. match: exact (default), substring (case-insensitive) or fuzzy (ranked subsequence). ' +
        'Pass name for one lookup or symbols for a batch (returns one { query, matches } entry per symbol).',
      annotations: readOnly,
      inputSchema: {
        name: z.string().min(1).optional().describe('Symbol label to match'),
        symbols: z.array(z.string().min(1)).min(1).optional().describe('Batch of symbol labels (use instead of name)'),
        match: z.enum(['exact', 'substring', 'fuzzy']).optional().describe('Match mode (default exact)'),
        limit: z.number().int().positive().optional().describe('Max matches per symbol (default 50)')
      }
    },
    async ({ name, symbols, match, limit }) => {
      try {
        return jsonText(symbolLookup(graph, { name, symbols, match, limit }))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'entry_points',
    {
      description:
        'List ranked entry points (architectural hubs first; tests, examples and tiny wrappers last) with reach and degree stats, plus the default start file.',
      annotations: readOnly,
      inputSchema: {
        limit: z.number().int().positive().optional().describe('Max entries (default 20, cap ' + ENTRY_POINTS_MAX_LIMIT + ')')
      }
    },
    async ({ limit }) => {
      try {
        return jsonText(entryPoints(graph, limit))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'path_between',
    {
      description:
        'Shortest directed import paths (imports/reexports between files) from one file to another. from/to accept a file path, node id, or symbol name (resolved to its defining files). ' +
        'Returns reachable, shortestHops and up to maxPaths paths in lexicographic order.',
      annotations: readOnly,
      inputSchema: {
        from: z.string().min(1).describe('Start file path, node id or symbol name'),
        to: z.string().min(1).describe('Target file path, node id or symbol name'),
        maxHops: z.number().int().positive().optional().describe('Max import hops (default 8, cap ' + PATH_BETWEEN_MAX_HOPS + ')'),
        maxPaths: z.number().int().positive().optional().describe('Max paths returned (default 3, cap ' + PATH_BETWEEN_MAX_PATHS + ')')
      }
    },
    async ({ from, to, maxHops, maxPaths }) => {
      try {
        return jsonText(pathBetween(graph, from, to, { maxHops, maxPaths }))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'architecture_findings',
    {
      description: 'Return architecture drift findings from graph.architecture.findings (empty when none).',
      annotations: readOnly,
      inputSchema: {}
    },
    async () => jsonText(architectureFindings(graph))
  )

  server.registerTool(
    'impact_lite',
    {
      description:
        'List file nodes that transitively import the given file (reverse import chain among files only), bounded by depth and limit. ' +
        'Sorted by distance then path; each file is tagged isTest. impactedTests lists the affected test files with one shortest path each.',
      annotations: readOnly,
      inputSchema: {
        file: z.string().describe('Repo-relative file path or graph node id'),
        depth: z.number().int().positive().optional().describe('Max import hops (default 3)'),
        limit: z.number().int().positive().optional().describe('Max dependent files returned (default 50)')
      }
    },
    async ({ file, depth, limit }) => {
      try {
        return jsonText(impactLite(graph, file, depth, limit))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'change_scope_check',
    {
      description:
        'Compare an agent plan with what changed. Give the planned files or globs and a unified diff (or a list of changed paths). ' +
        'Returns the files changed outside the plan with their dependents (direct and transitive, from the import graph), the files inside the plan, and plan entries that were not touched. ' +
        'A rename is inside the plan only when both its old and new path are planned. Deterministic, read-only.',
      annotations: readOnly,
      inputSchema: {
        plan: z.array(z.string()).describe('Planned repo-relative files, directories or globs (for example "src/**")'),
        diff: z.string().optional().describe('Unified diff text, for example the output of git diff'),
        files: z.array(z.string()).optional().describe('Changed paths when no diff is available; each counts as modified'),
        depth: z.number().int().positive().optional().describe('Max import hops for the impact radius (default 3, max 16)'),
        top: z.number().int().positive().optional().describe('Example dependent paths listed per bucket (default 5, max 100)'),
        baseGraphPath: z.string().min(1).optional().describe('Path of a graph.json scanned before the change; gives deleted files and the old path of renames a real impact radius')
      }
    },
    async ({ plan, diff, files, depth, top, baseGraphPath }) => {
      try {
        return jsonText(changeScopeCheck(graph, { plan, diff, files, depth, top, baseGraphPath }))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'plan_imports',
    {
      description:
        'Check imports you plan to add to a file before writing code. Returns architecture rule violations, ' +
        'new import cycles (with the cycle path), layer breaks, and entries that did not resolve. Deterministic, read-only, no model: uses the loaded graph and the same resolvers as the scanner.',
      annotations: readOnly,
      inputSchema: {
        file: z.string().min(1).describe('Repo-relative path of the file that will hold the imports (existing or planned)'),
        imports: z
          .array(z.string().min(1))
          .min(1)
          .max(PLAN_IMPORTS_MAX_ENTRIES)
          .describe('Planned imports: module specifiers as written in source, or repo-relative target file paths')
      }
    },
    async ({ file, imports }) => {
      try {
        return jsonText(await planImports(graph, file, imports, options))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'propose_rules',
    {
      description:
        `Propose a starter architecture config (${CONFIG_FILE}) from the loaded graph: modules from the folder structure, ` +
        'the dependencies observed today as allow lists, layer ordering, and dependencies flagged as likely violations ' +
        '(minority reverse edges and cycle-closing edges). Returns the YAML plus a structured rationale. Deterministic, read-only, no model.',
      annotations: readOnly,
      inputSchema: {}
    },
    async () => {
      try {
        const suggestion = suggestRules(graph)
        return jsonText({ yaml: suggestion.yaml, rationale: rulesSuggestionRationale(suggestion) })
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'suggest_fixes',
    {
      description:
        'Deterministic fix plans for architecture rule breaks, import cycles, and hotspots, plus unified diffs for mechanical cases ' +
        '(rewriting an import to an allowed re-export). Read-only: never writes files. Apply a returned diff yourself after reviewing it.',
      annotations: readOnly,
      inputSchema: {
        kind: z.enum(['rule-break', 'cycle', 'hotspot']).optional().describe('Only return plans of this kind')
      }
    },
    async ({ kind }) => {
      try {
        const plans = buildFixPlans(graph).filter(plan => kind === undefined || plan.kind === kind)
        const patches = root ? buildFixPatches(root, graph, plans).map(({ after: _after, ...rest }) => rest) : []
        return jsonText({ plans, patches, note: 'Read-only. Review and apply patches yourself; this tool never writes files.' })
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'docs_status',
    {
      description:
        'Freshness of the living architecture docs: which generated pages are fresh, stale or missing compared with the current graph, ' +
        'plus hand-written Markdown references to files or symbols that no longer exist. Read-only: never writes files.',
      annotations: readOnly,
      inputSchema: {
        docsDir: z.string().optional().describe(`Docs directory relative to the repository root (default ${DEFAULT_DOCS_DIR})`)
      }
    },
    async ({ docsDir }) => {
      try {
        if (!root) return toolError('docs_status needs the repository root; start the server with --root <dir> or a graph in the default output folder')
        return jsonText(docsStatus(root, resolve(root, docsDir ?? DEFAULT_DOCS_DIR), graph))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'project_health',
    {
      description:
        'Compact, deterministic project health summary from the loaded graph: file/symbol/edge/module/cycle counts, ' +
        'architecture drift finding counts by severity, top hub files by importer count, top import cycles, and top drift findings.',
      annotations: readOnly,
      inputSchema: {
        limit: z.number().int().min(1).max(PROJECT_HEALTH_MAX_LIMIT).optional().describe('Max items per top list (1..20, default 5)')
      }
    },
    async ({ limit }) => {
      try {
        return jsonText(projectHealth(graph, limit))
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  server.registerTool(
    'git_history',
    {
      description:
        'Local-first git-history insights from git log only (no network): per-file churn, co-change pairs (flagged when no import edge links them), ' +
        'bus-factor files owned mostly by one author, bug-fix hotspots, and risky files crossing churn with the graph hotspot score. ' +
        'Secret-shaped files and ignored/library folders are excluded. Shallow clones and non-git directories return a warning instead of failing.',
      annotations: readOnly,
      inputSchema: {
        sinceDays: z.number().int().min(1).max(36500).optional().describe('History window in days (default 180)'),
        maxCommits: z.number().int().min(1).max(100000).optional().describe('Maximum commits to read (default 2000)'),
        limit: z.number().int().min(1).max(1000).optional().describe('Max items per list (default 10)')
      }
    },
    async ({ sinceDays, maxCommits, limit }) => {
      try {
        return jsonText(
          await buildHistoryInsights({
            dir: root ?? process.cwd(),
            ...(sinceDays !== undefined ? { sinceDays } : {}),
            ...(maxCommits !== undefined ? { maxCommits } : {}),
            ...(limit !== undefined ? { limit } : {})
          })
        )
      } catch (error) {
        return toolError(toolErrorFromUnknown(error).message)
      }
    }
  )

  return server
}

export async function runMcpStdioServer(graph: Graph, options: GraphMcpServerOptions = {}): Promise<void> {
  const server = createGraphMcpServer(graph, options)
  const transport = new StdioServerTransport()
  await server.connect(transport)
}
