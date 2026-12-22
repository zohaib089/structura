/**
 * Panel mutual-exclusion geometry for the graph viewer.
 * When opening both the left filter rail and right inspector panel would squeeze the
 * graph canvas below a comfortable minimum width, the opposite panel auto-collapses.
 */
export const MIN_DUAL_PANEL_CANVAS_WIDTH = 760
export const DEFAULT_RAIL_WIDTH = 260
export const DEFAULT_INSPECTOR_WIDTH = 360

export function shouldAutoCollapseOppositePanel(
  viewerWidth: number,
  railWidth = DEFAULT_RAIL_WIDTH,
  inspectorWidth = DEFAULT_INSPECTOR_WIDTH,
  minCanvasWidth = MIN_DUAL_PANEL_CANVAS_WIDTH
): boolean {
  if (!Number.isFinite(viewerWidth) || viewerWidth <= 0) return true
  const availableCanvasWidth = viewerWidth - Math.max(0, railWidth) - Math.max(0, inspectorWidth)
  return availableCanvasWidth < minCanvasWidth
}
