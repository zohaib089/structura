import { describe, expect, it } from 'vitest'
import {
  DIAGRAM_EXPORTS,
  FREE_LIMITS,
  PLAN_IDS,
  PRICING,
  PRICING_FEATURES,
  annualTotal,
  featureValue,
  maxAnnualSavingPercent,
  monthlyPrice,
  tierConfig
} from '../../src/config/pricing'
import { diagramExportCommand } from '../../src/services/diagram-export-command'

describe('pricing config', () => {
  it('has the recommended Free, Pro and Team prices', () => {
    expect(PRICING.tiers.map((tier) => tier.id)).toEqual(['free', 'pro', 'team'])
    expect(tierConfig('free').price).toEqual({ monthly: 0, annual: 0 })
    expect(tierConfig('pro').price).toEqual({ monthly: 15, annual: 12 })
    expect(tierConfig('team').price).toEqual({ monthly: 29, annual: 24 })
    expect(tierConfig('team').perSeat).toBe(true)
    expect(tierConfig('pro').perSeat).toBe(false)
  })

  it('switches price with the billing cadence and totals a year', () => {
    expect(monthlyPrice(tierConfig('pro'), 'monthly')).toBe(15)
    expect(monthlyPrice(tierConfig('pro'), 'annual')).toBe(12)
    expect(annualTotal(tierConfig('pro'))).toBe(144)
    expect(annualTotal(tierConfig('team'))).toBe(288)
    expect(maxAnnualSavingPercent()).toBe(20)
  })

  it('keeps annual billing at or below monthly for every tier', () => {
    for (const tier of PRICING.tiers) expect(tier.price.annual).toBeLessThanOrEqual(tier.price.monthly)
  })

  it('never takes a feature away on a higher plan', () => {
    for (const row of PRICING_FEATURES) {
      for (let i = 1; i < PLAN_IDS.length; i += 1) {
        if (row.values[PLAN_IDS[i - 1]!] !== false) expect(row.values[PLAN_IDS[i]!], row.id).not.toBe(false)
      }
    }
  })

  it('states the Free limits and the server scan limits', () => {
    expect(FREE_LIMITS).toEqual({ qaQuestionsPerSession: 3, savedScans: 3 })
    expect(featureValue('qa', 'free')).toEqual({ kind: 'qaSession', questions: 3 })
    expect(featureValue('savedScans', 'free')).toEqual({ kind: 'upTo', count: 3 })
    expect(featureValue('serverScans', 'free')).toBe(false)
    expect(featureValue('serverScans', 'pro')).toEqual({ kind: 'size', files: 25_000, megabytes: 500 })
    expect(featureValue('serverScans', 'team')).toEqual({ kind: 'size', files: 50_000, megabytes: 1024, plus: true })
    expect(featureValue('monthlyScans', 'team')).toEqual({ kind: 'monthly', scans: 250, perSeat: true })
    expect(featureValue('svgMermaid', 'free')).toBe(true)
    expect(featureValue('proExports', 'free')).toBe(false)
    expect(featureValue('auditLog', 'pro')).toBe(false)
    expect(featureValue('auditLog', 'team')).toBe(true)
  })

  it('lists every tier highlight in the comparison table', () => {
    const ids = new Set(PRICING_FEATURES.map((row) => row.id))
    for (const tier of PRICING.tiers) for (const feature of tier.highlights) expect(ids.has(feature)).toBe(true)
  })

  it('keeps SVG and Mermaid exports free and the rest on Pro', () => {
    expect(DIAGRAM_EXPORTS.filter((f) => !f.pro).map((f) => f.id)).toEqual(['svg', 'mermaid'])
    expect(DIAGRAM_EXPORTS.filter((f) => f.pro).map((f) => f.id)).toEqual(['structurizr', 'likec4', 'obsidian'])
  })

  it('builds the CLI export command for each format', () => {
    expect(diagramExportCommand('svg')).toBe('atlasmith export --format svg --graph .atlasmith/graph.json --out graph.svg')
    expect(diagramExportCommand('obsidian')).toBe('atlasmith export --format obsidian --graph .atlasmith/graph.json --out ./notes')
  })
})
