import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ScanReportPanel from '../../src/components/dashboard/ScanReportPanel.vue'
import type { ReportFinding, ScanReportV1 } from '../../src/api/scan-report-types'
import { clearToasts, useToast } from '../../src/composables/useToast'
import type { GraphDocument } from '../../src/viewer/graph-types'
import { WEB_LOCALES } from '../../src/services/locale'
import { scanReportMessages } from '../../src/services/scan-report-messages'
import {
  computeFixSuggestions,
  fixSuggestionToText,
  fixSuggestionsForArchitectureFinding,
  fixSuggestionsForFinding,
  unattachedArchitectureSuggestions
} from '../../src/services/scan-report-fix-suggestions'

const graph = JSON.parse(
  readFileSync(resolve(__dirname, '../../fixtures/graph-inferred-finding.json'), 'utf8')
) as GraphDocument

const BASE = '/en/w/ws-1/projects/proj-1/scans/scan-1'

function finding(id: string, overrides: Partial<ReportFinding> = {}): ReportFinding {
  return {
    id,
    section: 'removals',
    severity: 'low',
    file: 'packages/core/src/index.ts',
    message: 'File is not imported by any other file in the graph.',
    rule: 'graph/unused-file',
    provenance: 'INFERRED',
    ...overrides
  }
}

function makeReport(findings: ReportFinding[]): ScanReportV1 {
  return { schemaVersion: '1.3.0', generatedAt: '2026-12-01T12:00:00.000Z', analysers: {}, history: null, findings, improvements: [] }
}

async function mountPanel(url: string, props: Record<string, unknown> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/w/:workspace/projects/:projectId/scans', component: defineComponent({ render: () => h('div') }) },
      { path: '/:locale/w/:workspace/projects/:projectId/scans/:scanId/:tab?', component: defineComponent({ render: () => h('div') }) }
    ]
  })
  await router.push(url)
  await router.isReady()
  const wrapper = mount(ScanReportPanel, {
    props: {
      locale: 'en',
      report: makeReport([finding('u1')]),
      scanId: 'scan-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      graph,
      ...props
    },
    global: { plugins: [router] },
    attachTo: document.body
  })
  await flushPromises()
  return wrapper
}

afterEach(() => {
  clearToasts()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('scan report fix suggestions mapping', () => {
  const suggestions = computeFixSuggestions(graph)

  it('computes the engine suggestions from the scan graph', () => {
    expect(suggestions.map(s => s.id)).toEqual([
      'architecture-drift:edge:tool->core',
      'architecture-drift:module:atlasmith.yml',
      'architecture-drift:module:package.json',
      'unused-file:packages/core/src/index.ts'
    ])
  })

  it('returns no suggestions without a graph or with a malformed graph', () => {
    expect(computeFixSuggestions(null)).toEqual([])
    expect(computeFixSuggestions(undefined)).toEqual([])
    expect(computeFixSuggestions({} as GraphDocument)).toEqual([])
  })

  it('maps unused-file findings by path', () => {
    expect(fixSuggestionsForFinding(finding('u1'), suggestions).map(s => s.kind)).toEqual(['unused-file'])
    expect(fixSuggestionsForFinding(finding('u2', { file: 'packages/core/src/deep.ts' }), suggestions)).toEqual([])
  })

  it('maps unused-export findings by file and export name', () => {
    const list = [
      { id: 'unused-export:src/a.ts#foo', kind: 'unused-export' as const, title: '', rationale: '', steps: [], affectedFiles: ['src/a.ts'] },
      { id: 'unused-export:src/a.ts#bar', kind: 'unused-export' as const, title: '', rationale: '', steps: [], affectedFiles: ['src/a.ts'] }
    ]
    const f = finding('e', { file: 'src/a.ts', rule: 'graph/unused-export', message: 'Exported function "bar" appears unused.' })
    expect(fixSuggestionsForFinding(f, list).map(s => s.id)).toEqual(['unused-export:src/a.ts#bar'])
  })

  it('maps import-cycle findings to the cycle whose files are all named in the message', () => {
    const list = [
      { id: 'c1', kind: 'import-cycle' as const, title: '', rationale: '', steps: [], affectedFiles: ['src/a.ts', 'src/b.ts'] },
      { id: 'c2', kind: 'import-cycle' as const, title: '', rationale: '', steps: [], affectedFiles: ['src/a.ts', 'src/c.ts'] }
    ]
    const f = finding('c', { file: 'src/a.ts', section: 'badPractices', rule: 'graph/import-cycle', message: 'Import cycle: src/a.ts → src/c.ts' })
    expect(fixSuggestionsForFinding(f, list).map(s => s.id)).toEqual(['c2'])
  })

  it('leaves unsupported findings without a suggestion', () => {
    const f = finding('x', { section: 'security', rule: 'eslint/no-eval', message: 'eval is dangerous' })
    expect(fixSuggestionsForFinding(f, suggestions)).toEqual([])
  })

  it('maps architecture rows by module edge and lists unassigned-module suggestions separately', () => {
    expect(fixSuggestionsForArchitectureFinding({ from: 'tool', to: 'core' }, suggestions).map(s => s.id)).toEqual([
      'architecture-drift:edge:tool->core'
    ])
    expect(fixSuggestionsForArchitectureFinding({ from: 'core', to: 'tool' }, suggestions)).toEqual([])
    expect(unattachedArchitectureSuggestions(suggestions)).toHaveLength(2)
  })

  it('builds copyable plain text with steps, files and snippet', () => {
    const drift = suggestions[0]!
    const text = fixSuggestionToText(drift, { steps: 'Steps', files: 'Affected files', snippet: 'Config snippet' })
    expect(text).toContain(drift.title)
    expect(text).toContain('Steps:\n1. ')
    expect(text).toContain('- packages/tool/src/index.ts')
    expect(text).toContain('allow:')
  })

  it('has fix suggestion strings in all 10 locales', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    for (const { tag } of WEB_LOCALES) {
      const m = scanReportMessages(tag)
      expect(m.fixSuggestionToggle.length).toBeGreaterThan(0)
      expect(m.fixSuggestionCopySnippet.length).toBeGreaterThan(0)
      if (tag !== 'en') expect(m.fixSuggestionToggle).not.toBe('Suggested fix')
    }
  })
})

describe('scan report fix suggestions UI', () => {
  it('expands the top Suggested fix by default with a syntax-colored diff snippet', async () => {
    const wrapper = await mountPanel(BASE + '/findings')
    const toggle = wrapper.get('[data-testid="fix-suggestion-toggle"]')
    expect(toggle.text()).toContain('Suggested fix')
    expect(toggle.text()).toContain('Unused file')
    const details = wrapper.get('details[data-testid="fix-suggestion"]')
    expect((details.element as HTMLDetailsElement).open).toBe(true)
    expect(wrapper.get('[data-testid="fix-suggestion-diff"]').text()).toContain('packages/core/src/index.ts')
    expect(wrapper.get('[data-testid="fix-suggestion-steps"]').findAll('li').length).toBe(3)
    expect(wrapper.get('[data-testid="fix-suggestion-body"]').text()).toContain('packages/core/src/index.ts')
    wrapper.unmount()
  })

  it('does not show a suggestion for unsupported findings or when the graph is missing', async () => {
    const unsupported = await mountPanel(BASE + '/findings', {
      report: makeReport([finding('s', { section: 'security', rule: 'x', message: 'Something else', file: 'src/z.ts' })])
    })
    expect(unsupported.find('[data-testid="fix-suggestion"]').exists()).toBe(false)
    unsupported.unmount()
    const noGraph = await mountPanel(BASE + '/findings', { graph: null })
    expect(noGraph.find('[data-testid="fix-suggestion"]').exists()).toBe(false)
    noGraph.unmount()
  })

  it('copies the suggestion and shows copied feedback plus a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const wrapper = await mountPanel(BASE + '/findings')
    await wrapper.get('[data-testid="fix-suggestion-toggle"]').trigger('click')
    await wrapper.get('[data-testid="fix-suggestion-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(String(writeText.mock.calls[0]![0])).toContain('packages/core/src/index.ts is not imported')
    expect(wrapper.get('[data-testid="fix-suggestion-copy"]').text()).toContain('Copied suggested fix')
    expect(useToast().toasts.some(t => t.title === 'Copied suggested fix')).toBe(true)
    wrapper.unmount()
  })

  it('shows an error toast when the clipboard is blocked', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    const wrapper = await mountPanel(BASE + '/findings')
    await wrapper.get('[data-testid="fix-suggestion-copy"]').trigger('click')
    await flushPromises()
    expect(useToast().toasts.some(t => t.title === "Couldn't copy the suggested fix")).toBe(true)
    wrapper.unmount()
  })

  it('shows drift suggestions with the config snippet on the Architecture tab', async () => {
    const wrapper = await mountPanel(BASE + '/architecture')
    const snippet = wrapper.get('[data-testid="fix-suggestion-snippet"]')
    expect(snippet.text()).toContain('allow:')
    expect(snippet.attributes('dir')).toBe('ltr')
    expect(wrapper.get('[data-testid="architecture-other-fixes"]').findAll('[data-testid="fix-suggestion"]')).toHaveLength(2)
    expect(wrapper.find('bdi[dir="ltr"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the Urdu label in RTL locale', async () => {
    const wrapper = await mountPanel('/ur/w/ws-1/projects/proj-1/scans/scan-1/findings', { locale: 'ur' })
    expect(wrapper.get('[data-testid="fix-suggestion-toggle"]').text()).toContain('تجویز کردہ حل')
    wrapper.unmount()
  })
})
