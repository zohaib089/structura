/**
 * Central plan configuration. Every tier limit and feature flag lives here; change the numbers in PLAN_CONFIG.
 * Plans are stored per workspace (`workspaces.plan`, default `free`). No billing yet: plans are set in the database.
 */
export const PLAN_IDS = ['free', 'pro', 'team'] as const
export type PlanId = typeof PLAN_IDS[number]

export interface PlanFeatures {
  /** Project access restrictions and role changes. */
  rbac: boolean
  /** Workspace audit log. */
  auditLog: boolean
  /** Pull-request checks (no API endpoint yet; reported in `features`). */
  prChecks: boolean
  /** Scan receipts. */
  receipts: boolean
  /** Architecture diff between two scans. */
  archDiff: boolean
}

export interface PlanConfig {
  /** Server-side scans (git clone or archive upload). */
  serverScans: boolean
  /** Server scans per UTC month. For `perSeat` plans this is multiplied by the workspace member count. */
  monthlyServerScans: number | null
  perSeat: boolean
  /** Saved browser scans per workspace, all time. null = unlimited. */
  savedBrowserScans: number | null
  /** Default member seats when workspaces.seat_limit is NULL. null = unlimited. */
  seats: number | null
  features: PlanFeatures
}

export const DEFAULT_PLAN: PlanId = 'free'

export const PLAN_CONFIG: Readonly<Record<PlanId, PlanConfig>> = {
  free: {
    serverScans: false,
    monthlyServerScans: 0,
    perSeat: false,
    savedBrowserScans: 3,
    seats: null,
    features: { rbac: false, auditLog: false, prChecks: false, receipts: false, archDiff: false }
  },
  pro: {
    serverScans: true,
    monthlyServerScans: 100,
    perSeat: false,
    savedBrowserScans: null,
    seats: null,
    features: { rbac: false, auditLog: false, prChecks: false, receipts: false, archDiff: true }
  },
  team: {
    serverScans: true,
    monthlyServerScans: 250,
    perSeat: true,
    savedBrowserScans: null,
    seats: null,
    features: { rbac: true, auditLog: true, prChecks: true, receipts: true, archDiff: true }
  }
}

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value)
}

/** Unknown or missing stored values fall back to the default plan. */
export function planOf(value: unknown): PlanId {
  return isPlanId(value) ? value : DEFAULT_PLAN
}

/** Monthly server-scan allowance for a workspace with `seats` members. null = unlimited. */
export function monthlyServerScanLimit(plan: PlanId, seats: number): number | null {
  const config = PLAN_CONFIG[plan]
  if (!config.serverScans) return 0
  if (config.monthlyServerScans === null) return null
  return config.perSeat ? config.monthlyServerScans * Math.max(1, seats) : config.monthlyServerScans
}

/** UTC month key, `YYYY-MM`. */
export function utcMonth(date: Date = new Date()): string {
  return date.toISOString().slice(0, 7)
}
