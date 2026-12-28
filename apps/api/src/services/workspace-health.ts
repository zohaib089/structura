import type { WorkspaceQuery } from '../db/types.js'
import { driftTrend } from './scan-drift-compare.js'

export type HealthStatus = 'unscanned' | 'critical' | 'attention' | 'healthy'

const array = (expr: string) => `(CASE WHEN jsonb_typeof(${expr}) = 'array' THEN ${expr} ELSE '[]'::jsonb END)`
/** Numeric JSONB value within [0, max], or NULL. Nested CASE prevents unsafe casts. */
const numeric = (expr: string, max: number) =>
  `(CASE WHEN jsonb_typeof(${expr}) = 'number'
         THEN (CASE WHEN (${expr})::numeric BETWEEN 0 AND ${max} THEN (${expr})::numeric END)
    END)`

const HEALTH_METRIC_COLUMNS = `
         COALESCE(
           floor(${numeric("s.graph_json #> '{architecture,summary,violations}'", 1000000000)}),
           CASE WHEN jsonb_typeof(s.graph_json #> '{architecture,findings}') = 'array'
                THEN jsonb_array_length(s.graph_json #> '{architecture,findings}') END,
           f.rule_breaks, 0
         ) AS rule_breaks,
         GREATEST(COALESCE(f.cycles, 0), COALESCE(q.cycles, 0)) AS circular_links,
         CASE
           WHEN jsonb_typeof(s.graph_json->'hotspots') = 'array' THEN (
             SELECT COUNT(*) FROM jsonb_array_elements(s.graph_json->'hotspots') h
             WHERE ${numeric("h->'score'", 1000000000)} >= 80
           )
           WHEN jsonb_array_length(${array("s.report_json #> '{history,hotspots}'")}) > 0
             THEN jsonb_array_length(${array("s.report_json #> '{history,hotspots}'")})
           ELSE COALESCE(f.hotspots, 0)
         END AS hotspots,
         COALESCE(
           ${numeric("s.graph_json #> '{quality,project,score}'", 100)},
           ${numeric("s.report_json->'qualityScore'", 100)}
         ) AS quality_score
`.slice(1)

const HEALTH_METRIC_LATERALS = `
  LEFT JOIN LATERAL (
    SELECT COUNT(*) FILTER (WHERE COALESCE(x->>'rule', '') ~* '^(architecture|drift)([/:.-]|$)') AS rule_breaks,
           COUNT(*) FILTER (WHERE (COALESCE(x->>'rule', '') || ' ' || COALESCE(x->>'section', '')) ~* 'cycle') AS cycles,
           COUNT(*) FILTER (WHERE COALESCE(x->>'rule', '') IN ('history/hotspot', 'graph/high-fan-in', 'graph/god-module')) AS hotspots
    FROM jsonb_array_elements(${array("s.report_json->'findings'")}) x
    WHERE jsonb_typeof(x) = 'object'
  ) f ON TRUE
  LEFT JOIN LATERAL (
    SELECT MAX(floor(${numeric("b #> '{params,count}'", 1000000000)})) AS cycles
    FROM jsonb_array_elements(${array("s.graph_json #> '{quality,project,breakdown}'")}) b
    WHERE b->>'category' = 'cycles'
  ) q ON TRUE
`.slice(1)

/** Same metrics as the workspace health summary, for specific scans of one project. */
export const SCAN_HEALTH_METRICS_SQL = `
  SELECT s.id,
${HEALTH_METRIC_COLUMNS}
  FROM workspace_scans s
${HEALTH_METRIC_LATERALS}
  WHERE s.workspace_id = $1 AND s.project_id = $2 AND s.id = ANY($3::text[])`

/**
 * One row per accessible project. Completed scans are stored with status 'succeeded'.
 * scan_count counts all scans of the project, as GET /projects does.
 * Architecture violations, quality and graph hotspots are stored in graph_json for both server and browser scans;
 * cycles and git-history hotspots are stored in report_json. Only scalar summaries leave Postgres.
 */
export const WORKSPACE_HEALTH_SQL = `
  SELECT p.id AS project_id, p.name AS project_name,
         s.id AS latest_scan_id, s.created_at AS latest_scan_at,
         c.scan_count,
${HEALTH_METRIC_COLUMNS}  FROM projects p
  LEFT JOIN LATERAL (
    SELECT w.id, w.created_at, w.graph_json, w.report_json
    FROM workspace_scans w
    WHERE w.workspace_id = p.workspace_id AND w.project_id = p.id AND w.status = 'succeeded'
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT 1
  ) s ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS scan_count
    FROM workspace_scans w
    WHERE w.workspace_id = p.workspace_id AND w.project_id = p.id
  ) c ON TRUE
${HEALTH_METRIC_LATERALS}  WHERE p.workspace_id = $1
    AND (
      $3::text IN ('owner', 'admin')
      OR p.access_restricted IS NOT TRUE
      OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $2)
    )
  ORDER BY p.name, p.id`

export function healthStatusOf(scanned: boolean, ruleBreaks: number, circularLinks: number, hotspots: number): HealthStatus {
  if (!scanned) return 'unscanned'
  if (ruleBreaks > 0) return 'critical'
  if (circularLinks > 0 || hotspots > 0) return 'attention'
  return 'healthy'
}

const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' ? new Date(value).toISOString() : null

export async function loadWorkspaceHealth(query: WorkspaceQuery, workspaceId: string, viewer: { userId: string; role: string }) {
  const rows = (await query(WORKSPACE_HEALTH_SQL, [workspaceId, viewer.userId, viewer.role])).rows
  const projects = rows.map(row => {
    const latestScanId = typeof row.latest_scan_id === 'string' ? row.latest_scan_id : null
    const ruleBreaks = Number(row.rule_breaks ?? 0)
    const circularLinks = Number(row.circular_links ?? 0)
    const hotspots = Number(row.hotspots ?? 0)
    const healthStatus = healthStatusOf(latestScanId !== null, ruleBreaks, circularLinks, hotspots)
    return {
      projectId: String(row.project_id),
      projectName: String(row.project_name ?? ''),
      latestScanId,
      latestScanAt: iso(row.latest_scan_at),
      scanCount: Number(row.scan_count ?? 0),
      ruleBreaks,
      circularLinks,
      hotspots,
      qualityScore: row.quality_score == null ? null : Number(row.quality_score),
      healthStatus
    }
  })
  const scores = projects.flatMap(p => p.qualityScore === null ? [] : [p.qualityScore])
  const dates = projects.flatMap(p => p.latestScanAt ? [p.latestScanAt] : []).sort()
  const sum = (key: 'scanCount' | 'ruleBreaks' | 'circularLinks' | 'hotspots') => projects.reduce((n, p) => n + p[key], 0)
  return {
    totals: {
      totalProjects: projects.length,
      projectsWithScans: projects.filter(p => p.latestScanId !== null).length,
      totalScans: sum('scanCount'),
      latestScanAt: dates.length > 0 ? dates[dates.length - 1]! : null,
      totalRuleBreaks: sum('ruleBreaks'),
      totalCircularLinks: sum('circularLinks'),
      totalHotspots: sum('hotspots'),
      averageQualityScore: scores.length > 0
        ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10
        : null
    },
    projects
  }
}

/** Most recent succeeded scans of one project. workspace_scans stores no commit SHA. */
export const PROJECT_HEALTH_HISTORY_SQL = `
  SELECT s.id, s.created_at, s.source_branch,
${HEALTH_METRIC_COLUMNS}
  FROM (
    SELECT w.id, w.created_at, w.source_branch, w.graph_json, w.report_json
    FROM workspace_scans w
    WHERE w.workspace_id = $1 AND w.project_id = $2 AND w.status = 'succeeded'
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT $3
  ) s
${HEALTH_METRIC_LATERALS}
  ORDER BY s.created_at DESC, s.id DESC`

export type HealthHistoryDirection = 'insufficient_data' | 'improving' | 'worsening' | 'stable'

export async function loadProjectHealthHistory(query: WorkspaceQuery, workspaceId: string, projectId: string, limit: number) {
  const rows = (await query(PROJECT_HEALTH_HISTORY_SQL, [workspaceId, projectId, limit])).rows
  const points = rows.map(row => {
    const ruleBreaks = Number(row.rule_breaks ?? 0)
    const circularLinks = Number(row.circular_links ?? 0)
    const hotspots = Number(row.hotspots ?? 0)
    return {
      scanId: String(row.id),
      createdAt: iso(row.created_at),
      branch: typeof row.source_branch === 'string' && row.source_branch ? row.source_branch : null,
      commitSha: null as string | null,
      ruleBreaks,
      circularLinks,
      hotspots,
      qualityScore: row.quality_score == null ? null : Number(row.quality_score),
      healthStatus: healthStatusOf(true, ruleBreaks, circularLinks, hotspots)
    }
  }).reverse()

  let direction: HealthHistoryDirection = 'insufficient_data'
  if (points.length >= 2) {
    const oldest = points[0]!
    const newest = points[points.length - 1]!
    const trend = driftTrend({
      ruleBreaks: newest.ruleBreaks - oldest.ruleBreaks,
      circularLinks: newest.circularLinks - oldest.circularLinks,
      hotspots: newest.hotspots - oldest.hotspots,
      qualityScore: oldest.qualityScore === null || newest.qualityScore === null
        ? null
        : Math.round((newest.qualityScore - oldest.qualityScore) * 10) / 10
    })
    direction = trend === 'improved' ? 'improving' : trend === 'regressed' ? 'worsening' : 'stable'
  }
  return { points, direction }
}

const CSV_COLUMNS = ['projectId', 'projectName', 'healthStatus', 'qualityScore', 'ruleBreaks', 'circularLinks', 'hotspots', 'scanCount', 'latestScanId', 'latestScanAt'] as const

function csvCell(value: string | number | null | undefined): string {
  if (value == null) return ''
  let text = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** RFC 4180 CSV of workspace health, with spreadsheet formulas neutralized. */
export function formatWorkspaceHealthCsv(projects: Awaited<ReturnType<typeof loadWorkspaceHealth>>['projects']): string {
  const rows = [CSV_COLUMNS.join(','), ...projects.map(project => CSV_COLUMNS.map(column => csvCell(project[column])).join(','))]
  return rows.join('\r\n') + '\r\n'
}

const HISTORY_CSV_COLUMNS = ['scanId', 'createdAt', 'branch', 'commitSha', 'healthStatus', 'qualityScore', 'ruleBreaks', 'circularLinks', 'hotspots'] as const

/** RFC 4180 CSV of project health history, with spreadsheet formulas neutralized. */
export function formatProjectHealthHistoryCsv(points: Awaited<ReturnType<typeof loadProjectHealthHistory>>['points']): string {
  const rows = [HISTORY_CSV_COLUMNS.join(','), ...points.map(point => HISTORY_CSV_COLUMNS.map(column => csvCell(point[column])).join(','))]
  return rows.join('\r\n') + '\r\n'
}

/** ASCII lowercase alphanumeric and hyphens only, so the value is safe inside a Content-Disposition filename. */
export function projectHealthExportSlug(projectName: string, projectId: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '')
  return slug || projectId.toLowerCase()
}
