import type { ScanTrendPoint } from '../api/scan-trend'

export const TREND_METRICS = ['files', 'links', 'loops', 'findings'] as const
export type TrendMetric = typeof TREND_METRICS[number]

export const SPARK_WIDTH = 120
export const SPARK_HEIGHT = 32
const PAD = 3

export interface TrendSeriesSummary {
  metric: TrendMetric
  values: Array<number | null>
  latest: number | null
  delta: number | null
  known: number
}

export interface SparklineGeometry {
  /** Polyline "x,y x,y" for the known values, in order. Empty when there are fewer than 2 known values. */
  points: string
  /** Dots for every known value (a single scan draws one dot on a baseline). */
  dots: Array<{ x: number; y: number }>
  baselineY: number
}

export function metricValue(point: ScanTrendPoint, metric: TrendMetric): number | null {
  if (metric === 'files') return point.fileCount
  if (metric === 'links') return point.edgeCount
  if (metric === 'loops') return point.hasReport ? point.cycleCount : null
  return point.hasReport && point.findingCounts ? point.findingCounts.total : null
}

/** Latest known value and signed change versus the first known value in the window. */
export function summarizeMetric(points: ScanTrendPoint[], metric: TrendMetric): TrendSeriesSummary {
  const values = points.map(point => {
    const value = metricValue(point, metric)
    return value === null || !Number.isFinite(value) ? null : value
  })
  const known = values.filter((v): v is number => v !== null)
  const latest = known.length > 0 ? known[known.length - 1] : null
  const delta = known.length > 1 ? known[known.length - 1] - known[0] : null
  return { metric, values, latest, delta, known: known.length }
}

const round = (n: number) => Math.round(n * 100) / 100

/** Deterministic coordinates in a ${SPARK_WIDTH}x${SPARK_HEIGHT} viewBox. Safe for 0, 1, flat and sparse series. */
export function sparklineGeometry(values: Array<number | null>, width = SPARK_WIDTH, height = SPARK_HEIGHT): SparklineGeometry {
  const baselineY = round(height - PAD)
  const indexed = values.map((v, i) => ({ v, i })).filter((e): e is { v: number; i: number } => e.v !== null && Number.isFinite(e.v))
  if (indexed.length === 0) return { points: '', dots: [], baselineY }
  if (indexed.length === 1) return { points: '', dots: [{ x: round(width / 2), y: round(height / 2) }], baselineY }
  const min = Math.min(...indexed.map(e => e.v))
  const max = Math.max(...indexed.map(e => e.v))
  const span = values.length - 1 || 1
  const coords = indexed.map(({ v, i }) => ({
    x: round(PAD + (i / span) * (width - PAD * 2)),
    y: round(max === min ? height / 2 : PAD + (1 - (v - min) / (max - min)) * (height - PAD * 2))
  }))
  return { points: coords.map(c => c.x + ',' + c.y).join(' '), dots: [coords[coords.length - 1]], baselineY }
}

/** '+3', '−2' style text; '0' for no change; null when there is nothing to compare. */
export function formatTrendDelta(delta: number | null): string | null {
  if (delta === null) return null
  return delta > 0 ? '+' + delta : delta < 0 ? '\u2212' + Math.abs(delta) : '0'
}
