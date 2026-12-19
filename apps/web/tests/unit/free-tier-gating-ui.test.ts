import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ReportAsk from '../../src/components/dashboard/report/ReportAsk.vue'
import ReportExportMenu from '../../src/components/dashboard/report/ReportExportMenu.vue'
import ReportSummary from '../../src/components/dashboard/report/ReportSummary.vue'
import type { ScanReportV1 } from '../../src/api/scan-report-types'
import { ENTITLEMENTS_KEY, entitlementsFor, recordFreeQuestion, resetFreeQuestions, type Plan } from '../../src/services/entitlements'
import { scanReportMessages } from '../../src/services/scan-report-messages'
import { buildReportSummary } from '../../src/services/scan-report-summary'
import type { GraphHotspot, GraphQuality } from '../../src/viewer/graph-types'
import { changeScopeFixture } from '../support/change-scope-fixture'

vi.mock('../../src/api/scan-ask', async (original) => ({
  ...(await original<typeof import('../../src/api/scan-ask')>()),
  askScanQuestion: vi.fn(async () => ({ intent: 'quality', answer: 'The project scores 81 (B).', citations: [], suggestions: [] }))
}))

const messages = scanReportMessages('en')

const quality: GraphQuality = {
  project: {
    score: 81,
    grade: 'B',
    breakdown: [
      { category: 'architecture', label: 'No architecture rule breaks', penalty: 0 },
      { category: 'cycles', label: '2 import cycles', penalty: 12 },
      { category: 'hotspots', label: '1 file is a heavy hotspot', penalty: 3 },
      { category: 'imports', label: 'Imports resolve cleanly', penalty: 0 },
      { category: 'size', label: '1 very large file', penalty: 4 }
    ],
    tips: [{ text: 'Break the cycle between graph and scan to gain about 8 points', gain: 8 }]
  },
  folders: [
    {
      path: 'src/flask',
      score: 70,
      grade: 'C',
      breakdown: [{ category: 'cycles', label: '1 import cycle', penalty: 6 }],
      tips: []
    }
  ]
}
const hotspots: GraphHotspot[] = [{ path: 'src/flask/app.py', score: 72, why: 'Used by 14 files' }]
const report: ScanReportV1 = {
  schemaVersion: '1.3.0',
  generatedAt: new Date().toISOString(),
  analysers: {},
  history: null,
  findings: [],
  improvements: []
} as unknown as ScanReportV1

async function routerAt(path = '/en/w/ws-1/projects/p/scans/scan-1/summary') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: defineComponent({ render: () => h('div') }) }]
  })
  await router.push(path)
  await router.isReady()
  return router
}

function provideFor(plan: Plan | null) {
  return plan ? { [ENTITLEMENTS_KEY as symbol]: computed(() => entitlementsFor(plan)) } : {}
}

async function mountSummary(plan: Plan | null) {
  const router = await routerAt()
  return mount(ReportSummary, {
    props: {
      summary: buildReportSummary(report, null),
      messages,
      locale: 'en',
      findingsHref: () => ({ path: '/findings' }),
      graphHref: () => ({ path: '/graph' }),
      workspaceId: 'ws-1',
      scanId: 'scan-1',
      quality,
      hotspots,
      duplicates: null,
      changeScope: changeScopeFixture
    },
    global: { plugins: [router], provide: provideFor(plan) }
  })
}

beforeEach(() => resetFreeQuestions())
afterEach(() => resetFreeQuestions())

describe('Free-tier gating in the scan report summary', () => {
  it('shows the project grade for free and gates the breakdown, tips, folders and riskiest files', async () => {
    const wrapper = await mountSummary('free')
    const card = wrapper.get('[data-testid="quality-score-card"]')
    expect(card.find('.grade').text()).toBe('B')
    expect(card.find('.categories').exists()).toBe(false)
    expect(wrapper.find('[data-testid="quality-tips"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="quality-folders"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="riskiest-files"]').exists()).toBe(false)
    const prompt = wrapper.get('[data-testid="quality-locked"]')
    expect(prompt.text()).toContain('See what pulls the grade down')
    expect(prompt.get('[data-testid="pro-upgrade-link"]').attributes('href')).toBe('/en/pricing')
  })

  it('gates change scope behind a Pro badge on Free', async () => {
    const wrapper = await mountSummary('free')
    expect(wrapper.find('[data-testid="change-scope"]').exists()).toBe(false)
    const locked = wrapper.get('[data-testid="change-scope-locked"]')
    expect(locked.text()).toContain('Change scope comes with Pro')
    expect(locked.find('[data-testid="pro-badge"]').exists()).toBe(true)
  })

  it('shows remaining free questions and the upgrade prompt after three', async () => {
    const wrapper = await mountSummary('free')
    expect(wrapper.get('[data-testid="ask-quota"]').text()).toBe('3 of 3 free questions left this session')
    await wrapper.get('[data-testid="ask-input"] input').setValue('How healthy is this project?')
    await wrapper.get('[data-testid="ask-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="ask-quota"]').text()).toBe('2 of 3 free questions left this session')
    recordFreeQuestion()
    recordFreeQuestion()
    await flushPromises()
    expect(wrapper.find('[data-testid="ask-form"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ask-limit"]').text()).toContain('Free includes 3 plain-English questions per session')
    const upgrade = wrapper.get('[data-testid="ask-limit"] [data-testid="pro-upgrade-link"]')
    expect(upgrade.text()).toBe('Upgrade to Pro')
    expect(upgrade.attributes('href')).toMatch(/^\/en\/pricing\?workspace=/)
    expect(sessionStorage.getItem('atlasmith.freeQaQuestionsUsed')).toBe('3')
    // The last answer stays readable.
    expect(wrapper.find('[data-testid="ask-answer"]').exists()).toBe(true)
  })

  it('unlocks everything on Pro', async () => {
    const wrapper = await mountSummary('pro')
    expect(wrapper.find('[data-testid="quality-score-card"] .categories').exists()).toBe(true)
    expect(wrapper.find('[data-testid="quality-folders"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="change-scope"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="ask-quota"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pro-upgrade-prompt"]').exists()).toBe(false)
  })

  it('stays fully open without a provider (viewer and VS Code are free and open-core)', async () => {
    const wrapper = await mountSummary(null)
    expect(wrapper.find('[data-testid="quality-folders"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="change-scope"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="pro-upgrade-prompt"]').exists()).toBe(false)
  })
})

describe('ReportAsk question limit', () => {
  it('emits answered and blocks new questions once none are left', async () => {
    const router = await routerAt()
    const base = {
      workspaceId: 'ws-1',
      scanId: 'scan-1',
      graphHref: () => ({ path: '/graph' }),
      title: messages.askTitle,
      hint: messages.askHint,
      inputLabel: messages.askInputLabel,
      placeholder: messages.askPlaceholder,
      buttonLabel: messages.askButton,
      thinkingLabel: messages.askThinking,
      starters: messages.askStarters,
      citationsTitle: messages.askCitationsTitle,
      followUpsTitle: messages.askFollowUpsTitle,
      openLabel: messages.askOpen,
      charCount: messages.askCharCount,
      tooLong: messages.askTooLong,
      locale: 'ur' as const
    }
    const wrapper = mount(ReportAsk, { props: { ...base, questionsLeft: 1, questionsMax: 3 }, global: { plugins: [router] } })
    expect(wrapper.get('[data-testid="ask-quota"]').text()).toContain('3')
    await wrapper.get('[data-testid="ask-starters"] button').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('answered')).toHaveLength(1)
    await wrapper.setProps({ questionsLeft: 0 })
    expect(wrapper.find('[data-testid="ask-form"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="ask-limit"]').text()).toContain('مفت سوال')
  })
})

describe('Export menu formats', () => {
  async function mountMenu(plan: Plan | null) {
    const router = await routerAt()
    return mount(ReportExportMenu, {
      props: { messages, scanId: 'scan-1', buildPayload: () => ({}) as never, findingCount: 0, locale: 'en' },
      global: { plugins: [router], provide: provideFor(plan) },
      attachTo: document.body
    })
  }

  it('keeps SVG and Mermaid free and marks Structurizr, LikeC4 and Obsidian as Pro on Free', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = await mountMenu('free')
    await wrapper.get('[data-testid="report-export-trigger"]').trigger('click')
    for (const id of ['svg', 'mermaid']) {
      expect(wrapper.get(`[data-testid="report-export-${id}"]`).attributes('data-locked')).toBeUndefined()
    }
    for (const id of ['structurizr', 'likec4', 'obsidian']) {
      const item = wrapper.get(`[data-testid="report-export-${id}"]`)
      expect(item.attributes('data-locked')).toBe('true')
      expect(item.find('[data-testid="pro-badge"]').exists()).toBe(true)
    }
    await wrapper.get('[data-testid="report-export-structurizr"]').trigger('click')
    expect(wrapper.get('[data-testid="report-export-pro-prompt"]').text()).toContain('More export formats come with Pro')
    expect(writeText).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="report-export-svg"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('atlasmith export --format svg --graph .atlasmith/graph.json --out graph.svg')
    wrapper.unmount()
  })

  it('has no Pro badges on Pro', async () => {
    const wrapper = await mountMenu('pro')
    await wrapper.get('[data-testid="report-export-trigger"]').trigger('click')
    expect(wrapper.find('[data-testid="pro-badge"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
