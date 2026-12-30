import { EventEmitter } from 'node:events'

interface OutputStream extends EventEmitter {
  write: typeof process.stdout.write
}

/** Stop writing to either output stream when the reader closes its pipe. */
export function handleOutputErrors(
  streams: readonly [OutputStream, OutputStream],
  cleanup: () => Promise<unknown>,
  exit: (code: number) => void
): () => boolean {
  let closed = false
  for (const stream of streams) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error
      if (closed) return
      closed = true
      const discard = ((_chunk: unknown, encoding?: unknown, callback?: unknown) => {
        const done = typeof encoding === 'function' ? encoding : callback
        if (typeof done === 'function') queueMicrotask(() => done())
        return true
      }) as typeof process.stdout.write
      for (const output of streams) output.write = discard
      void Promise.resolve().then(cleanup).catch(() => undefined).finally(() => exit(0))
    })
  }
  return () => closed
}
