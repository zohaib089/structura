/**
 * Pure, deterministic Atlasmith findings exporters for report.json v1: RFC-4180 CSV (formula-injection safe)
 * and SARIF 2.1.0. Finding fields: id, section, severity, file, line?, message, rule?, tool?, provenance.
 * report.json v1 has no title field; `title` uses finding.title when present, otherwise the rule (or id).
 */
export const CSV_HEADER = ['section', 'severity', 'rule', 'title', 'file', 'line', 'message'] as const
export const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json'
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

export interface ExportFinding {
  id: string
  section: string
  severity: string
  rule: string
  title: string
  file: string
  line: number | null
  message: string
}

const str = (value: unknown) => (typeof value === 'string' ? value : '')
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Normalized findings in a stable order: severity, file, line, rule, message, id. */
export function exportFindings(report: unknown): ExportFinding[] {
  const raw = report !== null && typeof report === 'object' ? (report as { findings?: unknown }).findings : undefined
  const findings: ExportFinding[] = []
  for (const item of Array.isArray(raw) ? raw : []) {
    if (item === null || typeof item !== 'object') continue
    const f = item as Record<string, unknown>
    const severity = str(f.severity) in SEVERITY_RANK ? str(f.severity) : 'info'
    const rule = str(f.rule) || str(f.tool)
    const line = typeof f.line === 'number' && Number.isInteger(f.line) && f.line >= 1 ? f.line : null
    findings.push({
      id: str(f.id), section: str(f.section), severity, rule,
      title: str(f.title) || rule || str(f.id), file: str(f.file), line, message: str(f.message)
    })
  }
  return findings.sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || compare(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) ||
    compare(a.rule, b.rule) || compare(a.message, b.message) || compare(a.id, b.id))
}

/** Prefixes `'` when the cell (ignoring leading spaces) starts with a spreadsheet formula trigger. */
export function neutralizeFormula(value: string): string {
  return /^[ ]*[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

export function csvCell(value: string | number | null): string {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const safe = neutralizeFormula(value)
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function findingsToCsv(report: unknown): string {
  const rows = [CSV_HEADER.join(',')]
  for (const f of exportFindings(report)) {
    rows.push([f.section, f.severity, f.rule, f.title, f.file, f.line, f.message].map(csvCell).join(','))
  }
  return rows.join('\r\n') + '\r\n'
}

export function sarifLevel(severity: string): 'error' | 'warning' | 'note' {
  if (severity === 'critical' || severity === 'high') return 'error'
  return severity === 'medium' ? 'warning' : 'note'
}

export function findingsToSarif(report: unknown): Record<string, unknown> {
  const findings = exportFindings(report)
  const rules = new Map<string, { id: string; name: string; shortDescription: { text: string } }>()
  const results = findings.map(f => {
    const ruleId = f.rule || f.section || 'atlasmith'
    if (!rules.has(ruleId)) rules.set(ruleId, { id: ruleId, name: ruleId, shortDescription: { text: f.title || ruleId } })
    return {
      ruleId,
      level: sarifLevel(f.severity),
      message: { text: f.message || f.title || ruleId },
      ...(f.file
        ? { locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, ...(f.line ? { region: { startLine: f.line } } : {}) } }] }
        : {}),
      properties: { section: f.section, severity: f.severity }
    }
  })
  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'Atlasmith', rules: [...rules.values()].sort((a, b) => compare(a.id, b.id)) } },
      results
    }]
  }
}
