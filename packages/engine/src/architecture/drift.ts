import { compareStrings } from '../graph/ids.js'
import type { Graph, GraphEdge, GraphNode } from '../graph/types.js'
import type { ArchitectureDriftRule, ArchitectureFinding, ArchitectureModuleDecl, ResolvedArchitecture } from './types.js'

const EXTERNAL_MODULE = 'external'

/**
 * INFERRED reasons the TS/JS resolver only produces for an import of a workspace
 * package by name (`@scope/pkg`, `@scope/pkg/sub`), after matching the specifier
 * to a package.json `name` in the scanned repo. The package directory is known;
 * only the exact file inside it (dist -> src mapping, conventional entry) is a
 * guess, so the module boundary is still reliable and the rules apply.
 */
export const PACKAGE_IMPORT_REASONS: ReadonlySet<string> = new Set(['build-output-mapping', 'src-subpath', 'conventional-entry'])

/** True when an edge with this provenance (and INFERRED reason) is subject to architecture rules. */
export function isRuleCheckedProvenance(provenance: 'EXTRACTED' | 'INFERRED', reason?: string): boolean {
  if (provenance === 'EXTRACTED') return true
  return reason !== undefined && PACKAGE_IMPORT_REASONS.has(reason)
}

function checkedEdge(edge: GraphEdge): boolean {
  return isRuleCheckedProvenance(edge.provenance, 'reason' in edge ? edge.reason : undefined)
}

function filePathFromId(id: string): string | undefined {
  return id.startsWith('file:') ? id.slice('file:'.length) : undefined
}

function targetModule(
  edge: GraphEdge,
  nodes: Map<string, GraphNode>,
  moduleByPath: Map<string, string | undefined>
): string | undefined {
  const target = nodes.get(edge.target)
  if (!target) return undefined
  if (target.kind === 'file') return moduleByPath.get(target.path) ?? 'unassigned'
  if (target.kind === 'external') return EXTERNAL_MODULE
  return undefined
}

function moduleDecl(config: ResolvedArchitecture, name: string | undefined): ArchitectureModuleDecl | undefined {
  if (name === undefined || name === EXTERNAL_MODULE) return undefined
  return config.modules.find(mod => mod.name === name)
}

function effectivePolicy(mod: ArchitectureModuleDecl | undefined, config: ResolvedArchitecture): 'deny-undeclared' | 'allow-undeclared' {
  return mod?.policy ?? config.defaultPolicy ?? 'allow-undeclared'
}

/**
 * The one place a (source module, target module) pair is judged against the declared rules.
 * Shared by the scan-time drift check and the planned-imports check so they cannot diverge.
 */
export function violationRule(
  sourceMod: ArchitectureModuleDecl | undefined,
  sourceName: string | undefined,
  targetName: string | undefined,
  config: ResolvedArchitecture
): ArchitectureDriftRule | undefined {
  if (sourceName === undefined || targetName === undefined) return undefined
  if (targetName === EXTERNAL_MODULE) return undefined
  if (sourceMod?.deny?.includes(targetName)) return 'deny-list'
  if (sourceMod?.allow && !sourceMod.allow.includes(targetName)) return 'allow-list'
  const policy = effectivePolicy(sourceMod, config)
  if (policy === 'deny-undeclared' && targetName !== sourceName) {
    if (sourceMod?.allow?.includes(targetName)) return undefined
    return 'deny-undeclared'
  }
  return undefined
}

export function detectArchitectureDrift(
  graph: Graph,
  config: ResolvedArchitecture,
  moduleByPath: Map<string, string | undefined>
): ArchitectureFinding[] {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const findings: ArchitectureFinding[] = []

  for (const edge of graph.edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    if (!checkedEdge(edge)) continue
    if (!('span' in edge)) continue
    const sourcePath = filePathFromId(edge.source)
    if (!sourcePath) continue
    const fromModule = moduleByPath.get(sourcePath)
    const toModule = targetModule(edge, nodes, moduleByPath)
    const rule = violationRule(moduleDecl(config, fromModule), fromModule, toModule, config)
    if (!rule) continue
    findings.push({
      from: fromModule ?? 'unassigned',
      to: toModule ?? 'unassigned',
      edgeKind: edge.type,
      file: sourcePath,
      line: edge.span.start.line,
      rule,
      provenance: edge.provenance === 'INFERRED' ? 'INFERRED' : 'EXTRACTED'
    })
  }

  findings.sort((a, b) =>
    compareStrings(a.file, b.file) ||
    a.line - b.line ||
    compareStrings(a.from, b.from) ||
    compareStrings(a.to, b.to) ||
    compareStrings(a.edgeKind, b.edgeKind) ||
    compareStrings(a.rule, b.rule)
  )
  return findings
}
