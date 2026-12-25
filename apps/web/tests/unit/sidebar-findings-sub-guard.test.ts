import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WEB_LOCALES } from '../../src/services/locale'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { buildDiffLines, buildWorkspaceFindings } from '../../src/services/workspace-findings'
import { workspaceRedesignMessages } from '../../src/services/workspace-redesign-messages'
import type { ReportFinding } from '../../src/api/scan-report-types'
import type { GraphDocument } from '../../src/viewer/graph-types'
import WorkspaceDangerZone from '../../src/components/dashboard/WorkspaceDangerZone.vue'
import * as workspacesSvc from '../../src/services/workspaces'

const sampleGraph: GraphDocument = {
  schemaVersion: '1.7.0',
  root: '.',
  nodes: [
    {
      id: 'file:src/orders/service.ts',
      kind: 'file',
      path: 'src/orders/service.ts',
      label: 'service.ts',
      language: 'typescript',
      lineCount: 90,
      parse: { status: 'parsed' },
      module: 'orders'
    },
    {
      id: 'file:src/billing/invoice.ts',
      kind: 'file',
      path: 'src/billing/invoice.ts',
      label: 'invoice.ts',
      language: 'typescript',
      lineCount: 70,
      parse: { status: 'parsed' },
      module: 'billing'
    },
    {
      id: 'sym:createInvoice',
      kind: 'symbol',
      file: 'src/billing/invoice.ts',
      label: 'createInvoice',
      symbolKind: 'function',
      exported: true,
      span: { start: { line: 4, col: 1 }, end: { line: 12, col: 1 } }
    },
    {
      id: 'sym:legacyHelper',
      kind: 'symbol',
      file: 'src/orders/service.ts',
      label: 'legacyHelper',
      symbolKind: 'function',
      exported: true,
      span: { start: { line: 22, col: 1 }, end: { line: 30, col: 1 } }
    }
  ],
  edges: [
    {
      source: 'file:src/orders/service.ts',
      target: 'file:src/billing/invoice.ts',
      type: 'imports',
      provenance: 'EXTRACTED',
      specifier: '../billing/invoice',
      importKind: 'static',
      typeOnly: false,
      span: { start: { line: 3, col: 1 }, end: { line: 3, col: 44 } }
    },
    {
      source: 'file:src/billing/invoice.ts',
      target: 'file:src/orders/service.ts',
      type: 'imports',
      provenance: 'EXTRACTED',
      specifier: '../orders/service',
      importKind: 'static',
      typeOnly: false,
      span: { start: { line: 2, col: 1 }, end: { line: 2, col: 42 } }
    }
  ],
  stats: { files: 2, symbols: 2, edges: 2 }
} as unknown as GraphDocument

describe('buildDiffLines with graphDocument context', () => {
  it('renders concrete import edge diff lines for rule-break findings', () => {
    const finding: ReportFinding = {
      id: 'f-1',
      section: 'violations',
      severity: 'high',
      file: 'src/orders/service.ts',
      line: 3,
      message: 'orders must not import billing directly',
      rule: 'architecture/deny-list',
      provenance: 'INFERRED'
    }
    const lines = buildDiffLines(finding, 'rule-break', null, sampleGraph)
    expect(lines[0]?.text).toBe('// src/orders/service.ts:3')
    expect(lines[1]?.kind).toBe('del')
    expect(lines[1]?.text).toContain("import { createInvoice } from '../billing/invoice'")
    expect(lines[2]?.kind).toBe('add')
    expect(lines[2]?.text).toContain('@billing/public')
  })

  it('renders concrete import edge diff lines for circular findings', () => {
    const finding: ReportFinding = {
      id: 'f-2',
      section: 'violations',
      severity: 'critical',
      file: 'src/orders/service.ts',
      line: 3,
      message: 'Circular dependency between orders and billing',
      rule: 'graph/import-cycle',
      provenance: 'INFERRED'
    }
    const items = buildWorkspaceFindings([finding], [], workspaceRedesignMessages('en'), sampleGraph)
    expect(items[0]?.diffLines[1]?.text).toContain("../billing/invoice")
    expect(items[0]?.diffLines[2]?.text).toContain('./shared-invoice')
  })

  it('renders concrete exported symbol diff lines for unused-export findings', () => {
    const finding: ReportFinding = {
      id: 'f-3',
      section: 'removals',
      severity: 'low',
      file: 'src/orders/service.ts',
      line: 22,
      message: 'Unused export legacyHelper',
      rule: 'graph/unused-export',
      provenance: 'INFERRED'
    }
    const lines = buildDiffLines(finding, 'other', null, sampleGraph)
    expect(lines[1]?.text).toBe('- export function legacyHelper')
    expect(lines[2]?.text).toBe('+ function legacyHelper')
  })
})

describe('10-locale i18n parity for ACTIVE_SUBSCRIPTION and sidebar controls', () => {
  it('provides non-empty brand-clean strings across all 10 locales', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    for (const loc of WEB_LOCALES) {
      const m = dashboardMessages(loc.tag)
      for (const key of [
        'dangerZoneActiveSubscriptionTitle',
        'dangerZoneActiveSubscriptionBody',
        'dangerZoneGoToBilling',
        'collapseSidebar',
        'expandSidebar'
      ] as const) {
        expect(m[key].trim().length, `${loc.tag}.${key}`).toBeGreaterThan(0)
        expect(m[key].toLowerCase(), `${loc.tag}.${key}`).not.toMatch(/\bstructura\b/)
      }
    }
  })
})

describe('WorkspaceDangerZone 409 ACTIVE_SUBSCRIPTION banner', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('shows localized ACTIVE_SUBSCRIPTION alert banner with Go to Plan & billing link', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }]
    })
    await router.push('/en/w/ws-pro/settings')
    await router.isReady()

    vi.spyOn(workspacesSvc, 'deleteWorkspace').mockRejectedValueOnce(
      new workspacesSvc.WorkspaceApiError(
        "Cancel this workspace's active subscription in Plan & billing before deleting the workspace.",
        409,
        'ACTIVE_SUBSCRIPTION'
      )
    )

    const ws = {
      id: 'ws-pro',
      name: 'Atlas Pro',
      role: 'owner' as const,
      plan: 'pro' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }
    const other = { ...ws, id: 'ws-2', name: 'Backup' }

    const wrapper = mount(WorkspaceDangerZone, {
      props: { locale: 'en', workspace: ws, workspaces: [ws, other] },
      global: { plugins: [router] }
    })

    await wrapper.get('[data-testid="settings-danger-delete"]').trigger('click')
    await wrapper.get('[data-testid="settings-danger-confirm-input"]').setValue('Atlas Pro')
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await Promise.resolve()
    await Promise.resolve()

    const banner = wrapper.get('[data-testid="settings-danger-active-subscription"]')
    expect(banner.text()).toContain('Active subscription prevents deletion')
    const link = wrapper.get('[data-testid="settings-danger-billing-link"]')
    expect(link.attributes('href')).toBe('/en/w/ws-pro/billing')
    expect(link.text()).toContain('Go to Plan & billing')
    wrapper.unmount()
  })
})
