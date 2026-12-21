import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { runScanAnalysis, validateScanReport, type ScanReport } from '@atlasmith/scan-analysis'

/**
 * Graph-only report.json v1 for Atlasmith browser scans. Browser uploads carry graph.json but no source, so
 * the source/git analysers are reported as skipped and only graph heuristics (cycles, unused files/exports,
 * drift-style findings) contribute. Reuses @atlasmith/scan-analysis end to end, including schema validation.
 */
export const DEFAULT_REPORT_WORKER_THRESHOLD_BYTES = 256 * 1024
export const DEFAULT_REPORT_TIMEOUT_MS = 10_000
export const BROWSER_SKIP_REASON = 'Browser scans upload graph.json only; source analysers did not run.'
const SOURCE_ANALYSERS = ['history', 'git-insight', 'eslint', 'ruff', 'semgrep', 'gitleaks', 'npm-audit', 'pip-audit']

/** Never spawns tools: the empty scan root plus this stub keeps generation pure and graph-derived. */
const noCommand = async () => ({ stdout: '', stderr: '', code: null, timedOut: false, spawnError: BROWSER_SKIP_REASON })

export async function buildBrowserScanReport(graph: unknown, generatedAt: Date): Promise<ScanReport> {
  const rootDir = await mkdtemp(join(tmpdir(), 'atlasmith-browser-report-'))
  try {
    const report = await runScanAnalysis({ rootDir, graph, hasGit: false, now: () => generatedAt, runCommand: noCommand })
    const analysers = report.analysers as Record<string, { status: string; reason?: string; durationMs: number }>
    for (const name of SOURCE_ANALYSERS) {
      if (analysers[name]) analysers[name] = { status: 'skipped', reason: BROWSER_SKIP_REASON, durationMs: 0 }
    }
    if (analysers['graph-heuristics']) analysers['graph-heuristics'].durationMs = 0
    validateScanReport(report)
    return report
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
}

/**
 * Plain-JS worker (same pattern as browser-graph-worker.ts): imports the compiled @atlasmith/scan-analysis
 * dist by file URL, so it runs identically under tsx and compiled `node dist/`.
 */
const WORKER_SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
(async () => {
  const analysis = await import(workerData.analysisUrl);
  const rootDir = await mkdtemp(join(tmpdir(), 'atlasmith-browser-report-'));
  try {
    const generatedAt = new Date(workerData.generatedAt);
    const report = await analysis.runScanAnalysis({
      rootDir, graph: workerData.graph, hasGit: false, now: () => generatedAt,
      runCommand: async () => ({ stdout: '', stderr: '', code: null, timedOut: false, spawnError: workerData.reason })
    });
    for (const name of workerData.sourceAnalysers) {
      if (report.analysers[name]) report.analysers[name] = { status: 'skipped', reason: workerData.reason, durationMs: 0 };
    }
    if (report.analysers['graph-heuristics']) report.analysers['graph-heuristics'].durationMs = 0;
    analysis.validateScanReport(report);
    parentPort.postMessage({ ok: true, report });
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
})().catch(() => parentPort.postMessage({ ok: false }));
`

let cachedAnalysisUrl: string | null = null
function analysisUrl(): string {
  cachedAnalysisUrl ??= pathToFileURL(require.resolve('@atlasmith/scan-analysis')).href
  return cachedAnalysisUrl
}

export interface GenerateBrowserScanReportOptions {
  generatedAt: Date
  serializedBytes: number
  workerThresholdBytes?: number
  timeoutMs?: number
  log?: (message: string) => void
  /** Test hooks. */
  __build?: typeof buildBrowserScanReport
  __testWorkerScript?: string
}

function inWorker(graph: unknown, generatedAt: Date, timeoutMs: number, script?: string): Promise<ScanReport | null> {
  return new Promise(resolve => {
    let settled = false
    const finish = (value: ScanReport | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      resolve(value)
    }
    const worker = new Worker(script ?? WORKER_SCRIPT, {
      eval: true,
      workerData: {
        graph, generatedAt: generatedAt.toISOString(), analysisUrl: analysisUrl(),
        reason: BROWSER_SKIP_REASON, sourceAnalysers: SOURCE_ANALYSERS
      }
    })
    const timer = setTimeout(() => finish(null), timeoutMs)
    worker.once('message', (message: { ok: boolean; report?: ScanReport }) => finish(message.ok ? message.report ?? null : null))
    worker.once('error', () => finish(null))
    worker.once('exit', () => finish(null))
  })
}

/**
 * Best-effort: returns the report, or null on any error/timeout (logging a fixed message, never graph
 * content or error details) so saving graph_json is never blocked by report generation.
 */
export async function generateBrowserScanReport(graph: unknown, options: GenerateBrowserScanReportOptions): Promise<ScanReport | null> {
  const log = options.log ?? (() => {})
  const timeoutMs = options.timeoutMs ?? DEFAULT_REPORT_TIMEOUT_MS
  const threshold = options.workerThresholdBytes ?? DEFAULT_REPORT_WORKER_THRESHOLD_BYTES
  try {
    let report: ScanReport | null
    if (options.serializedBytes >= threshold || options.__testWorkerScript) {
      report = await inWorker(graph, options.generatedAt, timeoutMs, options.__testWorkerScript)
    } else {
      const build = options.__build ?? buildBrowserScanReport
      let timer: NodeJS.Timeout | undefined
      const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs) })
      report = await Promise.race([build(graph, options.generatedAt), timeout]).finally(() => clearTimeout(timer))
    }
    if (!report) log('Browser scan report generation timed out or failed; saving graph without report.')
    return report
  } catch {
    log('Browser scan report generation failed; saving graph without report.')
    return null
  }
}
