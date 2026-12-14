import type { GrammarSource } from './grammar-source.js'
import { createParseHandler, type ParseMessage, type WorkerReply } from './parse-worker-core.js'
import { TreeSitterRuntime } from './tree-sitter-runtime.js'

/** The part of a dedicated worker's global scope this entry uses. */
export interface WorkerScopeLike {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}

/**
 * Runs the parse loop inside a Web Worker. Call it from the worker module, with the grammars it should load:
 * `startBrowserParseWorker(urlGrammarSource(new URL('./grammars/', import.meta.url)))`.
 * Every buffer is still checked against the bundled SHA-256 pins.
 */
export function startBrowserParseWorker(source: GrammarSource, scope: WorkerScopeLike = globalThis as unknown as WorkerScopeLike): void {
  const runtime = new TreeSitterRuntime('parse-worker', { source })
  const handle = createParseHandler(runtime, () => 0, (reply: WorkerReply) => scope.postMessage(reply))
  scope.addEventListener('message', event => handle(event.data as ParseMessage))
}
