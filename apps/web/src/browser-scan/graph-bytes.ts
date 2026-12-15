/**
 * Turns the scanned graph into UTF-8 JSON bytes without ever building the whole text as one string, so a graph
 * bigger than the JavaScript string limit (about 512 MiB) can still leave the worker.
 *
 * The text is plain JSON (the viewer parses it with JSON.parse). Small pieces are joined into blocks of about
 * 1 MiB, each block is encoded, and the blocks are copied into one byte array.
 */
const BLOCK_CHARS = 1024 * 1024

export function graphToJsonBytes(graph: unknown): Uint8Array {
  const encoder = new TextEncoder()
  const blocks: Uint8Array[] = []
  let pending: string[] = []
  let pendingChars = 0
  let total = 0
  const flush = (): void => {
    if (pending.length === 0) return
    const bytes = encoder.encode(pending.join(''))
    blocks.push(bytes)
    total += bytes.length
    pending = []
    pendingChars = 0
  }
  const add = (text: string): void => {
    pending.push(text)
    pendingChars += text.length
    if (pendingChars >= BLOCK_CHARS) flush()
  }
  writeJson(graph, add)
  add('\n')
  flush()
  const out = new Uint8Array(total)
  let offset = 0
  for (const block of blocks) {
    out.set(block, offset)
    offset += block.length
  }
  return out
}

function writeJson(value: unknown, add: (text: string) => void): void {
  if (value === null || typeof value !== 'object') {
    // undefined, functions and symbols become null only inside arrays, as JSON.stringify does.
    add(JSON.stringify(value) ?? 'null')
    return
  }
  const maybeToJson = (value as { toJSON?: unknown }).toJSON
  if (typeof maybeToJson === 'function') {
    writeJson((maybeToJson as () => unknown).call(value), add)
    return
  }
  if (Array.isArray(value)) {
    add('[')
    for (let i = 0; i < value.length; i += 1) {
      if (i > 0) add(',')
      const item = value[i]
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') add('null')
      else writeJson(item, add)
    }
    add(']')
    return
  }
  add('{')
  let first = true
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue
    if (!first) add(',')
    first = false
    add(JSON.stringify(key))
    add(':')
    writeJson(item, add)
  }
  add('}')
}

/** True when an error is the engine saying the graph does not fit in one JavaScript string. */
export function isGraphTooLargeError(error: unknown): boolean {
  if (error instanceof RangeError) return true
  return error instanceof Error && /too large to hold as one string|Invalid string length/i.test(error.message)
}
