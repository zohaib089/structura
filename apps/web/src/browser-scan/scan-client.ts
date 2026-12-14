import type { ScanReply, ScanRequest } from './protocol'

/** Runs one scan in its own Web Worker. Cancel terminates the worker, so nothing keeps running. */
export function startScan(request: ScanRequest, onProgress: (reply: Extract<ScanReply, { type: 'progress' }>) => void): { promise: Promise<Exclude<ScanReply, { type: 'progress' }> | null>; cancel: () => void } {
  const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
  let settle: (reply: Exclude<ScanReply, { type: 'progress' }> | null) => void = () => undefined
  const promise = new Promise<Exclude<ScanReply, { type: 'progress' }> | null>(resolve => {
    settle = resolve
  })
  worker.onmessage = (event: MessageEvent<ScanReply>) => {
    if (event.data.type === 'progress') {
      onProgress(event.data)
      return
    }
    worker.terminate()
    settle(event.data)
  }
  worker.onerror = event => {
    worker.terminate()
    settle({ type: 'failed', message: event.message || 'The scan stopped unexpectedly.' })
  }
  worker.postMessage(request)
  return {
    promise,
    cancel: () => {
      worker.terminate()
      settle(null)
    }
  }
}
