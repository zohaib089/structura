export interface MigrationQueryResult {
  rows: Array<Record<string, unknown>>
}

export type MigrationQuery = (
  text: string,
  params?: unknown[]
) => Promise<MigrationQueryResult>

export type MigrationTransaction = <T>(
  operation: (query: MigrationQuery) => Promise<T>
) => Promise<T>

interface Migration {
  version: string
  sql: string
}

const migrations: Migration[] = [
  {
    version: '001_auth_baseline',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        company TEXT NOT NULL,
        account_type TEXT NOT NULL DEFAULT 'individual',
        password TEXT NOT NULL,
        verified BOOLEAN NOT NULL DEFAULT false,
        verification_code TEXT,
        otp_code TEXT,
        reset_token TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_expires_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires_at TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `
  },
  {
    version: '002_workspaces_projects',
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_members (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS workspace_members_user_id_idx
        ON workspace_members (user_id, workspace_id);
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
        description TEXT NOT NULL DEFAULT '',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS projects_workspace_updated_idx
        ON projects (workspace_id, updated_at DESC, id);
    `
  },
  {
    version: '003_analysis_job_metadata',
    sql: `
      CREATE TABLE IF NOT EXISTS analysis_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 200),
        state TEXT NOT NULL CHECK (
          state IN ('queued', 'validating', 'inventorying', 'analyzing', 'finalizing', 'succeeded', 'failed', 'cancelled')
        ),
        progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
        attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
        max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
        analyzer_versions JSONB NOT NULL CHECK (jsonb_typeof(analyzer_versions) = 'array'),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        retention_expires_at TIMESTAMPTZ NOT NULL,
        UNIQUE (project_id, idempotency_key),
        CHECK (attempt <= max_attempts),
        CHECK (retention_expires_at <= created_at + INTERVAL '90 days')
      );
      CREATE INDEX IF NOT EXISTS analysis_jobs_project_created_idx
        ON analysis_jobs (project_id, created_at DESC, id);
      CREATE INDEX IF NOT EXISTS analysis_jobs_retention_idx
        ON analysis_jobs (retention_expires_at, id);
      CREATE INDEX IF NOT EXISTS analysis_jobs_queued_idx
        ON analysis_jobs (created_at, id) WHERE state = 'queued';
      CREATE TABLE IF NOT EXISTS analysis_progress_events (
        analysis_id TEXT NOT NULL REFERENCES analysis_jobs(id) ON DELETE CASCADE,
        sequence INTEGER NOT NULL CHECK (sequence > 0),
        state TEXT NOT NULL CHECK (
          state IN ('queued', 'validating', 'inventorying', 'analyzing', 'finalizing', 'succeeded', 'failed', 'cancelled')
        ),
        progress_percent INTEGER NOT NULL CHECK (progress_percent BETWEEN 0 AND 100),
        code TEXT NOT NULL CHECK (
          code IN (
            'snapshot_validation_started',
            'snapshot_validation_completed',
            'inventory_started',
            'inventory_completed',
            'analysis_started',
            'analysis_completed',
            'finalization_started',
            'analysis_succeeded',
            'analysis_failed',
            'analysis_cancelled'
          )
        ),
        occurred_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (analysis_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS analysis_progress_events_occurred_idx
        ON analysis_progress_events (analysis_id, occurred_at, sequence);
    `
  },
  {
    version: '004_workspace_invitations',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_invitations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        email TEXT NOT NULL CHECK (email = lower(trim(email))),
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role = 'member'),
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        accepted_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        UNIQUE (workspace_id, email),
        CHECK (expires_at <= created_at + INTERVAL '7 days')
      );
      CREATE INDEX IF NOT EXISTS workspace_invitations_pending_idx
        ON workspace_invitations (workspace_id, expires_at, id)
        WHERE accepted_at IS NULL AND revoked_at IS NULL;
    `
  },
  {
    version: '005_workspace_scans',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_scans (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        source TEXT NOT NULL CHECK (source IN ('git', 'upload')),
        source_url TEXT,
        source_branch TEXT,
        upload_payload TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        error_message TEXT,
        graph_json JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ,
        CHECK (
          (source = 'git' AND source_url IS NOT NULL AND upload_payload IS NULL)
          OR (source = 'upload' AND source_url IS NULL AND upload_payload IS NOT NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS workspace_scans_workspace_created_idx
        ON workspace_scans (workspace_id, created_at DESC, id);
    `
  },
  {
    version: '006_scan_report_json',
    sql: `
      ALTER TABLE workspace_scans
        ADD COLUMN IF NOT EXISTS report_json JSONB;
    `
  },
  {
    version: '007_workspace_scan_upload_running',
    sql: `
      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_check CHECK (
        (source = 'git' AND source_url IS NOT NULL AND upload_payload IS NULL)
        OR (
          source = 'upload'
          AND source_url IS NULL
          AND (
            upload_payload IS NOT NULL
            OR status IN ('running', 'succeeded', 'failed')
          )
        )
      );
    `
  },
  {
    version: '008_workspace_scan_step_cancel',
    sql: `
      ALTER TABLE workspace_scans
        ADD COLUMN IF NOT EXISTS step TEXT;

      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_step_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_step_check CHECK (
        step IS NULL OR step IN ('fetching', 'scanning', 'analysing', 'saving')
      );

      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_status_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_status_check CHECK (
        status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')
      );

      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_check CHECK (
        (source = 'git' AND source_url IS NOT NULL AND upload_payload IS NULL)
        OR (
          source = 'upload'
          AND source_url IS NULL
          AND (
            upload_payload IS NOT NULL
            OR status IN ('running', 'succeeded', 'failed', 'cancelled')
          )
        )
      );
    `
  },
  {
    version: '009_workspace_scan_file_meta',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_scan_file_meta (
        scan_id TEXT NOT NULL REFERENCES workspace_scans(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        summary TEXT,
        PRIMARY KEY (scan_id, path)
      );
      CREATE INDEX IF NOT EXISTS workspace_scan_file_meta_scan_idx
        ON workspace_scan_file_meta (scan_id);
    `
  },
  {
    version: '010_project_access',
    sql: `
      ALTER TABLE projects
        ADD COLUMN IF NOT EXISTS access_restricted BOOLEAN NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS project_members (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (project_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS project_members_user_id_idx
        ON project_members (user_id, project_id);
    `
  },
  {
    version: '011_audit_events',
    sql: `
      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL CHECK (action IN (
          'member.invited',
          'invite.revoked',
          'invite.accepted',
          'member.role_changed',
          'member.removed',
          'ownership.transferred',
          'project.access_changed'
        )),
        target_type TEXT NOT NULL CHECK (target_type IN ('invitation', 'member', 'project')),
        target_id TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS audit_events_workspace_created_idx
        ON audit_events (workspace_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS audit_events_workspace_action_idx
        ON audit_events (workspace_id, action, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS audit_events_workspace_project_idx
        ON audit_events (workspace_id, target_id, created_at DESC, id DESC)
        WHERE target_type = 'project';
    `
  },
  {
    version: '012_workspace_scan_project_id',
    sql: `
      ALTER TABLE workspace_scans
        ADD COLUMN IF NOT EXISTS project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS workspace_scans_project_id_idx
        ON workspace_scans (project_id);
    `
  },
  {
    version: '013_workspace_scan_receipt',
    sql: `
      ALTER TABLE workspace_scans
        ADD COLUMN IF NOT EXISTS receipt_json JSONB;
    `
  },
  {
    version: '014_workspace_scan_jobs',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_scan_jobs (
        scan_id TEXT PRIMARY KEY REFERENCES workspace_scans(id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'claimed', 'done')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
        lease_owner TEXT,
        lease_expires_at TIMESTAMPTZ,
        available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS workspace_scan_jobs_runnable_idx
        ON workspace_scan_jobs (state, available_at, lease_expires_at);
      -- Scans queued before this migration keep running after the upgrade.
      INSERT INTO workspace_scan_jobs (scan_id)
      SELECT id FROM workspace_scans WHERE status = 'queued'
      ON CONFLICT (scan_id) DO NOTHING;
      -- Scans left running by the previous process are re-claimed once their (already expired) lease is seen.
      INSERT INTO workspace_scan_jobs (scan_id, state, lease_expires_at)
      SELECT id, 'claimed', NOW() FROM workspace_scans WHERE status = 'running'
      ON CONFLICT (scan_id) DO NOTHING;
    `
  },
  {
    version: '015_workspace_scan_browser_source',
    sql: `
      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_source_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_source_check CHECK (source IN ('git', 'upload', 'browser'));
      ALTER TABLE workspace_scans DROP CONSTRAINT IF EXISTS workspace_scans_check;
      ALTER TABLE workspace_scans ADD CONSTRAINT workspace_scans_check CHECK (
        (source = 'git' AND source_url IS NOT NULL AND upload_payload IS NULL)
        OR (
          source = 'upload'
          AND source_url IS NULL
          AND (
            upload_payload IS NOT NULL
            OR status IN ('running', 'succeeded', 'failed', 'cancelled')
          )
        )
        OR (source = 'browser' AND source_url IS NULL AND upload_payload IS NULL)
      );
    `
  },
  {
    version: '016_workspace_plans_and_usage',
    sql: `
      ALTER TABLE workspaces
        ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free';
      ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_plan_check;
      ALTER TABLE workspaces ADD CONSTRAINT workspaces_plan_check CHECK (plan IN ('free', 'pro', 'team'));
      CREATE TABLE IF NOT EXISTS workspace_server_scan_usage (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
        server_scans INTEGER NOT NULL DEFAULT 0 CHECK (server_scans >= 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (workspace_id, month)
      );
    `
  },
  {
    version: '017_workspace_billing',
    sql: `
      ALTER TABLE workspaces
        ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT,
        ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
        ADD COLUMN IF NOT EXISTS stripe_price_id TEXT,
        ADD COLUMN IF NOT EXISTS billing_status TEXT,
        ADD COLUMN IF NOT EXISTS billing_interval TEXT,
        ADD COLUMN IF NOT EXISTS seat_limit INTEGER,
        ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ;
      ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_billing_interval_check;
      ALTER TABLE workspaces ADD CONSTRAINT workspaces_billing_interval_check
        CHECK (billing_interval IS NULL OR billing_interval IN ('month', 'year'));
      ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_seat_limit_check;
      ALTER TABLE workspaces ADD CONSTRAINT workspaces_seat_limit_check
        CHECK (seat_limit IS NULL OR seat_limit >= 1);
      CREATE UNIQUE INDEX IF NOT EXISTS workspaces_stripe_customer_id_key
        ON workspaces (stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS workspaces_stripe_subscription_id_key
        ON workspaces (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS stripe_webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `
  },
  {
    version: '018_browser_scan_durability',
    sql: `
      CREATE INDEX IF NOT EXISTS workspace_scans_browser_workspace_created_idx
        ON workspace_scans (workspace_id, created_at DESC)
        WHERE source = 'browser';
      CREATE TABLE IF NOT EXISTS browser_scan_idempotency_keys (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL,
        scan_id TEXT NOT NULL REFERENCES workspace_scans(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (workspace_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS browser_scan_idempotency_keys_created_idx
        ON browser_scan_idempotency_keys (created_at);
    `
  },
  {
    version: '019_stripe_webhook_events_index',
    sql: `
      CREATE INDEX IF NOT EXISTS stripe_webhook_events_processed_at_idx
        ON stripe_webhook_events (processed_at);
    `
  },
  {
    // IDs are TEXT holding app-generated UUIDs, matching workspaces/workspace_scans/users.
    version: '020_scan_share_links',
    sql: `
      CREATE TABLE IF NOT EXISTS scan_share_links (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        scan_id TEXT NOT NULL REFERENCES workspace_scans(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT CHECK (label IS NULL OR length(label) BETWEEN 1 AND 120),
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        expires_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS scan_share_links_workspace_scan_created_idx
        ON scan_share_links (workspace_id, scan_id, created_at DESC);
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
        CHECK (target_type IN ('invitation', 'member', 'project', 'share_link'));
    `
  },
  {
    version: '021_workspace_digest_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_digest_settings (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        day_of_week SMALLINT NOT NULL DEFAULT 1 CHECK (day_of_week BETWEEN 0 AND 6),
        hour_utc SMALLINT NOT NULL DEFAULT 9 CHECK (hour_utc BETWEEN 0 AND 23),
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
        CHECK (target_type IN ('invitation', 'member', 'project', 'share_link', 'digest_settings'));
    `
  },
  {
    version: '022_workspace_digest_last_sent_at',
    sql: `
      ALTER TABLE workspace_digest_settings ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;
      CREATE INDEX IF NOT EXISTS workspace_digest_settings_due_idx
        ON workspace_digest_settings (day_of_week, hour_utc) WHERE enabled = TRUE;
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent'
      ));
    `
  },
  {
    version: '023_scan_share_link_stats',
    sql: `
      ALTER TABLE scan_share_links ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE scan_share_links ADD COLUMN IF NOT EXISTS last_accessed_at TIMESTAMPTZ;
    `
  },
  {
    version: '024_workspace_api_tokens',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_api_tokens (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        label TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scopes TEXT[] NOT NULL DEFAULT ARRAY['scans:read'],
        expires_at TIMESTAMPTZ,
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS workspace_api_tokens_workspace_created_idx
        ON workspace_api_tokens (workspace_id, created_at DESC);
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
        CHECK (target_type IN ('invitation', 'member', 'project', 'share_link', 'digest_settings', 'api_token'));
    `
  },
  {
    version: '025_activity_audit_events',
    sql: `
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check CHECK (target_type IN (
        'invitation', 'member', 'project', 'share_link', 'digest_settings', 'api_token', 'scan'
      ));
    `
  },
  {
    version: '026_workspace_architecture_rules',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_architecture_rules (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        rules_yaml TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted',
        'rules.updated', 'rules.cleared'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check CHECK (target_type IN (
        'invitation', 'member', 'project', 'share_link', 'digest_settings', 'api_token', 'scan', 'rules'
      ));
    `
  },
  {
    version: '027_workspace_webhooks',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_webhooks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        events TEXT[] NOT NULL,
        secret_hash TEXT NOT NULL,
        secret_prefix TEXT NOT NULL,
        secret_ciphertext TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        last_triggered_at TIMESTAMPTZ,
        last_status_code INTEGER,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS workspace_webhooks_workspace_created_idx
        ON workspace_webhooks (workspace_id, created_at DESC);
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted',
        'rules.updated', 'rules.cleared', 'webhook.created', 'webhook.updated', 'webhook.deleted'
      ));
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check CHECK (target_type IN (
        'invitation', 'member', 'project', 'share_link', 'digest_settings', 'api_token', 'scan', 'rules', 'webhook'
      ));
    `
  },
  {
    version: '028_workspace_webhook_deliveries',
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_webhook_deliveries (
        id TEXT PRIMARY KEY,
        webhook_id TEXT NOT NULL REFERENCES workspace_webhooks(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        event TEXT NOT NULL,
        payload_json JSONB NOT NULL,
        status_code INTEGER,
        delivered BOOLEAN NOT NULL,
        duration_ms INTEGER NOT NULL,
        error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS workspace_webhook_deliveries_webhook_created_idx
        ON workspace_webhook_deliveries (webhook_id, created_at DESC);
    `
  },
  {
    version: '029_project_architecture_rules',
    sql: `
      CREATE TABLE IF NOT EXISTS project_architecture_rules (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        rules_yaml TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted',
        'rules.updated', 'rules.cleared', 'webhook.created', 'webhook.updated', 'webhook.deleted',
        'project.rules.updated', 'project.rules.cleared'
      ));
    `
  },
  {
    version: '030_webhook_project_filter',
    sql: `
      ALTER TABLE workspace_webhooks ADD COLUMN IF NOT EXISTS project_ids TEXT[];
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted',
        'rules.updated', 'rules.cleared', 'webhook.created', 'webhook.updated', 'webhook.deleted',
        'project.rules.updated', 'project.rules.cleared', 'webhook.secret_rotated'
      ));
    `
  },
  {
    version: '031_api_token_rotated_audit',
    sql: `
      ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_action_check;
      ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
        'member.invited', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed',
        'ownership.transferred', 'project.access_changed', 'share_link.created', 'share_link.revoked',
        'digest_settings.updated', 'digest.test_sent', 'api_token.created', 'api_token.revoked',
        'project.created', 'project.deleted', 'scan.created', 'scan.deleted',
        'rules.updated', 'rules.cleared', 'webhook.created', 'webhook.updated', 'webhook.deleted',
        'project.rules.updated', 'project.rules.cleared', 'webhook.secret_rotated', 'api_token.rotated'
      ));
    `
  },
  {
    version: '032_user_identities',
    sql: `
      CREATE TABLE IF NOT EXISTS user_identities (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_user_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (provider, provider_user_id)
      );
      CREATE INDEX IF NOT EXISTS user_identities_user_id_idx ON user_identities (user_id);

      -- Sign-in events are user-level: audit_events requires a workspace, which a new user may not have.
      CREATE TABLE IF NOT EXISTS user_auth_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK (action IN ('auth.github_login', 'auth.identity_linked')),
        provider TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS user_auth_events_user_created_idx
        ON user_auth_events (user_id, created_at DESC, id DESC);
    `
  },
  {
    version: '033_google_gitlab_auth_events',
    sql: `
      ALTER TABLE user_auth_events DROP CONSTRAINT IF EXISTS user_auth_events_action_check;
      ALTER TABLE user_auth_events ADD CONSTRAINT user_auth_events_action_check
        CHECK (action IN ('auth.github_login', 'auth.google_login', 'auth.gitlab_login', 'auth.identity_linked'));
    `
  },
  {
    version: '034_connected_accounts',
    sql: `
      ALTER TABLE user_identities ADD COLUMN IF NOT EXISTS provider_login TEXT;
      ALTER TABLE user_identities ADD COLUMN IF NOT EXISTS provider_email TEXT;
      ALTER TABLE user_auth_events DROP CONSTRAINT IF EXISTS user_auth_events_action_check;
      ALTER TABLE user_auth_events ADD CONSTRAINT user_auth_events_action_check
        CHECK (action IN ('auth.github_login', 'auth.google_login', 'auth.gitlab_login', 'auth.identity_linked', 'auth.identity_unlinked'));
    `
  },
  {
    version: '035_project_member_roles',
    sql: `
      ALTER TABLE project_members
        ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'editor'
        CHECK (role IN ('viewer', 'editor'));
    `
  }
]

export async function applyMigrations(
  query: MigrationQuery,
  transaction: MigrationTransaction
): Promise<string[]> {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  return transaction(async execute => {
    await execute('SELECT pg_advisory_xact_lock($1)', [721946203])
    const appliedNow: string[] = []

    for (const migration of migrations) {
      const applied = await execute(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [migration.version]
      )

      if (applied.rows.length === 0) {
        await execute(migration.sql)
        await execute('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version])
        appliedNow.push(migration.version)
      }
    }

    return appliedNow
  })
}
