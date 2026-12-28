export interface ForcePoint { x: number; y: number }
export interface ForceLink { source: string; target: string }

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function seeded(text: string): () => number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Finite, seeded force relaxation. Each node stays within a bounded neighbourhood of its
 * staggered anchor, so rectangular file cards never overlap. Nothing runs after layout.
 */
export function relaxCluster(
  input: readonly string[], links: readonly ForceLink[], width = 164, height = 36, phone = false
): Map<string, ForcePoint> {
  const ids = [...input].sort(cmp)
  const result = new Map<string, ForcePoint>()
  if (!ids.length) return result
  const random = seeded(ids.join('\u0000'))
  const n = ids.length
  const cols = phone
    ? Math.min(n, n <= 2 ? 1 : 2)
    : Math.min(n, n <= 2 ? 1 : n <= 4 ? 2 : Math.max(2, Math.ceil(Math.sqrt(n * 0.85))))
  const pitchX = width + 30
  const pitchY = height + 26
  const anchors: ForcePoint[] = ids.map((_, i) => {
    const row = Math.floor(i / cols)
    const col = i % cols
    const inRow = Math.min(cols, n - row * cols)
    const stagger = cols > 1 && row % 2 === 1 ? 16 : 0
    return { x: (col - (inRow - 1) / 2) * pitchX + stagger, y: row * pitchY }
  })
  const points = anchors.map((a) => ({ x: a.x + (random() - 0.5) * 12, y: a.y + (random() - 0.5) * 8 }))
  const at = new Map(ids.map((id, i) => [id, i]))
  const pairs: [number, number][] = []
  const seen = new Set<string>()
  for (const l of [...links].sort((a, b) => cmp(a.source, b.source) || cmp(a.target, b.target))) {
    const a = at.get(l.source), b = at.get(l.target)
    if (a === undefined || b === undefined || a === b) continue
    const key = a < b ? `${a}:${b}` : `${b}:${a}`
    if (!seen.has(key)) { seen.add(key); pairs.push([a, b]) }
  }

  const iterations = n > 200 ? 12 : 30
  for (let step = 0; step < iterations; step++) {
    const alpha = 1 - step / iterations
    const forces = points.map((p, i) => ({
      x: (anchors[i]!.x - p.x) * 0.12,
      y: (anchors[i]!.y - p.y) * 0.12
    }))
    for (const [a, b] of pairs) {
      const pa = points[a]!, pb = points[b]!
      const dx = pb.x - pa.x, dy = pb.y - pa.y
      const fx = dx * 0.035, fy = dy * 0.035
      forces[a]!.x += fx; forces[a]!.y += fy
      forces[b]!.x -= fx; forces[b]!.y -= fy
    }
    for (let i = 0; i < n; i++) {
      // Only nearby anchors can exert meaningful repulsion.
      const end = Math.min(n, i + cols * 2 + 1)
      for (let j = i + 1; j < end; j++) {
        const dx = (points[i]!.x - points[j]!.x) / pitchX
        const dy = (points[i]!.y - points[j]!.y) / pitchY
        const d2 = Math.max(0.08, dx * dx + dy * dy)
        if (d2 > 2.5) continue
        const fx = (dx / d2) * 1.8
        const fy = (dy / d2) * 1.2
        forces[i]!.x += fx; forces[i]!.y += fy
        forces[j]!.x -= fx; forces[j]!.y -= fy
      }
    }
    for (let i = 0; i < n; i++) {
      const p = points[i]!, a = anchors[i]!, f = forces[i]!
      p.x += Math.max(-8, Math.min(8, f.x)) * alpha
      p.y += Math.max(-5, Math.min(5, f.y)) * alpha
      p.x = Math.max(a.x - 11, Math.min(a.x + 11, p.x))
      p.y = Math.max(a.y - 7, Math.min(a.y + 7, p.y))
    }
  }
  const minX = Math.min(...points.map((p) => p.x))
  const minY = Math.min(...points.map((p) => p.y))
  ids.forEach((id, i) => {
    result.set(id, {
      x: Math.round((points[i]!.x - minX) * 100) / 100,
      y: Math.round((points[i]!.y - minY) * 100) / 100
    })
  })
  return result
}

export interface PackItem { id: string; width: number; height: number }

/** Pack cluster hulls into non-overlapping rows, choosing the arrangement closest to the viewport. */
export function packClusters(
  items: readonly PackItem[], links: readonly ForceLink[], phone = false
): { positions: Map<string, ForcePoint>; width: number; height: number } {
  if (!items.length) return { positions: new Map(), width: 0, height: 0 }
  const gapX = phone ? 36 : 44
  const gapY = phone ? 36 : 40
  const affinity = new Map<string, Map<string, number>>()
  for (const item of items) affinity.set(item.id, new Map())
  for (const l of links) {
    if (l.source === l.target || !affinity.has(l.source) || !affinity.has(l.target)) continue
    const a = affinity.get(l.source)!, b = affinity.get(l.target)!
    a.set(l.target, (a.get(l.target) ?? 0) + 1)
    b.set(l.source, (b.get(l.source) ?? 0) + 1)
  }
  // Greedy ordering keeps strongly connected clusters near one another.
  const remaining = [...items]
  const ordered: PackItem[] = [remaining.shift()!]
  while (remaining.length) {
    let best = 0, bestScore = -1
    const recent = ordered.slice(-3)
    for (let i = 0; i < remaining.length; i++) {
      let score = 0
      recent.forEach((r, k) => { score += (affinity.get(r.id)?.get(remaining[i]!.id) ?? 0) * (k + 1) })
      if (score > bestScore) { best = i; bestScore = score }
      if (remaining.length > 80 && score > 0) break
    }
    ordered.push(remaining.splice(best, 1)[0]!)
  }

  const total = ordered.reduce((s, item) => s + item.width + gapX, 0)
  const widest = Math.max(...ordered.map((i) => i.width))
  const area = ordered.reduce((s, item) => s + (item.width + gapX) * (item.height + gapY), 0)
  const target = phone ? 0.65 : 1.35
  let best: { positions: Map<string, ForcePoint>; width: number; height: number } | null = null
  let bestScore = Infinity
  const candidates = new Set<number>()
  for (let k = 1; k <= 16; k++) {
    candidates.add(Math.max(widest, Math.sqrt(area * target) * (0.45 + k * 0.12)))
  }
  candidates.add(widest)
  candidates.add(total)
  for (const limit of candidates) {
    const rows: PackItem[][] = []
    let row: PackItem[] = []
    let rowWidth = 0
    for (const item of ordered) {
      const next = row.length ? rowWidth + gapX + item.width : item.width
      if (row.length && next > limit + 0.01) {
        rows.push(row)
        row = []
        rowWidth = 0
      }
      rowWidth += (row.length ? gapX : 0) + item.width
      row.push(item)
    }
    if (row.length) rows.push(row)
    const widths = rows.map((r) => r.reduce((s, item) => s + item.width, 0) + gapX * (r.length - 1))
    const width = Math.max(...widths)
    const positions = new Map<string, ForcePoint>()
    let y = 0
    rows.forEach((r, ri) => {
      const h = Math.max(...r.map((item) => item.height))
      let x = (width - widths[ri]!) / 2
      for (const item of r) {
        positions.set(item.id, { x, y: y + (h - item.height) / 2 })
        x += item.width + gapX
      }
      y += h + gapY
    })
    const height = y - gapY
    const score = Math.abs(Math.log((width / Math.max(1, height)) / target)) + (width * height / Math.max(1, area)) * 0.35
    if (score < bestScore) {
      bestScore = score
      best = { positions, width, height }
    }
  }
  return best!
}
