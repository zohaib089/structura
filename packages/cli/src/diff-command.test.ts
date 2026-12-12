import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { EXIT, run } from './run.js'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures/diff-mini')

function capture() {
  const chunks = { stdout: '', stderr: '' }
  return {
    get stdout() { return chunks.stdout },
    get stderr() { return chunks.stderr },
    io: { stdout: (text: string) => { chunks.stdout += text }, stderr: (text: string) => { chunks.stderr += text }, cwd: process.cwd() }
  }
}

test('diff compares two directories as JSON and as text', async () => {
  const json = capture()
  assert.equal(await run(['diff', '--base', join(FIXTURE, 'base'), '--head', join(FIXTURE, 'head'), '--json'], json.io), EXIT.ok)
  const diff = JSON.parse(json.stdout) as { summary: Record<string, number>; cycles: { introduced: string[][] } }
  assert.equal(diff.summary.cyclesIntroduced, 1)
  assert.equal(diff.summary.cyclesResolved, 1)
  assert.deepEqual(diff.cycles.introduced, [['src/core/helper.ts', 'src/core/service.ts']])
  const again = capture()
  await run(['diff', '--base', join(FIXTURE, 'base'), '--head', join(FIXTURE, 'head'), '--json'], again.io)
  assert.equal(again.stdout, json.stdout)

  const text = capture()
  assert.equal(await run(['diff', '--base', join(FIXTURE, 'base'), '--head', join(FIXTURE, 'head')], text.io), EXIT.ok)
  assert.match(text.stdout, /Cycles: 1 new, 1 resolved/)
  assert.match(text.stdout, /\+ src\/core\/helper\.ts <-> src\/core\/service\.ts/)
  assert.match(text.stdout, /Rule violations: 2 new, 1 fixed/)
})

test('diff accepts graph.json files and fails on new cycles or violations only when asked', async () => {
  const out = mkdtempSync(join(tmpdir(), 'cli-diff-'))
  try {
    const graphs: string[] = []
    for (const side of ['base', 'head']) {
      const dir = join(out, side)
      assert.equal(await run(['scan', join(FIXTURE, side), '--out', join(dir, 'graph.json'), '--no-cache', '--no-meta'], capture().io), EXIT.ok)
      graphs.push(join(dir, 'graph.json'))
    }
    const plain = capture()
    assert.equal(await run(['diff', '--base', graphs[0] as string, '--head', graphs[1] as string], plain.io), EXIT.ok)
    const cycles = capture()
    assert.equal(await run(['diff', '--base', graphs[0] as string, '--head', graphs[1] as string, '--fail-on-new-cycles'], cycles.io), EXIT.strict)
    assert.match(cycles.stderr, /1 new import cycle/)
    const violations = capture()
    assert.equal(await run(['diff', '--base', graphs[0] as string, '--head', graphs[1] as string, '--fail-on-new-violations'], violations.io), EXIT.strict)
    const same = capture()
    assert.equal(await run(['diff', '--base', graphs[0] as string, '--head', graphs[0] as string, '--fail-on-new-cycles', '--fail-on-new-violations'], same.io), EXIT.ok)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('diff reports bad arguments and unknown refs as usage errors', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'cli-diff-norepo-'))
  try {
    const bad = capture()
    bad.io.cwd = repo
    assert.equal(await run(['diff', '--base', 'no-such-ref'], bad.io), EXIT.usage)
    const noBase = capture()
    assert.equal(await run(['diff'], noBase.io), EXIT.usage)
    const flag = capture()
    assert.equal(await run(['diff', '--base', 'x', '--nope'], flag.io), EXIT.usage)
    const optionLike = capture()
    optionLike.io.cwd = repo
    assert.equal(await run(['diff', '--base', '--output=x'], optionLike.io), EXIT.usage)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
