import type * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import { plural, RULE_BREAK_PENALTY, CYCLE_PENALTY, type LocalHealthSummary } from './health-summary.js'

export type HealthExportFormat = 'csv' | 'json'

export const EXPORT_COPY = {
  noScan: 'Atlasmith has not scanned this project yet. Scan it to export its health.',
  scanNow: 'Scan now',
  pickFormat: 'Export project health as',
  csv: 'CSV',
  csvDetail: 'One row per rule break and cycle, opens in a spreadsheet',
  json: 'JSON',
  jsonDetail: 'Summary, rule breaks, cycles and metrics',
  saveCsv: 'Save health CSV',
  saveJson: 'Save health JSON',
  saved: (name: string) => `Atlasmith saved project health to ${name}.`,
  failed: (reason: string) => `Atlasmith could not save the health export. ${reason}`
} as const

/** Neutralize spreadsheet formulas: a cell starting with = + - @ tab or CR gets a leading apostrophe. */
export function csvSafeCell(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? "'" + value : value
  return /[",\r\n]/.test(guarded) || /^\s|\s$/.test(guarded) ? '"' + guarded.replace(/"/g, '""') + '"' : guarded
}

function row(cells: Array<string | number | null>): string {
  return cells.map((cell) => csvSafeCell(cell === null ? '' : String(cell))).join(',')
}

function folderName(root: string): string {
  return root.split(/[\\/]/).filter(Boolean).at(-1) ?? root
}

export function healthToCsv(health: LocalHealthSummary): string {
  const lines = [
    row(['section', 'project', 'item', 'file', 'line', 'rule', 'from', 'to', 'value']),
    row(['summary', folderName(health.root), 'score', '', null, '', '', '', health.score]),
    row(['summary', folderName(health.root), 'files', '', null, '', '', '', health.files]),
    row(['summary', folderName(health.root), 'links', '', null, '', '', '', health.edges]),
    row(['summary', folderName(health.root), 'rule_breaks', '', null, '', '', '', health.ruleBreaks]),
    row(['summary', folderName(health.root), 'cycles', '', null, '', '', '', health.cycles]),
    row(['summary', folderName(health.root), 'scanned_at', '', null, '', '', '', health.scannedAt])
  ]
  if (health.qualityScore !== null) {
    lines.push(row(['summary', folderName(health.root), 'quality_score', '', null, '', '', '', health.qualityScore]))
  }
  for (const item of health.ruleBreakItems) {
    lines.push(row(['rule_break', folderName(health.root), '', item.file, item.line, item.rule, item.from, item.to, '']))
  }
  health.cycleItems.forEach((cycle, index) => {
    lines.push(row(['cycle', folderName(health.root), String(index + 1), cycle[0] ?? '', null, 'cycle', '', '', cycle.join(' -> ') + (cycle[0] ? ' -> ' + cycle[0] : '')]))
  })
  return lines.join('\r\n') + '\r\n'
}

export function healthToJson(health: LocalHealthSummary): string {
  return JSON.stringify({
    product: 'Atlasmith',
    kind: 'project-health',
    project: folderName(health.root),
    scannedAt: health.scannedAt,
    summary: {
      score: health.score,
      files: health.files,
      links: health.edges,
      ruleBreaks: health.ruleBreaks,
      cycles: health.cycles,
      qualityScore: health.qualityScore
    },
    scoring: {
      formula: `100 - ${RULE_BREAK_PENALTY} × rule breaks - ${CYCLE_PENALTY} × cycles, minimum 0`
    },
    ruleBreaks: health.ruleBreakItems,
    cycles: health.cycleItems.map((files, index) => ({ index: index + 1, files }))
  }, null, 2) + '\n'
}

export function formatFromPath(path: string): HealthExportFormat | null {
  if (/\.csv$/i.test(path)) return 'csv'
  if (/\.json$/i.test(path)) return 'json'
  return null
}

export interface HealthExportDeps {
  /** Latest local scan health, or null when nothing has been scanned. */
  latest: () => LocalHealthSummary | null
  /** Run a scan (used when the user chooses "Scan now"). */
  scan: () => Promise<void>
}

export type HealthExportOutcome = 'saved' | 'cancelled' | 'no-scan' | 'failed'

function baseName(uri: vscode.Uri): string {
  return uri.fsPath.split(/[\\/]/).filter(Boolean).at(-1) ?? uri.fsPath
}

/** "Atlasmith: Export project health (CSV / JSON)" — saves the latest local scan, nothing leaves this computer. */
export async function exportHealth(vs: typeof vscode, deps: HealthExportDeps): Promise<HealthExportOutcome> {
  let health = deps.latest()
  if (!health) {
    const choice = await vs.window.showInformationMessage(EXPORT_COPY.noScan, EXPORT_COPY.scanNow)
    if (choice !== EXPORT_COPY.scanNow) return 'no-scan'
    await deps.scan()
    health = deps.latest()
    if (!health) return 'no-scan'
  }

  const picked = await vs.window.showQuickPick(
    [
      { label: EXPORT_COPY.csv, detail: EXPORT_COPY.csvDetail, format: 'csv' as const },
      { label: EXPORT_COPY.json, detail: EXPORT_COPY.jsonDetail, format: 'json' as const }
    ],
    { placeHolder: EXPORT_COPY.pickFormat }
  )
  if (!picked) return 'cancelled'
  const format = picked.format

  const stamp = health.scannedAt.slice(0, 10)
  const suggested = `atlasmith-health-${folderName(health.root).replace(/[^\w.-]+/g, '-')}-${stamp}.${format}`
  const folder = vs.workspace.workspaceFolders?.[0]?.uri
  const target = await vs.window.showSaveDialog({
    defaultUri: folder ? vs.Uri.joinPath(folder, suggested) : undefined,
    saveLabel: format === 'csv' ? EXPORT_COPY.saveCsv : EXPORT_COPY.saveJson,
    filters: format === 'csv' ? { 'CSV file': ['csv'] } : { 'JSON file': ['json'] }
  })
  if (!target) return 'cancelled'

  // If the user typed the other extension, follow the file name they chose.
  const chosen = formatFromPath(target.fsPath) ?? format
  const body = chosen === 'csv' ? healthToCsv(health) : healthToJson(health)
  try {
    await vs.workspace.fs.writeFile(target, new TextEncoder().encode(body))
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    void vs.window.showErrorMessage?.(EXPORT_COPY.failed(reason))
    return 'failed'
  }
  void vs.window.showInformationMessage(EXPORT_COPY.saved(baseName(target)))
  return 'saved'
}
