import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PRODUCT_SLUG } from '@atlasmith/engine'
import { AGENT_TEMPLATE_DIR, containedAgentPath, runInitAgent } from './init-agent-command.js'
import { run } from './run.js'

type Context = { after: (fn: () => void) => void }

function fixture(t: Context) {
  const base = mkdtempSync(join(tmpdir(), 'init-agent-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  let out = ''
  let err = ''
  const io = {
    cwd: root,
    stdout: (text: string) => { out += text },
    stderr: (text: string) => { err += text }
  }
  return {
    root, outside, io,
    rule: join(root, '.cursor', 'rules', PRODUCT_SLUG + '.mdc'),
    mcp: join(root, '.cursor', 'mcp.json'),
    skill: join(root, '.claude', 'skills', PRODUCT_SLUG + '-check', 'SKILL.md'),
    clear: () => { out = ''; err = '' },
    output: () => ({ out, err })
  }
}

function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
}

test('init-agent writes fresh Claude Code and Cursor files through the dispatcher', async t => {
  const f = fixture(t)
  assert.equal(await run(['init-agent', '--cursor', '--claude'], f.io), 0)
  assert.equal(readFileSync(f.rule, 'utf8'), readFileSync(join(AGENT_TEMPLATE_DIR, 'cursor', 'rules', PRODUCT_SLUG + '.mdc'), 'utf8'))
  assert.equal(readFileSync(f.skill, 'utf8'), readFileSync(join(AGENT_TEMPLATE_DIR, 'claude-code', 'skills', 'check', 'SKILL.md'), 'utf8'))
  assert.deepEqual(json(f.mcp), json(join(AGENT_TEMPLATE_DIR, 'cursor', 'mcp.json')))
  assert.deepEqual(json(join(f.root, '.mcp.json')), json(join(AGENT_TEMPLATE_DIR, 'claude-code', '.mcp.json')))
  for (const action of ['check', 'fix', 'rules']) {
    assert.ok(existsSync(join(f.root, '.claude', 'skills', PRODUCT_SLUG + '-' + action, 'SKILL.md')))
  }

  const separate = join(f.root, 'separate')
  assert.equal(await runInitAgent(['--cursor', separate], f.io), 0)
  assert.equal(existsSync(join(separate, '.mcp.json')), false)
  await assert.rejects(runInitAgent([], f.io))
  f.clear()
  assert.equal(await run(['--help'], f.io), 0)
  assert.match(f.output().out, /init-agent --cursor\|--claude/)
});

test('init-agent rerun reports identical files as unchanged', async t => {
  const f = fixture(t)
  assert.equal(await runInitAgent(['--cursor', '--claude'], f.io), 0)
  const before = statSync(f.rule)
  f.clear()
  assert.equal(await runInitAgent(['--cursor', '--claude'], f.io), 0)
  const lines = f.output().out.trim().split('\n')
  assert.equal(lines.length, 6)
  assert.ok(lines.every(line => line.startsWith('unchanged ')))
  assert.equal(statSync(f.rule).ino, before.ino)
})

test('init-agent refuses differing files without --force and writes nothing', async t => {
  const f = fixture(t)
  mkdirSync(dirname(f.rule), { recursive: true })
  writeFileSync(f.rule, 'custom rule\n')
  assert.equal(await runInitAgent(['--claude', '--cursor'], f.io), 2)
  assert.equal(readFileSync(f.rule, 'utf8'), 'custom rule\n')
  assert.match(f.output().err, /--force/)
  assert.equal(existsSync(f.mcp), false)
  assert.equal(existsSync(join(f.root, '.claude')), false)
})

test('init-agent --force overwrites differing files and server entries', async t => {
  const f = fixture(t)
  assert.equal(await runInitAgent(['--cursor', '--claude'], f.io), 0)
  writeFileSync(f.rule, 'custom rule\n')
  writeFileSync(f.mcp, JSON.stringify({ mcpServers: { other: { command: 'other' }, [PRODUCT_SLUG]: { command: 'custom' } } }))
  assert.equal(await runInitAgent(['--cursor'], f.io), 2)
  assert.deepEqual((json(f.mcp).mcpServers as Record<string, unknown>)[PRODUCT_SLUG], { command: 'custom' })
  assert.equal(await runInitAgent(['--cursor', '--claude', '--force'], f.io), 0)
  assert.equal(readFileSync(f.rule, 'utf8'), readFileSync(join(AGENT_TEMPLATE_DIR, 'cursor', 'rules', PRODUCT_SLUG + '.mdc'), 'utf8'))
  const servers = json(f.mcp).mcpServers as Record<string, unknown>
  assert.deepEqual(servers.other, { command: 'other' })
  assert.deepEqual(servers[PRODUCT_SLUG], (json(join(AGENT_TEMPLATE_DIR, 'cursor', 'mcp.json')).mcpServers as Record<string, unknown>)[PRODUCT_SLUG])
})

test('init-agent merges MCP configuration while keeping other servers', async t => {
  const f = fixture(t)
  mkdirSync(dirname(f.mcp))
  const original = { custom: true, mcpServers: { other: { command: 'other', args: ['x'] } } }
  writeFileSync(f.mcp, JSON.stringify(original))
  writeFileSync(join(f.root, '.mcp.json'), JSON.stringify(original))
  assert.equal(await runInitAgent(['--cursor', '--claude'], f.io), 0)
  for (const path of [f.mcp, join(f.root, '.mcp.json')]) {
    const merged = json(path)
    assert.equal(merged.custom, true)
    const servers = merged.mcpServers as Record<string, unknown>
    assert.deepEqual(servers.other, original.mcpServers.other)
    assert.ok(servers[PRODUCT_SLUG])
  }
  f.clear()
  assert.equal(await runInitAgent(['--cursor', '--claude'], f.io), 0)
  assert.ok(f.output().out.trim().split('\n').every(line => line.startsWith('unchanged ')))

  writeFileSync(f.mcp, '{ invalid')
  assert.equal(await runInitAgent(['--cursor', '--force'], f.io), 2)
  assert.equal(readFileSync(f.mcp, 'utf8'), '{ invalid')
})

test('init-agent keeps writes inside the target directory and refuses symlinks', async t => {
  const f = fixture(t)
  assert.equal(containedAgentPath(f.root, '.cursor/mcp.json'), f.mcp)
  assert.throws(() => containedAgentPath(f.root, '../outside/file'))
  assert.throws(() => containedAgentPath(f.root, join(f.outside, 'file')))
  assert.throws(() => containedAgentPath(f.root, '.'))

  symlinkSync(f.outside, join(f.root, '.cursor'), 'dir')
  assert.notEqual(await runInitAgent(['--claude', '--cursor', '--force'], f.io), 0)
  assert.deepEqual(readdirSync(f.outside), [])
  assert.equal(existsSync(join(f.root, '.claude')), false)
  rmSync(join(f.root, '.cursor'))

  const external = join(f.outside, 'mcp.json')
  writeFileSync(external, '{"mcpServers":{}}')
  mkdirSync(join(f.root, '.cursor'))
  symlinkSync(external, f.mcp)
  assert.notEqual(await runInitAgent(['--cursor', '--force'], f.io), 0)
  assert.equal(readFileSync(external, 'utf8'), '{"mcpServers":{}}')

  rmSync(f.mcp)
  symlinkSync(join(f.outside, 'missing.json'), f.mcp)
  assert.notEqual(await runInitAgent(['--cursor'], f.io), 0)
  assert.equal(existsSync(join(f.outside, 'missing.json')), false)
})

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = prefix ? prefix + '/' + entry.name : entry.name
    return entry.isDirectory() ? listFiles(join(dir, entry.name), name) : [name]
  }).sort()
}

test('bundled agent templates match integrations', () => {
  const integrations = fileURLToPath(new URL('../../../integrations/', import.meta.url))
  for (const agent of ['claude-code', 'cursor']) {
    const source = join(integrations, agent)
    const bundled = join(AGENT_TEMPLATE_DIR, agent)
    const files = listFiles(source)
    assert.ok(files.length > 0)
    assert.deepEqual(listFiles(bundled), files)
    for (const file of files) {
      assert.equal(readFileSync(join(bundled, file), 'utf8'), readFileSync(join(source, file), 'utf8'), agent + '/' + file)
    }
  }
  const pkg = json(fileURLToPath(new URL('../package.json', import.meta.url)))
  assert.ok((pkg.files as string[]).includes('agent-templates'))
})
