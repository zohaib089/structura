import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { EXIT, run } from './run.js'
import { PR_FEEDBACK_MARKER } from './ci-command.js'

const diffMini = fileURLToPath(new URL('../../../packages/test-fixtures/diff-mini/', import.meta.url))
const prCheck = fileURLToPath(new URL('../fixtures/pr-check/', import.meta.url))

function capture(cwd = process.cwd()) {
  let stdout = ''
  let stderr = ''
  return {
    io: {
      stdout: (text: string) => { stdout += text },
      stderr: (text: string) => { stderr += text },
      cwd
    },
    stdout: () => stdout,
    stderr: () => stderr
  }
}

async function feedback(base: string, head: string, extra: string[] = []) {
  const c = capture()
  const code = await run(['ci', '--base', base, '--head', head, ...extra], c.io)
  return { code, out: c.stdout(), err: c.stderr() }
}

function section(text: string, heading: string): string {
  const start = text.indexOf(`### ${heading}\n`)
  assert.ok(start >= 0, `missing section ${heading}`)
  const rest = text.slice(start + heading.length + 5)
  const end = rest.search(/\n### |\n---/)
  return end < 0 ? rest : rest.slice(0, end)
}

test('ci reports new rule breaks, a new circular link, a new hotspot and resolved items', async () => {
  const result = await feedback(join(diffMini, 'base'), join(diffMini, 'head'))
  assert.equal(result.code, EXIT.ok, result.err)
  assert.ok(result.out.startsWith(`${PR_FEEDBACK_MARKER}\n`))
  const rules = section(result.out, 'New rule breaks')
  assert.match(rules, /`src\/core\/service\.ts` line 4: module `core` imports module `unassigned`/)
  assert.match(rules, /`src\/ui\/page\.ts` line 2: module `ui` imports module `data`/)
  assert.match(section(result.out, 'New circular links'), /`src\/core\/helper\.ts` ↔ `src\/core\/service\.ts`/)
  assert.match(section(result.out, 'New hotspots'), /`src\/core\/service\.ts` hotspot score 60 → 95/)
  const better = section(result.out, 'What got better')
  assert.match(better, /Resolved rule break: module `ui` → module `data` \(`allow-list`\) in `src\/ui\/legacy\.ts`/)
  assert.match(better, /Resolved circular link: `src\/core\/a\.ts` ↔ `src\/core\/b\.ts`/)
  assert.match(result.out, /Quality score: 89 \(B\) → 83 \(B\), dropped by 6 \(-6\)\./)
  assert.match(rules, /Suggested fix: Move the import behind an allowed layer, interface, or re-export: ui may depend on core\./)
  assert.match(section(result.out, 'New circular links'), /Suggested fix: Break the weakest edge: src\/core\/helper\.ts line 1 imports src\/core\/service\.ts/)
  assert.match(section(result.out, 'New hotspots'), /Suggested fix: Extract run \(line 5, 1 lines\)/)
})

test('ci suggested fix lines are deterministic and absent when nothing is new', async () => {
  const first = await feedback(join(diffMini, 'base'), join(diffMini, 'head'))
  const second = await feedback(join(diffMini, 'base'), join(diffMini, 'head'))
  assert.equal(first.out, second.out)
  assert.equal((first.out.match(/Suggested fix:/g) ?? []).length, 4)
  const same = await feedback(join(prCheck, 'base'), join(prCheck, 'base'))
  assert.doesNotMatch(same.out, /Suggested fix:/)
})

test('ci reports a resolved hotspot and an improved quality score in the reverse comparison', async () => {
  const result = await feedback(join(diffMini, 'head'), join(diffMini, 'base'))
  assert.equal(result.code, EXIT.ok, result.err)
  assert.match(section(result.out, 'What got better'), /No longer a hotspot: `src\/core\/service\.ts` \(score 95 → 60\)/)
  assert.match(result.out, /Quality score: 83 \(B\) → 89 \(B\), improved by 6 \(\+6\)\./)
})

test('ci reports new rule breaks from the PR check fixture', async () => {
  const result = await feedback(join(prCheck, 'base'), join(prCheck, 'head-violation'))
  assert.equal(result.code, EXIT.ok, result.err)
  const rules = section(result.out, 'New rule breaks')
  assert.match(rules, /module `services` imports module `ui`/)
  assert.match(rules, /module `ui` imports module `db`/)
})

test('ci reports no architecture change when base and head are identical', async () => {
  const result = await feedback(join(prCheck, 'base'), join(prCheck, 'base'))
  assert.equal(result.code, EXIT.ok, result.err)
  assert.match(result.out, /\*\*No architecture change\.\*\*/)
  assert.match(section(result.out, 'New rule breaks'), /None\./)
  assert.match(section(result.out, 'What got better'), /Nothing was resolved\./)
})

test('ci renders deterministically and accepts git refs', async () => {
  const first = await feedback(join(diffMini, 'base'), join(diffMini, 'head'))
  const second = await feedback(join(diffMini, 'base'), join(diffMini, 'head'))
  assert.equal(first.out, second.out)
  const refs = await feedback('HEAD', 'HEAD')
  assert.equal(refs.code, EXIT.ok, refs.err)
  assert.ok(refs.out.startsWith(`${PR_FEEDBACK_MARKER}\n`))
  assert.match(refs.out, /\*\*No architecture change\.\*\*/)
})

test('ci --fail-on-rule-breaks exits 4 only when the head adds rule breaks', async () => {
  const broken = await feedback(join(diffMini, 'base'), join(diffMini, 'head'), ['--fail-on-rule-breaks'])
  assert.equal(broken.code, EXIT.strict)
  assert.match(broken.err, /failing on 2 new architecture rule breaks/)
  assert.ok(broken.out.startsWith(`${PR_FEEDBACK_MARKER}\n`))

  const same = await feedback(join(prCheck, 'base'), join(prCheck, 'base'), ['--fail-on-rule-breaks'])
  assert.equal(same.code, EXIT.ok)

  // The reverse direction resolves more than it adds, but still adds one rule break.
  const clean = await feedback(join(prCheck, 'base'), join(prCheck, 'head-clean'), ['--fail-on-rule-breaks'])
  assert.equal(clean.code, EXIT.ok, clean.err)
})

test('ci writes the comment to --out and rejects a missing --base', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-feedback-'))
  try {
    const out = join(dir, 'comment.md')
    const result = await feedback(join(diffMini, 'base'), join(diffMini, 'head'), ['--out', out])
    assert.equal(result.code, EXIT.ok, result.err)
    assert.equal(result.out, '')
    assert.ok(readFileSync(out, 'utf8').startsWith(`${PR_FEEDBACK_MARKER}\n`))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const c = capture()
  assert.equal(await run(['ci'], c.io), EXIT.usage)
  assert.match(c.stderr(), /usage: .* ci --base/)
  const missing = await feedback('no-such-ref-or-path', '.')
  assert.equal(missing.code, EXIT.usage)
})

test('ci compares graph.json files produced by scan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-feedback-graphs-'))
  try {
    cpSync(join(diffMini, 'base'), join(dir, 'base'), { recursive: true })
    const c = capture()
    assert.equal(await run(['scan', join(dir, 'base'), '--out', join(dir, 'base-out'), '--no-cache'], c.io), EXIT.ok, c.stderr())
    const result = await feedback(join(dir, 'base-out', 'graph.json'), join(diffMini, 'base'))
    assert.equal(result.code, EXIT.ok, result.err)
    assert.match(result.out, /\*\*No architecture change\.\*\*/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
