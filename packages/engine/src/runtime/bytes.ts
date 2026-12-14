/** Byte helpers that work without Node's `Buffer`. */

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

/**
 * Decodes UTF-8 like `Buffer.prototype.toString('utf8')`: invalid sequences become U+FFFD and a leading BOM is kept.
 */
export function utf8Decode(bytes: Uint8Array): string {
  return utf8.decode(bytes)
}

/** Decodes bytes as Latin-1 (one byte, one code point), like `Buffer.prototype.toString('latin1')`. */
export function latin1Decode(bytes: Uint8Array): string {
  let out = ''
  for (let index = 0; index < bytes.length; index += 1) out += String.fromCharCode(bytes[index]!)
  return out
}

const encoder = new TextEncoder()

export function utf8Encode(text: string): Uint8Array {
  return encoder.encode(text)
}

/** UTF-8 byte length, like `Buffer.byteLength(text)` (which it uses when present: it is native and faster). */
export function utf8ByteLength(text: string): number {
  const nodeBuffer = (globalThis as { Buffer?: { byteLength(text: string): number } }).Buffer
  if (nodeBuffer) return nodeBuffer.byteLength(text)
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

export function concatBytes(chunks: readonly Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1 && chunks[0]!.length === total) return chunks[0]!
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}
