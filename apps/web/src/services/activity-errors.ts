import { WorkspaceApiError } from './workspaces'

export type ActivityErrorKind = 'forbidden' | 'plan' | 'generic'

const PLAN_CODES = new Set(['PLAN_REQUIRED', 'PLAN_UPGRADE_REQUIRED', 'PLAN_LIMIT_REACHED'])

/**
 * Role 403 (FORBIDDEN) vs plan 403 (PLAN_REQUIRED / PLAN_UPGRADE_REQUIRED) vs everything else.
 * A 403 without a known code, 5xx and network failures are generic: an owner must never be told
 * "Only owners and admins can see workspace activity." because of an unrelated failure.
 */
export function classifyActivityError(cause: unknown, role?: string): ActivityErrorKind {
  if (!(cause instanceof WorkspaceApiError)) return 'generic'
  const code = cause.code?.toUpperCase() ?? ''
  if (PLAN_CODES.has(code)) return 'plan'
  if (cause.status !== 403) return 'generic'
  if (code === 'FORBIDDEN') return 'forbidden'
  // Legacy role 403s carry no code; an owner can never lack the role, so treat theirs as generic.
  if (!code && role !== 'owner') return 'forbidden'
  return 'generic'
}
