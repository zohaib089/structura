/**
 * Atlasmith plans, prices and limits - the single place to change them.
 *
 * The pricing page (/:locale/pricing), the comparison table and the Free-tier gating in the hosted
 * dashboard all read this file. Change a price, a limit or which plan has a feature here and every
 * screen follows. Wording lives in services/pricing-messages.ts (all 10 locales).
 *
 * Paid plans are not on sale yet: there is no checkout, so paid tiers show "Coming soon" and a
 * contact link (contactUrl below).
 */
import { BRAND } from '../../../../packages/brand/src/brand'

export type PlanId = 'free' | 'pro' | 'team'
export type BillingCadence = 'monthly' | 'annual'

export const PLAN_IDS: readonly PlanId[] = ['free', 'pro', 'team']

/** Plan names are product names: the same words in every locale. */
export const PLAN_NAMES: Record<PlanId, string> = { free: 'Free', pro: 'Pro', team: 'Team' }

export interface TierPrice {
  /** Price per month, in whole currency units, when billed monthly. */
  monthly: number
  /** Price per month, in whole currency units, when billed once a year. */
  annual: number
}

export interface TierConfig {
  id: PlanId
  price: TierPrice
  /** Team is priced per seat. */
  perSeat: boolean
  /** The card that gets the "Most popular" ribbon. */
  highlighted: boolean
  /** 'start-free' links to the browser scan; 'contact' shows Coming soon plus a contact link. */
  cta: 'start-free' | 'contact'
  /** Feature rows listed on the tier card, in order. */
  highlights: readonly FeatureId[]
}

/** A cell of the comparison table. */
export type FeatureValue =
  | boolean
  | { kind: 'browserLimits' }
  | { kind: 'upTo'; count: number }
  | { kind: 'unlimited' }
  | { kind: 'size'; files: number; megabytes: number; plus?: boolean }
  | { kind: 'monthly'; scans: number; perSeat?: boolean }
  | { kind: 'qaSession'; questions: number }
  | { kind: 'gradeOnly' }

export type FeatureId =
  | 'browserScans'
  | 'graphViewer'
  | 'basicAnalysis'
  | 'svgMermaid'
  | 'savedScans'
  | 'serverScans'
  | 'monthlyScans'
  | 'qa'
  | 'quality'
  | 'archDiff'
  | 'changeScope'
  | 'proExports'
  | 'sharedWorkspaces'
  | 'auditLog'
  | 'prGates'
  | 'gitSecurity'
  | 'signedReceipts'

/** Free-tier limits that the dashboard enforces in the browser. */
export const FREE_LIMITS = {
  /** Plain-English questions per browser session on Free. */
  qaQuestionsPerSession: 3,
  /** Saved scans on Free. */
  savedScans: 3
} as const

/** Diagram export formats in the web report. SVG and Mermaid are free; the rest come with Pro. */
export type DiagramExportFormat = 'svg' | 'mermaid' | 'structurizr' | 'likec4' | 'obsidian'
export const DIAGRAM_EXPORTS: ReadonlyArray<{ id: DiagramExportFormat; label: string; pro: boolean }> = [
  { id: 'svg', label: 'SVG', pro: false },
  { id: 'mermaid', label: 'Mermaid', pro: false },
  { id: 'structurizr', label: 'Structurizr', pro: true },
  { id: 'likec4', label: 'LikeC4', pro: true },
  { id: 'obsidian', label: 'Obsidian', pro: true }
]

export const PRICING: {
  currency: string
  contactUrl: string
  tiers: readonly TierConfig[]
} = {
  currency: 'USD',
  /** Where "Contact us" goes until checkout exists. */
  contactUrl: `${BRAND.repoUrl}/issues/new?title=Atlasmith%20Pro%20or%20Team%20early%20access`,
  tiers: [
    {
      id: 'free',
      price: { monthly: 0, annual: 0 },
      perSeat: false,
      highlighted: false,
      cta: 'start-free',
      highlights: ['browserScans', 'graphViewer', 'basicAnalysis', 'svgMermaid', 'savedScans', 'qa']
    },
    {
      id: 'pro',
      price: { monthly: 15, annual: 12 },
      perSeat: false,
      highlighted: true,
      cta: 'contact',
      highlights: ['serverScans', 'monthlyScans', 'savedScans', 'qa', 'quality', 'archDiff', 'changeScope', 'proExports']
    },
    {
      id: 'team',
      price: { monthly: 29, annual: 24 },
      perSeat: true,
      highlighted: false,
      cta: 'contact',
      highlights: ['serverScans', 'monthlyScans', 'sharedWorkspaces', 'auditLog', 'prGates', 'gitSecurity', 'signedReceipts']
    }
  ] as readonly TierConfig[]
}

/** The comparison table, top to bottom. */
export const PRICING_FEATURES: ReadonlyArray<{ id: FeatureId; values: Record<PlanId, FeatureValue> }> = [
  { id: 'browserScans', values: { free: { kind: 'browserLimits' }, pro: { kind: 'browserLimits' }, team: { kind: 'browserLimits' } } },
  { id: 'graphViewer', values: { free: true, pro: true, team: true } },
  { id: 'basicAnalysis', values: { free: true, pro: true, team: true } },
  { id: 'svgMermaid', values: { free: true, pro: true, team: true } },
  { id: 'savedScans', values: { free: { kind: 'upTo', count: FREE_LIMITS.savedScans }, pro: { kind: 'unlimited' }, team: { kind: 'unlimited' } } },
  {
    id: 'serverScans',
    values: {
      free: false,
      pro: { kind: 'size', files: 25_000, megabytes: 500 },
      team: { kind: 'size', files: 50_000, megabytes: 1024, plus: true }
    }
  },
  { id: 'monthlyScans', values: { free: false, pro: { kind: 'monthly', scans: 100 }, team: { kind: 'monthly', scans: 250, perSeat: true } } },
  { id: 'qa', values: { free: { kind: 'qaSession', questions: FREE_LIMITS.qaQuestionsPerSession }, pro: { kind: 'unlimited' }, team: { kind: 'unlimited' } } },
  { id: 'quality', values: { free: { kind: 'gradeOnly' }, pro: true, team: true } },
  { id: 'archDiff', values: { free: false, pro: true, team: true } },
  { id: 'changeScope', values: { free: false, pro: true, team: true } },
  { id: 'proExports', values: { free: false, pro: true, team: true } },
  { id: 'sharedWorkspaces', values: { free: false, pro: false, team: true } },
  { id: 'auditLog', values: { free: false, pro: false, team: true } },
  { id: 'prGates', values: { free: false, pro: false, team: true } },
  { id: 'gitSecurity', values: { free: false, pro: false, team: true } },
  { id: 'signedReceipts', values: { free: false, pro: false, team: true } }
]

export function tierConfig(id: PlanId): TierConfig {
  return PRICING.tiers.find((tier) => tier.id === id)!
}

export function featureValue(feature: FeatureId, plan: PlanId): FeatureValue {
  return PRICING_FEATURES.find((row) => row.id === feature)!.values[plan]
}

/** Monthly price for the chosen cadence. */
export function monthlyPrice(tier: TierConfig, cadence: BillingCadence): number {
  return cadence === 'annual' ? tier.price.annual : tier.price.monthly
}

/** What one year costs when billed annually (per seat for Team). */
export function annualTotal(tier: TierConfig): number {
  return tier.price.annual * 12
}

/** The largest annual saving across paid tiers, as a whole percent (Pro: 15 -> 12 is 20%). */
export function maxAnnualSavingPercent(): number {
  let best = 0
  for (const tier of PRICING.tiers) {
    if (tier.price.monthly <= 0) continue
    best = Math.max(best, Math.round((1 - tier.price.annual / tier.price.monthly) * 100))
  }
  return best
}
