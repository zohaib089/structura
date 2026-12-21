import type { WorkspaceDatabase } from '../db/types.js'
import { loadWorkspaceDigest, type Digest } from './weekly-digest.js'

/**
 * Atlasmith weekly digest delivery. A workspace is due when its digest is enabled, the UTC day and hour match
 * `now`, and it was not sent in the last 6 days. Each due workspace is claimed with FOR UPDATE SKIP LOCKED and the
 * same due condition inside one transaction; last_sent_at is set only after every email was accepted by the
 * mailer, so concurrent runs never double-send and failures are retried on the next run.
 */
export interface DigestEmail { subject: string; text: string; html: string }

export interface DigestMailer {
  /** False when no SMTP host is configured: delivery is skipped and nothing is marked as sent. */
  configured: boolean
  send(to: string, email: DigestEmail): Promise<void>
}

/** Structured, secret-free logging: never pass email addresses or SMTP settings. */
export interface DigestLogger {
  info(fields: Record<string, unknown>, message: string): void
  warn(fields: Record<string, unknown>, message: string): void
}

export interface DigestRunSummary {
  evaluated: number
  sentWorkspaces: number
  sentEmails: number
  /** Due workspaces skipped because the mailer is not configured (last_sent_at untouched). */
  skippedUnconfigured: number
  failedWorkspaces: number
}

const silent: DigestLogger = { info: () => {}, warn: () => {} }

export const DUE_CONDITION = `enabled = TRUE AND day_of_week = $2 AND hour_utc = $3
  AND (last_sent_at IS NULL OR last_sent_at <= $1::timestamptz - INTERVAL '6 days')`

/** Pure twin of DUE_CONDITION (used in tests and docs): UTC day/hour match and nothing sent in the last 6 days. */
export function isDigestDue(
  settings: { enabled: boolean; dayOfWeek: number; hourUtc: number; lastSentAt: Date | null },
  now: Date
): boolean {
  return settings.enabled && settings.dayOfWeek === now.getUTCDay() && settings.hourUtc === now.getUTCHours() &&
    (settings.lastSentAt === null || settings.lastSentAt.getTime() <= now.getTime() - SIX_DAYS_MS)
}

const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000

export function digestEmail(digest: Digest, workspaceName: string, test = false): DigestEmail {
  return {
    subject: `${test ? '[Test] ' : ''}Atlasmith weekly health digest: ${workspaceName}`,
    text: digest.text,
    html: digest.html
  }
}

/** Owners and admins with a verified, non-empty email, de-duplicated and sorted. */
export async function digestRecipients(db: WorkspaceDatabase, workspaceId: string): Promise<string[]> {
  const result = await db.query(
    `SELECT DISTINCT u.email FROM workspace_members wm JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1 AND wm.role IN ('owner', 'admin') AND u.verified = TRUE AND length(trim(u.email)) > 0
     ORDER BY u.email`,
    [workspaceId]
  )
  return result.rows.map(row => String(row.email))
}

export async function runDueWeeklyDigests(options: {
  db: WorkspaceDatabase
  mailer: DigestMailer
  now?: Date
  logger?: DigestLogger
}): Promise<DigestRunSummary> {
  const { db, mailer } = options
  const now = options.now ?? new Date()
  const logger = options.logger ?? silent
  const params = [now.toISOString(), now.getUTCDay(), now.getUTCHours()]
  const summary: DigestRunSummary = { evaluated: 0, sentWorkspaces: 0, sentEmails: 0, skippedUnconfigured: 0, failedWorkspaces: 0 }

  const due = await db.query(
    `SELECT workspace_id FROM workspace_digest_settings WHERE ${DUE_CONDITION} ORDER BY workspace_id`,
    params
  )
  summary.evaluated = due.rows.length
  if (!mailer.configured) {
    summary.skippedUnconfigured = due.rows.length
    if (due.rows.length > 0) logger.warn({ due: due.rows.length }, 'Weekly digest mailer is not configured; skipping delivery.')
    return summary
  }

  for (const { workspace_id: workspaceId } of due.rows) {
    try {
      const sent = await db.transaction(async query => {
        const claim = await query(
          `SELECT s.workspace_id, w.name FROM workspace_digest_settings s JOIN workspaces w ON w.id = s.workspace_id
           WHERE s.workspace_id = $4 AND ${DUE_CONDITION.replace(/\b(enabled|day_of_week|hour_utc|last_sent_at)\b/g, 's.$1')}
           FOR UPDATE OF s SKIP LOCKED`,
          [...params, workspaceId]
        )
        const row = claim.rows[0]
        if (!row) return null
        const workspaceName = String(row.name ?? '')
        const digest = await loadWorkspaceDigest(query, String(workspaceId), workspaceName, { role: 'owner', userId: null }, now)
        const recipients = await digestRecipients({ query, transaction: db.transaction }, String(workspaceId))
        const email = digestEmail(digest, workspaceName)
        for (const to of recipients) await mailer.send(to, email)
        await query('UPDATE workspace_digest_settings SET last_sent_at = $1 WHERE workspace_id = $2', [now.toISOString(), workspaceId])
        return recipients.length
      })
      if (sent === null) continue
      summary.sentWorkspaces += 1
      summary.sentEmails += sent
      logger.info({ workspaceId, recipients: sent }, 'Weekly digest delivered.')
    } catch {
      summary.failedWorkspaces += 1
      logger.warn({ workspaceId }, 'Weekly digest delivery failed; it will be retried on the next run.')
    }
  }
  return summary
}
