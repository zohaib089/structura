import { Worker } from 'node:worker_threads'
import type { ParseWorkerHost } from './worker-host.js'

function workerLaunch(): { url: URL; execArgv: string[] } {
  const source = import.meta.url.endsWith('.ts')
  const tripwire = new URL(source ? './parse-tripwire.ts' : './parse-tripwire.js', import.meta.url)
  const execArgv = source ? ['--import', 'tsx', '--import', tripwire.href] : ['--import', tripwire.href]
  return {
    url: new URL(source ? './parse-worker.ts' : './parse-worker.js', import.meta.url),
    execArgv
  }
}

/** Parser isolates as `worker_threads` running parse-worker.ts, unref'd so they never keep the process alive. */
export const nodeWorkerHost: ParseWorkerHost = {
  spawn() {
    const launched = workerLaunch()
    const worker = new Worker(launched.url, { execArgv: launched.execArgv })
    worker.unref()
    return {
      postMessage: message => worker.postMessage(message),
      onMessage: listener => worker.on('message', listener),
      onError: listener => worker.on('error', listener),
      onExit: listener => worker.on('exit', () => listener()),
      terminate: () => worker.terminate()
    }
  }
}
