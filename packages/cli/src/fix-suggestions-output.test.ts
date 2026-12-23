import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { EXIT, run } from './run.js'
import { formatFixSuggestions } from './fix-suggestions-output.js'

function capture() {
  const chunks = { stdout: '', stderr: '' }
  return {
    get stdout() { return chunks.stdout },
    get stderr() { return chunks.stderr },
    io: { stdout: (t: string) => { chunks.stdout += t }, stderr: (t: string) => { chunks.stderr += t }, cwd: process.cwd() }
  }
}

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'cli-fixes-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text)
  return root
}

const CYCLIC = {
  'a.ts': "import { b } from './b'\nexport const a = 1\nexport function useA() { return b }\n",
  'b.ts': "import { a } from './a'\nexport const b = 2\nexport function useB() { return a }\n"
}

test('scan --fixes renders human-readable fix suggestions, deterministically', async () => {
  const root = project(CYCLIC)
  try {
    const first = capture()
    assert.equal(await run(['scan', root, '--no-cache', '--jobs', '1', '--fixes'], first.io), EXIT.ok)
    assert.match(first.stdout, /\nfix suggestions: [1-9]\d*\n1\. \[import-cycle\] /)
    assert.match(first.stdout, /\n {3}- /)
    const second = capture()
    await run(['scan', root, '--no-cache', '--jobs', '1', '--fixes'], second.io)
    assert.equal(second.stdout, first.stdout)
    const plain = capture()
    await run(['scan', root, '--no-cache', '--jobs', '1'], plain.io)
    assert.doesNotMatch(plain.stdout, /fix suggestions/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('scan --json --fixes adds structured fixSuggestions and keeps stdout pure JSON', async () => {
  const root = project(CYCLIC)
  try {
    const out = capture()
    assert.equal(await run(['scan', root, '--no-cache', '--jobs', '1', '--json', '--fixes'], out.io), EXIT.ok)
    const meta = JSON.parse(out.stdout) as { fixSuggestions: Array<Record<string, unknown>> }
    assert.ok(meta.fixSuggestions.length > 0)
    const cycle = meta.fixSuggestions.find(s => s.kind === 'import-cycle')!
    for (const key of ['id', 'kind', 'title', 'rationale', 'steps', 'affectedFiles']) assert.ok(key in cycle, key)
    assert.match(out.stderr, /fix suggestions: /)
    const plain = capture()
    await run(['scan', root, '--no-cache', '--jobs', '1', '--json'], plain.io)
    assert.ok(!('fixSuggestions' in JSON.parse(plain.stdout)))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('scan --fixes is quiet when there are no suggestions', async () => {
  const root = project({
    'index.ts': "import { a } from './a'\nconsole.log(a)\n",
    'a.ts': 'export const a = 1\n'
  })
  try {
    const human = capture()
    assert.equal(await run(['scan', root, '--no-cache', '--jobs', '1', '--fixes'], human.io), EXIT.ok)
    const json = capture()
    await run(['scan', root, '--no-cache', '--jobs', '1', '--json', '--fixes'], json.io)
    assert.deepEqual((JSON.parse(json.stdout) as { fixSuggestions: unknown[] }).fixSuggestions, [])
    assert.match(human.stdout, /\nfix suggestions: none\n$/)
    assert.match(json.stderr, /fix suggestions: none/)
    assert.equal(formatFixSuggestions([]), 'fix suggestions: none')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
