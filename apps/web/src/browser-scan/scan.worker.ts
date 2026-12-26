import { browserScan, urlGrammarSource } from '@atlasmith/engine/browser-scan'
import coreWasmUrl from 'web-tree-sitter/web-tree-sitter.wasm?url'
import javascriptWasmUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm?url'
import pythonWasmUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm?url'
import tsxWasmUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm?url'
import typescriptWasmUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm?url'
import { collectFromDirectoryHandle, collectFromFileList } from './collect'
import { graphToJsonBytes, isGraphTooLargeError } from './graph-bytes'
import { ScanInputError } from './errors'
import type { ScanInput } from './input'
import { browserScanLimits } from './limits'
import type { ScanReply, ScanRequest } from './protocol'
import { createFileSourceFs } from './source-fs'
import { resolveBrowserScanFilesWithRules } from './workspace-rules-inject'
import { readZip, zipProjectName } from './zip'

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  location: { href: string }
}

const scope = globalThis as unknown as WorkerScope
const send = (reply: ScanReply, transfer?: Transferable[]): void => scope.postMessage(reply, transfer)

const abs = (url: string): string => new URL(url, scope.location.href).href

async function listInput(request: ScanRequest): Promise<ScanInput> {
  const limits = browserScanLimits()
  if (request.kind === 'files') return collectFromFileList(request.files, limits)
  if (request.kind === 'directory') return collectFromDirectoryHandle(request.handle as unknown as Parameters<typeof collectFromDirectoryHandle>[0], limits)
  const bytes = new Uint8Array(await request.file.arrayBuffer())
  const zip = readZip(bytes, limits)
  return { ...zip, name: zip.rootFolder ?? zipProjectName(request.file.name) }
}

async function run(request: ScanRequest): Promise<void> {
  const started = performance.now()
  send({ type: 'progress', phase: 'listing', read: 0, total: 0 })
  const input = await listInput(request)
  const { files: scanFiles, rulesSource } = resolveBrowserScanFilesWithRules(input.files, request.workspaceRulesYaml, request.savedRulesSource)
  const total = scanFiles.length
  let read = 0
  let lastSent = 0
  const fs = createFileSourceFs(scanFiles, input.name, () => {
    read += 1
    const now = performance.now()
    if (now - lastSent > 80) {
      lastSent = now
      send({ type: 'progress', phase: 'reading', read, total })
    }
  })
  send({ type: 'progress', phase: 'reading', read: 0, total })
  const grammars = urlGrammarSource({
    core: abs(coreWasmUrl),
    grammars: { typescript: abs(typescriptWasmUrl), tsx: abs(tsxWasmUrl), javascript: abs(javascriptWasmUrl), python: abs(pythonWasmUrl) }
  })
  const output = await browserScan(fs.root, { fs, grammars })
  send({ type: 'progress', phase: 'building', read: total, total })
  // Serialise the graph object to bytes in pieces. output.graphJson would join it into one string, which fails
  // past about 512 MiB.
  const graphBytes = graphToJsonBytes(output.graph)
  send({
    type: 'done',
    graphBytes,
    stats: {
      name: input.name,
      // Files the engine actually opened. The rest were skipped before reading (ignored, sensitive) or by the engine's own rules.
      files: read,
      bytes: input.files.reduce((sum, file) => sum + file.size, 0),
      skipped: input.skipped.total + Math.max(total - read, 0),
      sensitive: input.skipped.sensitive,
      elapsedMs: Math.round(performance.now() - started),
      rulesSource
    }
  }, [graphBytes.buffer])
}

scope.addEventListener('message', event => {
  void run(event.data as ScanRequest).catch((error: unknown) => {
    if (error instanceof ScanInputError) {
      const { code, count, limit, bytes, path } = error
      send({ type: 'input-error', code, ...(count !== undefined ? { count } : {}), ...(limit !== undefined ? { limit } : {}), ...(bytes !== undefined ? { bytes } : {}), ...(path !== undefined ? { path } : {}) })
    } else if (isGraphTooLargeError(error)) {
      send({ type: 'graph-too-large' })
    } else {
      send({ type: 'failed', message: error instanceof Error ? error.message : String(error) })
    }
  })
})
