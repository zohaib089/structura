/**
 * Frontend entitlements: which plan a hosted workspace is on and what that plan unlocks.
 *
 * - Anonymous visitors and workspaces without a plan are on Free.
 * - The workspace `plan` field is read when the API sends it; anything missing or unknown falls back to Free.
 * - Only the hosted web dashboard is gated. It provides entitlements through ENTITLEMENTS_KEY
 *   (DashboardLayout). Components rendered without that provider - the static viewer, the VS Code
 *   webview, the CLI's local views - stay fully open: the CLI and VS Code are free and open-core.
 *
 * Prices and limits come from config/pricing.ts.
 */
import { computed, inject, ref, type ComputedRef, type InjectionKey } from 'vue'
import { FREE_LIMITS, PLAN_IDS, type PlanId } from '../config/pricing'

export type Plan = PlanId

export interface Entitlements {
  plan: Plan
  /** 'hosted' when a workspace plan applies; 'open-core' for views that are never gated. */
  scope: 'hosted' | 'open-core'
  /** Plain-English questions per session, or null for no limit. */
  qaQuestionsPerSession: number | null
  /** Saved scans, or null for no limit. */
  savedScans: number | null
  canViewQualityDetails: boolean
  canUseArchitectureDiff: boolean
  canUseChangeScope: boolean
  canExportProFormats: boolean
}

/** Read a plan from any value; unknown, empty or missing values are Free. */
export function resolvePlan(value: unknown): Plan {
  if (typeof value !== 'string') return 'free'
  const normalized = value.trim().toLowerCase()
  return (PLAN_IDS as readonly string[]).includes(normalized) ? (normalized as Plan) : 'free'
}

/** The plan of a workspace record, falling back to Free when the field is not there yet. */
export function planFromWorkspace(workspace: { plan?: unknown } | null | undefined): Plan {
  return resolvePlan(workspace?.plan)
}

export function entitlementsFor(plan: Plan): Entitlements {
  const paid = plan !== 'free'
  return {
    plan,
    scope: 'hosted',
    qaQuestionsPerSession: paid ? null : FREE_LIMITS.qaQuestionsPerSession,
    savedScans: paid ? null : FREE_LIMITS.savedScans,
    canViewQualityDetails: paid,
    canUseArchitectureDiff: paid,
    canUseChangeScope: paid,
    canExportProFormats: paid
  }
}

/** Everything unlocked: views outside the hosted dashboard (viewer, VS Code webview, tests). */
export const OPEN_CORE_ENTITLEMENTS: Entitlements = Object.freeze({
  ...entitlementsFor('team'),
  scope: 'open-core' as const
})

export const ENTITLEMENTS_KEY: InjectionKey<ComputedRef<Entitlements>> = Symbol('atlasmith-entitlements')

/** The entitlements provided by the hosted dashboard, or OPEN_CORE_ENTITLEMENTS when none are provided. */
export function useEntitlements(): ComputedRef<Entitlements> {
  const provided = inject(ENTITLEMENTS_KEY, null)
  return computed(() => provided?.value ?? OPEN_CORE_ENTITLEMENTS)
}

// ---- Free plain-English questions, counted per browser session ----

export const FREE_QA_STORAGE_KEY = 'atlasmith.freeQaQuestionsUsed'

function readQuestionsUsed(): number {
  try {
    const parsed = Number.parseInt(globalThis.sessionStorage?.getItem(FREE_QA_STORAGE_KEY) ?? '0', 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

function writeQuestionsUsed(value: number): void {
  try {
    globalThis.sessionStorage?.setItem(FREE_QA_STORAGE_KEY, String(value))
  } catch {
    // Private mode or storage switched off: the count still lives for this page.
  }
}

/** Questions answered in this session (shared by every report on the page). */
export const freeQuestionsUsed = ref(readQuestionsUsed())

/** Count one answered question. Returns the new total. */
export function recordFreeQuestion(): number {
  freeQuestionsUsed.value += 1
  writeQuestionsUsed(freeQuestionsUsed.value)
  return freeQuestionsUsed.value
}

export function resetFreeQuestions(): void {
  freeQuestionsUsed.value = 0
  writeQuestionsUsed(0)
}

/** Questions left this session, or null when the plan has no limit. */
export function questionsLeft(entitlements: Entitlements, used: number): number | null {
  if (entitlements.qaQuestionsPerSession === null) return null
  return Math.max(0, entitlements.qaQuestionsPerSession - used)
}

export function canAskMoreQuestions(entitlements: Entitlements, used: number): boolean {
  const left = questionsLeft(entitlements, used)
  return left === null || left > 0
}
