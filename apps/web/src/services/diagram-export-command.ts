import type { DiagramExportFormat } from '../config/pricing'

/**
 * The CLI command that writes a diagram export from a local scan. The web report copies it;
 * every format is free in the CLI (open-core).
 */
export function diagramExportCommand(format: DiagramExportFormat): string {
  const base = `atlasmith export --format ${format} --graph .atlasmith/graph.json`
  switch (format) {
    case 'svg':
      return `${base} --out graph.svg`
    case 'obsidian':
      return `${base} --out ./notes`
    case 'mermaid':
      return `${base} --out deps.mmd`
    case 'structurizr':
      return `${base} --out workspace.dsl`
    case 'likec4':
      return `${base} --out model.c4`
  }
}
