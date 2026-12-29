export const COMMANDS = {
  showFileGraph: 'atlasmith.showFileGraph',
  showProjectGraph: 'atlasmith.showProjectGraph',
  showImpact: 'atlasmith.showImpact',
  toggleDuplicateWarnings: 'atlasmith.toggleDuplicateWarnings',
  guidedStart: 'atlasmith.guidedStart',
  exportHealth: 'atlasmith.exportHealth',
  openWalkthrough: 'atlasmith.openWalkthrough'
} as const

export type CommandId = (typeof COMMANDS)[keyof typeof COMMANDS]

export type GraphCommandMode = 'file' | 'project'
