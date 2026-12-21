import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CLI_BIN, PRODUCT_NAME } from '@atlasmith/engine'
import { UsageError, type RunIo } from './run.js'

/**
 * Offline SARIF 2.1.0 export from report.json, matching the API's findings exporter: same schema URI,
 * severity mapping, rule dedupe/sort and stable result order (severity, file, line, rule, message, id).
 */
export const SARIF_FILE = CLI_BIN + '-findings.sarif.json'
export const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json'
const REPORT_JSON = 'report.json'
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

interface Finding { id: string; section: string; severity: string; rule: string; title: string; file: string; line: number | null; message: string }

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const normPath = (p: string) => p.replace(/\\/g, '/').replace(/^(\.\/)+/, '')

export function sarifLevel(severity: string): 'error' | 'warning' | 'note' {
  if (severity === 'critical' || severity === 'high') return 'error'
  return severity === 'medium' ? 'warning' : 'note'
}

function normalize(report: unknown): Finding[] {
  const raw = report !== null && typeof report === 'object' ? (report as { findings?: unknown }).findings : undefined
  const out: Finding[] = []
  for (const item of Array.isArray(raw) ? raw : []) {
    if (item === null || typeof item !== 'object') continue
    const f = item as Record<string, unknown>
    const severity = str(f.severity) in SEVERITY_RANK ? str(f.severity) : 'info'
    const rule = str(f.rule) || str(f.tool)
    const files = Array.isArray(f.files) ? f.files.filter((x): x is string => typeof x === 'string') : []
    const line = typeof f.line === 'number' && Number.isInteger(f.line) && f.line >= 1 ? f.line : null
    out.push({ id: str(f.id), section: str(f.section), severity, rule, title: str(f.title) || rule || str(f.id),
      file: normPath(str(f.file) || files[0] || ''), line, message: str(f.message) })
  }
  return out.sort((a, b) => (SEVERITY_RANK[a.severity] as number) - (SEVERITY_RANK[b.severity] as number) || cmp(a.file, b.file) ||
    (a.line ?? 0) - (b.line ?? 0) || cmp(a.rule, b.rule) || cmp(a.message, b.message) || cmp(a.id, b.id))
}

export function reportToSarif(report: unknown): Record<string, unknown> {
  const rules = new Map<string, { id: string; name: string; shortDescription: { text: string } }>()
  const results = normalize(report).map(f => {
    const ruleId = f.rule || f.section || CLI_BIN
    if (!rules.has(ruleId)) rules.set(ruleId, { id: ruleId, name: ruleId, shortDescription: { text: f.title || ruleId } })
    return {
      ruleId,
      level: sarifLevel(f.severity),
      message: { text: f.message || f.title || ruleId },
      ...(f.file ? { locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, ...(f.line ? { region: { startLine: f.line } } : {}) } }] } : {}),
      properties: { section: f.section, severity: f.severity }
    }
  })
  return { $schema: SARIF_SCHEMA, version: '2.1.0',
    runs: [{ tool: { driver: { name: PRODUCT_NAME, rules: [...rules.values()].sort((a, b) => cmp(a.id, b.id)) } }, results }] }
}

export async function runExportSarif(args: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, strict: true, options: { out: { type: 'string' }, stdout: { type: 'boolean', default: false } } })
  } catch (error) { throw new UsageError(error instanceof Error ? error.message : String(error)) }
  const { values, positionals } = parsed
  if (positionals.length !== 1) throw new UsageError('export-sarif expects one <scan-dir> or report.json path')
  if (values.stdout && values.out !== undefined) throw new UsageError('use either --out or --stdout, not both')
  const path = resolve(io.cwd, positionals[0] as string)
  const info = await stat(path).catch(() => null)
  if (!info) throw new UsageError('export-sarif: path not found: ' + positionals[0])
  const dir = info.isDirectory() ? path : dirname(path)
  const reportPath = info.isDirectory() ? join(path, REPORT_JSON) : path
  let text: string
  try { text = await readFile(reportPath, 'utf8') } catch { throw new UsageError('export-sarif: missing ' + REPORT_JSON + ': ' + reportPath) }
  let report: unknown
  try { report = JSON.parse(text) } catch { throw new UsageError('export-sarif: invalid JSON: ' + reportPath) }
  if (report === null || typeof report !== 'object' || Array.isArray(report)) throw new UsageError('export-sarif: not a ' + PRODUCT_NAME + ' report: ' + reportPath)
  const sarif = JSON.stringify(reportToSarif(report), null, 2) + '\n'
  if (values.stdout) { io.stdout(sarif); return 0 }
  const outPath = values.out !== undefined ? resolve(io.cwd, values.out) : join(dir, SARIF_FILE)
  try { await writeFile(outPath, sarif, 'utf8') } catch { throw new UsageError('export-sarif: cannot write ' + outPath) }
  io.stdout('Wrote ' + outPath + '\n')
  return 0
}
