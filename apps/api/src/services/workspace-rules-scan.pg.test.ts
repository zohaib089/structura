import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceQuery } from '../db/types.js'
import { scanRepository } from '@atlasmith/engine'
import { encodeUploadPayload, runWorkspaceScan } from '../workers/scan-worker.js'

/** Workspace atlasmith.yml rules applied to server (upload) scans, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

const WORKSPACE_RULES = 'architecture:\n  defaultPolicy: deny-undeclared\n  modules:\n    - name: api\n      paths: ["src/api/**"]\n      allow: [core]\n    - name: core\n      paths: ["src/core/**"]\n'
// Repo rules put src/other in core, so the api -> other import is allowed.
const REPO_RULES = 'architecture:\n  defaultPolicy: deny-undeclared\n  modules:\n    - name: api\n      paths: ["src/api/**"]\n      allow: [core]\n    - name: core\n      paths: ["src/core/**", "src/other/**"]\n'

function archive(withRepoRules: boolean | string): string {
  const dir = mkdtempSync(join(tmpdir(), 'rules-scan-src-'))
  for (const sub of ['api', 'core', 'other']) mkdirSync(join(dir, 'src', sub), { recursive: true })
  writeFileSync(join(dir, 'src/api/routes.ts'), "import { x } from '../core/x'\nexport const r = x\n")
  writeFileSync(join(dir, 'src/core/x.ts'), 'export const x = 1\n')
  writeFileSync(join(dir, 'src/api/bad.ts'), "import { y } from '../other/y'\nexport const b = y\n")
  writeFileSync(join(dir, 'src/other/y.ts'), 'export const y = 1\n')
  if (withRepoRules) writeFileSync(join(dir, typeof withRepoRules === 'string' ? withRepoRules : 'atlasmith.yml'), REPO_RULES)
  const tar = join(dir, '..', `rules-${Math.random().toString(36).slice(2)}.tar`)
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', tar, dir])
  const payload = encodeUploadPayload(readFileSync(tar + '.zip'))
  rmSync(dir, { recursive: true, force: true })
  rmSync(tar + '.zip', { force: true })
  return payload
}

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `rules_scan_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 4 })
  const query: WorkspaceQuery = async (text, params = []) => {
    const result = await pool.query(text, params as unknown[])
    return { rows: result.rows, rowCount: result.rowCount }
  }
  await applyMigrations(query, async operation => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await operation(async (text, params = []) => client.query(text, params as unknown[]))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w1', 'W', 'u1')`)
  let n = 0
  const h = {
    pool,
    query,
    configPaths: [] as string[],
    scan: async (withRepoRules: boolean | string, projectId: string | null = null) => {
      const id = `scan-${++n}`
      await pool.query(
        `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, upload_payload, status, project_id) VALUES ($1, 'w1', 'u1', 'upload', $2, 'queued', $3)`,
        [id, archive(withRepoRules), projectId]
      )
      await runWorkspaceScan(id, {
        query,
        runScan: (root, options) => {
          if (options?.configPath) h.configPaths.push(options.configPath)
          return scanRepository(root, options)
        }
      })
      const row = (await pool.query('SELECT status, error_message, graph_json FROM workspace_scans WHERE id = $1', [id])).rows[0]
      return row as { status: string; error_message: string | null; graph_json: { architecture?: { summary?: { violations?: number }; findings?: unknown[] } } | null }
    },
    setRules: (yaml: string) => pool.query(
      `INSERT INTO workspace_architecture_rules (workspace_id, rules_yaml) VALUES ('w1', $1)
       ON CONFLICT (workspace_id) DO UPDATE SET rules_yaml = EXCLUDED.rules_yaml`, [yaml]),
    close: async () => {
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
  return h
}

const violations = (row: { graph_json: { architecture?: { summary?: { violations?: number } } } | null }) =>
  row.graph_json?.architecture ? row.graph_json.architecture.summary?.violations ?? 0 : null

suite('server scans apply saved workspace rules unless the repo has its own atlasmith.yml', async () => {
  const h = await harness()
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }
  try {
    const baseline = await h.scan(false)
    assert.equal(baseline.status, 'succeeded', String(baseline.error_message))
    assert.equal(violations(baseline), null, 'no rules anywhere')

    await h.setRules(WORKSPACE_RULES)
    const inherited = await h.scan(false)
    assert.equal(inherited.status, 'succeeded', String(inherited.error_message))
    assert.equal(violations(inherited), 1, 'workspace rules detect drift')

    const repoWins = await h.scan(true)
    assert.equal(repoWins.status, 'succeeded', String(repoWins.error_message))
    assert.equal(violations(repoWins), 0, 'repo rules take precedence')

    await h.pool.query(`DELETE FROM workspace_architecture_rules WHERE workspace_id = 'w1'`)
    const cleared = await h.scan(false)
    assert.equal(cleared.status, 'succeeded')
    assert.equal(violations(cleared), null, 'cleared rules: no drift findings')

    await h.setRules('architecture: [')
    const corrupt = await h.scan(false)
    assert.equal(corrupt.status, 'succeeded', String(corrupt.error_message))
    assert.equal(violations(corrupt), null)
    assert.ok(h.configPaths.length >= 1, 'workspace config path used')
    for (const path of h.configPaths) {
      assert.ok(path.includes('/.cache/atlasmith-workspace-rules-'), path)
      assert.equal(existsSync(path), false, 'temp config cleaned up')
      assert.equal(existsSync(join(path, '..')), false, 'temp dir cleaned up')
    }
    assert.ok(warnings.some(w => w.includes('workspace_rules.invalid') && w.includes('w1') && !w.includes('architecture: [')))
  } finally {
    console.warn = originalWarn
    await h.close()
  }
})

suite('server scan rules precedence: repo config > project override > workspace rules', async () => {
  const h = await harness()
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }
  try {
    await h.pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ('p1', 'w1', 'P1', 'u1')`)
    await h.setRules(WORKSPACE_RULES)
    const projectRules = 'architecture:\n  defaultPolicy: deny-undeclared\n  modules:\n    - name: api\n      paths: ["src/api/**"]\n    - name: core\n      paths: ["src/core/**"]\n'
    const run = async (repo: boolean | string, project: string | null) => {
      const row = await h.scan(repo, project)
      assert.equal(row.status, 'succeeded', String(row.error_message))
      return violations(row)
    }
    assert.equal(await run(false, 'p1'), 1, 'workspace rules')

    await h.pool.query(`INSERT INTO project_architecture_rules (project_id, workspace_id, rules_yaml) VALUES ('p1', 'w1', $1)`, [projectRules])
    assert.equal(await run(false, 'p1'), 2, 'project override beats workspace')
    assert.equal(await run(false, null), 1, 'unlinked scan uses workspace rules')
    assert.equal(await run('atlasmith.yml', 'p1'), 0, 'repo atlasmith.yml beats both')
    assert.equal(await run('.atlasmith.yml', 'p1'), 0, 'repo .atlasmith.yml beats both')

    await h.pool.query(`UPDATE project_architecture_rules SET rules_yaml = 'architecture: [' WHERE project_id = 'p1'`)
    assert.equal(await run(false, 'p1'), null, 'corrupt project rules: scan completes without rules')
    assert.ok(warnings.some(w => w.includes('project_rules.invalid') && !w.includes('architecture: [')))
  } finally {
    console.warn = originalWarn
    await h.close()
  }
})
