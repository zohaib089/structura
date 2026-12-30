import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { EXIT, run } from './run.js'
import { handleOutputErrors } from './output-errors.js'

const here = dirname(fileURLToPath(import.meta.url))

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'cli-hardening-'))
  const root = join(base, 'repo')
  mkdirSync(root)
  writeFileSync(join(root, 'a.ts'), 'export const a = 1\n')
  let stdout = ''
  let stderr = ''
  const io = {
    stdout: (text: string) => { stdout += text },
    stderr: (text: string) => { stderr += text },
    cwd: base
  }
  return {
    base, root, io,
    stdout: () => stdout,
    stderr: () => stderr,
    clear: () => { stdout = ''; stderr = '' },
    cleanup: () => rmSync(base, { recursive: true, force: true })
  }
}

test('CLI exits quietly with 0 when stdout or stderr is a closed pipe', async () => {
  for (const name of ['stdout', 'stderr'] as const) {
    const written: unknown[] = []
    const makeStream = () => Object.assign(new EventEmitter(), {
      write: ((chunk: unknown) => {
        written.push(chunk)
        return true
      }) as typeof process.stdout.write
    })
    const streams = { stdout: makeStream(), stderr: makeStream() }
    let cleaned = 0
    let finished!: (code: number) => void
    const exited = new Promise<number>(resolve => { finished = resolve })
    const codes: number[] = []
    const closed = handleOutputErrors([streams.stdout, streams.stderr], async () => { cleaned++ }, code => {
      codes.push(code)
      finished(code)
    })

    const fatal = Object.assign(new Error('output failure'), { code: 'EIO' })
    assert.throws(() => streams[name].emit('error', fatal), error => error === fatal)
    assert.equal(closed(), false)

    const pipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
    streams[name].emit('error', pipe)
    streams.stdout.emit('error', pipe)
    streams.stderr.emit('error', pipe)
    assert.equal(closed(), true)
    let callbacks = 0
    streams.stdout.write('more output', () => { callbacks++ })
    streams.stderr.write('more errors', 'utf8', () => { callbacks++ })
    assert.equal(await exited, 0)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(codes, [0])
    assert.equal(cleaned, 1)
    assert.equal(callbacks, 2)
    assert.deepEqual(written, [])
  }
})

test('scan rejects non-positive and non-integer numeric limits as usage errors', async () => {
  const f = fixture()
  try {
    for (const flag of ['--max-files', '--max-file-size', '--parse-timeout', '--max-depth', '--jobs']) {
      for (const value of ['-5', '0', '00', '1.5', 'abc', '', '-1.5']) {
        for (const args of [[flag, value], [`${flag}=${value}`]]) {
          f.clear()
          const code = await run(['scan', f.root, '--no-cache', ...args], f.io)
          assert.equal(code, EXIT.usage, args.join(' '))
          assert.equal(f.stderr(), `${flag} expects a positive integer\n`, args.join(' '))
          assert.equal(f.stdout(), '')
        }
      }
    }
    f.clear()
    assert.equal(await run(['scan', f.root, '--max-files'], f.io), EXIT.usage)
    assert.equal(f.stderr(), '--max-files expects a positive integer\n')

    f.clear()
    assert.equal(await run(['scan', f.root, '--out', join(f.base, 'out'), '--no-cache', '--max-files', '10'], f.io), EXIT.ok)
  } finally {
    f.cleanup()
  }
})

test('scan --out reports existing files and file parents with a one-line error', async () => {
  const f = fixture()
  try {
    const file = join(f.base, 'outfile')
    writeFileSync(file, 'keep\n')
    for (const out of [file, join(file, 'nested'), join(file, 'nested', 'graph.json')]) {
      f.clear()
      assert.equal(await run(['scan', f.root, '--out', out, '--no-cache'], f.io), EXIT.usage)
      assert.equal(f.stdout(), '')
      assert.match(f.stderr(), /--out/)
      assert.match(f.stderr(), /directory/)
      assert.equal(f.stderr().trimEnd().split('\n').length, 1)
      assert.doesNotMatch(f.stderr(), /ENOTDIR|at .*scan/)
    }
    assert.equal(readFileSync(file, 'utf8'), 'keep\n')

    f.clear()
    assert.equal(await run(['scan', f.root, '--out', join(f.base, 'new', 'dir'), '--no-cache'], f.io), EXIT.ok)
    f.clear()
    const graph = join(f.base, 'new', 'graph.json')
    assert.equal(await run(['scan', f.root, '--out', graph, '--no-cache'], f.io), EXIT.ok)
    assert.equal(await run(['scan', f.root, '--out', graph, '--no-cache'], f.io), EXIT.ok)
  } finally {
    f.cleanup()
  }
})

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
const cannotRestrict = isRoot || process.platform === 'win32'
test('scan reports an unreadable directory as permission-denied', {
  skip: cannotRestrict ? 'requires a non-root user on a POSIX system' : false
}, async () => {
  const f = fixture()
  const sub = join(f.root, 'sub')
  mkdirSync(sub)
  writeFileSync(join(sub, 'b.ts'), 'export {}\n')
  try {
    chmodSync(sub, 0o000)
    const out = join(f.base, 'out')
    assert.equal(await run(['scan', f.root, '--out', out, '--no-cache', '--json'], f.io), EXIT.ok)
    const graph = JSON.parse(readFileSync(join(out, 'graph.json'), 'utf8')) as {
      coverage: { skipped: Array<{ reason: string; count: number }> }
    }
    assert.ok(graph.coverage.skipped.some(item => item.reason === 'permission-denied' && item.count === 1),
      JSON.stringify(graph.coverage))
    assert.ok(!graph.coverage.skipped.some(item => item.reason === 'not-regular-file'))
    assert.match(f.stderr(), /permission-denied/)
  } finally {
    chmodSync(sub, 0o755)
    f.cleanup()
  }
})

test('root build compiles CLI workspace dependencies before the CLI', () => {
  const root = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8')) as { scripts: { build: string } }
  const cli = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')) as { dependencies: Record<string, string> }
  const steps = root.scripts.build.split('&&').map(step => step.trim())
  const cliIndex = steps.indexOf('npm run build -w packages/cli')
  assert.ok(cliIndex >= 0)
  for (const [name, value] of Object.entries(cli.dependencies)) {
    if (!value.startsWith('file:../')) continue
    const workspace = `packages/${value.slice('file:../'.length)}`
    const index = steps.indexOf(`npm run build -w ${workspace}`)
    assert.ok(index >= 0 && index < cliIndex, `${name} must be built before the CLI`)
  }
  assert.ok(steps.indexOf('npm run build -w packages/source-ingest') < steps.indexOf('npm run build -w packages/scan-analysis'))
})
