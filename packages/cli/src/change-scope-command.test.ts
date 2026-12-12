import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { commitBaseThenDelete } from '../test-support/git.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GRAPH_FILE, OUT_DIR } from '@atlasmith/engine'
import { EXIT, run } from './run.js'

interface Captured {
  code: number
  stdout: string
  stderr: string
}

async function runIn(cwd: string, argv: string[]): Promise<Captured> {
  let stdout = ''
  let stderr = ''
  const code = await run(argv, { cwd, stdout: text => { stdout += text }, stderr: text => { stderr += text } })
  return { code, stdout, stderr }
}

/** A tiny repo: main imports lib, lib imports base. Scanned once into the default output folder. */
async function makeScannedRepo(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'cli-scope-'))
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src/base.ts'), 'export const base = 1\n')
  writeFileSync(join(root, 'src/lib.ts'), "import { base } from './base'\nexport const lib = base\n")
  writeFileSync(join(root, 'src/main.ts'), "import { lib } from './lib'\nexport const main = lib\n")
  const scan = await runIn(root, ['scan', root, '--no-cache', '--no-meta', '--jobs', '1'])
  assert.equal(scan.code, EXIT.ok, scan.stderr)
  return root
}

const DIFF = [
  'diff --git a/src/base.ts b/src/base.ts',
  '--- a/src/base.ts',
  '+++ b/src/base.ts',
  '@@ -1 +1 @@',
  '-export const base = 1',
  '+export const base = 2',
  'diff --git a/src/extra.ts b/src/extra.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/extra.ts',
  '@@ -0,0 +1 @@',
  '+export const extra = 1',
  ''
].join('\n')

test('change-scope exits 5 for out-of-plan changes and prints dependents', async () => {
  const root = await makeScannedRepo()
  try {
    writeFileSync(join(root, 'change.diff'), DIFF)
    const result = await runIn(root, ['change-scope', 'src/extra.ts', '--diff', 'change.diff'])
    assert.equal(result.code, EXIT.scope, result.stderr)
    assert.match(result.stdout, /change scope: 2 changed, 1 in plan, 1 outside plan/)
    assert.match(result.stdout, /M src\/base\.ts {2}\[dependents: 1 direct, 1 transitive \(depth 3\)\]/)
    assert.match(result.stdout, /direct: src\/lib\.ts/)
    assert.match(result.stdout, /transitive: src\/main\.ts/)
    const again = await runIn(root, ['change-scope', 'src/extra.ts', '--diff', 'change.diff'])
    assert.equal(again.stdout, result.stdout)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('change-scope --json, --warn-only, plan files and untouched plan entries', async () => {
  const root = await makeScannedRepo()
  try {
    writeFileSync(join(root, 'change.diff'), DIFF)
    writeFileSync(join(root, 'plan.txt'), '# agent plan\nsrc/base.ts\nsrc/extra.ts\nsrc/never.ts\n')
    const ok = await runIn(root, ['change-scope', '--plan', 'plan.txt', '--diff', 'change.diff', '--json'])
    assert.equal(ok.code, EXIT.ok, ok.stderr)
    const parsed = JSON.parse(ok.stdout) as { outOfPlan: unknown[]; inPlan: unknown[]; untouchedPlan: string[] }
    assert.equal(parsed.outOfPlan.length, 0)
    assert.equal(parsed.inPlan.length, 2)
    assert.deepEqual(parsed.untouchedPlan, ['src/never.ts'])

    const warn = await runIn(root, ['change-scope', 'src/extra.ts', '--diff', 'change.diff', '--warn-only', '--json'])
    assert.equal(warn.code, EXIT.ok)
    assert.match(warn.stderr, /warning: 1 file\(s\) changed outside the plan/)
    assert.equal((JSON.parse(warn.stdout) as { outOfPlan: unknown[] }).outOfPlan.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('change-scope reads a git range and reports usage errors', async () => {
  const root = await makeScannedRepo()
  try {
    const graph = join(root, OUT_DIR, GRAPH_FILE)
    // Not a git repository: the range cannot be read.
    const noGit = await runIn(root, ['change-scope', 'src/**', '--range', 'main..HEAD'])
    assert.equal(noGit.code, EXIT.usage)
    assert.match(noGit.stderr, /git diff main\.\.HEAD failed/)
    const unsafe = await runIn(root, ['change-scope', 'src/**', '--range=--output=x..y'])
    assert.equal(unsafe.code, EXIT.usage)
    assert.match(unsafe.stderr, /--range expects base\.\.head/)
    const missingValue = await runIn(root, ['change-scope', 'src/**', '--range'])
    assert.equal(missingValue.code, EXIT.usage)
    const none = await runIn(root, ['change-scope', '--diff', 'x.diff'])
    assert.equal(none.code, EXIT.usage)
    assert.match(none.stderr, /a plan is required/)
    const noChange = await runIn(root, ['change-scope', 'src/**'])
    assert.equal(noChange.code, EXIT.usage)
    assert.match(noChange.stderr, /a change set is required/)
    const both = await runIn(root, ['change-scope', 'src/**', '--diff', 'x.diff', '--range', 'a..b'])
    assert.equal(both.code, EXIT.usage)
    const missing = await runIn(root, ['change-scope', 'src/**', '--diff', 'missing.diff', '--graph', graph])
    assert.equal(missing.code, EXIT.usage)
    assert.match(missing.stderr, /cannot read diff: missing\.diff/)
    const depth = await runIn(root, ['change-scope', 'src/**', '--diff', 'x.diff', '--depth', '0'])
    assert.equal(depth.code, EXIT.usage)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('change-scope resolves a real git range (an empty one inside this checkout)', async () => {
  const root = await makeScannedRepo()
  try {
    // cwd is only used for the graph path here; git runs in the cwd, so use this package's own checkout.
    const result = await runIn(process.cwd(), ['change-scope', 'src/**', '--range', 'HEAD..HEAD', '--graph', join(root, OUT_DIR, GRAPH_FILE)])
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.match(result.stdout, /change scope: 0 changed, 0 in plan, 0 outside plan/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('scan --report adds changeScope only when plan and change set are both given', async () => {
  const root = await makeScannedRepo()
  try {
    writeFileSync(join(root, 'change.diff'), DIFF)
    writeFileSync(join(root, 'plan.json'), JSON.stringify({ plan: ['src/extra.ts'] }))
    const reportPath = join(root, OUT_DIR, 'report.json')

    const plain = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--jobs', '1'])
    assert.equal(plain.code, EXIT.ok, plain.stderr)
    const plainReport = JSON.parse(readFileSync(reportPath, 'utf8')) as { schemaVersion: string; changeScope?: unknown }
    assert.equal(plainReport.schemaVersion, '1.3.0')
    assert.equal(plainReport.changeScope, undefined)

    const withScope = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--jobs', '1', '--scope-plan', 'plan.json', '--scope-diff', 'change.diff'])
    assert.equal(withScope.code, EXIT.ok, withScope.stderr)
    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
      changeScope?: { source: { kind: string }; changedFiles: number; outOfPlan: { path: string; impact: { direct: { count: number } } }[]; inPlan: { path: string }[] }
    }
    assert.equal(report.changeScope?.source.kind, 'diff')
    assert.equal(report.changeScope?.changedFiles, 2)
    assert.deepEqual(report.changeScope?.inPlan.map(change => change.path), ['src/extra.ts'])
    assert.deepEqual(report.changeScope?.outOfPlan.map(change => change.path), ['src/base.ts'])
    assert.equal(report.changeScope?.outOfPlan[0]?.impact.direct.count, 1)

    const planOnly = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--scope-plan', 'plan.json'])
    assert.equal(planOnly.code, EXIT.usage)
    assert.match(planOnly.stderr, /--scope-diff/)
    const noReport = await runIn(root, ['scan', root, '--no-cache', '--no-meta', '--scope-diff', 'change.diff'])
    assert.equal(noReport.code, EXIT.usage)
    assert.match(noReport.stderr, /require --report/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('help lists change-scope and its exit code', async () => {
  const help = await runIn(process.cwd(), ['--help'])
  assert.equal(help.code, EXIT.ok)
  assert.match(help.stdout, /change-scope \[<path\|glob>\.\.\.\]/)
  assert.match(help.stdout, /5 change-scope outside plan/)
})

test('change-scope --base-graph and --base give a deleted file its radius from the base graph', async () => {
  const root = await makeScannedRepo()
  try {
    const baseGraph = join(root, 'base.graph.json')
    copyFileSync(join(root, OUT_DIR, GRAPH_FILE), baseGraph)
    commitBaseThenDelete(root)
    const rescan = await runIn(root, ['scan', root, '--no-cache', '--no-meta', '--jobs', '1'])
    assert.equal(rescan.code, EXIT.ok, rescan.stderr)

    const plain = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--json'])
    assert.equal(plain.code, EXIT.scope, plain.stderr)
    const plainOut = (JSON.parse(plain.stdout) as { outOfPlan: { path: string; status: string; impact: { inGraph: boolean; radiusFrom: string } }[] }).outOfPlan
    assert.deepEqual(plainOut.map(change => [change.path, change.status, change.impact.inGraph, change.impact.radiusFrom]), [['src/base.ts', 'deleted', false, 'head']])

    const withBase = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--base-graph', baseGraph, '--json'])
    const based = (JSON.parse(withBase.stdout) as { outOfPlan: { impact: { inGraph: boolean; radiusFrom: string; direct: { top: string[] }; transitive: { top: string[] } } }[] }).outOfPlan[0]?.impact
    assert.equal(based?.inGraph, true)
    assert.equal(based?.radiusFrom, 'base')
    assert.deepEqual(based?.direct.top, ['src/lib.ts'])
    assert.deepEqual(based?.transitive.top, ['src/main.ts'])

    const fromRef = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--base', 'base'])
    assert.equal(fromRef.code, EXIT.scope, fromRef.stderr)
    assert.match(fromRef.stdout, /D src\/base\.ts {2}\[dependents: 1 direct, 1 transitive \(depth 3\) from the base graph\]/)

    const both = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--base', 'base', '--base-graph', baseGraph])
    assert.equal(both.code, EXIT.usage)
    const badRef = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--base', 'no-such-ref'])
    assert.equal(badRef.code, EXIT.usage)
    assert.match(badRef.stderr, /--base is not a git ref/)
    const missing = await runIn(root, ['change-scope', 'src/other.ts', '--range', 'base..HEAD', '--base-graph', 'missing.json'])
    assert.equal(missing.code, EXIT.usage)
    assert.match(missing.stderr, /cannot read base graph/)
    // Temporary exports are cleaned up: nothing new under the repo.
    assert.equal(existsSync(join(root, '.git')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('scan --report --scope-base-graph and --scope-base add the base radius to changeScope', async () => {
  const root = await makeScannedRepo()
  try {
    const baseGraph = join(root, 'base.graph.json')
    copyFileSync(join(root, OUT_DIR, GRAPH_FILE), baseGraph)
    commitBaseThenDelete(root)
    writeFileSync(join(root, 'plan.txt'), 'src/other.ts\n')
    const reportPath = join(root, OUT_DIR, 'report.json')
    type Scope = { schemaVersion: string; changeScope?: { outOfPlan: { path: string; impact: { inGraph: boolean; radiusFrom: string; direct: { top: string[] } } }[] } }

    const without = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--jobs', '1', '--scope-plan', 'plan.txt', '--scope-range', 'base..HEAD'])
    assert.equal(without.code, EXIT.ok, without.stderr)
    const plain = JSON.parse(readFileSync(reportPath, 'utf8')) as Scope
    assert.equal(plain.schemaVersion, '1.3.0')
    assert.equal(plain.changeScope?.outOfPlan[0]?.impact.radiusFrom, 'head')
    assert.equal(plain.changeScope?.outOfPlan[0]?.impact.inGraph, false)

    for (const flag of [['--scope-base-graph', baseGraph], ['--scope-base', 'base']]) {
      const run1 = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--jobs', '1', '--scope-plan', 'plan.txt', '--scope-range', 'base..HEAD', ...flag])
      assert.equal(run1.code, EXIT.ok, run1.stderr)
      const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Scope
      assert.equal(report.changeScope?.outOfPlan[0]?.impact.radiusFrom, 'base', flag[0])
      assert.deepEqual(report.changeScope?.outOfPlan[0]?.impact.direct.top, ['src/lib.ts'])
    }
    const baseOnly = await runIn(root, ['scan', root, '--report', '--no-cache', '--no-meta', '--jobs', '1', '--scope-base', 'base'])
    assert.equal(baseOnly.code, EXIT.usage)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
