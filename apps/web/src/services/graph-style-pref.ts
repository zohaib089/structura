import type { GraphLayout } from '../viewer/overview'

export const GRAPH_STYLE_KEY = 'atlasmith.viewer.graphStyle'
const styles: readonly GraphLayout[] = ['radial', 'linear', 'layered', 'tree', 'cluster', 'matrix', 'chord', 'flow']

export function isGraphStyle(value: unknown): value is GraphLayout {
  return typeof value === 'string' && (styles as readonly string[]).includes(value)
}

export interface GraphStylePrefs {
  read: () => GraphLayout | null
  write: (layout: GraphLayout) => void
}

export const localGraphStylePrefs: GraphStylePrefs = {
  read() {
    try {
      const saved = window.localStorage.getItem(GRAPH_STYLE_KEY)
      return isGraphStyle(saved) ? saved : null
    } catch {
      return null
    }
  },
  write(layout) {
    try {
      if (isGraphStyle(layout)) window.localStorage.setItem(GRAPH_STYLE_KEY, layout)
    } catch {
      /* Storage blocked: keep the choice for this session. */
    }
  }
}
