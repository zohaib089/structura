import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { GraphReadError, GRAPH_SCHEMA_VERSION, readGraph, serializeGraph } from '@atlasmith/engine'
import { omitDocSummaries } from '../workers/scan-worker.js'

export const DEFAULT_WORKER_PARSE_THRESHOLD_BYTES = 256 * 1024
export const DEFAULT_WORKER_PARSE_TIMEOUT_MS = 10_000

export interface ParseBrowserGraphOptions {
  maxLength: number
  maxNodes: number
  maxEdges: number
  workerThresholdBytes?: number
  workerTimeoutMs?: number
  /** Internal test hook to simulate a hung worker. */
  __testWorkerScript?: string
}

export type ParseBrowserGraphResult =
  | { ok: true; stored: unknown }
  | { ok: false; status: 400 | 408 | 413; message: string; issues?: Array<{ path: string; message: string }> }

/** Strips arbitrary `extensions` bags from uploaded graphs so unattested uploads cannot store arbitrary JSON. */
export function omitExtensions(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (const item of value) omitExtensions(item)
    return value
  }
  if (value !== null && typeof value === 'object') {
    delete (value as Record<string, unknown>).extensions
    for (const child of Object.values(value as Record<string, unknown>)) omitExtensions(child)
  }
  return value
}

export function parseBrowserGraphSync(
  text: string,
  limits: { maxLength: number; maxNodes: number; maxEdges: number }
): ParseBrowserGraphResult {
  let graph
  try {
    const read = readGraph(text, { maxLength: limits.maxLength })
    if (read.newerMinor) {
      return {
        ok: false,
        status: 400,
        message: `schemaVersion ${read.version} is newer than this server supports (${GRAPH_SCHEMA_VERSION}).`
      }
    }
    graph = read.graph
  } catch (error) {
    if (error instanceof GraphReadError) {
      return {
        ok: false,
        status: 400,
        message: 'The uploaded graph is not a valid graph.json document.',
        issues: error.issues.map(issue => ({ path: issue.path, message: issue.message }))
      }
    }
    return { ok: false, status: 400, message: 'The uploaded graph is not a valid graph.json document.' }
  }
  if (graph.nodes.length > limits.maxNodes) {
    return { ok: false, status: 413, message: `The graph has more than ${limits.maxNodes} nodes.` }
  }
  if (graph.edges.length > limits.maxEdges) {
    return { ok: false, status: 413, message: `The graph has more than ${limits.maxEdges} edges.` }
  }
  const stored = omitExtensions(omitDocSummaries(JSON.parse(serializeGraph(graph)) as unknown))
  return { ok: true, stored }
}

const WORKER_SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads');

function omitDocSummaries(graph) {
  if (graph === null || typeof graph !== 'object') return graph;
  const nodes = graph.nodes;
  if (!Array.isArray(nodes)) return graph;
  for (const node of nodes) {
    if (node !== null && typeof node === 'object' && 'docSummary' in node) delete node.docSummary;
  }
  return graph;
}

function omitExtensions(value) {
  if (Array.isArray(value)) {
    for (const item of value) omitExtensions(item);
    return value;
  }
  if (value !== null && typeof value === 'object') {
    delete value.extensions;
    for (const child of Object.values(value)) omitExtensions(child);
  }
  return value;
}

(async () => {
  const { text, maxLength, maxNodes, maxEdges, engineUrl } = workerData;
  const engine = await import(engineUrl);
  let graph;
  try {
    const read = engine.readGraph(text, { maxLength });
    if (read.newerMinor) {
      parentPort.postMessage({
        ok: false,
        status: 400,
        message: 'schemaVersion ' + read.version + ' is newer than this server supports (' + engine.GRAPH_SCHEMA_VERSION + ').'
      });
      return;
    }
    graph = read.graph;
  } catch (error) {
    if (error instanceof engine.GraphReadError) {
      parentPort.postMessage({
        ok: false,
        status: 400,
        message: 'The uploaded graph is not a valid graph.json document.',
        issues: error.issues.map(i => ({ path: String(i.path ?? ''), message: String(i.message ?? '') }))
      });
      return;
    }
    parentPort.postMessage({ ok: false, status: 400, message: 'The uploaded graph is not a valid graph.json document.' });
    return;
  }
  if (graph.nodes.length > maxNodes) {
    parentPort.postMessage({ ok: false, status: 413, message: 'The graph has more than ' + maxNodes + ' nodes.' });
    return;
  }
  if (graph.edges.length > maxEdges) {
    parentPort.postMessage({ ok: false, status: 413, message: 'The graph has more than ' + maxEdges + ' edges.' });
    return;
  }
  const stored = omitExtensions(omitDocSummaries(JSON.parse(engine.serializeGraph(graph))));
  parentPort.postMessage({ ok: true, stored });
})().catch(() => {
  parentPort.postMessage({ ok: false, status: 400, message: 'The uploaded graph could not be parsed.' });
});
`

let cachedEngineUrl: string | null = null
function resolveEngineUrl(): string {
  if (cachedEngineUrl) return cachedEngineUrl
  // Works in both tsx and compiled CommonJS dist/ without relying on process.cwd().
  cachedEngineUrl = pathToFileURL(require.resolve('@atlasmith/engine')).href
  return cachedEngineUrl
}

function parseBrowserGraphInWorker(
  text: string,
  options: { maxLength: number; maxNodes: number; maxEdges: number; timeoutMs: number; script?: string }
): Promise<ParseBrowserGraphResult> {
  return new Promise(resolve => {
    let settled = false
    const finish = (result: ParseBrowserGraphResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const worker = new Worker(options.script ?? WORKER_SCRIPT, {
      eval: true,
      workerData: {
        text,
        maxLength: options.maxLength,
        maxNodes: options.maxNodes,
        maxEdges: options.maxEdges,
        engineUrl: resolveEngineUrl()
      }
    })

    const timer = setTimeout(() => {
      void worker.terminate()
      finish({ ok: false, status: 408, message: 'Graph validation timed out.' })
    }, options.timeoutMs)

    worker.once('message', (message: ParseBrowserGraphResult) => {
      void worker.terminate()
      finish(message)
    })
    worker.once('error', () => {
      void worker.terminate()
      finish({ ok: false, status: 400, message: 'The uploaded graph could not be parsed.' })
    })
    worker.once('exit', () => {
      finish({ ok: false, status: 400, message: 'The uploaded graph could not be parsed.' })
    })
  })
}

/**
 * Validates and canonicalizes a browser-uploaded graph.json document.
 * Payloads at or above `workerThresholdBytes` (default 256 KiB) run on a worker thread with a timeout
 * so large uploads never block the API event loop.
 */
export async function parseBrowserGraph(
  text: string,
  options: ParseBrowserGraphOptions
): Promise<ParseBrowserGraphResult> {
  const threshold = options.workerThresholdBytes ?? DEFAULT_WORKER_PARSE_THRESHOLD_BYTES
  if (Buffer.byteLength(text, 'utf8') < threshold && !options.__testWorkerScript) {
    return parseBrowserGraphSync(text, options)
  }
  return parseBrowserGraphInWorker(text, {
    maxLength: options.maxLength,
    maxNodes: options.maxNodes,
    maxEdges: options.maxEdges,
    timeoutMs: options.workerTimeoutMs ?? DEFAULT_WORKER_PARSE_TIMEOUT_MS,
    script: options.__testWorkerScript
  })
}
