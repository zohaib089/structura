import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PRODUCT_SLUG, scanRepository } from '@atlasmith/engine'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { EXIT, run } from './run.js'
import { createGraphMcpServer } from './mcp/server.js'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const diffMini = join(repoRoot, 'packages/test-fixtures/diff-mini')
const ky = '/workspace/qa/golden-corpus/repos/ky'

function capture(cwd = repoRoot) {
  let stdout = ''
  let stderr = ''
  return { io: { stdout: (t: string) => { stdout += t }, stderr: (t: string) => { stderr += t }, cwd }, stdout: () => stdout, stderr: () => stderr }
}

async function docs(args: string[]) {
  const c = capture()
  const code = await run(['docs', ...args], c.io)
  return { code, out: c.stdout(), err: c.stderr() }
}

function tempCopy(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'living-docs-'))
  const root = join(dir, 'repo')
  cpSync(source, root, { recursive: true })
  return root
}

function readTree(dir: string, base = dir): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) Object.assign(out, readTree(abs, base))
    else out[abs.slice(base.length + 1)] = readFileSync(abs, 'utf8')
  }
  return out
}

test('docs generates deterministic pages with freshness stamps from declared modules', async () => {
  const root = tempCopy(join(diffMini, 'head'))
  try {
    const first = await docs([root, '--out', 'docs/architecture'])
    assert.equal(first.code, EXIT.ok, first.err)
    const a = readTree(join(root, 'docs/architecture'))
    assert.deepEqual(Object.keys(a).sort(), ['index.md', 'modules/core.md', 'modules/data.md', 'modules/ui.md', 'modules/unassigned.md'])
    for (const text of Object.values(a)) assert.match(text, new RegExp(`^<!-- ${PRODUCT_SLUG}-docs-freshness sha256:[0-9a-f]{64} -->\\n`))
    assert.match(a['modules/ui.md'] as string, /Allowed: `core`, `ui`/)
    assert.match(a['modules/ui.md'] as string, /`data` \(1 import\) — not allowed/)
    const second = await docs([root, '--out', 'docs/architecture'])
    assert.equal(second.code, EXIT.ok)
    assert.deepEqual(readTree(join(root, 'docs/architecture')), a)
    const check = await docs([root, '--check'])
    assert.equal(check.code, EXIT.ok, check.out)
    assert.match(check.out, /docs freshness: 0 stale, 0 drift/)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('docs uses folder modules and the module README when no rules are declared', async () => {
  if (!existsSync(ky)) return
  const root = tempCopy(ky)
  try {
    const result = await docs([root, '--json'])
    assert.equal(result.code, EXIT.ok, result.err)
    const parsed = JSON.parse(result.out) as { moduleSource: string; pages: Array<{ file: string }> }
    assert.equal(parsed.moduleSource, 'folders')
    assert.ok(parsed.pages.some(p => p.file === 'index.md'))
    const index = readFileSync(join(root, 'docs/architecture/index.md'), 'utf8')
    assert.match(index, /from the top-level folders/)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('docs --check reports stale pages after a code change and exits non-zero', async () => {
  const root = tempCopy(join(diffMini, 'head'))
  try {
    assert.equal((await docs([root])).code, EXIT.ok)
    assert.equal((await docs([root, '--check'])).code, EXIT.ok)
    const before = readFileSync(join(root, 'docs/architecture/modules/ui.md'), 'utf8')
    // Replace the ui -> data import with the real ui page from the base fixture side: import only core.
    writeFileSync(join(root, 'src/ui/page.ts'), "import { run } from '../core/service'\nexport const page = () => run()\n")
    const check = await docs([root, '--check'])
    assert.equal(check.code, EXIT.strict)
    assert.match(check.out, /stale: index\.md \(stale\)/)
    assert.match(check.out, /stale: modules\/ui\.md \(stale\)/)
    assert.match(check.out, /stale: modules\/data\.md \(stale\)/)
    assert.doesNotMatch(check.out, /stale: modules\/core\.md/)
    assert.equal(readFileSync(join(root, 'docs/architecture/modules/ui.md'), 'utf8'), before, '--check never writes')
    const json = await docs([root, '--check', '--json'])
    assert.equal(json.code, EXIT.strict)
    assert.ok((JSON.parse(json.out) as { stale: number }).stale >= 2)
    assert.equal((await docs([root])).code, EXIT.ok)
    assert.equal((await docs([root, '--check'])).code, EXIT.ok)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('docs --check reports hand-written references to files and symbols that no longer exist', async () => {
  const root = tempCopy(join(diffMini, 'head'))
  try {
    assert.equal((await docs([root])).code, EXIT.ok)
    mkdirSync(join(root, 'docs/architecture'), { recursive: true })
    writeFileSync(join(root, 'docs/architecture/guide.md'), [
      '# Guide',
      '',
      'See `src/core/service.ts` and `src/core/service.ts#run`.',
      'Old page: `src/ui/legacy.ts`.',
      'Old symbol: `src/data/store.ts#run`.',
      'Ignored: `npm run build`, `src/**/*.ts`, `https://example.com/src/x.ts`, `options`.',
      ''
    ].join('\n'))
    const check = await docs([root, '--check'])
    assert.equal(check.code, EXIT.strict)
    assert.match(check.out, /docs freshness: 0 stale, 2 drift/)
    assert.match(check.out, /drift: docs\/architecture\/guide\.md:4 src\/ui\/legacy\.ts \(file no longer exists\)/)
    assert.match(check.out, /drift: docs\/architecture\/guide\.md:5 src\/data\/store\.ts#run \(symbol no longer exists\)/)
    assert.doesNotMatch(check.out, /service\.ts/)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('docs --check fails when docs were never generated, and bad usage exits 2', async () => {
  const root = tempCopy(join(diffMini, 'base'))
  try {
    const check = await docs([root, '--check'])
    assert.equal(check.code, EXIT.strict)
    assert.match(check.out, /no generated docs found/)
    assert.equal((await docs([root, '--nope'])).code, EXIT.usage)
    assert.equal((await docs([join(root, 'missing')])).code, EXIT.usage)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('MCP docs_status reports freshness without writing', async () => {
  const root = tempCopy(join(diffMini, 'head'))
  try {
    assert.equal((await docs([root])).code, EXIT.ok)
    const out = mkdtempSync(join(tmpdir(), 'living-docs-mcp-'))
    const graph = (await scanRepository(root, { outDir: out, metaPath: null, receiptPath: null, noCache: true })).graph
    rmSync(out, { recursive: true, force: true })
    const before = readTree(join(root, 'docs/architecture'))
    const server = createGraphMcpServer(graph, { root })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.0' })
    await Promise.all([server.connect(st), client.connect(ct)])
    try {
      const result = await client.callTool({ name: 'docs_status', arguments: {} })
      const parsed = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? '') as { generated: boolean; stale: number; pages: unknown[] }
      assert.equal(parsed.generated, true)
      assert.equal(parsed.stale, 0)
      assert.equal(parsed.pages.length, 5)
    } finally {
      await client.close()
    }
    assert.deepEqual(readTree(join(root, 'docs/architecture')), before)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})
