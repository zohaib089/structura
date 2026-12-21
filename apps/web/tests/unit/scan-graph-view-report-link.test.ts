import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanMessages } from '../../src/services/scan-messages'
import { scanReportPath } from '../../src/services/dashboard-routes'

const LOCALES = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const
const source = readFileSync(resolve(__dirname, '../../src/views/dashboard/ScanGraphView.vue'), 'utf8')

describe('ScanGraphView View report toolbar link', () => {
  it('renders a View report RouterLink beside Lock architecture targeting the report route', () => {
    expect(source).toContain('data-testid="graph-view-report"')
    expect(source).toContain('scanCopy.viewReportAction')
    expect(source).toMatch(/scanReportPath\(locale\.value, props\.workspaceId/)
    const actions = source.slice(source.indexOf('class="graph-toolbar-actions"'))
    expect(actions.indexOf('graph-view-report')).toBeLessThan(actions.indexOf('starter-config-open'))
    expect(scanReportPath('en', 'ws-1', 'default', 'scan-1')).toBe('/en/w/ws-1/projects/default/scans/scan-1')
  })

  it('hides the link once the report endpoint 404s (legacy browser scan without report_json)', () => {
    expect(source).toContain('error instanceof ScanReportUnavailableError) reportAvailable.value = false')
    expect(source).toContain("reportAvailable.value === false) return null")
  })

  it('has localized View report copy in all 10 locales', () => {
    const labels = LOCALES.map(locale => scanMessages(locale).viewReportAction)
    for (const label of labels) expect(label.trim().length).toBeGreaterThan(0)
    expect(new Set(labels.slice(1)).has(labels[0])).toBe(false)
  })
})
