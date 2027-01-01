import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { scanRepository, type HistoryInsights } from '@atlasmith/engine'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { analyseGitInsight, DEFAULT_SCAN_ANALYSIS_LIMITS } from '@atlasmith/scan-analysis'
import { createGraphMcpServer } from './mcp/server.js'
import { commitAll, gitIn, initRepo } from '../test-support/git-history.js'
import { run } from './run.js'

const BOB = { name: 'Bob', email: 'bob@example.com' }
const CARA = { name: 'Cara', email: 'cara@example.com' }

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

async function cli(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  const code = await run(args, { cwd, stdout: text => { out += text }, stderr: text => { err += text } })
  return { code, out, err }
}

async function historyJson(dir: string, extra: string[] = []): Promise<HistoryInsights> {
  const result = await cli(['history', dir, '--json', ...extra], dir)
  assert.equal(result.code, 0, result.err)
  return JSON.parse(result.out) as HistoryInsights
}

/** Repo with churn, co-change, ownership and fix patterns. */
function buildRepo(): string {
  const root = tempDir('history-repo-')
  initRepo(root)
  const commits = []
  // a.ts and b.ts change together 4 times (no import between them); a.ts imports c.ts and they change together 3 times.
  for (let i = 0; i < 4; i += 1) {
    commits.push({ message: i === 0 ? 'add core' : 'update core ' + i, files: { 'src/a.ts': "import './c'\nexport const a = " + i + '\n', 'src/b.ts': 'export const b = ' + i + '\n' } })
  }
  for (let i = 0; i < 3; i += 1) {
    commits.push({ message: 'fix: bug in a and c ' + i, files: { 'src/a.ts': "import './c'\nexport const a = 1" + i + '\n', 'src/c.ts': 'export const c = ' + i + '\n' } })
  }
  // d.ts: Bob only, 3 commits. e.ts shared by three authors.
  for (let i = 0; i < 3; i += 1) commits.push({ message: 'bob work ' + i, author: BOB, files: { 'src/d.ts': 'export const d = ' + i + '\n' } })
  commits.push({ message: 'cara e', author: CARA, files: { 'src/e.ts': 'export const e = 1\n' } })
  commits.push({ message: 'bob e', author: BOB, files: { 'src/e.ts': 'export const e = 2\n' } })
  commits.push({ message: 'alice e', files: { 'src/e.ts': 'export const e = 3\n' } })
  // secret-shaped and library paths must never appear
  commits.push({ message: 'secrets and libs', files: { '.env': 'X=1\n', 'config/server.pem': 'x\n', 'node_modules/pkg/index.js': 'module.exports = 1\n', 'lib/python3.11/site-packages/dep.py': 'x = 1\n' } })
  commitAll(root, commits)
  return root
}

test('history: churn, co-change without import, bus factor, fix hotspots, risky files on a real repo', async () => {
  const root = buildRepo()
  try {
    await scanRepository(root)
    const result = await historyJson(root, ['--limit', '50'])
    assert.equal(result.available, true)
    assert.equal(result.graphLoaded, true, JSON.stringify(result.warnings))

    const churn = new Map(result.churn.map(row => [row.path, row]))
    assert.equal(churn.get('src/a.ts')?.commits, 7)
    assert.equal(churn.get('src/b.ts')?.commits, 4)
    assert.equal(churn.get('src/d.ts')?.commits, 3)
    assert.ok((churn.get('src/a.ts')?.added ?? 0) > 0)
    assert.ok(churn.get('src/a.ts')?.lastTouched)

    const pair = (x: string, y: string) => result.coChange.find(row => row.a === x && row.b === y)
    const ab = pair('src/a.ts', 'src/b.ts')
    assert.ok(ab, JSON.stringify(result.coChange))
    assert.equal(ab.support, 4)
    assert.equal(ab.noImportEdge, true)
    const ac = pair('src/a.ts', 'src/c.ts')
    assert.ok(ac)
    assert.equal(ac.support, 3)
    assert.equal(ac.noImportEdge, false)

    const bus = new Map(result.busFactor.map(row => [row.path, row]))
    assert.equal(bus.get('src/d.ts')?.topAuthor.name, 'Bob')
    assert.equal('email' in (bus.get('src/d.ts')?.topAuthor ?? {}), false)
    assert.equal(bus.get('src/d.ts')?.topAuthor.share, 1)
    assert.equal(bus.has('src/e.ts'), false)
    assert.ok((result.projectBusFactor ?? 0) >= 1)

    const fixes = new Map(result.fixHotspots.map(row => [row.path, row]))
    assert.equal(fixes.get('src/c.ts')?.fixCommits, 3)
    assert.equal(fixes.get('src/a.ts')?.fixCommits, 3)
    assert.equal(fixes.has('src/d.ts'), false)

    assert.equal(result.riskyFiles[0]?.path, 'src/a.ts')
    for (const row of result.riskyFiles) assert.ok(row.risk >= 0 && row.risk <= 100)

    const all = JSON.stringify(result)
    for (const secret of ['.env', 'server.pem', 'node_modules', 'site-packages']) assert.equal(all.includes(secret), false, secret)
    assert.ok(result.excludedPaths >= 4)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('history: JSON output validates against history-insights.v1 schema; text output is multi-line', async () => {
  const root = buildRepo()
  try {
    const result = await historyJson(root, ['--since', '2026-01-01'])
    const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../schema/history-insights.v1.schema.json'), 'utf8'))
    const validate = new Ajv2020({ strict: false }).compile(schema)
    assert.equal(validate(result), true, JSON.stringify(validate.errors))
    const text = await cli(['history', root], root)
    assert.equal(text.code, 0)
    assert.ok(text.out.includes('\n'))
    assert.equal(text.out.includes('\\u{a}'), false)
    assert.ok(text.out.includes('Risky files'))
    assert.ok(text.out.includes('Warning [graph-unavailable]'))
    const outPath = join(root, 'out', 'history.json')
    const written = await cli(['history', root, '--since', '2026-01-01', '--format', 'json', '--out', outPath], root)
    assert.equal(written.code, 0)
    assert.deepEqual(JSON.parse(readFileSync(outPath, 'utf8')), result)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('history: deterministic output, time window and commit cap', async () => {
  const root = buildRepo()
  try {
    const first = await historyJson(root, ['--since', '2026-01-01'])
    const second = await historyJson(root, ['--since', '2026-01-01'])
    assert.deepEqual(first, second)
    const capped = await historyJson(root, ['--max-commits', '2', '--limit', '50'])
    assert.equal(capped.commitsAnalysed, 2)
    assert.equal(capped.truncated, true)
    const old = tempDir('history-old-')
    try {
      initRepo(old)
      commitAll(old, [
        { message: 'ancient', date: '2001-01-01T00:00:00Z', files: { 'old.ts': 'export const o = 1\n' } },
        { message: 'recent', files: { 'new.ts': 'export const n = 1\n' } }
      ])
      const windowed = await historyJson(old, ['--limit', '50'])
      assert.deepEqual(windowed.churn.map(row => row.path), ['new.ts'])
      const wide = await historyJson(old, ['--since', '2000-01-01', '--limit', '50'])
      assert.deepEqual(wide.churn.map(row => row.path).sort(), ['new.ts', 'old.ts'])
      const days = await historyJson(old, ['--since', '9500', '--limit', '50'])
      assert.equal(days.churn.length, 2)
    } finally {
      rmSync(old, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('history: renames are attributed to the new path', async () => {
  const root = tempDir('history-rename-')
  try {
    initRepo(root)
    commitAll(root, [
      { message: 'add', files: { 'src/old.ts': 'export const x = 1\nexport const y = 2\n' } },
      { message: 'rename', files: {}, rename: ['src/old.ts', 'src/new.ts'] },
      { message: 'edit', files: { 'src/new.ts': 'export const x = 1\nexport const y = 3\n' } }
    ])
    const result = await historyJson(root, ['--limit', '50'])
    assert.deepEqual(result.churn.map(row => row.path), ['src/new.ts'])
    assert.equal(result.churn[0]?.commits, 3)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('history: shallow clone and non-git directory return warnings, exit 0', async () => {
  const root = buildRepo()
  const clone = tempDir('history-shallow-')
  const plain = tempDir('history-plain-')
  try {
    rmSync(clone, { recursive: true, force: true })
    gitIn(tmpdir(), ['clone', '-q', '--depth', '1', 'file://' + root, clone])
    const shallow = await historyJson(clone)
    assert.equal(shallow.shallow, true)
    assert.ok(shallow.warnings.some(w => w.code === 'shallow-clone'))
    const text = await cli(['history', clone], clone)
    assert.equal(text.code, 0)
    assert.ok(text.out.includes('Warning [shallow-clone]'))

    mkdirSync(join(plain, 'src'), { recursive: true })
    const nonGit = await cli(['history', plain, '--json'], plain)
    assert.equal(nonGit.code, 0)
    const parsed = JSON.parse(nonGit.out) as HistoryInsights
    assert.equal(parsed.available, false)
    assert.ok(parsed.warnings.some(w => w.code === 'not-a-git-repo'))
  } finally {
    for (const dir of [root, clone, plain]) rmSync(dir, { recursive: true, force: true })
  }
})

test('history: usage errors exit 2', async () => {
  const root = tempDir('history-usage-')
  try {
    for (const args of [['history', '--since', 'yesterday'], ['history', '--format', 'xml'], ['history', '--limit', '0'], ['history', root, 'extra'], ['history', join(root, 'missing')]]) {
      const result = await cli(args, root)
      assert.equal(result.code, 2, args.join(' '))
    }
    const help = await cli(['--help'], root)
    assert.ok(help.out.includes('history [dir]'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('history privacy: default text, JSON and MCP hash author emails; only CLI --show-emails reveals them', async () => {
  const root = buildRepo()
  try {
    const scanned = await scanRepository(root, { noCache: true })
    const insight = await analyseGitInsight({
      rootDir: root,
      hasGit: true,
      limits: { ...DEFAULT_SCAN_ANALYSIS_LIMITS },
      now: () => new Date()
    })
    assert.equal(insight.gitInsight.available, true, JSON.stringify(insight.status))
    const owner = insight.gitInsight.files.find(file => file.path === 'src/d.ts')?.owners[0]
    assert.ok(owner)
    const expectedHash = createHash('sha256').update(BOB.email.trim().toLowerCase()).digest('hex').slice(0, 12)
    assert.equal(owner.id, expectedHash)

    const rawEmails = ['alice@example.com', BOB.email, CARA.email]
    const assertPrivate = (output: string): void => {
      for (const email of rawEmails) assert.equal(output.toLowerCase().includes(email.toLowerCase()), false, email)
    }
    const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../schema/history-insights.v1.schema.json'), 'utf8'))
    const validate = new Ajv2020({ strict: false }).compile(schema)
    const assertPrivateJson = (result: HistoryInsights): void => {
      assertPrivate(JSON.stringify(result))
      assert.equal(result.showEmails, false)
      assert.ok(result.busFactor.length > 0)
      for (const row of result.busFactor) {
        assert.equal('email' in row.topAuthor, false)
        assert.match(row.topAuthor.id ?? '', /^[0-9a-f]{12}$/)
      }
      const bob = result.busFactor.find(row => row.path === 'src/d.ts')?.topAuthor
      assert.deepEqual(bob, { name: 'Bob', id: owner.id, commits: 3, share: 1 })
      assert.equal(validate(result), true, JSON.stringify(validate.errors))
    }

    const text = await cli(['history', root, '--limit', '50'], root)
    assert.equal(text.code, 0, text.err)
    assertPrivate(text.out)
    assert.ok(text.out.includes('Bob <email-hash:' + owner.id + '>'))

    const json = await historyJson(root, ['--limit', '50'])
    assertPrivateJson(json)

    const outPath = join(root, '..', basename(root) + '-history.json')
    try {
      const written = await cli(['history', root, '--limit', '50', '--json', '--out', outPath], root)
      assert.equal(written.code, 0, written.err)
      assertPrivateJson(JSON.parse(readFileSync(outPath, 'utf8')) as HistoryInsights)
    } finally {
      rmSync(outPath, { force: true })
    }

    const shownText = await cli(['history', root, '--limit', '50', '--show-emails'], root)
    assert.equal(shownText.code, 0, shownText.err)
    assert.ok(shownText.out.includes('Bob <bob@example.com>'))
    const shown = await historyJson(root, ['--limit', '50', '--show-emails'])
    assert.equal(shown.showEmails, true)
    assert.deepEqual(shown.busFactor.find(row => row.path === 'src/d.ts')?.topAuthor, {
      name: 'Bob', id: owner.id, email: BOB.email, commits: 3, share: 1
    })
    assert.equal(validate(shown), true, JSON.stringify(validate.errors))

    const leaked = structuredClone(json)
    const first = leaked.busFactor[0]
    assert.ok(first)
    first.topAuthor.email = BOB.email
    assert.equal(validate(leaked), false)
    const missing = structuredClone(shown)
    delete missing.busFactor[0]?.topAuthor.email
    assert.equal(validate(missing), false)

    const server = createGraphMcpServer(scanned.graph, { root })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'history-privacy-test', version: '0.0.0' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const { tools } = await client.listTools()
      const tool = tools.find(item => item.name === 'git_history')
      assert.ok(tool)
      assert.equal(tool.annotations?.readOnlyHint, true)
      assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), ['limit', 'maxCommits', 'sinceDays'])

      const parse = (response: Awaited<ReturnType<typeof client.callTool>>): HistoryInsights => {
        assertPrivate(JSON.stringify(response))
        assert.notEqual(response.isError, true)
        const content = response.content as Array<{ text: string }>
        return JSON.parse(content[0]?.text ?? '') as HistoryInsights
      }
      assertPrivateJson(parse(await client.callTool({ name: 'git_history', arguments: { limit: 50 } })))
      for (const key of ['showEmails', 'show-emails', '--show-emails', 'show_emails']) {
        try {
          const response = await client.callTool({ name: 'git_history', arguments: { limit: 50, [key]: true } })
          assertPrivate(JSON.stringify(response))
          if (response.isError !== true) assertPrivateJson(parse(response))
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error
          assertPrivate(String(error))
        }
      }
    } finally {
      await client.close()
      await server.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
