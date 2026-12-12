/**
 * Narrow panes (phones and the VS Code side bar, about 300px) cannot name every file, but the ones that
 * matter must stay named at rest: the selected file, anything with findings or a high hotspot, and the
 * few best-connected files. The centre file already always has its name. Pure and deterministic.
 */
export interface LabelCandidate {
  id: string
  kind: string
  selected: boolean
  nucleus: boolean
  hasFindings: boolean
  highHotspot: boolean
  /** Imports plus importers of this file (0 when unknown). */
  links: number
}

export const KEY_LABEL_TOP = 4

/** Ids whose names must show at rest, in priority order (selected, findings, hotspots, then most linked). */
export function pickKeyLabels(nodes: readonly LabelCandidate[], top = KEY_LABEL_TOP): string[] {
  const keys: string[] = []
  const taken = new Set<string>()
  const add = (id: string) => {
    if (!taken.has(id)) {
      taken.add(id)
      keys.push(id)
    }
  }
  const rest = nodes.filter((n) => !n.nucleus)
  for (const n of rest) if (n.selected) add(n.id)
  for (const n of rest) if (n.hasFindings) add(n.id)
  for (const n of rest) if (n.highHotspot) add(n.id)
  const linked = rest
    .filter((n) => n.kind === 'file' && n.links > 0 && !taken.has(n.id))
    .map((n, i) => ({ n, i }))
    .sort((a, b) => b.n.links - a.n.links || a.i - b.i)
    .slice(0, Math.max(0, top))
  for (const { n } of linked) add(n.id)
  return keys
}
