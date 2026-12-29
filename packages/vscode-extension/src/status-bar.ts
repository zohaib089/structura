import type * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import { plural, RULE_BREAK_PENALTY, CYCLE_PENALTY, type LocalHealthSummary } from './health-summary.js'

export type StatusBarPhase = 'idle' | 'scanning' | 'ready' | 'error'

export interface StatusBarModel {
  text: string
  tooltip: string
}

function folderName(root: string): string {
  return root.split(/[\\/]/).filter(Boolean).at(-1) ?? root
}

/** Plain-text label and tooltip for the status bar pill. */
export function statusBarModel(phase: StatusBarPhase, health: LocalHealthSummary | null): StatusBarModel {
  if (phase === 'scanning') {
    return {
      text: '$(sync~spin) Atlasmith: scanning…',
      tooltip: health
        ? `Atlasmith is scanning this project on your computer.\n\nLast scan: ${describe(health)}`
        : 'Atlasmith is scanning this project on your computer.'
    }
  }
  if (phase === 'error' && !health) {
    return { text: '$(error) Atlasmith: scan failed', tooltip: 'The last Atlasmith scan could not finish. Click to open the project graph and try again.' }
  }
  if (!health) {
    return { text: '$(pulse) Atlasmith', tooltip: 'Atlasmith: no scan yet. Click to scan this project and open the project graph.' }
  }
  const findings = health.ruleBreaks + health.cycles
  const text = findings === 0
    ? `$(pulse) Atlasmith: ${health.score}/100`
    : `$(warning) Atlasmith: ${[
        health.ruleBreaks ? plural(health.ruleBreaks, 'break') : '',
        health.cycles ? plural(health.cycles, 'cycle') : ''
      ].filter(Boolean).join(' · ')}`
  const lines = [
    `Atlasmith project health — ${folderName(health.root)}`,
    '',
    describe(health),
    `Health score: ${health.score}/100 (100 − ${RULE_BREAK_PENALTY} per rule break − ${CYCLE_PENALTY} per cycle)`
  ]
  if (health.qualityScore !== null) lines.push(`Engine quality score: ${health.qualityScore}/100`)
  if (phase === 'error') lines.push('', 'The latest rescan could not finish, so this shows the last good scan.')
  lines.push('', 'Click to open the project graph.')
  return { text, tooltip: lines.join('\n') }
}

function describe(health: LocalHealthSummary): string {
  return [
    `Files: ${health.files}`,
    `Links: ${health.edges}`,
    `Rule breaks: ${health.ruleBreaks}`,
    `Cycles: ${health.cycles}`,
    `Score: ${health.score}/100`
  ].join('\n')
}

/** Live status bar pill showing local architecture health after every scan. */
export class HealthStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem
  private phase: StatusBarPhase = 'idle'
  private health: LocalHealthSummary | null = null
  private disposed = false

  constructor(vs: typeof vscode) {
    const alignment = vs.StatusBarAlignment?.Right ?? 2
    this.item = vs.window.createStatusBarItem('atlasmith.health', alignment, 100)
    this.item.name = 'Atlasmith health'
    this.item.command = COMMANDS.showProjectGraph
    this.render()
    this.item.show()
  }

  scanning(): void {
    this.phase = 'scanning'
    this.render()
  }

  updated(health: LocalHealthSummary): void {
    this.health = health
    this.phase = 'ready'
    this.render()
  }

  failed(): void {
    this.phase = 'error'
    this.render()
  }

  cleared(): void {
    this.health = null
    this.phase = 'idle'
    this.render()
  }

  get snapshot(): { phase: StatusBarPhase; text: string } {
    return { phase: this.phase, text: this.item.text }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.item.hide()
    this.item.dispose()
  }

  private render(): void {
    if (this.disposed) return
    const model = statusBarModel(this.phase, this.health)
    this.item.text = model.text
    this.item.tooltip = model.tooltip
  }
}
