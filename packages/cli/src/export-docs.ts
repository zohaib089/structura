import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  GRAPH_FILE,
  PRODUCT_NAME,
  collectFileCycles,
  compareStrings,
  escapeTerminal,
  rankEntryCandidates,
  type Graph,
  type GraphEdge,
  type GraphNode
} from '@atlasmith/engine'
import { UsageError, type RunIo } from './run.js'
import { escapeTerminalMultiline } from './terminal.js'

/**
 * Offline deterministic Markdown architecture guide generator.
 * Reads graph.json (and optional sibling report.json) and produces a source-code-free,
 * plain-English Markdown document with safe table & Mermaid escaping.
 */

const REPORT_JSON = 'report.json'
const MAX_ENTRY_POINTS = 10
const MAX_MERMAID_MODULES = 15
const MAX_MERMAID_EDGES = 30
const MAX_HUB_FILES = 10
const MAX_CYCLES = 10
const MAX_DRIFT_ROWS = 25
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'] as const

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function sevRank(severity: string): number {
  const index = SEVERITY_ORDER.indexOf(severity.toLowerCase() as (typeof SEVERITY_ORDER)[number])
  return index < 0 ? SEVERITY_ORDER.length : index
}

/** Collapse newlines/tabs and strip non-printable C0 controls for single-line Markdown/Mermaid text. */
function flattenLine(value: unknown): string {
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
}

/** Escape plain text for use inside a Markdown table cell. */
export function escapeMarkdownCell(value: unknown): string {
  return flattenLine(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** Format a file path or identifier as safe inline code inside a Markdown table cell or list item. */
export function formatMarkdownCode(value: unknown, inTable = false): string {
  let clean = flattenLine(value)
  if (inTable) clean = clean.replace(/\|/g, '\\|')
  let longestRun = 0
  for (const match of clean.matchAll(/`+/g)) {
    if (match[0].length > longestRun) longestRun = match[0].length
  }
  const fence = '`'.repeat(longestRun + 1)
  const needsPad = clean.startsWith('`') || clean.endsWith('`') || (clean.startsWith(' ') && clean.endsWith(' ') && clean.trim().length > 0)
  return needsPad ? `${fence} ${clean} ${fence}` : `${fence}${clean}${fence}`
}

/** Escape a node label for Mermaid `ID["..."]` syntax so special chars can never break the diagram. */
export function escapeMermaidLabel(value: unknown): string {
  return flattenLine(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '#quot;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/\|/g, '&#124;')
    .replace(/`/g, '&#96;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/;/g, '&#59;')
}

/** Top-level module of a path; monorepo apps/x, packages/x, libs/x, services/x, crates/x keep two segments. */
export function moduleOfPath(path: string): string {
  const parts = path.split('/').filter(Boolean)
  if (parts.length <= 1) return '(root)'
  if (parts.length > 2 && ['apps', 'packages', 'libs', 'services', 'crates'].includes(parts[0] as string)) {
    return `${parts[0]}/${parts[1]}`
  }
  return parts[0] as string
}

export interface DocsEntryPoint {
  path: string
  reach: number
  inDegree: number
  outDegree: number
  role: string
}

export interface DocsModuleSummary {
  name: string
  fileCount: number
}

export interface DocsModuleEdge {
  from: string
  to: string
  count: number
}

export interface DocsHubFile {
  path: string
  module: string
  incoming: number
  outgoing: number
}

export interface DocsDriftFinding {
  file: string
  line: number
  from: string
  to: string
  rule: string
  edgeKind: string
}

export interface DocsReportFinding {
  severity: string
  rule: string
  message: string
  files: string[]
}

export interface ArchitectureDocsModel {
  fileCount: number
  symbolCount: number
  internalEdgeCount: number
  moduleCount: number
  cycleCount: number
  driftCount: number
  languages: string[]
  score: number | null
  grade: string | null
  reportFindingCount: number | null
  reportSeverityCounts: Record<string, number> | null
  entryPoints: DocsEntryPoint[]
  modules: DocsModuleSummary[]
  moduleEdges: DocsModuleEdge[]
  hubFiles: DocsHubFile[]
  cycles: string[][]
  architectureConfig: string | null
  architectureDefaultPolicy: string | null
  declaredModuleCount: number
  driftFindings: DocsDriftFinding[]
  reportFindings: DocsReportFinding[] | null
}

function normalizeGraphForEngine(rawGraph: Record<string, unknown>): Graph {
  const nodes = list(rawGraph.nodes)
    .filter((n): n is GraphNode => record(n) !== null)
    .slice()
    .sort((a, b) => compareStrings(String((a as { id?: unknown }).id ?? ''), String((b as { id?: unknown }).id ?? '')))
  const edges = list(rawGraph.edges)
    .filter((e): e is GraphEdge => record(e) !== null)
    .slice()
    .sort((a, b) =>
      compareStrings(String((a as { source?: unknown }).source ?? ''), String((b as { source?: unknown }).source ?? '')) ||
      compareStrings(String((a as { type?: unknown }).type ?? ''), String((b as { type?: unknown }).type ?? '')) ||
      compareStrings(String((a as { target?: unknown }).target ?? ''), String((b as { target?: unknown }).target ?? ''))
    )
  return {
    ...(rawGraph as unknown as Graph),
    nodes,
    edges
  }
}

function driftSortKey(finding: DocsDriftFinding): string {
  return [
    finding.file,
    String(finding.line).padStart(10, '0'),
    finding.from,
    finding.to,
    finding.rule,
    finding.edgeKind
  ].join('\u0000')
}

export function buildArchitectureDocsModel(graph: unknown, report?: unknown): ArchitectureDocsModel {
  const g = record(graph)
  const filePathById = new Map<string, string>()
  const fileModuleByPath = new Map<string, string>()
  const languageSet = new Set<string>()
  let symbolCount = 0

  for (const rawNode of list(g?.nodes)) {
    const node = record(rawNode)
    if (!node) continue
    if (node.kind === 'file' && typeof node.id === 'string' && typeof node.path === 'string') {
      filePathById.set(node.id, node.path)
      const declaredMod = typeof node.module === 'string' && node.module.trim().length > 0 ? node.module : null
      fileModuleByPath.set(node.path, declaredMod ?? moduleOfPath(node.path))
      if (typeof node.language === 'string' && node.language.trim().length > 0) {
        languageSet.add(node.language.trim())
      }
    } else if (node.kind === 'symbol') {
      symbolCount++
    }
  }

  const outByPath = new Map<string, Set<string>>()
  const inByPath = new Map<string, Set<string>>()
  for (const path of filePathById.values()) {
    outByPath.set(path, new Set())
    inByPath.set(path, new Set())
  }

  for (const rawEdge of list(g?.edges)) {
    const edge = record(rawEdge)
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string' || edge.type === 'contains') continue
    const from = filePathById.get(edge.source)
    const to = filePathById.get(edge.target)
    if (from === undefined || to === undefined || from === to) continue
    outByPath.get(from)?.add(to)
    inByPath.get(to)?.add(from)
  }

  let internalEdgeCount = 0
  const moduleCounts = new Map<string, number>()
  const crossModuleCounts = new Map<string, number>()
  const sortedFilePaths = [...filePathById.values()].sort(compareStrings)

  for (const path of sortedFilePaths) {
    const mod = fileModuleByPath.get(path) ?? moduleOfPath(path)
    moduleCounts.set(mod, (moduleCounts.get(mod) ?? 0) + 1)
    const deps = outByPath.get(path)
    if (!deps) continue
    internalEdgeCount += deps.size
    for (const dep of deps) {
      const targetMod = fileModuleByPath.get(dep) ?? moduleOfPath(dep)
      if (targetMod !== mod) {
        const key = mod + '\u0000' + targetMod
        crossModuleCounts.set(key, (crossModuleCounts.get(key) ?? 0) + 1)
      }
    }
  }

  const modules: DocsModuleSummary[] = [...moduleCounts]
    .map(([name, fileCount]) => ({ name, fileCount }))
    .sort((a, b) => b.fileCount - a.fileCount || compareStrings(a.name, b.name))

  const moduleEdges: DocsModuleEdge[] = [...crossModuleCounts]
    .map(([key, count]) => {
      const [from, to] = key.split('\u0000') as [string, string]
      return { from, to, count }
    })
    .sort((a, b) => b.count - a.count || compareStrings(a.from, b.from) || compareStrings(a.to, b.to))

  const hubFiles: DocsHubFile[] = sortedFilePaths
    .map(path => ({
      path,
      module: fileModuleByPath.get(path) ?? moduleOfPath(path),
      incoming: inByPath.get(path)?.size ?? 0,
      outgoing: outByPath.get(path)?.size ?? 0
    }))
    .filter(hub => hub.incoming > 0)
    .sort((a, b) => b.incoming - a.incoming || compareStrings(a.path, b.path))
    .slice(0, MAX_HUB_FILES)

  const normalizedGraph = g ? normalizeGraphForEngine(g) : null

  let entryPoints: DocsEntryPoint[] = []
  if (normalizedGraph && filePathById.size > 0) {
    try {
      entryPoints = rankEntryCandidates(normalizedGraph)
        .slice(0, MAX_ENTRY_POINTS)
        .map(candidate => {
          const roles = [
            candidate.isEntryCandidate ? 'entry' : 'hub',
            candidate.isSideFile ? 'side' : '',
            candidate.isEffectiveDeadEnd ? 'dead-end' : ''
          ].filter(Boolean)
          return {
            path: candidate.path,
            reach: candidate.internalFileReach,
            inDegree: candidate.inDegree,
            outDegree: candidate.outDegree,
            role: roles.join(', ')
          }
        })
    } catch {
      entryPoints = []
    }
  }

  let cycles: string[][] = []
  if (normalizedGraph && filePathById.size > 0) {
    try {
      cycles = collectFileCycles(normalizedGraph).map(c => [...c.paths])
    } catch {
      cycles = []
    }
  }

  const arch = record(g?.architecture)
  const architectureConfig = typeof arch?.config === 'string' ? arch.config : null
  const architectureDefaultPolicy = typeof arch?.defaultPolicy === 'string' ? arch.defaultPolicy : null
  const declaredModuleCount = list(arch?.modules).length

  const driftFindings: DocsDriftFinding[] = list(arch?.findings)
    .map(record)
    .filter((f): f is Record<string, unknown> => f !== null)
    .map((f): DocsDriftFinding => ({
      file: typeof f.file === 'string' ? f.file : '',
      line: typeof f.line === 'number' && Number.isFinite(f.line) ? f.line : 0,
      from: typeof f.from === 'string' ? f.from : '',
      to: typeof f.to === 'string' ? f.to : '',
      rule: typeof f.rule === 'string' ? f.rule : 'unknown',
      edgeKind: typeof f.edgeKind === 'string' ? f.edgeKind : 'imports'
    }))
    .sort((a, b) => compareStrings(driftSortKey(a), driftSortKey(b)))

  const rep = record(report)
  const repSummary = record(rep?.summary)
  const readNum = (key: string): number | null => {
    const v = rep?.[key] ?? repSummary?.[key]
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }
  const readStr = (key: string): string | null => {
    const v = rep?.[key] ?? repSummary?.[key]
    return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null
  }

  const reportFindings: DocsReportFinding[] | null = rep
    ? list(rep.findings)
      .map(record)
      .filter((f): f is Record<string, unknown> => f !== null)
      .map(f => ({
        severity: typeof f.severity === 'string' ? f.severity.toLowerCase() : 'info',
        rule: typeof f.rule === 'string' ? f.rule : typeof f.section === 'string' ? f.section : 'unknown',
        message: typeof f.message === 'string' ? f.message : '',
        files: [...new Set([f.file, ...list(f.files)].filter((x): x is string => typeof x === 'string' && x.length > 0))].sort(compareStrings)
      }))
      .sort((a, b) =>
        sevRank(a.severity) - sevRank(b.severity) ||
        compareStrings(a.rule, b.rule) ||
        compareStrings(a.files.join('|'), b.files.join('|')) ||
        compareStrings(a.message, b.message)
      )
    : null

  let reportSeverityCounts: Record<string, number> | null = null
  if (reportFindings) {
    reportSeverityCounts = {}
    for (const sev of SEVERITY_ORDER) reportSeverityCounts[sev] = 0
    for (const f of reportFindings) {
      const key = SEVERITY_ORDER.includes(f.severity as (typeof SEVERITY_ORDER)[number]) ? f.severity : 'info'
      reportSeverityCounts[key] = (reportSeverityCounts[key] ?? 0) + 1
    }
  }

  return {
    fileCount: filePathById.size,
    symbolCount,
    internalEdgeCount,
    moduleCount: modules.length,
    cycleCount: cycles.length,
    driftCount: driftFindings.length,
    languages: [...languageSet].sort(compareStrings),
    score: readNum('score'),
    grade: readStr('grade'),
    reportFindingCount: reportFindings ? reportFindings.length : null,
    reportSeverityCounts,
    entryPoints,
    modules,
    moduleEdges,
    hubFiles,
    cycles,
    architectureConfig,
    architectureDefaultPolicy,
    declaredModuleCount,
    driftFindings,
    reportFindings
  }
}

export function renderArchitectureDocs(graph: unknown, report?: unknown): string {
  const m = buildArchitectureDocsModel(graph, report)
  const lines: string[] = []

  lines.push(`# ${PRODUCT_NAME} Architecture Guide`)
  lines.push('')
  lines.push(`Generated offline by ${PRODUCT_NAME} (${CLI_BIN} export-docs) from repository structure metadata only (no source code embedded).`)
  lines.push('')

  // 1. Project Overview
  lines.push('## Project Overview')
  lines.push('')
  lines.push('| Metric | Value |')
  lines.push('| --- | --- |')
  lines.push(`| Files | ${m.fileCount} |`)
  lines.push(`| Symbols | ${m.symbolCount} |`)
  lines.push(`| Dependency links | ${m.internalEdgeCount} |`)
  lines.push(`| Modules | ${m.moduleCount} |`)
  lines.push(`| Import cycles | ${m.cycleCount} |`)
  lines.push(`| Architecture drift findings | ${m.driftCount} |`)
  lines.push(`| Languages | ${m.languages.length > 0 ? m.languages.map(escapeMarkdownCell).join(', ') : 'None'} |`)
  if (m.score !== null || m.grade !== null) {
    const qualityLabel = [
      m.grade !== null ? escapeMarkdownCell(m.grade) : '',
      m.score !== null ? `(${m.score}/100)` : ''
    ].filter(Boolean).join(' ')
    lines.push(`| Quality | ${qualityLabel} |`)
  }
  if (m.reportFindingCount !== null) {
    const breakdown = m.reportSeverityCounts
      ? SEVERITY_ORDER.filter(s => (m.reportSeverityCounts?.[s] ?? 0) > 0)
        .map(s => `${m.reportSeverityCounts?.[s]} ${s}`)
        .join(', ')
      : ''
    const totalLabel = breakdown.length > 0 ? `${m.reportFindingCount} (${breakdown})` : String(m.reportFindingCount)
    lines.push(`| Report findings | ${totalLabel} |`)
  }
  lines.push('')

  // 2. Entry Points
  lines.push('## Entry Points')
  lines.push('')
  if (m.entryPoints.length === 0) {
    lines.push('No entry points detected.')
  } else {
    lines.push('Top architectural starting points ranked by reach and graph structure:')
    lines.push('')
    lines.push('| File | Role | Reach | Importers | Outgoing |')
    lines.push('| --- | --- | ---: | ---: | ---: |')
    for (const entry of m.entryPoints) {
      lines.push(
        `| ${formatMarkdownCode(entry.path, true)} | ${escapeMarkdownCell(entry.role)} | ${entry.reach} | ${entry.inDegree} | ${entry.outDegree} |`
      )
    }
  }
  lines.push('')

  // 3. Module Map
  lines.push('## Module Map')
  lines.push('')
  if (m.modules.length === 0) {
    lines.push('No modules to display.')
    lines.push('')
  } else {
    const shownModules = m.modules.slice(0, MAX_MERMAID_MODULES)
    const moduleIds = new Map<string, string>()
    shownModules.forEach((mod, index) => {
      moduleIds.set(mod.name, `M${index}`)
    })
    const eligibleEdges = m.moduleEdges.filter(edge => moduleIds.has(edge.from) && moduleIds.has(edge.to))
    const shownEdges = eligibleEdges.slice(0, MAX_MERMAID_EDGES)

    lines.push('```mermaid')
    lines.push('flowchart LR')
    for (const mod of shownModules) {
      const id = moduleIds.get(mod.name) as string
      const label = escapeMermaidLabel(`${mod.name} (${mod.fileCount})`)
      lines.push(`  ${id}["${label}"]`)
    }
    for (const edge of shownEdges) {
      const fromId = moduleIds.get(edge.from) as string
      const toId = moduleIds.get(edge.to) as string
      lines.push(`  ${fromId} -->|${edge.count}| ${toId}`)
    }
    lines.push('```')
    lines.push('')

    const notes: string[] = []
    if (m.modules.length > shownModules.length) {
      notes.push(`Diagram shows the top ${shownModules.length} of ${m.modules.length} modules by file count.`)
    }
    if (eligibleEdges.length > shownEdges.length) {
      notes.push(`Showing the top ${shownEdges.length} of ${eligibleEdges.length} cross-module dependency links.`)
    }
    if (shownEdges.length === 0) {
      notes.push('No cross-module dependencies detected among the shown modules.')
    }
    if (notes.length > 0) {
      lines.push(`_${notes.join(' ')}_`)
      lines.push('')
    }

    lines.push('| Module | Files |')
    lines.push('| --- | ---: |')
    for (const mod of m.modules) {
      lines.push(`| ${formatMarkdownCode(mod.name, true)} | ${mod.fileCount} |`)
    }
    lines.push('')
  }

  // 4. Key Hub Files
  lines.push('## Key Hub Files')
  lines.push('')
  if (m.hubFiles.length === 0) {
    lines.push('No hub files detected (no internal import links).')
  } else {
    lines.push(`Top ${m.hubFiles.length} most-imported files in the repository:`)
    lines.push('')
    lines.push('| File | Module | Importers | Outgoing |')
    lines.push('| --- | --- | ---: | ---: |')
    for (const hub of m.hubFiles) {
      lines.push(
        `| ${formatMarkdownCode(hub.path, true)} | ${formatMarkdownCode(hub.module, true)} | ${hub.incoming} | ${hub.outgoing} |`
      )
    }
  }
  lines.push('')

  // 5. Dependency Loops
  lines.push('## Dependency Loops')
  lines.push('')
  if (m.cycles.length === 0) {
    lines.push('None detected.')
  } else {
    const shownCycles = m.cycles.slice(0, MAX_CYCLES)
    if (m.cycles.length > shownCycles.length) {
      lines.push(`Detected ${m.cycles.length} import cycles (showing first ${shownCycles.length}):`)
    } else {
      lines.push(`Detected ${m.cycles.length} import ${m.cycles.length === 1 ? 'cycle' : 'cycles'}:`)
    }
    lines.push('')
    shownCycles.forEach((cycle, index) => {
      const closed = cycle.length > 0 ? [...cycle, cycle[0] as string] : cycle
      const chain = closed.map(file => formatMarkdownCode(file, false)).join(' -> ')
      lines.push(`${index + 1}. ${chain}`)
    })
  }
  lines.push('')

  // 6. Architecture Rules & Drift Findings
  lines.push('## Architecture Rules & Drift Findings')
  lines.push('')
  if (m.architectureConfig || m.declaredModuleCount > 0) {
    const summaryParts: string[] = []
    if (m.architectureConfig) summaryParts.push(`config ${formatMarkdownCode(m.architectureConfig, false)}`)
    if (m.architectureDefaultPolicy) summaryParts.push(`default policy ${formatMarkdownCode(m.architectureDefaultPolicy, false)}`)
    if (m.declaredModuleCount > 0) summaryParts.push(`${m.declaredModuleCount} declared ${m.declaredModuleCount === 1 ? 'module' : 'modules'}`)
    lines.push(`Declared architecture rules: ${summaryParts.join(', ')}.`)
    lines.push('')
  }

  if (m.driftFindings.length === 0) {
    lines.push('No architecture drift findings detected.')
  } else {
    const shownDrift = m.driftFindings.slice(0, MAX_DRIFT_ROWS)
    lines.push(
      m.driftFindings.length > shownDrift.length
        ? `Detected ${m.driftFindings.length} architecture drift findings (showing first ${shownDrift.length}):`
        : `Detected ${m.driftFindings.length} architecture drift ${m.driftFindings.length === 1 ? 'finding' : 'findings'}:`
    )
    lines.push('')
    lines.push('| File | Line | From | To | Rule | Edge |')
    lines.push('| --- | ---: | --- | --- | --- | --- |')
    for (const finding of shownDrift) {
      lines.push(
        `| ${formatMarkdownCode(finding.file, true)} | ${finding.line} | ${formatMarkdownCode(finding.from, true)} | ${formatMarkdownCode(finding.to, true)} | ${escapeMarkdownCell(finding.rule)} | ${escapeMarkdownCell(finding.edgeKind)} |`
      )
    }
  }

  if (m.reportFindings && m.reportFindings.length > 0) {
    lines.push('')
    lines.push('### Analysis Report Findings')
    lines.push('')
    const shownReport = m.reportFindings.slice(0, MAX_DRIFT_ROWS)
    if (m.reportFindings.length > shownReport.length) {
      lines.push(`Showing first ${shownReport.length} of ${m.reportFindings.length} findings from report.json:`)
      lines.push('')
    }
    lines.push('| Severity | Rule | Files | Message |')
    lines.push('| --- | --- | --- | --- |')
    for (const finding of shownReport) {
      const filesCell = finding.files.length > 0
        ? finding.files.map(f => formatMarkdownCode(f, true)).join(', ')
        : '-'
      lines.push(
        `| ${escapeMarkdownCell(finding.severity)} | ${escapeMarkdownCell(finding.rule)} | ${filesCell} | ${escapeMarkdownCell(finding.message)} |`
      )
    }
  }

  lines.push('')
  return lines.join('\n')
}

async function readJsonFile(path: string, label: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    throw new UsageError(`export-docs: cannot read ${label}: ${path}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new UsageError(`export-docs: invalid JSON in ${path}`)
  }
}

export async function runExportDocs(args: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: 'string' }
      }
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }

  const { values, positionals } = parsed
  if (positionals.length !== 1) {
    throw new UsageError('export-docs expects one <scan-dir> or graph.json path')
  }
  if (values.out !== undefined && values.out.trim().length === 0) {
    throw new UsageError('export-docs: --out requires a non-empty path')
  }

  const targetPath = resolve(io.cwd, positionals[0] as string)
  const info = await stat(targetPath).catch(() => null)
  if (!info) {
    throw new UsageError(`export-docs: path not found: ${positionals[0]}`)
  }

  const dir = info.isDirectory() ? targetPath : dirname(targetPath)
  const graphPath = info.isDirectory() ? join(targetPath, GRAPH_FILE) : targetPath
  const graph = await readJsonFile(graphPath, GRAPH_FILE)
  const graphRecord = record(graph)
  if (!graphRecord || !Array.isArray(graphRecord.nodes) || !Array.isArray(graphRecord.edges)) {
    throw new UsageError(`export-docs: not a ${PRODUCT_NAME} graph (missing nodes/edges): ${graphPath}`)
  }

  const reportPath = join(dir, REPORT_JSON)
  const reportInfo = info.isDirectory() ? await stat(reportPath).catch(() => null) : null
  const report = reportInfo && reportInfo.isFile() ? await readJsonFile(reportPath, REPORT_JSON) : null

  const markdown = renderArchitectureDocs(graph, report)

  if (values.out !== undefined) {
    const outPath = resolve(io.cwd, values.out)
    try {
      await mkdir(dirname(outPath), { recursive: true })
      await writeFile(outPath, markdown, 'utf8')
    } catch {
      throw new UsageError(`export-docs: cannot write ${outPath}`)
    }
    io.stdout(escapeTerminal(`Wrote ${outPath}`) + '\n')
    return 0
  }

  io.stdout(escapeTerminalMultiline(markdown))
  return 0
}
