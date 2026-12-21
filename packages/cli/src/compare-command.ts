import { readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CLI_BIN, GRAPH_FILE, PRODUCT_NAME } from '@atlasmith/engine'
import { UsageError, type RunIo } from './run.js'

/**
 * Offline scan-to-scan comparison (same semantics as the hosted scan compare): graph.json file/edge
 * changes plus report.json finding changes. A directory argument reads <dir>/graph.json and an optional
 * <dir>/report.json; a file argument is treated as graph-only.
 */
export const REPORT_FILE = 'report.json'
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type Severity = typeof SEVERITIES[number]
/** Exit code for --fail-on-new-findings when new findings were introduced. */
export const COMPARE_NEW_FINDINGS_EXIT = 1

export interface CompareEdge { from: string; to: string; kind: string }
export interface CompareFinding { key: string; section: string; severity: string; rule: string | null; files: string[]; message: string }
export interface Count { base: number; head: number; delta: number }
export interface CompareResult {
  graph: {
    files: Count
    internalEdges: Count
    addedFiles: string[]
    removedFiles: string[]
    addedEdges: CompareEdge[]
    removedEdges: CompareEdge[]
  }
  report: {
    base: boolean
    head: boolean
    newFindings: CompareFinding[] | null
    resolvedFindings: CompareFinding[] | null
    findings: Count | null
    bySeverity: Record<Severity, Count> | null
    cycles: Count | null
    score: Count | null
    grade: { base: string; head: string } | null
  }
}

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const count = (base: number, head: number): Count => ({ base, head, delta: head - base })

function indexGraph(graph: unknown) {
  const g = record(graph)
  const pathById = new Map<string, string>()
  for (const raw of list(g?.nodes)) {
    const n = record(raw)
    if (n?.kind === 'file' && typeof n.id === 'string' && typeof n.path === 'string') pathById.set(n.id, n.path)
  }
  const edges = new Map<string, CompareEdge>()
  for (const raw of list(g?.edges)) {
    const e = record(raw)
    if (!e || typeof e.source !== 'string' || typeof e.target !== 'string') continue
    const from = pathById.get(e.source)
    const to = pathById.get(e.target)
    if (from === undefined || to === undefined) continue
    const kind = typeof e.type === 'string' ? e.type : 'unknown'
    edges.set(from + '\u0000' + to + '\u0000' + kind, { from, to, kind })
  }
  return { files: new Set(pathById.values()), edges }
}

function toFinding(f: Record<string, unknown>): CompareFinding {
  const section = typeof f.section === 'string' ? f.section : 'unknown'
  const rule = typeof f.rule === 'string' ? f.rule : null
  const files = [...new Set([f.file, ...list(f.files)].filter((x): x is string => typeof x === 'string' && x.length > 0))].sort(cmp)
  const message = typeof f.message === 'string' ? f.message : ''
  // Line numbers and ids shift between scans; rule/section + files (+ message when no rule) identify an issue.
  const key = [section, rule ?? '', files.join('|'), rule ? '' : message].join('\u0000')
  return { key, section, severity: typeof f.severity === 'string' ? f.severity : 'info', rule, files, message }
}

const findingsOf = (report: unknown) =>
  list(record(report)?.findings).map(record).filter((f): f is Record<string, unknown> => f !== null).map(toFinding)
const isCycle = (f: CompareFinding) => /cycle/i.test((f.rule ?? '') + ' ' + f.section)

function unmatched(a: CompareFinding[], b: CompareFinding[]): CompareFinding[] {
  const remaining = new Map<string, number>()
  for (const f of b) remaining.set(f.key, (remaining.get(f.key) ?? 0) + 1)
  const out: CompareFinding[] = []
  for (const f of a) {
    const n = remaining.get(f.key) ?? 0
    if (n > 0) remaining.set(f.key, n - 1)
    else out.push(f)
  }
  return out.sort((x, y) => cmp(x.key, y.key) || cmp(x.severity, y.severity))
}

function field(report: unknown, name: string): unknown {
  const r = record(report)
  return r?.[name] ?? record(r?.summary)?.[name]
}
function numberField(report: unknown, name: string): number | null {
  const v = field(report, name)
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
function stringField(report: unknown, name: string): string | null {
  const v = field(report, name)
  return typeof v === 'string' ? v : null
}

export function compareScanData(base: { graph: unknown; report: unknown }, head: { graph: unknown; report: unknown }): CompareResult {
  const b = indexGraph(base.graph)
  const h = indexGraph(head.graph)
  const edgeSort = (x: CompareEdge, y: CompareEdge) => cmp(x.from, y.from) || cmp(x.to, y.to) || cmp(x.kind, y.kind)
  const graph = {
    files: count(b.files.size, h.files.size),
    internalEdges: count(b.edges.size, h.edges.size),
    addedFiles: [...h.files].filter(f => !b.files.has(f)).sort(cmp),
    removedFiles: [...b.files].filter(f => !h.files.has(f)).sort(cmp),
    addedEdges: [...h.edges].filter(([k]) => !b.edges.has(k)).map(([, e]) => e).sort(edgeSort),
    removedEdges: [...b.edges].filter(([k]) => !h.edges.has(k)).map(([, e]) => e).sort(edgeSort)
  }
  const hasBase = record(base.report) !== null
  const hasHead = record(head.report) !== null
  if (!hasBase || !hasHead) {
    return { graph, report: { base: hasBase, head: hasHead, newFindings: null, resolvedFindings: null, findings: null, bySeverity: null, cycles: null, score: null, grade: null } }
  }
  const bf = findingsOf(base.report)
  const hf = findingsOf(head.report)
  const bySeverity = Object.fromEntries(SEVERITIES.map(s => [s, count(
    bf.filter(f => f.severity === s).length, hf.filter(f => f.severity === s).length
  )])) as Record<Severity, Count>
  const bs = numberField(base.report, 'score')
  const hs = numberField(head.report, 'score')
  const bg = stringField(base.report, 'grade')
  const hg = stringField(head.report, 'grade')
  return {
    graph,
    report: {
      base: true,
      head: true,
      newFindings: unmatched(hf, bf),
      resolvedFindings: unmatched(bf, hf),
      findings: count(bf.length, hf.length),
      bySeverity,
      cycles: count(bf.filter(isCycle).length, hf.filter(isCycle).length),
      score: bs !== null && hs !== null ? count(bs, hs) : null,
      grade: bg !== null && hg !== null ? { base: bg, head: hg } : null
    }
  }
}

async function readJson(path: string, label: string): Promise<unknown> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch { throw new UsageError(label + ': cannot read ' + path) }
  try { return JSON.parse(text) } catch { throw new UsageError(label + ': invalid JSON in ' + path) }
}

/** Loads one side: directory => graph.json + optional report.json; file => graph-only. */
export async function loadScanSide(arg: string, cwd: string, label: string): Promise<{ graph: unknown; report: unknown }> {
  const path = resolve(cwd, arg)
  const info = await stat(path).catch(() => null)
  if (!info) throw new UsageError(label + ': path not found: ' + arg)
  const graphPath = info.isDirectory() ? join(path, GRAPH_FILE) : path
  const graph = await readJson(graphPath, label)
  const g = record(graph)
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new UsageError(label + ': not a ' + PRODUCT_NAME + ' graph (missing nodes/edges): ' + graphPath)
  let report: unknown = null
  if (info.isDirectory()) {
    const reportPath = join(path, REPORT_FILE)
    if (await stat(reportPath).catch(() => null)) report = await readJson(reportPath, label)
  }
  return { graph, report }
}

const code = (s: string) => '`' + s + '`'
const signed = (n: number) => (n > 0 ? '+' + String(n) : String(n))
const row = (name: string, c: Count) => '| ' + name + ' | ' + String(c.base) + ' | ' + String(c.head) + ' | ' + signed(c.delta) + ' |'
const edgeText = (e: CompareEdge) => code(e.from) + ' → ' + code(e.to) + ' (' + e.kind + ')'
const findingText = (f: CompareFinding) => '**' + f.severity + '** ' + (f.rule ?? f.section) + (f.files.length ? ' — ' + f.files.map(code).join(', ') : '') + (f.message ? ': ' + f.message : '')

function section(lines: string[], title: string, items: string[], max = 50): void {
  if (items.length === 0) return
  lines.push('', '### ' + title + ' (' + String(items.length) + ')', '')
  for (const item of items.slice(0, max)) lines.push('- ' + item)
  if (items.length > max) lines.push('- …and ' + String(items.length - max) + ' more')
}

export function renderCompareMarkdown(r: CompareResult): string {
  const lines = ['## ' + PRODUCT_NAME + ' scan compare', '', '| Metric | Base | Head | Δ |', '| --- | ---: | ---: | ---: |',
    row('Files', r.graph.files), row('Internal edges', r.graph.internalEdges)]
  const rep = r.report
  if (rep.findings && rep.bySeverity && rep.cycles) {
    lines.push(row('Findings', rep.findings))
    for (const s of SEVERITIES) lines.push(row('· ' + s, rep.bySeverity[s]))
    lines.push(row('Cycles', rep.cycles))
    if (rep.score) lines.push(row('Score', rep.score))
    if (rep.grade) lines.push('| Grade | ' + rep.grade.base + ' | ' + rep.grade.head + ' | |')
  }
  section(lines, 'Added files', r.graph.addedFiles.map(code))
  section(lines, 'Removed files', r.graph.removedFiles.map(code))
  section(lines, 'Added edges', r.graph.addedEdges.map(edgeText))
  section(lines, 'Removed edges', r.graph.removedEdges.map(edgeText))
  if (rep.newFindings && rep.resolvedFindings) {
    section(lines, 'New findings', rep.newFindings.map(findingText))
    section(lines, 'Resolved findings', rep.resolvedFindings.map(findingText))
  } else {
    const missing = [rep.base ? null : 'base', rep.head ? null : 'head'].filter(Boolean).join(' and ')
    lines.push('', '_Report comparison unavailable: no ' + REPORT_FILE + ' for ' + missing + '._')
  }
  lines.push('', '<sub>Generated offline by ' + code(CLI_BIN + ' compare') + '.</sub>')
  return lines.join('\n') + '\n'
}

export async function runCompare(args: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, strict: true, options: {
      format: { type: 'string', default: 'markdown' },
      'fail-on-new-findings': { type: 'boolean', default: false }
    } })
  } catch (error) { throw new UsageError(error instanceof Error ? error.message : String(error)) }
  const { values, positionals } = parsed
  if (positionals.length !== 2) throw new UsageError('compare expects <base> <head> (scan directories or graph.json files)')
  const format = values.format
  if (format !== 'markdown' && format !== 'json') throw new UsageError('--format must be markdown or json')
  const base = await loadScanSide(positionals[0] as string, io.cwd, 'base')
  const head = await loadScanSide(positionals[1] as string, io.cwd, 'head')
  const result = compareScanData(base, head)
  if (values['fail-on-new-findings'] && result.report.newFindings === null) {
    throw new UsageError('--fail-on-new-findings needs ' + REPORT_FILE + ' in both <base> and <head> scan directories')
  }
  io.stdout(format === 'json' ? JSON.stringify(result, null, 2) + '\n' : renderCompareMarkdown(result))
  if (values['fail-on-new-findings'] && (result.report.newFindings?.length ?? 0) > 0) return COMPARE_NEW_FINDINGS_EXIT
  return 0
}
