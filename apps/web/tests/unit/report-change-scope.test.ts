import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { parseScanReportV1 } from '../../src/api/scan-report-parse'
import type { ReportChangeScope } from '../../src/api/scan-report-types'
import ReportChangeScopePanel from '../../src/components/dashboard/report/ReportChangeScope.vue'
import ReportSummary from '../../src/components/dashboard/report/ReportSummary.vue'
import { WEB_LOCALES } from '../../src/services/locale'
import { scanReportMessages } from '../../src/services/scan-report-messages'
import { buildReportSummary } from '../../src/services/scan-report-summary'
import { changeScopeFixture } from '../support/change-scope-fixture'

const messages = scanReportMessages('en')

describe('ReportChangeScope', () => {
  it('summarises the change against the plan', () => {
    const wrapper = mount(ReportChangeScopePanel, { props: { changeScope: changeScopeFixture, messages } })
    expect(wrapper.find('h3').text()).toBe('Change scope')
    const stats = wrapper.findAll('[data-testid="change-scope-stats"] .stat').map((node) => node.text())
    expect(stats).toEqual([
      'Files changed' + changeScopeFixture.changedFiles,
      'In the plan' + changeScopeFixture.inPlan.length,
      'Outside the plan' + changeScopeFixture.outOfPlan.length,
      'Plan entries not touched' + changeScopeFixture.untouchedPlan.length
    ])
    expect(wrapper.text()).toContain('Compared with git range origin/main..HEAD')
  })

  it('lists out-of-plan files with their radius, its source and the not-in-graph marker', () => {
    const wrapper = mount(ReportChangeScopePanel, { props: { changeScope: changeScopeFixture, messages } })
    const rows = wrapper.findAll('[data-testid="change-scope-out-file"]')
    expect(rows).toHaveLength(3)

    const [modified, deleted, notInGraph] = rows
    expect(modified.text()).toContain('Modified')
    expect(modified.text()).toContain('12 direct, 48 transitive dependents')
    expect(modified.find('.radius__from').attributes('data-radius-from')).toBe('head')
    expect(modified.text()).toContain('and 9 more')

    expect(deleted.text()).toContain('Deleted')
    expect(deleted.find('.radius__from').attributes('data-radius-from')).toBe('base')
    expect(deleted.text()).toContain('Counted in the graph from before the change')

    expect(notInGraph.find('[data-testid="change-scope-not-in-graph"]').text()).toContain('Not in the graph')
    expect(notInGraph.find('.radius__counts').exists()).toBe(false)
    for (const code of wrapper.findAll('code.path')) {
      expect(code.attributes('title')).toBe(code.text())
    }
  })

  it('treats a 1.2.0 impact without radiusFrom as the scanned graph', () => {
    const legacy: ReportChangeScope = {
      ...changeScopeFixture,
      outOfPlan: [{ path: 'src/a.ts', status: 'modified', impact: { inGraph: true, direct: { count: 0, top: [] }, transitive: { count: 0, top: [] } } }]
    }
    const wrapper = mount(ReportChangeScopePanel, { props: { changeScope: legacy, messages } })
    expect(wrapper.find('.radius__from').attributes('data-radius-from')).toBe('head')
    expect(wrapper.text()).toContain('No other files depend on it.')
  })

  it('keeps the in-plan and untouched lists collapsed behind labelled toggles', async () => {
    const wrapper = mount(ReportChangeScopePanel, { props: { changeScope: changeScopeFixture, messages } })
    const toggle = wrapper.get('[data-testid="change-scope-in-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.text()).toBe('Show: Changed files in the plan')
    const list = wrapper.get('[data-testid="change-scope-in"]')
    expect(list.attributes('id')).toBe(toggle.attributes('aria-controls'))
    expect((list.element as HTMLElement).style.display).toBe('none')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.text()).toBe('Hide: Changed files in the plan')
    expect((list.element as HTMLElement).style.display).toBe('')

    const untouched = wrapper.get('[data-testid="change-scope-untouched-toggle"]')
    expect(untouched.attributes('aria-expanded')).toBe('false')
    await untouched.trigger('click')
    expect(wrapper.get('[data-testid="change-scope-untouched"]').text()).toContain('docs/')
  })

  it('says so when everything changed was in the plan', () => {
    const clean: ReportChangeScope = { ...changeScopeFixture, outOfPlan: [], untouchedPlan: [] }
    const wrapper = mount(ReportChangeScopePanel, { props: { changeScope: clean, messages } })
    expect(wrapper.text()).toContain('Everything that changed was in the plan.')
    expect(wrapper.find('[data-testid="change-scope-untouched-toggle"]').exists()).toBe(false)
  })

  it('renders in every locale without placeholders', () => {
    for (const { tag: locale } of WEB_LOCALES) {
      const localized = scanReportMessages(locale)
      const text = mount(ReportChangeScopePanel, { props: { changeScope: changeScopeFixture, messages: localized } }).text()
      expect(text, locale).not.toMatch(/undefined|\[object|\{|\}/)
      if (locale !== 'en') expect(text, locale).not.toContain('Change scope')
    }
  })
})

describe('Summary tab and changeScope', () => {
  const baseReport = { generatedAt: '2026-12-01T00:00:00.000Z', analysers: {}, history: null, findings: [], improvements: [] }
  const mountSummary = (changeScope?: ReportChangeScope) => {
    const report = parseScanReportV1({ ...baseReport, schemaVersion: '1.3.0', ...(changeScope ? { changeScope } : {}) })
    return mount(ReportSummary, {
      props: {
        summary: buildReportSummary(report, null),
        messages,
        findingsHref: () => '/findings',
        graphHref: () => '/graph',
        changeScope: report.changeScope
      },
      global: { stubs: { RouterLink: { template: '<a><slot /></a>' }, ReportAsk: true } }
    })
  }

  it('shows the panel only when the report has changeScope', () => {
    expect(mountSummary(changeScopeFixture).find('[data-testid="change-scope"]').exists()).toBe(true)
    expect(mountSummary().find('[data-testid="change-scope"]').exists()).toBe(false)
  })

  it('accepts a 1.3.0 report with changeScope in the schema', () => {
    expect(() => parseScanReportV1({ ...baseReport, schemaVersion: '1.3.0', changeScope: changeScopeFixture })).not.toThrow()
  })
})
