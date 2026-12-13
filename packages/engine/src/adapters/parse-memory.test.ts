import assert from 'node:assert/strict'
import test from 'node:test'
import { isolateMemoryBytes } from './isolate-memory.js'
import { ParsePool } from './pool.js'
import { parseSource } from './parse-source.js'
import { TreeSitterRuntime } from './tree-sitter-runtime.js'

test('memory ceiling yields memory-limit', async () => {
  const runtime = new TreeSitterRuntime('memory-test')
  const used = isolateMemoryBytes()
  const outcome = await parseSource(
    runtime,
    'typescript',
    'export const value = 1\n',
    { maxIdentifierLength: 256, maxSymbolsPerFile: 100, maxEdgesPerFile: 100 },
    60_000,
    used - 1
  )
  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.equal(outcome.reason, 'memory-limit')
})

test('a busy parent process does not use up a worker memory budget', async () => {
  // The worker gets a 256 MiB budget while this thread holds 600 MiB of buffers, so process RSS is far over it.
  const hog = Buffer.alloc(600 * 1024 * 1024, 1)
  const budget = 256 * 1024 * 1024
  assert.ok(process.memoryUsage().rss > budget)
  const pool = new ParsePool(1, { workerMaxFiles: 1000, workerMaxMemoryBytes: budget })
  try {
    const limits = { maxIdentifierLength: 256, maxSymbolsPerFile: 100, maxEdgesPerFile: 100 }
    for (let index = 0; index < 5; index += 1) {
      const outcome = await pool.parse({ grammar: 'typescript', content: `export const value${index} = ${index}\n`, limits, timeoutMs: 30_000, memoryLimitBytes: budget })
      assert.equal(outcome.ok, true, `file ${index}`)
    }
    // The same worker served every file: it was not recycled for the parent's memory.
    assert.equal(pool.workerSpawnCount, 1)
  } finally {
    await pool.shutdown()
    assert.ok(hog.length > 0)
  }
})

test('a worker is still limited by its own memory', async () => {
  const pool = new ParsePool(1, { workerMaxFiles: 1000, workerMaxMemoryBytes: 1024 * 1024 })
  try {
    const outcome = await pool.parse({
      grammar: 'typescript',
      content: 'export const value = 1\n',
      limits: { maxIdentifierLength: 256, maxSymbolsPerFile: 100, maxEdgesPerFile: 100 },
      timeoutMs: 30_000,
      memoryLimitBytes: 1024 * 1024
    })
    assert.equal(outcome.ok, false)
    if (!outcome.ok) assert.equal(outcome.reason, 'memory-limit')
  } finally {
    await pool.shutdown()
  }
})
