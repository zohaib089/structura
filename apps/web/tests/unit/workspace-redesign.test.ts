import { describe, expect, it } from 'vitest'
import { WEB_LOCALES } from '../../src/services/locale'
import { workspaceRedesignMessages } from '../../src/services/workspace-redesign-messages'
import {
  buildWorkspaceFindings,
  classifyFindingCategory,
  countFindingCategories
} from '../../src/services/workspace-findings'
import type { ReportFinding } from '../../src/api/scan-report-types'

describe('workspaceRedesignMessages', () => {
  const en = workspaceRedesignMessages('en')
  const enKeys = Object.keys(en).sort()

  it('provides full key parity across all 10 locales with zero brand leakage', () => {
    expect(WEB_LOCALES.length).toBe(10)
    for (const locale of WEB_LOCALES) {
      const copy = workspaceRedesignMessages(locale.tag)
      expect(Object.keys(copy).sort()).toEqual(enKeys)
      for (const [key, value] of Object.entries(copy)) {
        const rendered =
          typeof value === 'function'
            ? key === 'filesAndLinks'
              ? (value as (a: number, b: number) => string)(12, 24)
              : (value as (n: number) => string)(3)
            : String(value)
        expect(rendered.trim().length, `${locale.tag}.${key}`).toBeGreaterThan(0)
        expect(rendered.toLowerCase(), `${locale.tag}.${key}`).not.toMatch(/\bstructura\b/i)
        expect(rendered.toLowerCase(), `${locale.tag}.${key}`).not.toContain('self-host')
      }
    }
  })

  it('localizes Urdu and Hindi workspace labels', () => {
    const ur = workspaceRedesignMessages('ur')
    const hi = workspaceRedesignMessages('hi')
    expect(ur.viewMap).not.toBe(en.viewMap)
    expect(ur.viewFindings).not.toBe(en.viewFindings)
    expect(ur.rescanCta).not.toBe(en.rescanCta)
    expect(hi.viewMap).not.toBe(en.viewMap)
    expect(hi.viewFindings).not.toBe(en.viewFindings)
    expect(hi.rescanCta).not.toBe(en.rescanCta)
  })
})

describe('workspace-findings helpers', () => {
  const sampleFindings: ReportFinding[] = [
    {
      id: 'f-low',
      section: 'removals',
      severity: 'low',
      file: 'src/plugin-loader.ts',
      message: 'Unused export "loadLegacyPlugin" appears unused.',
      rule: 'graph/unused-export',
      provenance: 'EXTRACTED'
    },
    {
      id: 'f-crit-cycle',
      section: 'badPractices',
      severity: 'critical',
      file: 'src/stores/cart.ts',
      message: 'Import cycle between src/stores/cart.ts and src/api/cart-api.ts',
      rule: 'graph/import-cycle',
      provenance: 'EXTRACTED'
    },
    {
      id: 'f-crit-rule',
      section: 'violations',
      severity: 'critical',
      file: 'src/checkout/index.ts',
      message: 'Checkout reaches straight into the database layer',
      rule: 'architecture/layer-boundary',
      provenance: 'EXTRACTED'
    },
    {
      id: 'f-high-hot',
      section: 'history',
      severity: 'high',
      file: 'src/router.ts',
      message: 'router.ts is a hotspot that 14 files depend on',
      rule: 'history/hotspot',
      provenance: 'INFERRED'
    }
  ]

  it('classifies findings into plain-English categories', () => {
    expect(classifyFindingCategory(sampleFindings[0]!)).toBe('other')
    expect(classifyFindingCategory(sampleFindings[1]!)).toBe('circular')
    expect(classifyFindingCategory(sampleFindings[2]!)).toBe('rule-break')
    expect(classifyFindingCategory(sampleFindings[3]!)).toBe('hotspot')
  })

  it('sorts findings most-serious-first and builds actionable fix metadata', () => {
    const copy = workspaceRedesignMessages('en')
    const built = buildWorkspaceFindings(sampleFindings, [], copy)
    expect(built.map(i => i.finding.severity)).toEqual(['critical', 'critical', 'high', 'low'])
    expect(built[0]!.diffLines.length).toBeGreaterThan(1)
    expect(built[0]!.copyText).toContain(built[0]!.finding.file)

    const counts = countFindingCategories(built)
    expect(counts).toEqual({
      total: 4,
      critical: 2,
      high: 1,
      medium: 0,
      low: 1,
      ruleBreaks: 1,
      circular: 1,
      hotspots: 1
    })
  })
})
