import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import {
  GRAPH_FILE,
  OUT_DIR,
  findImpactedTests,
  isTestPath as engineIsTestPath,
  readGraph,
  scanRepository,
  serializeGraph,
  type Graph,
  type ImpactedTestsResult
} from '@atlasmith/engine'
import { commitAll, gitIn, initRepo } from '../test-support/git-history.js'
import { createGraphMcpServer } from './mcp/server.js'
import { isTestPath } from './mcp/tools.js'
import { run } from './run.js'

async function cli(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  let code: number
  try {
    code = await run(args, { cwd, stdout: t => { out += t }, stderr: t => { err += t } })
  } catch (error) {
    code = error && typeof error === 'object' && 'exitCode' in error ? Number((error as { exitCode: unknown }).exitCode) : 1
    err += error instanceof Error ? error.message : String(error)
  }
  return { code, out, err }
}

async function scan(root: string): Promise<Graph> {
  const output = await scanRepository(root, { outDir: join(root, OUT_DIR), metaPath: null, noCache: true })
  return readGraph(output.graphJson).graph
}

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), 'tests-for-'))
  initRepo(root)
  commitAll(root, [{
    message: 'initial',
    files: {
      'src/core.ts': 'export const core = 1\n',
      'src/service.ts': "import { core } from './core'\nexport const service = core + 1\n",
      'src/index.ts': "export { service } from './service'\n",
      'src/lonely.ts': 'export const lonely = 1\n',
      'src/core.test.ts': "import { core } from './core'\nvoid core\n",
      'tests/service.test.ts': "import { service } from '../src/service'\nvoid service\n",
      'e2e/index.ts': "import { service } from '../src/index'\nvoid service\n",
      'src/changed.test.ts': 'export const changed = 1\n',
      'dist/generated.ts': 'export const generated = 1\n'
    }
  }])
  gitIn(root, ['tag', 'base'])
  return root
}

test('test detection recognises conventions across languages through one shared helper', () => {
  assert.equal(isTestPath, engineIsTestPath)
  const yes = [
    'src/a.test.ts', 'src/a.spec.tsx', 'src/__tests__/a.js', 'tests/a.py', 'test/a.js', 'spec/a.rb', 'e2e/login.ts',
    'pkg/test_models.py', 'pkg/models_test.py', 'conftest.py', 'pkg/conftest.py', 'cmd/main_test.go',
    'src/lib_test.rs', 'lib/widget_test.dart', 'models/user_spec.rb', 'src/test/java/com/x/Helper.java',
    'src/test/kotlin/com/x/Helper.kt', 'src/test/scala/com/x/Helper.scala', 'x/AppTest.java', 'x/MainTest.kt',
    'x/AppTests.swift', 'AppTests/Login.swift', 'Shop.Tests/Cart.cs', 'x/CartTests.cs', 'x/CartTest.cs', 'x/DbIT.java'
  ]
  for (const p of yes) assert.equal(isTestPath(p), true, p)
  for (const p of ['src/app.ts', 'manage.py', 'src/main/java/App.java', 'src/contest.ts', 'lib/latest.dart', 'src/testing.ts', 'src/Attestation.java', 'src/Latest.cs']) {
    assert.equal(isTestPath(p), false, p)
  }
})

test('tests-for finds reverse dependencies, shortest paths, changed tests, and enforces caps', async () => {
  const root = repo()
  try {
    const graph = await scan(root)
    const all = findImpactedTests(graph, ['src/core.ts', 'src/changed.test.ts'])
    assert.deepEqual(all.tests, [
      { test: 'src/changed.test.ts', distance: 0, changedFile: 'src/changed.test.ts', path: ['src/changed.test.ts'] },
      { test: 'src/core.test.ts', distance: 1, changedFile: 'src/core.ts', path: ['src/core.test.ts', 'src/core.ts'] },
      { test: 'tests/service.test.ts', distance: 2, changedFile: 'src/core.ts', path: ['tests/service.test.ts', 'src/service.ts', 'src/core.ts'] },
      { test: 'e2e/index.ts', distance: 3, changedFile: 'src/core.ts', path: ['e2e/index.ts', 'src/index.ts', 'src/service.ts', 'src/core.ts'] }
    ])
    const reversed = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() }
    assert.deepEqual(findImpactedTests(reversed, ['src/changed.test.ts', 'src/core.ts']), all)

    assert.deepEqual(findImpactedTests(graph, ['src/core.ts'], { depth: 1 }).tests.map(t => t.test), ['src/core.test.ts'])
    const capped = findImpactedTests(graph, ['src/core.ts'], { limit: 2 })
    assert.equal(capped.tests.length, 2)
    assert.equal(capped.total, 3)
    assert.equal(capped.truncated, true)

    const none = await cli(['tests-for', 'src/lonely.ts'], root)
    assert.equal(none.code, 0, none.err)
    assert.ok(none.out.includes('Impacted tests (0)'))
    assert.ok(none.out.includes('(none)'))

    const json = await cli(['tests-for', './src/core.ts', 'src/changed.test.ts', '--format', 'json'], root)
    assert.equal(json.code, 0, json.err)
    assert.deepEqual(JSON.parse(json.out), all)
    const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../schema/impacted-tests.v1.schema.json'), 'utf8'))
    const validate = new Ajv2020({ strict: false }).compile(schema)
    assert.equal(validate(all), true, JSON.stringify(validate.errors))

    const paths = await cli(['tests-for', 'src/core.ts', 'src/changed.test.ts', '--format', 'paths', '--graph', join(OUT_DIR, GRAPH_FILE)], root)
    assert.equal(paths.code, 0, paths.err)
    assert.equal(paths.out, 'src/changed.test.ts\nsrc/core.test.ts\ntests/service.test.ts\ne2e/index.ts\n')
    assert.equal(paths.out.includes('\\u{a}'), false)

    const server = createGraphMcpServer(graph, { root })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'tests-for', version: '0.0.0' })
    await Promise.all([server.connect(a), client.connect(b)])
    try {
      const response = await client.callTool({ name: 'impact_lite', arguments: { file: 'src/core.ts', depth: 5 } })
      assert.notEqual(response.isError, true)
      const parsed = JSON.parse((response.content as Array<{ text: string }>)[0]?.text ?? '') as { impactedTests: ImpactedTestsResult }
      assert.deepEqual(parsed.impactedTests, findImpactedTests(graph, ['src/core.ts'], { depth: 5, limit: 50 }))
      assert.equal(validate(parsed.impactedTests), true, JSON.stringify(validate.errors))
    } finally {
      await client.close()
      await server.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('tests-for --base reads committed and working-tree changes from a real git repository; ci lists impacted tests', async () => {
  const root = repo()
  const outside = mkdtempSync(join(tmpdir(), 'tests-for-base-'))
  try {
    const baseGraph = await scan(root)
    const baseGraphPath = join(outside, 'base.json')
    writeFileSync(baseGraphPath, serializeGraph(baseGraph))

    commitAll(root, [{ message: 'change core', files: { 'src/core.ts': 'export const core = 2\nexport const extra = 3\n', 'dist/generated.ts': 'export const generated = 2\n' } }])
    writeFileSync(join(root, 'src/changed.test.ts'), 'export const changed = 2\n')
    await scan(root)

    const result = await cli(['tests-for', '--base', 'base', '--json'], root)
    assert.equal(result.code, 0, result.err)
    const parsed = JSON.parse(result.out) as ImpactedTestsResult
    assert.deepEqual(parsed.changedFiles, ['src/changed.test.ts', 'src/core.ts'])
    assert.deepEqual(parsed.tests.map(t => [t.test, t.distance]), [
      ['src/changed.test.ts', 0],
      ['src/core.test.ts', 1],
      ['tests/service.test.ts', 2],
      ['e2e/index.ts', 3]
    ])
    assert.equal(result.out.includes('dist/generated.ts'), false)

    for (const args of [
      ['tests-for'],
      ['tests-for', '--base', 'base', 'src/core.ts'],
      ['tests-for', '--base=--output=x'],
      ['tests-for', '--base', 'no-such-ref'],
      ['tests-for', 'src/core.ts', '--format', 'xml'],
      ['tests-for', 'src/core.ts', '--depth', '99']
    ]) {
      const bad = await cli(args, root)
      assert.equal(bad.code, 2, args.join(' ') + ': ' + bad.err)
    }

    const ci = await cli(['ci', '--base', 'base'], root)
    assert.equal(ci.code, 0, ci.err)
    assert.ok(ci.out.includes('<summary>Impacted tests (4)</summary>'), ci.out)
    const tick = String.fromCharCode(96)
    assert.ok(ci.out.includes(tick + 'src/core.test.ts' + tick + ' (distance 1)'))

    const fallback = await cli(['ci', '--base', baseGraphPath, '--head', join(OUT_DIR, GRAPH_FILE)], root)
    assert.equal(fallback.code, 0, fallback.err)
    assert.ok(fallback.out.includes('Impacted tests ('), fallback.out)
    assert.ok(fallback.out.includes('src/core.test.ts'), fallback.out)

    const graph = await scan(root)
    const unsafe = 'tests/bad\u001b[31m.test.ts'
    const template = graph.nodes.find(n => n.kind === 'file' && n.path === 'src/core.test.ts')
    assert.ok(template && template.kind === 'file')
    graph.nodes.push({ ...template, id: 'file:' + unsafe, path: unsafe, label: unsafe })
    graph.edges.push({ ...graph.edges.find(e => e.type === 'imports')!, source: 'file:' + unsafe, target: 'file:src/core.ts' })
    mkdirSync(join(root, OUT_DIR), { recursive: true })
    writeFileSync(join(root, OUT_DIR, 'unsafe.json'), JSON.stringify(graph))
    const rejected = await cli(['tests-for', 'src/core.ts', '--format', 'paths', '--graph', join(OUT_DIR, 'unsafe.json')], root)
    assert.equal(rejected.code, 2, rejected.err)
    assert.equal(rejected.out, '')
    assert.equal(rejected.err.includes('\u001b'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})
