import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMigrations,
  type MigrationQuery,
  type MigrationQueryResult,
  type MigrationTransaction
} from './migrations.js'

function createMigrationDatabase() {
  const applied = new Set<string>()
  const statements: string[] = []
  let failNextMigration = false
  let rollbackCount = 0

  const query: MigrationQuery = async (text, params): Promise<MigrationQueryResult> => {
    statements.push(text)

    if (text.startsWith('SELECT version FROM schema_migrations')) {
      const version = String(params?.[0])
      return { rows: applied.has(version) ? [{ version }] : [] }
    }

    if (text.startsWith('INSERT INTO schema_migrations')) {
      applied.add(String(params?.[0]))
    }

    if (failNextMigration && text.includes('CREATE TABLE IF NOT EXISTS workspaces')) {
      failNextMigration = false
      throw new Error('migration failed')
    }

    return { rows: [] }
  }

  const transaction: MigrationTransaction = async operation => {
    const appliedBefore = new Set(applied)
    statements.push('BEGIN')
    try {
      const result = await operation(query)
      statements.push('COMMIT')
      return result
    } catch (error) {
      applied.clear()
      for (const version of appliedBefore) applied.add(version)
      rollbackCount += 1
      statements.push('ROLLBACK')
      throw error
    }
  }

  return {
    query,
    transaction,
    statements,
    applied,
    failNextMigration: () => { failNextMigration = true },
    rollbackCount: () => rollbackCount
  }
}

test('applies the versioned auth, workspace, invitation, and analysis metadata migrations once', async () => {
  const database = createMigrationDatabase()

  const firstRun = await applyMigrations(database.query, database.transaction)
  const secondRun = await applyMigrations(database.query, database.transaction)

  assert.deepEqual(firstRun, [
    '001_auth_baseline',
    '002_workspaces_projects',
    '003_analysis_job_metadata',
    '004_workspace_invitations',
    '005_workspace_scans',
    '006_scan_report_json',
    '007_workspace_scan_upload_running',
    '008_workspace_scan_step_cancel',
    '009_workspace_scan_file_meta',
    '010_project_access',
    '011_audit_events',
    '012_workspace_scan_project_id',
    '013_workspace_scan_receipt',
    '014_workspace_scan_jobs',
    '015_workspace_scan_browser_source',
    '016_workspace_plans_and_usage',
    '017_workspace_billing',
    '018_browser_scan_durability',
    '019_stripe_webhook_events_index',
    '020_scan_share_links',
    '021_workspace_digest_settings',
    '022_workspace_digest_last_sent_at',
    '023_scan_share_link_stats',
    '024_workspace_api_tokens',
    '025_activity_audit_events',
    '026_workspace_architecture_rules',
    '027_workspace_webhooks',
    '028_workspace_webhook_deliveries',
    '029_project_architecture_rules',
    '030_webhook_project_filter',
    '031_api_token_rotated_audit',
    '032_user_identities',
    '033_google_gitlab_auth_events',
    '034_connected_accounts',
    '035_project_member_roles'
  ])
  assert.deepEqual(secondRun, [])
  assert.match(database.statements.join('\n'), /ADD COLUMN IF NOT EXISTS provider_login TEXT/)
  assert.match(database.statements.join('\n'), /ADD COLUMN IF NOT EXISTS provider_email TEXT/)
  assert.match(database.statements.join('\n'), /'auth\.identity_unlinked'/)
  assert.match(database.statements.join('\n'), /'auth\.github_login', 'auth\.google_login', 'auth\.gitlab_login', 'auth\.identity_linked'/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS workspace_members/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS audit_events/)
  assert.match(database.statements.join('\n'), /project\.access_changed/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS projects/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS project_members/)
  assert.match(database.statements.join('\n'), /access_restricted BOOLEAN NOT NULL DEFAULT false/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS analysis_jobs/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS analysis_progress_events/)
  assert.match(database.statements.join('\n'), /CREATE TABLE IF NOT EXISTS workspace_invitations/)
  assert.match(database.statements.join('\n'), /CHECK \(role = 'member'\)/)
  assert.match(database.statements.join('\n'), /UNIQUE \(workspace_id, email\)/)
  assert.match(database.statements.join('\n'), /retention_expires_at <= created_at \+ INTERVAL '90 days'/)
  assert.match(database.statements.join('\n'), /UNIQUE \(project_id, idempotency_key\)/)
  assert.match(database.statements.join('\n'), /ADD COLUMN IF NOT EXISTS receipt_json JSONB/)
  assert.match(
    database.statements.join('\n'),
    /ADD COLUMN IF NOT EXISTS project_id TEXT REFERENCES projects\(id\) ON DELETE SET NULL/
  )
})

test('rolls back and reports migration errors', async () => {
  const database = createMigrationDatabase()
  database.failNextMigration()

  await assert.rejects(applyMigrations(database.query, database.transaction), /migration failed/)
  assert.equal(database.rollbackCount(), 1)
  assert.equal(database.applied.has('002_workspaces_projects'), false)
})
