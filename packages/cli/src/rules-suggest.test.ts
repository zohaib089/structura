import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadArchitectureFromYaml, scanRepository, suggestRules, suggestModuleDir, CONFIG_FILE, type Graph } from '@atlasmith/engine'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { EXIT, run } from './run.js'
import { createGraphMcpServer } from './mcp/server.js'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const fixtures = join(repoRoot, 'packages/test-fixtures')
const prCheck = join(repoRoot, 'packages/cli/fixtures/pr-check')

function capture(cwd = repoRoot) {
  let stdout = ''
  let stderr = ''
  return {
    io: { stdout: (t: string) => { stdout += t }, stderr: (t: string) => { stderr += t }, cwd },
    stdout: () => stdout,
    stderr: () => stderr
  }
}

async function scan(root: string): Promise<Graph> {
  const out = mkdtempSync(join(tmpdir(), 'rules-suggest-scan-'))
  try {
    return (await scanRepository(root, { outDir: out, metaPath: null, receiptPath: null, noCache: true })).graph
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

function copyFixture(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'rules-suggest-'))
  const root = join(dir, 'repo')
  cpSync(source, root, { recursive: true })
  rmSync(join(root, `${CONFIG_FILE}`), { force: true })
  return root
}

test('module folders follow the folder structure, including monorepo containers', () => {
  assert.equal(suggestModuleDir('src/a.ts'), 'src')
  assert.equal(suggestModuleDir('packages/engine/src/a.ts'), 'packages/engine')
  assert.equal(suggestModuleDir('apps/web/src/a.ts'), 'apps/web')
  assert.equal(suggestModuleDir('index.ts'), null)
})

test('rules suggest derives modules, allowed dependencies and layers from real fixtures', async () => {
  for (const root of [join(fixtures, 'diff-mini/base'), join(fixtures, 'python-mini/repo'), join(prCheck, 'base'), repoRoot]) {
    const graph = await scan(root)
    const suggestion = suggestRules(graph)
    assert.ok(suggestion.modules.length > 0, root)
    assert.ok(loadArchitectureFromYaml(suggestion.yaml, `${CONFIG_FILE}`), root)
    assert.equal(suggestRules(graph).yaml, suggestion.yaml, 'deterministic')
    const names = suggestion.modules.map(m => m.name)
    assert.deepEqual(names, [...names].sort(), 'modules sorted by name')
    for (const mod of suggestion.modules) assert.ok(mod.allow.includes(mod.name), `${mod.name} allows itself`)
    // Every allowed dependency points from a higher layer to a lower one.
    const level = new Map<string, number>()
    suggestion.layers.forEach((mods, i) => mods.forEach(m => level.set(m, i)))
    for (const dep of suggestion.allowed) assert.ok((level.get(dep.from) as number) > (level.get(dep.to) as number), `${dep.from} -> ${dep.to}`)
    assert.equal(suggestion.layers.flat().length, suggestion.modules.length)
  }
  const repo = suggestRules(await scan(repoRoot))
  const cli = repo.modules.find(m => m.name === 'cli')
  assert.ok(cli?.allow.includes('engine'))
  assert.deepEqual(repo.modules.find(m => m.name === 'engine')?.allow, ['engine'])
})

/** Apply the suggestion and return the module pairs that break a rule, with counts. */
async function roundTrip(root: string) {
  const suggestion = suggestRules(await scan(root))
  writeFileSync(join(root, `${CONFIG_FILE}`), suggestion.yaml)
  const graph = await scan(root)
  const breaks = new Map<string, number>()
  for (const f of graph.architecture?.findings ?? []) {
    const k = `${f.from} -> ${f.to}`
    breaks.set(k, (breaks.get(k) ?? 0) + 1)
  }
  const flagged = new Map(suggestion.flagged.map(f => [`${f.from} -> ${f.to}`, f.edges]))
  return { breaks, flagged, suggestion }
}

test('round trip: suggested rules break only on the flagged dependencies', async () => {
  const roots = [
    repoRoot,
    join(fixtures, 'diff-mini/base'),
    join(fixtures, 'diff-mini/head'),
    join(prCheck, 'base'),
    join(prCheck, 'head-violation'),
    ...['c-mini', 'go-mini', 'rust-mini', 'python-mini', 'java-mini'].map(n => join(fixtures, n, 'repo'))
  ]
  const copies: string[] = []
  try {
    for (const source of roots) {
      const root = source === repoRoot ? copyFixture(repoRoot) : copyFixture(source)
      copies.push(root)
      const { breaks, flagged } = await roundTrip(root)
      assert.deepEqual([...breaks.keys()].sort(), [...flagged.keys()].sort(), source)
      for (const [k, count] of flagged) assert.equal(breaks.get(k), count, `${source}: ${k}`)
    }
  } finally {
    for (const root of copies) rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

function copyPackages(names: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'rules-suggest-pkgs-'))
  for (const name of names) {
    cpSync(join(repoRoot, 'packages', name), join(dir, 'packages', name), {
      recursive: true,
      filter: source => !/[\\/](node_modules|dist)$/.test(source)
    })
  }
  return dir
}

test('round trip flags a minority reverse dependency between two real packages', async () => {
  const root = copyPackages(['scan-analysis', 'source-ingest'])
  try {
    // scan-analysis depends on source-ingest; add one dependency the other way.
    appendFileSync(join(root, 'packages/source-ingest/src/index.ts'), "import { } from '../../scan-analysis/src/index'\n")
    const { breaks, flagged, suggestion } = await roundTrip(root)
    assert.deepEqual(suggestion.flagged.map(f => [f.from, f.to, f.reason]), [['source-ingest', 'scan-analysis', 'minority-reverse']])
    assert.deepEqual([...breaks.entries()], [...flagged.entries()])
    assert.deepEqual(suggestion.modules.find(m => m.name === 'source-ingest')?.deny, ['scan-analysis'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('round trip flags the weakest link of a cycle between two real packages', async () => {
  const root = copyPackages(['scan-analysis', 'source-ingest'])
  try {
    const target = join(root, 'packages/source-ingest/src/index.ts')
    appendFileSync(target, "import { } from '../../scan-analysis/src/index'\n")
    appendFileSync(target, "import { } from '../../scan-analysis/src/run-analysis'\n")
    const { breaks, flagged, suggestion } = await roundTrip(root)
    assert.deepEqual(suggestion.flagged.map(f => f.reason), ['cycle'])
    assert.deepEqual(suggestion.flagged.map(f => [f.from, f.to].sort()), [['scan-analysis', 'source-ingest']])
    assert.deepEqual([...breaks.entries()], [...flagged.entries()])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rules suggest prints YAML, writes with --write, and guards overwrites', async () => {
  const root = copyFixture(join(prCheck, 'base'))
  try {
    const printed = capture()
    assert.equal(await run(['rules', 'suggest', root], printed.io), EXIT.ok, printed.stderr())
    assert.match(printed.stdout(), /^# Suggested architecture rules/)
    assert.equal(existsSync(join(root, `${CONFIG_FILE}`)), false)

    const wrote = capture()
    assert.equal(await run(['rules', 'suggest', root, '--write'], wrote.io), EXIT.ok, wrote.stderr())
    assert.equal(readFileSync(join(root, `${CONFIG_FILE}`), 'utf8'), printed.stdout())

    writeFileSync(join(root, `${CONFIG_FILE}`), 'architecture:\n  modules:\n    - name: src\n      paths: ["src/**"]\n')
    const refused = capture()
    assert.equal(await run(['rules', 'suggest', root, '--write'], refused.io), EXIT.usage)
    assert.match(refused.stderr(), /already exists; pass --force/)
    assert.equal(readFileSync(join(root, `${CONFIG_FILE}`), 'utf8'), 'architecture:\n  modules:\n    - name: src\n      paths: ["src/**"]\n')

    const forced = capture()
    assert.equal(await run(['rules', 'suggest', root, '--write', '--force'], forced.io), EXIT.ok, forced.stderr())
    // The existing config file is itself a root file, so compare with a fresh suggestion of this tree.
    const again = capture()
    assert.equal(await run(['rules', 'suggest', root], again.io), EXIT.ok)
    assert.equal(readFileSync(join(root, `${CONFIG_FILE}`), 'utf8'), again.stdout())
    assert.match(again.stdout(), /name: root/)

    const bad = capture()
    assert.equal(await run(['rules', 'suggest', root, '--force'], bad.io), EXIT.usage)
    const unknown = capture()
    assert.equal(await run(['rules', 'nope'], unknown.io), EXIT.usage)
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

test('MCP propose_rules returns the same YAML and a structured rationale', async () => {
  const root = copyFixture(join(prCheck, 'head-violation'))
  try {
    const graph = await scan(root)
    const server = createGraphMcpServer(graph)
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.0' })
    await Promise.all([server.connect(st), client.connect(ct)])
    try {
      const result = await client.callTool({ name: 'propose_rules', arguments: {} })
      const text = (result.content as Array<{ text: string }>)[0]?.text ?? ''
      const parsed = JSON.parse(text) as { yaml: string; rationale: { modules: unknown[]; layers: unknown[]; flagged: unknown[] } }
      assert.equal(parsed.yaml, suggestRules(graph).yaml)
      assert.ok(parsed.rationale.modules.length > 0)
      assert.ok(Array.isArray(parsed.rationale.layers))
      assert.ok(Array.isArray(parsed.rationale.flagged))
    } finally {
      await client.close()
    }
  } finally {
    rmSync(join(root, '..'), { recursive: true, force: true })
  }
})

