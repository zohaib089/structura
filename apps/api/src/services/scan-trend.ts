import { SEVERITIES, type Severity } from './scan-compare.js'

/**
 * Atlasmith project scan health trend. Counts are computed in SQL (see TREND_SQL) so graph_json/report_json
 * blobs never leave Postgres; this module validates input and shapes rows into points.
 */
export const TREND_DEFAULT_LIMIT = 20
export const TREND_MAX_LIMIT = 50

/** `null` when invalid. Default 20; otherwise a plain integer 1..50. */
export function parseTrendLimit(raw: unknown): number | null {
  if (raw === undefined) return TREND_DEFAULT_LIMIT
  if (typeof raw !== 'string' || !/^[0-9]{1,3}$/.test(raw)) return null
  const limit = Number(raw)
  return limit >= 1 && limit <= TREND_MAX_LIMIT ? limit : null
}

/** findingCounts is null when the scan has no report_json. */
export type FindingCounts = { total: number } & Record<Severity, number>

export interface TrendPoint {
  scanId: string
  createdAt: string | null
  source: string
  fileCount: number
  edgeCount: number
  hasReport: boolean
  /** Findings whose rule/section mentions "cycle" (same rule as scan-compare); null without a report. */
  cycleCount: number | null
  findingCounts: FindingCounts | null
}

/**
 * Most recent N succeeded scans for (workspace, project). Finding severity defaults to 'info' and cycles match
 * /cycle/i over "rule section", mirroring services/scan-compare.ts.
 */
/** Per-scan summary columns over alias `s` (pair with SCAN_FINDINGS_LATERAL); shared with the weekly digest. */
export const SCAN_SUMMARY_COLUMNS = `
         CASE WHEN jsonb_typeof(s.graph_json->'nodes') = 'array'
              THEN (SELECT COUNT(*) FROM jsonb_array_elements(s.graph_json->'nodes') n WHERE n->>'kind' = 'file')
              ELSE 0 END AS file_count,
         CASE WHEN jsonb_typeof(s.graph_json->'edges') = 'array' THEN jsonb_array_length(s.graph_json->'edges') ELSE 0 END AS edge_count,
         jsonb_typeof(s.report_json) = 'object' AS has_report,
         f.total, f.critical, f.high, f.medium, f.low, f.info, f.cycles`

/** Finding aggregation over `s.report_json` (severity defaults to info; cycles match /cycle/i over "rule section"). */
export const SCAN_FINDINGS_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS total,
           ${SEVERITIES.map(sev => `COUNT(*) FILTER (WHERE COALESCE(x->>'severity', 'info') = '${sev}') AS ${sev}`).join(',\n           ')},
           COUNT(*) FILTER (WHERE (COALESCE(x->>'rule', '') || ' ' || COALESCE(x->>'section', '')) ~* 'cycle') AS cycles
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(s.report_json->'findings') = 'array' THEN s.report_json->'findings' ELSE '[]'::jsonb END
    ) x
    WHERE jsonb_typeof(x) = 'object'
  ) f ON TRUE`

export const TREND_SQL = `
  SELECT s.id, s.created_at, s.source, s.source_branch,${SCAN_SUMMARY_COLUMNS}
  FROM workspace_scans s${SCAN_FINDINGS_LATERAL}
  WHERE s.workspace_id = $1 AND s.project_id = $2 AND s.status = 'succeeded' AND s.graph_json IS NOT NULL
  ORDER BY s.created_at DESC, s.id DESC
  LIMIT $3`

const num = (value: unknown) => Number(value ?? 0)

/** Rows arrive newest-first from TREND_SQL; points are returned oldest -> newest. */
export function toTrendPoints(rows: Array<Record<string, unknown>>): TrendPoint[] {
  return rows.map(toTrendPoint).reverse()
}

/**
 * Latest-scan summary: a trend point plus provenance. `branch` maps to workspace_scans.source_branch;
 * workspace_scans stores no commit SHA column, so `commitSha` is always null until one exists.
 */
export interface LatestScanSummary extends TrendPoint {
  branch: string | null
  commitSha: string | null
}

/** Maps the single row of TREND_SQL run with LIMIT 1; null when the project has no succeeded scan. */
export function toLatestScan(rows: Array<Record<string, unknown>>): LatestScanSummary | null {
  const row = rows[0]
  if (!row) return null
  const point = toTrendPoint(row)
  return {
    ...point,
    branch: typeof row.source_branch === 'string' && row.source_branch ? row.source_branch : null,
    commitSha: null
  }
}

export function toTrendPoint(row: Record<string, unknown>): TrendPoint {
  const hasReport = row.has_report === true
  const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : typeof row.created_at === 'string' ? row.created_at : null
  return {
    scanId: String(row.id),
    createdAt,
    source: String(row.source ?? ''),
    fileCount: num(row.file_count),
    edgeCount: num(row.edge_count),
    hasReport,
    cycleCount: hasReport ? num(row.cycles) : null,
    findingCounts: hasReport
      ? { total: num(row.total), ...Object.fromEntries(SEVERITIES.map(s => [s, num(row[s])])) } as FindingCounts
      : null
  }
}
