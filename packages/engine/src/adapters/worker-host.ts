/**
 * How the parse pool starts a parser isolate. Node uses `worker_threads` (node-worker-host.ts); a browser uses a
 * Web Worker. The pool only needs to post a message, hear replies, errors and exit, and terminate.
 */
export interface ParseWorkerHandle {
  postMessage(message: unknown): void
  onMessage(listener: (message: unknown) => void): void
  onError(listener: (error: Error) => void): void
  onExit(listener: () => void): void
  terminate(): Promise<unknown>
}

export interface ParseWorkerHost {
  spawn(): ParseWorkerHandle
}

/** The part of the DOM `Worker` this host uses. */
export interface WebWorkerLike {
  postMessage(message: unknown): void
  terminate(): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  addEventListener(type: 'error', listener: (event: { message?: string; preventDefault?(): void }) => void): void
}

/**
 * A host backed by Web Workers. `create` returns a worker that runs `startBrowserParseWorker`, for example
 * `() => new Worker(new URL('./parse-worker.js', import.meta.url), { type: 'module' })`.
 */
export function webWorkerHost(create: () => WebWorkerLike): ParseWorkerHost {
  return {
    spawn(): ParseWorkerHandle {
      const worker = create()
      const exitListeners: Array<() => void> = []
      let exited = false
      const exit = (): void => {
        if (exited) return
        exited = true
        for (const listener of exitListeners) listener()
      }
      return {
        postMessage: message => worker.postMessage(message),
        onMessage: listener => worker.addEventListener('message', event => listener(event.data)),
        onError: listener => worker.addEventListener('error', event => {
          event.preventDefault?.()
          listener(new Error(event.message ?? 'parse worker failed'))
          // An uncaught error leaves a Web Worker in an unknown state: stop it and report it gone, like a thread exit.
          worker.terminate()
          exit()
        }),
        onExit: listener => exitListeners.push(listener),
        terminate: async () => {
          worker.terminate()
          exit()
        }
      }
    }
  }
}
