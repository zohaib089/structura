/**
 * Radial edge geometry for the overview graph.
 * Tree/spoke edges are smooth Beziers that fan out from the nucleus like landing spokes.
 * Cross-links are classified separately and hidden until revealed.
 */

export type RadialEdgeRole = 'spoke' | 'cross'

/** True when a↔b is a BFS tree edge (one is the discovered parent of the other). */
export function isTreeEdge(
  sourceId: string,
  targetId: string,
  treeParent: Map<string, string>
): boolean {
  return treeParent.get(sourceId) === targetId || treeParent.get(targetId) === sourceId
}

/**
 * Spoke = exact BFS parent↔child. Hierarchy/contains and non-tree deps are cross-links.
 * Prefer the tree map when present; fall back to neighbouring-ring heuristic only if absent.
 */
export function edgeRadialRole(
  sourceId: string,
  targetId: string,
  hierarchy: boolean,
  treeParent?: Map<string, string>,
  sourceDepth?: number,
  targetDepth?: number
): RadialEdgeRole {
  if (hierarchy) return 'cross'
  if (treeParent && treeParent.size > 0) {
    return isTreeEdge(sourceId, targetId, treeParent) ? 'spoke' : 'cross'
  }
  if (sourceDepth === undefined || targetDepth === undefined) return 'cross'
  return Math.abs(sourceDepth - targetDepth) === 1 ? 'spoke' : 'cross'
}

function polar(x: number, y: number, cx: number, cy: number) {
  const dx = x - cx
  const dy = y - cy
  return { r: Math.hypot(dx, dy), a: Math.atan2(dy, dx) }
}

function fromPolar(r: number, a: number, cx: number, cy: number) {
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
}

function normDelta(a: number, b: number) {
  let d = b - a
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return d
}

/**
 * Tree spoke: cubic Bezier that fans out from the nucleus.
 * c1 = parent pushed outward along parent angle; c2 = child pulled inward along child angle.
 * Never follows the ring for long, never crosses the nucleus.
 * Nucleus→ring1: straight radial.
 */
export function radialEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  centre: { x: number; y: number },
  role: RadialEdgeRole = 'spoke'
): { path: string; labelX: number; labelY: number } {
  const { x: cx, y: cy } = centre
  const s = polar(sourceX, sourceY, cx, cy)
  const t = polar(targetX, targetY, cx, cy)

  if (role === 'cross') {
    const midR = Math.max(Math.min(s.r, t.r) * 0.85, Math.min(s.r, t.r) - 8, 24)
    const midA = s.a + normDelta(s.a, t.a) / 2
    const c = fromPolar(midR, midA, cx, cy)
    return {
      path: `M${sourceX},${sourceY} Q${c.x.toFixed(2)},${c.y.toFixed(2)} ${targetX},${targetY}`,
      labelX: c.x,
      labelY: c.y
    }
  }

  // Nucleus → outer (or nearly centred): pure radial spoke.
  if (s.r < 16 || t.r < 16) {
    return {
      path: `M${sourceX},${sourceY} L${targetX},${targetY}`,
      labelX: (sourceX + targetX) / 2,
      labelY: (sourceY + targetY) / 2
    }
  }

  // Nearly aligned angles: straight segment.
  if (Math.abs(normDelta(s.a, t.a)) < 0.04) {
    return {
      path: `M${sourceX},${sourceY} L${targetX},${targetY}`,
      labelX: (sourceX + targetX) / 2,
      labelY: (sourceY + targetY) / 2
    }
  }

  // Cubic: push the inner endpoint outward along its ray, pull the outer inward along its ray.
  // Control radii stay between the endpoints so the curve never dips through the nucleus.
  const rLo = Math.min(s.r, t.r)
  const rHi = Math.max(s.r, t.r)
  const innerIsSource = s.r <= t.r
  const outR = rLo + (rHi - rLo) * 0.72
  const inR = rLo + (rHi - rLo) * 0.28
  const c1 = fromPolar(innerIsSource ? outR : inR, s.a, cx, cy)
  const c2 = fromPolar(innerIsSource ? inR : outR, t.a, cx, cy)

  const label = {
    x: sourceX * 0.125 + c1.x * 0.375 + c2.x * 0.375 + targetX * 0.125,
    y: sourceY * 0.125 + c1.y * 0.375 + c2.y * 0.375 + targetY * 0.125
  }

  return {
    path: `M${sourceX},${sourceY} C${c1.x.toFixed(2)},${c1.y.toFixed(2)} ${c2.x.toFixed(2)},${c2.y.toFixed(2)} ${targetX},${targetY}`,
    labelX: label.x,
    labelY: label.y
  }
}

type Pt = { x: number; y: number }

function parseEdgePath(path: string): Pt[] | null {
  const nums = path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number)
  if (!nums || nums.some((n) => !Number.isFinite(n))) return null
  const pts: Pt[] = []
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] })
  if (path.includes('C') && pts.length === 4) return pts
  if (path.includes('Q') && pts.length === 3) {
    const [p0, q, p2] = pts
    return [p0, { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) }, { x: p2.x + (2 / 3) * (q.x - p2.x), y: p2.y + (2 / 3) * (q.y - p2.y) }, p2]
  }
  if (path.includes('L') && pts.length === 2) {
    const [a, b] = pts
    return [a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 }, b]
  }
  return null
}

function bezierAt(p: Pt[], t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return { x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x, y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y }
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** The part of a cubic between parameters t0 and t1 (de Casteljau). */
function subCubic(p: Pt[], t0: number, t1: number): Pt[] {
  const split = (q: Pt[], t: number): [Pt[], Pt[]] => {
    const ab = lerp(q[0], q[1], t)
    const bc = lerp(q[1], q[2], t)
    const cd = lerp(q[2], q[3], t)
    const abc = lerp(ab, bc, t)
    const bcd = lerp(bc, cd, t)
    const m = lerp(abc, bcd, t)
    return [[q[0], ab, abc, m], [m, bcd, cd, q[3]]]
  }
  const [head] = split(p, t1)
  if (t0 <= 0) return head
  const [, tail] = split(head, t0 / t1)
  return tail
}

/** Parameter at which the curve first leaves a circle of radius r around its start (or end when fromEnd). */
function leaveParam(p: Pt[], r: number, fromEnd: boolean): number {
  const anchor = fromEnd ? p[3] : p[0]
  const steps = 96
  let prev = fromEnd ? 1 : 0
  for (let i = 1; i <= steps; i += 1) {
    const t = fromEnd ? 1 - i / steps : i / steps
    const q = bezierAt(p, t)
    if (Math.hypot(q.x - anchor.x, q.y - anchor.y) >= r) {
      let lo = prev
      let hi = t
      for (let k = 0; k < 24; k += 1) {
        const mid = (lo + hi) / 2
        const m = bezierAt(p, mid)
        if (Math.hypot(m.x - anchor.x, m.y - anchor.y) >= r) hi = mid
        else lo = mid
      }
      return hi
    }
    prev = t
  }
  return fromEnd ? 0 : 1
}

const f2 = (n: number) => Number(n.toFixed(2))

/**
 * Same curve as radialEdgePath, but shortened so it starts and ends on the rim of the two circles
 * (rSource and rTarget are the circle radii including the border, in flow units) instead of at their
 * centres. Lines then never run inside a dot, and an end marker lands on the rim. Falls back to the
 * untrimmed path when the circles touch or overlap.
 */
export function trimmedRadialEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  centre: { x: number; y: number },
  role: RadialEdgeRole,
  rSource: number,
  rTarget: number
): { path: string; labelX: number; labelY: number } {
  const full = radialEdgePath(sourceX, sourceY, targetX, targetY, centre, role)
  const pts = parseEdgePath(full.path)
  if (!pts || (rSource <= 0 && rTarget <= 0)) return full
  if (Math.hypot(targetX - sourceX, targetY - sourceY) <= rSource + rTarget + 1) return full
  const t0 = rSource > 0 ? leaveParam(pts, rSource, false) : 0
  const t1 = rTarget > 0 ? leaveParam(pts, rTarget, true) : 1
  if (!(t1 - t0 > 0.02)) return full
  const q = subCubic(pts, t0, t1)
  const isLine = full.path.includes('L')
  const path = isLine
    ? `M${f2(q[0].x)},${f2(q[0].y)} L${f2(q[3].x)},${f2(q[3].y)}`
    : `M${f2(q[0].x)},${f2(q[0].y)} C${f2(q[1].x)},${f2(q[1].y)} ${f2(q[2].x)},${f2(q[2].y)} ${f2(q[3].x)},${f2(q[3].y)}`
  return { path, labelX: full.labelX, labelY: full.labelY }
}
