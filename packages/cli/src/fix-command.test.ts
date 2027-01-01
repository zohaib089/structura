import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildFixPlans, scanRepository } from '@atlasmith/engine'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { EXIT, run } from './run.js'
import { createGraphMcpServer } from './mcp/server.js'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const diffHead = join(repoRoot, 'packages/test-fixtures/diff-mini/head')
const violation = join(repoRoot, 'packages/cli/fixtures/pr-check/head-violation')

function capture(cwd = repoRoot) {
  let stdout = ''
  let stderr = ''
  return { io: { stdout: (t: string) => { stdout += t }, stderr: (t: string) => { stderr += t }, cwd }, stdout: () => stdout, stderr: () => stderr }
}

async function fix(args: string[]) {
  const c = capture()
  const code = await run(['fix', ...args], c.io)
  return { code, out: c.stdout(), err: c.stderr() }
}

/** Temp copy of the real pr-check violation fixture plus a services barrel that re-exports db. */
function barrelCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fix-command-'))
  const root = join(dir, 'repo')
  cpSync(violation, root, { recursive: true })
  writeFileSync(join(root, 'src/services/index.ts'), "export { query } from '../db/query'\n")
  return root
}

test('fix derives plans for rule breaks, cycles and hotspots from real fixtures', async () => {
  const result = await fix([diffHead])
  assert.equal(result.code, EXIT.ok, result.err)
  assert.match(result.out, /\[rule-break\] Module "ui" depends on "data"/)
  assert.match(result.out, /ui may depend on core/)
  assert.match(result.out, /Break the weakest edge: src\/core\/helper\.ts line 1 imports src\/core\/service\.ts/)
  assert.match(result.out, /\[hotspot\] src\/core\/service\.ts is a hotspot \(score 95\)/)
  assert.match(result.out, /Extract run \(line 5/)
  assert.equal((await fix([diffHead])).out, result.out, 'deterministic')

  const cycles = await fix([diffHead, '--cycle'])
  assert.doesNotMatch(cycles.out, /\[rule-break\]|\[hotspot\]/)
  assert.match(cycles.out, /\[cycle\]/)
  const rule = await fix([diffHead, '--rule', 'ui->data'])
  assert.equal(rule.code, EXIT.ok)
  assert.match(rule.out, /fix plans: 1/)
  assert.equal((await fix([diffHead, '--rule', 'nope'])).code, EXIT.usage)
  assert.equal((await fix([diffHead, '--rule', 'x', '--cycle'])).code, EXIT.usage)
  assert.equal((await fix([diffHead, '--diff', '--apply'])).code, EXIT.usage)
})

test('fix --diff prints a patch through an allowed re-export and writes nothing; --apply writes it', async () => {
  const root = barrelCopy()
  try {
    const view = join(root, 'src/ui/view.ts')
    const before = readFileSync(view, 'utf8')
    const plan = await fix([root])
    assert.match(plan.out, /Import through src\/services\/index\.ts \(services\)/)

    const diff = await fix([root, '--diff'])
    assert.equal(diff.code, EXIT.ok, diff.err)
    assert.equal(diff.out, [
      '--- a/src/ui/view.ts',
      '+++ b/src/ui/view.ts',
      '@@ -1,3 +1,3 @@',
      "-import { query } from '../db/query'",
      "+import { query } from '../services/index'",
      ' ',
      ' export function render(): string {',
      ''
    ].join('\n'))
    assert.equal(readFileSync(view, 'utf8'), before, '--diff does not write')

    const plain = await fix([root])
    assert.equal(readFileSync(view, 'utf8'), before, 'plans do not write')
    assert.match(plain.out, /fix plans/)

    const applied = await fix([root, '--apply'])
    assert.equal(applied.code, EXIT.ok, applied.err)
    assert.match(applied.out, /applied: src\/ui\/view\.ts/)
    assert.equal(readFileSync(view, 'utf8'), before.replace("'../db/query'", "'../services/index'"))

    const out = mkdtempSync(join(tmpdir(), 'fix-rescan-'))
    const graph = (await scanRepository(root, { outDir: out, metaPath: null, receiptPath: null, noCache: true })).graph
    rmSync(out, { recursive: true, force: true })
    assert.ok(!(graph.architecture?.findings ?? []).some(f => f.from === 'ui' && f.to === 'db'), 'rule break fixed')
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('fix --diff reports when no mechanical patch exists', async () => {
  const result = await fix([violation, '--diff'])
  assert.equal(result.code, EXIT.ok)
  assert.equal(result.out, 'no mechanical patches\n')
})

test('MCP suggest_fixes returns plans and patches without writing', async () => {
  const root = barrelCopy()
  try {
    const out = mkdtempSync(join(tmpdir(), 'fix-mcp-'))
    const graph = (await scanRepository(root, { outDir: out, metaPath: null, receiptPath: null, noCache: true })).graph
    rmSync(out, { recursive: true, force: true })
    const before = readFileSync(join(root, 'src/ui/view.ts'), 'utf8')
    const server = createGraphMcpServer(graph, { root })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.0' })
    await Promise.all([server.connect(st), client.connect(ct)])
    try {
      const result = await client.callTool({ name: 'suggest_fixes', arguments: {} })
      const parsed = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? '') as { plans: unknown[]; patches: Array<{ file: string; diff: string }> }
      assert.equal(parsed.plans.length, buildFixPlans(graph).length)
      assert.equal(parsed.patches[0]?.file, 'src/ui/view.ts')
      assert.match(parsed.patches[0]?.diff ?? '', /\+import \{ query \} from '\.\.\/services\/index'/)
      const cycles = await client.callTool({ name: 'suggest_fixes', arguments: { kind: 'cycle' } })
      const cycleParsed = JSON.parse((cycles.content as Array<{ text: string }>)[0]?.text ?? '') as { plans: Array<{ kind: string }> }
      assert.ok(cycleParsed.plans.every(p => p.kind === 'cycle'))
    } finally {
      await client.close()
    }
    assert.equal(readFileSync(join(root, 'src/ui/view.ts'), 'utf8'), before)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})
