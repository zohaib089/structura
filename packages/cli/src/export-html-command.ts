import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CLI_BIN, GRAPH_FILE, PRODUCT_NAME, rankEntryCandidates, type Graph } from '@atlasmith/engine'
import { UsageError, type RunIo } from './run.js'

/**
 * Offline single-file HTML architecture report. Reads graph.json (+ optional report.json) and renders
 * inline CSS/JS/SVG only: no network requests, no source code, every dynamic string HTML-escaped.
 */
export const REPORT_HTML_FILE = CLI_BIN + '-report.html'
const REPORT_JSON = 'report.json'
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info']

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Top-level module of a path; monorepo apps/x, packages/x, libs/x, services/x keep two segments. */
export function moduleOf(path: string): string {
  const parts = path.split('/')
  if (parts.length === 1) return '(root)'
  if (parts.length > 2 && ['apps', 'packages', 'libs', 'services', 'crates'].includes(parts[0] as string)) return parts[0] + '/' + parts[1]
  return parts[0] as string
}

export interface HtmlFinding { severity: string; rule: string; message: string; files: string[] }
export interface HtmlReportModel {
  files: { path: string; module: string; incoming: number; outgoing: number; deps: string[] }[]
  internalLinks: number
  entries: { path: string; reach: number; inDegree: number; outDegree: number; badges: string[] }[]
  moduleLinks: { from: string; to: string; count: number }[]
  modules: { name: string; files: number }[]
  findings: HtmlFinding[] | null
  cycles: number | null
  score: number | null
  grade: string | null
}

export function buildHtmlModel(graph: unknown, report: unknown): HtmlReportModel {
  const g = record(graph)
  const pathById = new Map<string, string>()
  for (const raw of list(g?.nodes)) {
    const n = record(raw)
    if (n?.kind === 'file' && typeof n.id === 'string' && typeof n.path === 'string') pathById.set(n.id, n.path)
  }
  const out = new Map<string, Set<string>>()
  const inc = new Map<string, Set<string>>()
  for (const p of pathById.values()) { out.set(p, new Set()); inc.set(p, new Set()) }
  for (const raw of list(g?.edges)) {
    const e = record(raw)
    if (!e || typeof e.source !== 'string' || typeof e.target !== 'string' || e.type === 'contains') continue
    const from = pathById.get(e.source)
    const to = pathById.get(e.target)
    if (from === undefined || to === undefined || from === to) continue
    out.get(from)?.add(to); inc.get(to)?.add(from)
  }
  let internalLinks = 0
  const links = new Map<string, number>()
  const modCount = new Map<string, number>()
  const files = [...pathById.values()].sort(cmp).map(path => {
    const deps = [...(out.get(path) ?? [])].sort(cmp)
    internalLinks += deps.length
    const module = moduleOf(path)
    modCount.set(module, (modCount.get(module) ?? 0) + 1)
    for (const d of deps) {
      const m = moduleOf(d)
      if (m !== module) links.set(module + '\u0000' + m, (links.get(module + '\u0000' + m) ?? 0) + 1)
    }
    return { path, module, incoming: inc.get(path)?.size ?? 0, outgoing: deps.length, deps }
  })
  let entries: HtmlReportModel['entries'] = []
  try {
    entries = rankEntryCandidates(graph as Graph).slice(0, 10).map(c => ({
      path: c.path, reach: c.internalFileReach, inDegree: c.inDegree, outDegree: c.outDegree,
      badges: [c.isEntryCandidate ? 'entry' : 'hub', c.isSideFile ? 'side' : '', c.isEffectiveDeadEnd ? 'dead-end' : ''].filter(Boolean)
    }))
  } catch { entries = [] }
  const r = record(report)
  const summary = record(r?.summary)
  const num = (k: string) => { const v = r?.[k] ?? summary?.[k]; return typeof v === 'number' && Number.isFinite(v) ? v : null }
  const str = (k: string) => { const v = r?.[k] ?? summary?.[k]; return typeof v === 'string' ? v : null }
  const findings = r ? list(r.findings).map(record).filter((f): f is Record<string, unknown> => f !== null).map(f => ({
    severity: typeof f.severity === 'string' ? f.severity : 'info',
    rule: typeof f.rule === 'string' ? f.rule : typeof f.section === 'string' ? f.section : 'unknown',
    message: typeof f.message === 'string' ? f.message : '',
    files: [...new Set([f.file, ...list(f.files)].filter((x): x is string => typeof x === 'string' && x.length > 0))].sort(cmp)
  })).sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || cmp(a.rule, b.rule) || cmp(a.files.join('|'), b.files.join('|'))) : null
  const cycles = findings ? findings.filter(f => /cycle/i.test(f.rule)).length : null
  return {
    files, internalLinks, entries,
    moduleLinks: [...links].map(([k, count]) => { const [from, to] = k.split('\u0000') as [string, string]; return { from, to, count } })
      .sort((a, b) => b.count - a.count || cmp(a.from, b.from) || cmp(a.to, b.to)),
    modules: [...modCount].map(([name, n]) => ({ name, files: n })).sort((a, b) => b.files - a.files || cmp(a.name, b.name)),
    findings, cycles: num('cycles') ?? cycles, score: num('score'), grade: str('grade')
  }
}
function sevRank(s: string): number { const i = SEVERITY_ORDER.indexOf(s); return i < 0 ? SEVERITY_ORDER.length : i }

function renderSvg(m: HtmlReportModel): string {
  const mods = m.modules.slice(0, 12)
  if (mods.length === 0) return '<p class="note">No files in this graph.</p>'
  const W = 760; const R = 230; const cx = W / 2; const cy = 290; const H = 580
  const pos = new Map<string, { x: number; y: number }>()
  mods.forEach((mod, i) => {
    const a = mods.length === 1 ? 0 : (2 * Math.PI * i) / mods.length - Math.PI / 2
    pos.set(mod.name, mods.length === 1 ? { x: cx, y: cy } : { x: Math.round(cx + R * Math.cos(a)), y: Math.round(cy + R * Math.sin(a)) })
  })
  const parts: string[] = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Top module overview">',
    '<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#7aa2f7"/></marker></defs>']
  for (const l of m.moduleLinks) {
    const a = pos.get(l.from); const b = pos.get(l.to)
    if (!a || !b) continue
    const dx = b.x - a.x; const dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; const k = 46 / d
    parts.push('<line x1="' + Math.round(a.x + dx * k) + '" y1="' + Math.round(a.y + dy * k) + '" x2="' + Math.round(b.x - dx * k) + '" y2="' + Math.round(b.y - dy * k) +
      '" stroke="#7aa2f7" stroke-opacity="0.6" stroke-width="' + Math.min(6, 1 + Math.log2(l.count)) + '" marker-end="url(#arrow)"><title>' + escapeHtml(l.from + ' → ' + l.to + ' (' + l.count + ')') + '</title></line>')
  }
  for (const mod of mods) {
    const p = pos.get(mod.name) as { x: number; y: number }
    parts.push('<g><circle cx="' + p.x + '" cy="' + p.y + '" r="42" fill="#1f2335" stroke="#bb9af7" stroke-width="2"/>' +
      '<text x="' + p.x + '" y="' + (p.y - 2) + '" text-anchor="middle" fill="#c0caf5" font-size="11">' + escapeHtml(mod.name.length > 18 ? mod.name.slice(0, 17) + '…' : mod.name) + '</text>' +
      '<text x="' + p.x + '" y="' + (p.y + 14) + '" text-anchor="middle" fill="#9aa5ce" font-size="10">' + mod.files + ' files</text><title>' + escapeHtml(mod.name) + '</title></g>')
  }
  parts.push('</svg>')
  const extra = m.modules.length > mods.length ? '<p class="note">Showing the ' + mods.length + ' largest of ' + m.modules.length + ' modules.</p>' : ''
  const single = mods.length === 1 ? '<p class="note">Single module — no cross-module links.</p>' : ''
  return parts.join('') + extra + single
}

const CSS = 'body{margin:0;background:#1a1b26;color:#c0caf5;font:14px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:0 auto;padding:24px}h1{margin:0 0 4px}h2{margin-top:32px;border-bottom:1px solid #2f3549;padding-bottom:6px}' +
  '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.card{background:#24283b;border-radius:10px;padding:14px}.card b{display:block;font-size:26px;color:#7dcfff}' +
  'table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #2f3549;vertical-align:top}th{color:#9aa5ce}code{color:#e0af68;word-break:break-all}' +
  '.badge{display:inline-block;padding:1px 8px;border-radius:9px;background:#3b4261;margin-right:4px;font-size:12px}.sev-critical{background:#f7768e;color:#1a1b26}.sev-high{background:#ff9e64;color:#1a1b26}.sev-medium{background:#e0af68;color:#1a1b26}' +
  'input{background:#24283b;color:#c0caf5;border:1px solid #3b4261;border-radius:6px;padding:6px 10px;width:320px;margin:8px 0}button{background:#24283b;color:#c0caf5;border:1px solid #3b4261;border-radius:6px;padding:4px 10px;margin:2px;cursor:pointer}button.on{background:#7aa2f7;color:#1a1b26}' +
  '.note{color:#9aa5ce}svg{width:100%;max-width:760px;background:#16161e;border-radius:10px}footer{margin-top:40px;color:#565f89;font-size:12px}'

const JS = "(function(){function f(inp,rows,extra){var q=inp.value.toLowerCase();rows.forEach(function(r){var ok=r.getAttribute('data-search').indexOf(q)>=0&&(!extra||extra(r));r.style.display=ok?'':'none'})}" +
  "var fi=document.getElementById('file-filter');if(fi){var fr=[].slice.call(document.querySelectorAll('#files tbody tr'));fi.addEventListener('input',function(){f(fi,fr)})}" +
  "var si=document.getElementById('finding-filter');if(si){var sev='all';var rr=[].slice.call(document.querySelectorAll('#findings tbody tr'));var ex=function(r){return sev==='all'||r.getAttribute('data-severity')===sev};" +
  "si.addEventListener('input',function(){f(si,rr,ex)});[].slice.call(document.querySelectorAll('button[data-sev]')).forEach(function(b){b.addEventListener('click',function(){sev=b.getAttribute('data-sev');" +
  "[].slice.call(document.querySelectorAll('button[data-sev]')).forEach(function(x){x.className=x===b?'on':''});f(si,rr,ex)})})}})();"

export function renderHtmlReport(m: HtmlReportModel, title: string): string {
  const card = (label: string, value: string) => '<div class="card"><b>' + escapeHtml(value) + '</b>' + escapeHtml(label) + '</div>'
  const cards = [card('Files', String(m.files.length)), card('Internal links', String(m.internalLinks)), card('Entry points', String(m.entries.length)),
    card('Cycles', m.cycles === null ? '—' : String(m.cycles)), card('Findings', m.findings === null ? '—' : String(m.findings.length))]
  if (m.score !== null) cards.push(card('Score', String(m.score)))
  if (m.grade !== null) cards.push(card('Grade', m.grade))
  const entries = m.entries.length === 0 ? '<p class="note">No entry points found.</p>' :
    '<table id="entries"><thead><tr><th>#</th><th>Path</th><th>Reach (files)</th><th>In / Out</th><th>Badges</th></tr></thead><tbody>' +
    m.entries.map((e, i) => '<tr><td>' + (i + 1) + '</td><td><code>' + escapeHtml(e.path) + '</code></td><td>' + e.reach + '</td><td>' + e.inDegree + ' / ' + e.outDegree + '</td><td>' +
      e.badges.map(b => '<span class="badge">' + escapeHtml(b) + '</span>').join('') + '</td></tr>').join('') + '</tbody></table>'
  const fileRows = m.files.map(f => '<tr data-search="' + escapeHtml((f.path + ' ' + f.module).toLowerCase()) + '"><td><code>' + escapeHtml(f.path) + '</code></td><td>' + escapeHtml(f.module) +
    '</td><td>' + f.incoming + '</td><td>' + f.outgoing + '</td><td>' + f.deps.slice(0, 5).map(d => '<code>' + escapeHtml(d) + '</code>').join('<br>') + (f.deps.length > 5 ? '<br>…+' + (f.deps.length - 5) : '') + '</td></tr>').join('')
  let findings: string
  if (m.findings === null) findings = '<p class="note">No ' + REPORT_JSON + ' was included with this scan, so findings are not shown.</p>'
  else if (m.findings.length === 0) findings = '<p class="note">No findings.</p>'
  else {
    const sevs = [...new Set(m.findings.map(f => f.severity))].sort((a, b) => sevRank(a) - sevRank(b) || cmp(a, b))
    findings = '<div><button class="on" data-sev="all">all</button>' + sevs.map(s => '<button data-sev="' + escapeHtml(s) + '">' + escapeHtml(s) + ' (' + m.findings!.filter(f => f.severity === s).length + ')</button>').join('') +
      '</div><input id="finding-filter" type="search" placeholder="Filter findings…" aria-label="Filter findings">' +
      '<table id="findings"><thead><tr><th>Severity</th><th>Rule</th><th>Message</th><th>Files</th></tr></thead><tbody>' +
      m.findings.map(f => '<tr data-severity="' + escapeHtml(f.severity) + '" data-search="' + escapeHtml((f.rule + ' ' + f.message + ' ' + f.files.join(' ')).toLowerCase()) + '"><td><span class="badge sev-' + escapeHtml(f.severity) + '">' +
        escapeHtml(f.severity) + '</span></td><td>' + escapeHtml(f.rule) + '</td><td>' + escapeHtml(f.message) + '</td><td>' + f.files.map(x => '<code>' + escapeHtml(x) + '</code>').join('<br>') + '</td></tr>').join('') + '</tbody></table>'
  }
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:">' +
    '<title>' + escapeHtml(title) + '</title><style>' + CSS + '</style></head><body><main>' +
    '<h1>' + escapeHtml(title) + '</h1><p class="note">Offline architecture report. Contains paths, links and findings only — no source code.</p>' +
    '<section><h2>Summary</h2><div class="cards">' + cards.join('') + '</div></section>' +
    '<section><h2>Top entry points</h2>' + entries + '</section>' +
    '<section><h2>Module overview</h2>' + renderSvg(m) + '</section>' +
    '<section><h2>Files and dependencies</h2><input id="file-filter" type="search" placeholder="Filter by path or module…" aria-label="Filter files">' +
    '<table id="files"><thead><tr><th>File</th><th>Module</th><th>In</th><th>Out</th><th>Top dependencies</th></tr></thead><tbody>' + fileRows + '</tbody></table></section>' +
    '<section><h2>Findings</h2>' + findings + '</section>' +
    '<footer>Generated offline by ' + escapeHtml(CLI_BIN + ' export-html') + '.</footer></main><script>' + JS + '<\/script></body></html>\n'
}

async function readJson(path: string): Promise<unknown> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch { throw new UsageError('export-html: cannot read ' + path) }
  try { return JSON.parse(text) } catch { throw new UsageError('export-html: invalid JSON in ' + path) }
}

export async function runExportHtml(args: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, strict: true, options: { out: { type: 'string' }, stdout: { type: 'boolean', default: false } } })
  } catch (error) { throw new UsageError(error instanceof Error ? error.message : String(error)) }
  const { values, positionals } = parsed
  if (positionals.length !== 1) throw new UsageError('export-html expects one <scan-dir> or graph.json path')
  if (values.stdout && values.out !== undefined) throw new UsageError('use either --out or --stdout, not both')
  const path = resolve(io.cwd, positionals[0] as string)
  const info = await stat(path).catch(() => null)
  if (!info) throw new UsageError('export-html: path not found: ' + positionals[0])
  const dir = info.isDirectory() ? path : dirname(path)
  const graphPath = info.isDirectory() ? join(path, GRAPH_FILE) : path
  const graph = await readJson(graphPath)
  const g = record(graph)
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new UsageError('export-html: not a ' + PRODUCT_NAME + ' graph (missing nodes/edges): ' + graphPath)
  const reportPath = join(dir, REPORT_JSON)
  const report = info.isDirectory() && await stat(reportPath).catch(() => null) ? await readJson(reportPath) : null
  const html = renderHtmlReport(buildHtmlModel(graph, report), PRODUCT_NAME + ' architecture report')
  if (values.stdout) { io.stdout(html); return 0 }
  const outPath = values.out !== undefined ? resolve(io.cwd, values.out) : join(dir, REPORT_HTML_FILE)
  try { await writeFile(outPath, html, 'utf8') } catch { throw new UsageError('export-html: cannot write ' + outPath) }
  io.stdout('Wrote ' + outPath + '\n')
  return 0
}
