import 'dotenv/config'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { config } from './config.js'
import {
  sendAuthEmail,
  workspaceInvitationEmail
} from './services/auth-email.js'
import { closeDatabase, query, testDatabaseConnection, withTransaction } from './db/db.js'
import { applyMigrations } from './db/migrations.js'
import {
  registerWorkspaceInvitationRoutes,
  registerWorkspaceRoutes,
  type WorkspaceDatabase
} from './routes/workspace-routes.js'
import { registerShareLinkRoutes } from './routes/share-link-routes.js'
import { registerApiTokenRoutes } from './routes/api-token-routes.js'
import { registerDigestRoutes } from './routes/digest-routes.js'
import { runDueWeeklyDigests, type DigestMailer } from './services/weekly-digest-runner.js'
import { registerWorkspaceScanRoutes } from './routes/scan-routes.js'
import { registerAuthRoutes } from './routes/auth-routes.js'
import { registerGitHubOAuthRoutes } from './routes/github-oauth-routes.js'
import { registerBrowserScanRoutes } from './routes/browser-scan-routes.js'
import { registerPlanRoutes } from './routes/plan-routes.js'
import { registerUsageRoutes } from './routes/usage-routes.js'
import { registerHealthRoutes } from './routes/health-routes.js'
import { registerWorkspaceRulesRoutes } from './routes/workspace-rules-routes.js'
import { registerProjectRulesRoutes } from './routes/project-rules-routes.js'
import { registerWebhookRoutes } from './routes/webhook-routes.js'
import { registerBillingRoutes } from './routes/billing-routes.js'
import { billingConfigFromEnv } from './config/billing.js'
import { createStripeClient } from './services/stripe-client.js'
import { recoverWorkspaceScansOnStartup, stopScanQueuePolling } from './workers/scan-worker.js'
import { AuthRateLimiter, registerAuthRateLimits } from './services/auth-rate-limit.js'
import { logger } from './logger.js'
import { limitsFromEnv } from '@atlasmith/source-ingest'

const app = Fastify({ logger: false })
const scanUploadLimits = limitsFromEnv()
void app.register(multipart, {
  limits: {
    fileSize: scanUploadLimits.maxRepoBytes,
    files: 1
  }
})
const authRateLimiter = new AuthRateLimiter()
registerAuthRateLimits(app, authRateLimiter)
const workspaceDatabase: WorkspaceDatabase = {
  query: async (text, params) => {
    const result = await query(text, params)
    return { rows: result.rows, rowCount: result.rowCount }
  },
  transaction: operation => withTransaction(transactionQuery => operation(async (text, params) => {
    const result = await transactionQuery(text, params)
    return { rows: result.rows }
  }))
}

app.addHook('onReady', async () => {
  await applyMigrations(
    async (text, params) => query(text, params),
    operation => withTransaction(transactionQuery => operation(
      async (text, params) => transactionQuery(text, params)
    ))
  )
  await testDatabaseConnection()
  await recoverWorkspaceScansOnStartup({ query: workspaceDatabase.query })
})

app.get('/', async () => ({
  message: 'Structura API is running!',
  project: 'Structura',
  status: 'ok'
}))

app.get('/health', async () => {
  const result = await query<{ now: Date }>('SELECT NOW() as now')
  return {
    status: 'ok',
    project: 'Structura',
    database: result.rows[0]?.now ?? null,
    time: new Date().toISOString()
  }
})

registerWorkspaceRoutes(app, workspaceDatabase)
registerWorkspaceScanRoutes(app, workspaceDatabase)
registerShareLinkRoutes(app, workspaceDatabase)
registerApiTokenRoutes(app, workspaceDatabase)
// Weekly digest mail is considered configured only when SMTP_HOST is set explicitly.
const digestMailer: DigestMailer = {
  configured: Boolean(process.env.SMTP_HOST?.trim()),
  send: (to, email) => sendAuthEmail(to, email)
}
registerDigestRoutes(app, workspaceDatabase, { mailer: digestMailer })
// Idempotent: runs every 5 minutes; each workspace sends at most once per due hour (6-day guard + row lock).
const digestTimer = setInterval(() => {
  void runDueWeeklyDigests({ db: workspaceDatabase, mailer: digestMailer, logger }).catch(() => logger.warn('Weekly digest run failed'))
}, 5 * 60 * 1000)
digestTimer.unref()
registerBrowserScanRoutes(app, workspaceDatabase, undefined, undefined, undefined, undefined, { durable: true })
const billingConfig = billingConfigFromEnv()
registerPlanRoutes(app, workspaceDatabase, undefined, billingConfig)
registerUsageRoutes(app, workspaceDatabase)
registerHealthRoutes(app, workspaceDatabase)
registerWorkspaceRulesRoutes(app, workspaceDatabase)
registerProjectRulesRoutes(app, workspaceDatabase)
registerWebhookRoutes(app, workspaceDatabase)
registerBillingRoutes(app, workspaceDatabase, {
  config: billingConfig,
  stripe: billingConfig.configured && billingConfig.secretKey ? createStripeClient(billingConfig.secretKey) : null,
  log: message => logger.warn(message)
})
registerWorkspaceInvitationRoutes(app, workspaceDatabase, {
  frontendUrl: config.frontendUrl,
  deliverInvitation: async (email, workspaceName, inviterName, acceptanceUrl) => {
    await sendAuthEmail(email, workspaceInvitationEmail(inviterName, workspaceName, acceptanceUrl))
  },
  onDeliveryFailure: error => logger.error({ error }, 'Workspace invitation email delivery failed')
})

registerAuthRoutes(app, {
  query,
  sendAuthEmail,
  frontendUrl: config.frontendUrl,
  authRateLimiter
})
registerGitHubOAuthRoutes(app, workspaceDatabase)

const start = async () => {
  try {
    await app.listen({ port: config.port, host: config.host })
    logger.info(`Structura backend running at http://${config.host}:${config.port}`)
  } catch (error) {
    logger.error({ error }, 'Server failed to start')
    process.exit(1)
  }
}

const gracefulShutdown = async (signal: string) => {
  logger.info({ signal }, 'Shutting down Structura API')
  await closeDatabase()
  await app.close()
  process.exit(0)
}

process.on('SIGINT', () => void gracefulShutdown('SIGINT'))
process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'))
process.on('unhandledRejection', reason => {
  logger.error({ reason: reason instanceof Error ? reason.message : String(reason) }, 'Unhandled promise rejection')
})

void start()
