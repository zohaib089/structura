import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { AdapterLoadError } from './adapters/adapter.js'
import { createParseHandler, type ParseMessage } from './adapters/parse-worker-core.js'
import { ParsePool } from './adapters/pool.js'
import { TreeSitterRuntime } from './adapters/tree-sitter-runtime.js'
import { webWorkerHost, type ParseWorkerHost, type WebWorkerLike } from './adapters/worker-host.js'
import {
  browserScan,
  bytesGrammarSource,
  createMemorySourceFs,
  GRAMMAR_IDS,
  urlGrammarSource,
  type GrammarBytes,
  type GrammarSource
} from './browser-scan.js'
import { currentPlatform, installPlatform } from './runtime/platform.js'
import { OUT_DIR } from './brand.js'
import { scanRepository } from './scan/scan.js'

const requireFromHere = createRequire(import.meta.url)
const FIXTURES = fileURLToPath(new URL('../../test-fixtures/', import.meta.url))

function grammarBytes(): GrammarBytes {
  const grammars: GrammarBytes['grammars'] = {}
  for (const id of GRAMMAR_IDS) grammars[id] = readFileSync(requireFromHere.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${id}.wasm`))
  return { core: readFileSync(requireFromHere.resolve('web-tree-sitter/web-tree-sitter.wasm')), grammars }
}

function memoryTree(root: string, mount: string): ReturnType<typeof createMemorySourceFs> {
  const files: Record<string, Uint8Array> = {}
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) visit(abs)
      else if (entry.isFile()) files[`${mount}/${relative(root, abs).split('\\').join('/')}`] = readFileSync(abs)
    }
  }
  visit(root)
  return createMemorySourceFs({ files })
}

/** Runs `body` with no default platform, so any code path that falls back to Node defaults throws. */
async function withoutDefaultPlatform<T>(body: () => Promise<T>): Promise<T> {
  const saved = currentPlatform()
  installPlatform(undefined)
  try {
    return await body()
  } finally {
    installPlatform(saved)
  }
}

const cases = readdirSync(FIXTURES, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .filter(name => {
    try {
      return readdirSync(join(FIXTURES, name, 'repo')).length > 0
    } catch {
      return false
    }
  })
  .sort()

test('browser-scan produces a byte-identical graph to the Node scan on every corpus fixture', async () => {
  assert.ok(cases.length >= 10, `expected the corpus fixtures, found ${cases.length}`)
  const grammars = bytesGrammarSource(grammarBytes())
  const workDir = mkdtempSync(join(tmpdir(), 'browser-scan-node-'))
  try {
    for (const name of cases) {
      // A clean copy (no output folder from an earlier corpus run); both scans use the default output folder.
      const diskRoot = join(workDir, name)
      cpSync(join(FIXTURES, name, 'repo'), diskRoot, { recursive: true, filter: source => basename(source) !== OUT_DIR })
      const fs = memoryTree(diskRoot, '/repo')
      const nodeOutput = await scanRepository(diskRoot, { noCache: true, metaPath: null, receiptPath: null })
      const browserOutput = await withoutDefaultPlatform(() => browserScan('/repo', { fs, grammars }))
      assert.equal(browserOutput.graphJson, nodeOutput.graphJson, `${name}: graph differs`)
      assert.equal(browserOutput.runPath, undefined)
      assert.equal(browserOutput.receiptPath, undefined)
      assert.equal(browserOutput.run.version, nodeOutput.run.version)
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
})

test('browser-scan keeps the SHA-256 pin check: tampered grammar bytes are refused', async () => {
  const bytes = grammarBytes()
  const tampered = new Uint8Array(bytes.grammars.python!)
  tampered[tampered.length - 1] ^= 0xff
  const fs = createMemorySourceFs({ files: { '/repo/main.py': 'import os\n' } })
  const runtime = new TreeSitterRuntime('pin-test', { source: bytesGrammarSource({ ...bytes, grammars: { ...bytes.grammars, python: tampered } }) })
  await assert.rejects(runtime.getParser('python'), (error: unknown) => error instanceof AdapterLoadError && error.code === 'GRAMMAR_INTEGRITY')
  await assert.rejects(
    browserScan('/repo', { fs, grammars: bytesGrammarSource({ ...bytes, grammars: { ...bytes.grammars, python: tampered } }) }),
    (error: unknown) => error instanceof Error && /does not match grammars\.manifest\.json/.test(error.message)
  )
})

test('urlGrammarSource fetches from a base URL and still verifies each file', async () => {
  const bytes = grammarBytes()
  const served = new Map<string, Uint8Array>([['https://cdn.test/g/web-tree-sitter.wasm', bytes.core]])
  for (const id of GRAMMAR_IDS) served.set(`https://cdn.test/g/tree-sitter-${id}.wasm`, bytes.grammars[id]!)
  const fetched: string[] = []
  const fetch = async (url: string) => {
    fetched.push(url)
    const body = served.get(url)
    return { ok: body !== undefined, status: body ? 200 : 404, arrayBuffer: async () => (body ?? new Uint8Array()).slice().buffer as ArrayBuffer }
  }
  const source: GrammarSource = urlGrammarSource('https://cdn.test/g', { fetch })
  const parser = await new TreeSitterRuntime('url-test', { source }).getParser('typescript')
  assert.ok(parser.parse('export const a = 1\n'))
  assert.ok(fetched.includes('https://cdn.test/g/tree-sitter-typescript.wasm'))
  const missing = urlGrammarSource({ core: 'https://cdn.test/g/web-tree-sitter.wasm', grammars: { python: 'https://cdn.test/nope.wasm' } }, { fetch })
  await assert.rejects(new TreeSitterRuntime('url-test', { source: missing }).getParser('python'), (error: unknown) => error instanceof AdapterLoadError && error.code === 'WASM_NOT_FOUND')
})

/** A Web Worker stand-in: the parse loop runs on this thread behind the Web Worker message API. */
function fakeWebWorker(source: GrammarSource, log: string[]): WebWorkerLike {
  const listeners: { message: Array<(event: { data: unknown }) => void>; error: Array<(event: { message?: string }) => void> } = { message: [], error: [] }
  const handle = createParseHandler(new TreeSitterRuntime('fake-web-worker', { source }), () => 0, reply => {
    queueMicrotask(() => { for (const listener of listeners.message) listener({ data: reply }) })
  })
  return {
    postMessage: message => {
      log.push('post')
      handle(message as ParseMessage)
    },
    terminate: () => log.push('terminate'),
    addEventListener: ((type: 'message' | 'error', listener: never) => { listeners[type].push(listener) }) as WebWorkerLike['addEventListener']
  }
}

test('the parse pool runs on a Web Worker host and the browser scan uses it', async () => {
  const log: string[] = []
  const grammars = bytesGrammarSource(grammarBytes())
  const host: ParseWorkerHost = webWorkerHost(() => fakeWebWorker(grammars, log))
  const pool = new ParsePool(1, { workerMaxFiles: 2, workerMaxMemoryBytes: Number.MAX_SAFE_INTEGER }, host)
  const limits = { maxIdentifierLength: 64, maxSymbolsPerFile: 100, maxEdgesPerFile: 100 }
  for (let index = 0; index < 3; index += 1) {
    const outcome = await pool.parse({ grammar: 'typescript', content: `import x from './x${index}'\n`, limits, timeoutMs: 5_000 })
    assert.equal(outcome.ok, true)
  }
  await pool.shutdown()
  assert.ok(log.filter(entry => entry === 'terminate').length >= 1, 'a worker past workerMaxFiles is terminated and replaced')

  const fs = createMemorySourceFs({ files: { '/repo/a.ts': "import { b } from './b'\nexport const a = b\n", '/repo/b.ts': 'export const b = 1\n', '/repo/m.py': 'import os\n' } })
  const inProcess = await browserScan('/repo', { fs, grammars })
  const viaWorkers = await withoutDefaultPlatform(() => browserScan('/repo', { fs, grammars, parseWorkers: webWorkerHost(() => fakeWebWorker(grammars, log)) }))
  assert.equal(viaWorkers.graphJson, inProcess.graphJson)
})

test('a Web Worker error is reported to the pool as a crash and the worker is stopped', async () => {
  let errorListener: ((event: { message?: string; preventDefault?(): void }) => void) | undefined
  let terminated = 0
  const worker: WebWorkerLike = {
    postMessage: () => errorListener?.({ message: 'boom', preventDefault: () => undefined }),
    terminate: () => { terminated += 1 },
    addEventListener: ((type: string, listener: never) => { if (type === 'error') errorListener = listener }) as WebWorkerLike['addEventListener']
  }
  const pool = new ParsePool(1, { workerMaxFiles: 10, workerMaxMemoryBytes: Number.MAX_SAFE_INTEGER }, webWorkerHost(() => worker))
  const outcome = await pool.parse({ grammar: 'typescript', content: 'x', limits: { maxIdentifierLength: 64, maxSymbolsPerFile: 10, maxEdgesPerFile: 10 }, timeoutMs: 1_000 })
  assert.deepEqual(outcome, { ok: false, reason: 'parser-error', message: 'boom' })
  assert.equal(terminated, 1)
  await pool.shutdown()
})
