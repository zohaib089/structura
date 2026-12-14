import { AdapterLoadError, type AdapterParseOutcome, type ExtractLimits } from './adapter.js'
import { parseSource } from './parse-source.js'
import type { ExtractContext } from './ts-js/extract.js'
import type { GrammarId, TreeSitterRuntime } from './tree-sitter-runtime.js'

export interface ParseMessage {
  id: number
  grammar: GrammarId
  content: string
  limits: ExtractLimits
  timeoutMs: number
  memoryLimitBytes: number
  context?: ExtractContext
}

export interface WorkerReply {
  id: number
  outcome: AdapterParseOutcome
  memory: number
  files: number
  fatal?: boolean
  code?: string
  adapterId?: string
}

/** The message loop of a parser isolate, shared by the `worker_threads` script and the Web Worker entry. */
export function createParseHandler(
  runtime: TreeSitterRuntime,
  memory: () => number,
  post: (reply: WorkerReply) => void
): (message: ParseMessage) => void {
  let files = 0
  return message => {
    void (async () => {
      const reply = (partial: Omit<WorkerReply, 'id' | 'memory' | 'files'>): void => {
        post({ id: message.id, memory: memory(), files, ...partial } satisfies WorkerReply)
      }
      try {
        const outcome = await parseSource(runtime, message.grammar, message.content, message.limits, message.timeoutMs, message.memoryLimitBytes, message.context)
        files += 1
        reply({ outcome })
      } catch (error) {
        const fatal = error instanceof AdapterLoadError
        reply({
          outcome: { ok: false, reason: 'parser-error', message: error instanceof Error ? error.message : String(error) },
          ...(fatal ? { fatal: true, code: error.code, adapterId: error.adapterId } : {})
        })
      }
    })()
  }
}
