export interface FullDirectionIndex {
  nodesById: ReadonlyMap<string, { kind: string }>
  outgoing: ReadonlyMap<string, readonly { other: string }[]>
  incoming: ReadonlyMap<string, readonly { other: string }[]>
  parentOf: ReadonlyMap<string, string>
}

export interface DirectionCounts {
  uses: number
  usedBy: number
  /** Directional links present in the full graph but not drawn in the current view. */
  hidden: number
}

/** Counts from the same full-graph index as the details panel. Aggregate groups keep their own counts. */
export function fullDirectionCounts(
  index: FullDirectionIndex | null | undefined,
  id: string,
  shown: { outgoing: ReadonlySet<string>; incoming: ReadonlySet<string> },
  visible: ReadonlySet<string> = new Set()
): DirectionCounts | null {
  const node = index?.nodesById.get(id)
  if (!index || !node || node.kind === 'directory') return null

  const count = (links: readonly { other: string }[], drawn: ReadonlySet<string>) => {
    const all = new Set(links.map((link) => link.other))
    let hidden = 0
    for (const other of all) {
      if (drawn.has(other)) continue
      // A neighbour folded into a collapsed group is still represented by the edge to that group.
      let covered = false
      if (!visible.has(other)) {
        const seen = new Set<string>([other])
        let parent = index.parentOf.get(other)
        while (parent && !seen.has(parent)) {
          seen.add(parent)
          if (parent === id) break
          if (drawn.has(parent) || drawn.has('more:' + parent)) { covered = true; break }
          parent = index.parentOf.get(parent)
        }
        if (!covered && drawn.has('more:root')) covered = true
      }
      if (!covered) hidden++
    }
    return { total: all.size, hidden }
  }
  const out = count(index.outgoing.get(id) ?? [], shown.outgoing)
  const inn = count(index.incoming.get(id) ?? [], shown.incoming)
  return { uses: out.total, usedBy: inn.total, hidden: out.hidden + inn.hidden }
}

export interface LegendRect { left: number; top: number; right: number; bottom: number }

export function legendRectsIntersect(a: LegendRect, b: LegendRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/** Choose the first nearby position inside the canvas that covers neither the node nor its label. */
export function chooseLegendPosition(input: {
  bounds: LegendRect
  width: number
  height: number
  canvasWidth: number
  canvasHeight: number
  rtl?: boolean
  preferSide?: boolean
  obstacles?: LegendRect[]
  preferred?: { left: number; top: number }
}): { left: number; top: number } {
  const { bounds: b, width: w, height: h } = input
  const margin = 8, gap = 14
  const maxX = Math.max(margin, input.canvasWidth - w - margin)
  const maxY = Math.max(margin, input.canvasHeight - h - margin)
  const cx = (b.left + b.right) / 2 - w / 2
  const cy = (b.top + b.bottom) / 2 - h / 2
  const above = { left: cx, top: b.top - gap - h }
  const below = { left: cx, top: b.bottom + gap }
  const left = { left: b.left - gap - w, top: cy }
  const right = { left: b.right + gap, top: cy }
  const sides = input.rtl ? [left, right] : [right, left]
  const vertical = [above, below]
  const candidates = [
    ...(input.preferred ? [input.preferred] : []),
    ...(input.preferSide ? [...sides, ...vertical] : [...vertical, ...sides]),
    { left: b.right + gap, top: b.top - gap - h },
    { left: b.left - gap - w, top: b.top - gap - h },
    { left: b.right + gap, top: b.bottom + gap },
    { left: b.left - gap - w, top: b.bottom + gap },
    { left: margin, top: margin },
    { left: maxX, top: margin },
    { left: margin, top: maxY },
    { left: maxX, top: maxY }
  ].map((p) => ({
    left: Math.max(margin, Math.min(maxX, p.left)),
    top: Math.max(margin, Math.min(maxY, p.top))
  }))
  const rect = (p: {left: number; top: number}): LegendRect => ({left:p.left,top:p.top,right:p.left+w,bottom:p.top+h})
  const free = candidates.filter((p) => !legendRectsIntersect(rect(p), b))
  return free.find((p) => !(input.obstacles ?? []).some((o) => legendRectsIntersect(rect(p), o)))
    ?? free[0]
    ?? candidates[0]!
}
