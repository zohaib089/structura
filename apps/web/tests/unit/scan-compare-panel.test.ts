import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ScanComparePanel from '../../src/components/dashboard/ScanComparePanel.vue'
import type { Scan } from '../../src/api/scans'
import type { ScanDiff } from '../../src/api/scan-diff'
import { ScanDiffError } from '../../src/api/scan-diff'

const listScans = vi.fn()
const getScanDiff = vi.fn()

vi.mock('../../src/api/scans', () => ({ listScans: (...args: unknown[]) => listScans(...args) }))
vi.mock('../../src/api/scan-diff', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scan-diff')>('../../src/api/scan-diff')
  return { ...actual, getScanDiff: (...args: unknown[]) => getScanDiff(...args) }
})

function scan(id: string, createdAt: string, extra: Partial<Scan> = {}): Scan {
  return {
    id,
    workspaceId: 'w',
    requestedBy: 'u',
    source: 'git',
    url: 'https://example.test/a',
    branch: 'main',
    status: 'succeeded',
    step: null,
    errorMessage: null,
    createdAt,
    updatedAt: createdAt,
    startedAt: createdAt,
    finishedAt: createdAt,
    projectId: 'p1',
    ...extra
  }
}

const diff = {
  base: { schemaVersion: '1', files: 7, dependencies: 6, architecture: true },
  head: { schemaVersion: '1', files: 8, dependencies: 8, architecture: true },
  edges: {
    added: [
      { from: 'src/core/helper.ts', to: 'src/core/service.ts', type: 'imports', target: 'file' },
      { from: 'src/core/service.ts', to: 'npm:vue', type: 'imports', target: 'external' },
      { from: 'src/ui/page.ts', to: 'src/data/store.ts', type: 'reexports', target: 'file' }
    ],
    removed: [{ from: 'src/core/b.ts', to: 'src/core/a.ts', type: 'imports', target: 'file' }]
  },
  cycles: { introduced: [['src/core/helper.ts', 'src/core/service.ts']], resolved: [] },
  violations: {
    introduced: [{ from: 'ui', to: 'data', edgeKind: 'imports', file: 'src/ui/page.ts', rule: 'allow-list', line: 2 }],
    fixed: []
  },
  summary: {
    edgesAdded: 3,
    edgesRemoved: 1,
    cyclesIntroduced: 1,
    cyclesResolved: 0,
    violationsIntroduced: 1,
    violationsFixed: 0,
    modulesChanged: 2
  }
} as ScanDiff

async function mountPanel(locale: 'en' | 'ur' = 'en', query = '') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
  })
  await router.push(`/x${query}`)
  await router.isReady()
  const wrapper = mount(ScanComparePanel, {
    props: { locale, workspaceId: 'w', projectId: 'p1', scanId: 'head' },
    global: { plugins: [router] }
  })
  await flushPromises()
  return { wrapper, router }
}

const twoScans = [scan('head', '2026-12-03T00:00:00Z'), scan('prev', '2026-12-02T00:00:00Z')]

describe('ScanComparePanel', () => {
  beforeEach(() => {
    listScans.mockReset()
    getScanDiff.mockReset()
    listScans.mockResolvedValue(twoScans)
    getScanDiff.mockResolvedValue({
      projectId: 'p1',
      base: { scanId: 'prev', createdAt: '2026-12-02T00:00:00Z' },
      head: { scanId: 'head', createdAt: '2026-12-03T00:00:00Z' },
      diff
    })
  })

  it('compares with the previous scan by default and says what changed in plain words', async () => {
    const { wrapper } = await mountPanel()
    expect(getScanDiff).toHaveBeenCalledWith('w', 'head', 'prev', expect.anything())
    expect(wrapper.get('[data-testid="compare-sentence"]').text()).toBe(
      '3 new links, 1 link removed, 1 new loop, 1 new rule break'
    )
    expect(wrapper.text()).toContain('A loop is a group of files that depend on each other in a circle')
    expect(wrapper.get('[data-testid="compare-base"]').element).toHaveProperty('value', 'prev')
  })

  it('lists files inside <bdi> and shows severity as words', async () => {
    const { wrapper } = await mountPanel()
    const added = wrapper.get('[data-testid="compare-added"]')
    expect(added.findAll('bdi').map(node => node.text())).toContain('src/core/helper.ts')
    expect(added.text()).toContain('vue')
    expect(wrapper.get('[data-testid="compare-rules"]').text()).toContain('High')
    expect(wrapper.get('[data-testid="compare-loops"]').text()).toContain('Medium')
    expect(wrapper.get('[data-testid="compare-removed"]').text()).toContain('Removed')
  })

  it('uses the base scan named in the address', async () => {
    listScans.mockResolvedValue([...twoScans, scan('older', '2026-12-01T00:00:00Z')])
    await mountPanel('en', '?base=older')
    expect(getScanDiff).toHaveBeenCalledWith('w', 'head', 'older', expect.anything())
  })

  it('explains what to do when there is no earlier scan', async () => {
    listScans.mockResolvedValue([scan('head', '2026-12-03T00:00:00Z')])
    const { wrapper } = await mountPanel()
    expect(getScanDiff).not.toHaveBeenCalled()
    const empty = wrapper.get('[data-testid="compare-no-base"]')
    expect(empty.text()).toContain('first finished scan')
    expect(empty.find('a').exists()).toBe(true)
  })

  it('says so when nothing changed', async () => {
    getScanDiff.mockResolvedValue({
      projectId: 'p1',
      base: { scanId: 'prev', createdAt: 'x' },
      head: { scanId: 'head', createdAt: 'y' },
      diff: { ...diff, edges: { added: [], removed: [] }, cycles: { introduced: [], resolved: [] }, violations: { introduced: [], fixed: [] }, summary: { ...diff.summary, edgesAdded: 0, edgesRemoved: 0, cyclesIntroduced: 0, violationsIntroduced: 0 } }
    })
    const { wrapper } = await mountPanel()
    expect(wrapper.get('[data-testid="compare-sentence"]').text()).toBe('No changes in how files depend on each other.')
    expect(wrapper.find('[data-testid="compare-no-changes"]').exists()).toBe(true)
  })

  it.each([
    [400, 'different projects'],
    [404, 'cannot find one of these scans'],
    [409, 'still running']
  ])('shows a clear next step when the API answers %i', async (status, text) => {
    getScanDiff.mockRejectedValue(new ScanDiffError('x', status))
    const { wrapper } = await mountPanel()
    const error = wrapper.get('[data-testid="compare-error"]')
    expect(error.text()).toContain(text)
    expect(error.text()).toContain('Try again')
    expect(error.text()).toContain('Choose another scan')
    expect(error.text()).toContain('Back to the scan report')
  })

  it('retries from the error state', async () => {
    getScanDiff.mockRejectedValueOnce(new ScanDiffError('x', 500))
    const { wrapper } = await mountPanel()
    expect(wrapper.find('[data-testid="compare-error"]').exists()).toBe(true)
    await wrapper.get('[data-testid="error-state"] button').trigger('click')
    await flushPromises()
    expect(getScanDiff).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="compare-summary"]').exists()).toBe(true)
  })

  it('does not compare a scan that has not finished', async () => {
    listScans.mockResolvedValue([scan('head', '2026-12-03T00:00:00Z', { status: 'running' }), scan('prev', '2026-12-02T00:00:00Z')])
    const { wrapper } = await mountPanel()
    expect(getScanDiff).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="compare-head-not-ready"]').exists()).toBe(true)
  })

  it('renders in Urdu', async () => {
    const { wrapper } = await mountPanel('ur')
    expect(wrapper.get('[data-testid="compare-sentence"]').text()).toContain('3')
    expect(wrapper.text()).not.toContain('What changed')
  })

  it('labels the picker "Compare against" and marks each option with its short id and earlier/later', async () => {
    listScans.mockResolvedValue([...twoScans, scan('later00112233', '2026-12-04T00:00:00Z'), scan('older44556677', '2026-12-01T00:00:00Z')])
    const { wrapper } = await mountPanel()
    expect(wrapper.get('label[for="compare-base"]').text()).toBe('Compare against')
    const options = wrapper.get('[data-testid="compare-base"]').findAll('option').map(option => option.text())
    expect(options).toHaveLength(3)
    expect(options.find(text => text.includes('#later001'))).toMatch(/ · later$/)
    expect(options.find(text => text.includes('#older445'))).toMatch(/ · earlier$/)
    expect(options.find(text => text.includes('#prev'))).toMatch(/ · earlier$/)
    expect(wrapper.get('[data-testid="compare-head"]').text()).toContain('#head')
  })

  it('tells apart two scans made in the same minute by their short ids', async () => {
    listScans.mockResolvedValue([
      scan('head', '2026-12-03T10:05:00Z'),
      scan('aaaa1111-x', '2026-12-03T10:01:10Z'),
      scan('bbbb2222-y', '2026-12-03T10:01:50Z')
    ])
    const { wrapper } = await mountPanel()
    const options = wrapper.get('[data-testid="compare-base"]').findAll('option').map(option => option.text())
    expect(options[0]).not.toBe(options[1])
    expect(options.join(' ')).toContain('#aaaa1111')
    expect(options.join(' ')).toContain('#bbbb2222')
  })

  it('says the base is later and uses neutral wording for removed links', async () => {
    listScans.mockResolvedValue([...twoScans, scan('later', '2026-12-04T00:00:00Z')])
    const { wrapper } = await mountPanel('en', '?base=later')
    expect(getScanDiff).toHaveBeenCalledWith('w', 'head', 'later', expect.anything())
    expect(wrapper.get('[data-testid="compare-later-note"]').text()).toContain('later scan')
    expect(wrapper.get('[data-testid="compare-removed"]').text()).toContain('the scan you compare against')
    expect(wrapper.text()).not.toContain('in the earlier scan')
  })

  it('asks you to choose when only later scans exist, instead of a blank picker or the "first scan" message', async () => {
    listScans.mockResolvedValue([scan('head', '2026-12-01T00:00:00Z'), scan('later', '2026-12-04T00:00:00Z')])
    const { wrapper } = await mountPanel()
    expect(getScanDiff).not.toHaveBeenCalled()
    const select = wrapper.get('[data-testid="compare-base"]')
    const options = select.findAll('option')
    expect(options[0].text()).toBe('Choose a scan to compare against')
    expect(options[0].attributes('disabled')).toBeDefined()
    expect(select.element).toHaveProperty('value', '')
    expect(options[1].text()).toMatch(/ · later$/)
    expect(wrapper.find('[data-testid="compare-no-base"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="compare-choose-base"]').text()).toContain('no earlier finished scan')
    expect(wrapper.text()).not.toContain('first finished scan')
  })

  it('hides the picker and shows the empty state when there is no other finished scan', async () => {
    listScans.mockResolvedValue([scan('head', '2026-12-03T00:00:00Z')])
    const { wrapper } = await mountPanel()
    expect(wrapper.find('[data-testid="compare-base"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="compare-no-base"]').text()).toContain('first finished scan')
  })

  describe('link filter', () => {
    it('shows every link and the full count when the filter is empty', async () => {
      const { wrapper } = await mountPanel()
      const box = wrapper.get('[data-testid="compare-filter"]')
      expect(box.get('label').attributes('for')).toBe('compare-link-filter')
      expect(box.get('label').text()).toBe('Filter links by file path')
      const count = wrapper.get('[data-testid="compare-filter-count"]')
      expect(count.attributes('aria-live')).toBe('polite')
      expect(count.text()).toBe('4 of 4 match')
      expect(wrapper.get('[data-testid="compare-added"]').findAll('li')).toHaveLength(3)
    })

    it('filters new and removed links by file path and counts the matches', async () => {
      const { wrapper, router } = await mountPanel()
      await wrapper.get('[data-testid="compare-filter-input"]').setValue('SRC/CORE')
      await flushPromises()
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toBe('3 of 4 match')
      expect(wrapper.get('[data-testid="compare-added-count"]').text()).toBe('2 of 3 match')
      expect(wrapper.get('[data-testid="compare-removed-count"]').text()).toBe('1 of 1 match')
      expect(wrapper.get('[data-testid="compare-added"]').findAll('li')).toHaveLength(2)
      expect(wrapper.get('[data-testid="compare-added"]').text()).toContain('src/core/helper.ts')
      expect(router.currentRoute.value.query.q).toBe('SRC/CORE')
    })

    it('says when one list has no match, and when nothing matches at all', async () => {
      const { wrapper } = await mountPanel()
      await wrapper.get('[data-testid="compare-filter-input"]').setValue('helper')
      await flushPromises()
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toBe('1 of 4 match')
      expect(wrapper.get('[data-testid="compare-removed-none"]').text()).toContain('No links in this list match')

      await wrapper.get('[data-testid="compare-filter-input"]').setValue('zzz')
      await flushPromises()
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toBe('0 of 4 match')
      const none = wrapper.get('[data-testid="compare-filter-none"]')
      expect(none.text()).toContain('No links match')
      expect(none.get('bdi').text()).toBe('zzz')
      expect(wrapper.find('[data-testid="compare-removed-none"]').exists()).toBe(false)
    })

    it('starts from ?q= in the address and clears back to all links', async () => {
      const { wrapper, router } = await mountPanel('en', '?q=helper')
      expect(wrapper.get('[data-testid="compare-filter-input"]').element).toHaveProperty('value', 'helper')
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toBe('1 of 4 match')
      await wrapper.get('[data-testid="compare-filter-clear"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toBe('4 of 4 match')
      expect(router.currentRoute.value.query.q).toBeUndefined()
      expect(wrapper.find('[data-testid="compare-filter-clear"]').exists()).toBe(false)
    })

    it('labels the filter in Urdu', async () => {
      const { wrapper } = await mountPanel('ur')
      expect(wrapper.get('[data-testid="compare-filter"] label').text()).not.toBe('Filter links by file path')
      expect(wrapper.get('[data-testid="compare-filter-count"]').text()).toContain('4')
    })
  })
})
