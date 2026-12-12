import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { ReportGitInsight } from '../../src/api/scan-report-types'
import ReportGitInsightSection from '../../src/components/dashboard/report/ReportGitInsight.vue'
import { scanReportMessages } from '../../src/services/scan-report-messages'
import { parseScanReportV1 } from '../../src/api/scan-report-parse'

const messages = scanReportMessages('en')
const owner = { id: 'abc123', name: 'Alice', commits: 3, lines: 5, commitShare: 0.75, lineShare: 1 }
const insight: ReportGitInsight = {
  available: true,
  windowDays: 365,
  commitsAnalysed: 4,
  truncated: false,
  busFactor: 1,
  files: [{ path: 'src/a.ts', commits: 3, linesChanged: 5, owners: [owner] }],
  folders: [{ path: 'src', commits: 4, linesChanged: 9, owners: [owner], busFactor: 1 }]
}

describe('ReportGitInsight', () => {
  it('renders owners with share and bus factor', () => {
    const text = mount(ReportGitInsightSection, { props: { insight, messages } }).text()
    expect(text).toContain('src/a.ts')
    expect(text).toContain('Alice 75%')
    expect(text).toContain('Bus factor: 1.')
    expect(text).toContain('bus factor 1')
  })

  it('shows why the section is unavailable', () => {
    const unavailable: ReportGitInsight = {
      ...insight,
      available: false,
      reason: 'shallow-clone',
      commitsAnalysed: 0,
      busFactor: null,
      files: [],
      folders: []
    }
    const text = mount(ReportGitInsightSection, { props: { insight: unavailable, messages } }).text()
    expect(text).toContain('shallow clone')
  })

  it('accepts reports with or without gitInsight', () => {
    const base = { generatedAt: '2026-12-01T00:00:00.000Z', analysers: {}, history: null, findings: [], improvements: [] }
    expect(() => parseScanReportV1({ ...base, schemaVersion: '1.0.0' })).not.toThrow()
    expect(() => parseScanReportV1({ ...base, schemaVersion: '1.1.0', gitInsight: insight })).not.toThrow()
  })
})
