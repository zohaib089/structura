import type { FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { isPlanId, monthlyServerScanLimit, PLAN_CONFIG, utcMonth } from '../config/plans.js'
import { savedBrowserScans, serverScansUsed, workspacePlan, workspaceSeats } from '../services/entitlements.js'
import type { WorkspaceDatabase } from '../db/types.js'
import { billingConfigFromEnv, type BillingConfig } from '../config/billing.js'

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase): Promise<string | null> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!token) return null
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [createHash('sha256').update(token).digest('hex')]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

/** `GET /api/workspaces/:workspaceId/plan`: the workspace plan, its limits, this month's usage and feature flags. */
export function registerPlanRoutes(app: FastifyInstance, database: WorkspaceDatabase, now: () => Date = () => new Date(),
  billing: Pick<BillingConfig, 'configured'> = billingConfigFromEnv(),
  devPlanOverride: boolean = devPlanOverrideEnabled()
): void {
  if (devPlanOverride) registerDevPlanOverride(app, database)

  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/plan',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return reply.code(401).send({ success: false, message: 'Authentication required.' })
      const workspaceId = request.params.workspaceId
      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [workspaceId, userId]
      )
      if (typeof membership.rows[0]?.role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      const plan = await workspacePlan(database.query, workspaceId)
      const config = PLAN_CONFIG[plan]
      const billingRow = (await database.query(
        `SELECT billing_status, billing_interval, seat_limit, current_period_end, stripe_customer_id
         FROM workspaces WHERE id = $1`,
        [workspaceId]
      )).rows[0] ?? {}
      const periodEnd = billingRow.current_period_end
      const seats = await workspaceSeats(database.query, workspaceId)
      const month = utcMonth(now())
      return {
        success: true,
        plan,
        limits: {
          serverScans: config.serverScans,
          monthlyServerScans: monthlyServerScanLimit(plan, seats),
          monthlyServerScansPerSeat: config.perSeat ? config.monthlyServerScans : null,
          savedBrowserScans: config.savedBrowserScans
        },
        serverScansThisMonth: await serverScansUsed(database.query, workspaceId, month),
        savedBrowserScans: await savedBrowserScans(database.query, workspaceId),
        usage: {
          month,
          serverScans: await serverScansUsed(database.query, workspaceId, month),
          savedBrowserScans: await savedBrowserScans(database.query, workspaceId),
          seats
        },
        features: { ...config.features },
        billing: {
          configured: billing.configured,
          status: typeof billingRow.billing_status === 'string' ? billingRow.billing_status : null,
          interval: typeof billingRow.billing_interval === 'string' ? billingRow.billing_interval : null,
          seatLimit: billingRow.seat_limit == null ? null : Number(billingRow.seat_limit),
          currentPeriodEnd: periodEnd instanceof Date ? periodEnd.toISOString() : typeof periodEnd === 'string' ? periodEnd : null,
          hasCustomer: typeof billingRow.stripe_customer_id === 'string' && billingRow.stripe_customer_id !== ''
        }
      }
    }
  )
}

/** Dev-only plan override: on only with ALLOW_DEV_PLAN_OVERRIDE=1 outside production. */
export function devPlanOverrideEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALLOW_DEV_PLAN_OVERRIDE === '1' && env.NODE_ENV !== 'production'
}

/** `PUT /api/workspaces/:workspaceId/plan` (owner only). Not registered unless enabled, so it answers 404 otherwise. */
function registerDevPlanOverride(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.put<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/plan',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return reply.code(401).send({ success: false, message: 'Authentication required.' })
      const workspaceId = request.params.workspaceId
      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      if (role !== 'owner') return reply.code(403).send({ success: false, message: 'Workspace owner access is required.' })

      const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
        ? request.body as Record<string, unknown>
        : {}
      const unknownKeys = Object.keys(body).filter(key => key !== 'plan' && key !== 'seat_limit')
      if (unknownKeys.length > 0) return reply.code(400).send({ success: false, message: 'Only plan and seat_limit can be set.' })
      if (!isPlanId(body.plan)) return reply.code(400).send({ success: false, message: 'plan must be free, pro or team.' })
      const hasSeatLimit = Object.prototype.hasOwnProperty.call(body, 'seat_limit')
      const seatLimit = body.seat_limit
      if (hasSeatLimit && seatLimit !== null && !(typeof seatLimit === 'number' && Number.isInteger(seatLimit) && seatLimit >= 1)) {
        return reply.code(400).send({ success: false, message: 'seat_limit must be an integer of at least 1, or null.' })
      }
      const result = await database.query(
        hasSeatLimit
          ? `UPDATE workspaces SET plan = $2, seat_limit = $3, updated_at = NOW() WHERE id = $1
             RETURNING id, plan, billing_status, seat_limit`
          : `UPDATE workspaces SET plan = $2, updated_at = NOW() WHERE id = $1
             RETURNING id, plan, billing_status, seat_limit`,
        hasSeatLimit ? [workspaceId, body.plan, seatLimit] : [workspaceId, body.plan]
      )
      const workspace = result.rows[0]
      if (!workspace) return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      return { success: true, workspace }
    }
  )
}
