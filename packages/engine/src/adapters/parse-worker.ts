import { parentPort } from 'node:worker_threads'
import '../runtime/node-platform.js'
import { isolateMemoryBytes } from './isolate-memory.js'
import { createParseHandler, type ParseMessage } from './parse-worker-core.js'
import { TreeSitterRuntime } from './tree-sitter-runtime.js'

/**
 * Parser isolate. WASM memory lives outside the V8 heap of the parent, so the parent recycles this
 * thread after a file or memory budget. Cancellation is the tree-sitter progress callback; the parent
 * calls `worker.terminate()` if this thread does not answer.
 */
const handle = createParseHandler(new TreeSitterRuntime('parse-worker'), isolateMemoryBytes, reply => parentPort?.postMessage(reply))
parentPort?.on('message', (message: ParseMessage) => handle(message))
