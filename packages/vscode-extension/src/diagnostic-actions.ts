import type * as vscode from 'vscode'
import { COMMANDS } from './commands.js'

export const OPEN_IN_GRAPH_TITLE = 'Open in Atlasmith Graph'

/** True for squiggles that Atlasmith's Problems Panel diagnostics created. */
export function isAtlasmithDiagnostic(diagnostic: { source?: string }): boolean {
  return diagnostic.source === 'Atlasmith'
}

/**
 * Lightbulb action on Atlasmith rule-break and cycle squiggles: "Open in Atlasmith Graph"
 * opens the file graph focused on that file.
 */
export function createDiagnosticActions(vs: typeof vscode): vscode.CodeActionProvider {
  return {
    provideCodeActions(document, _range, context) {
      const mine = (context?.diagnostics ?? []).filter(isAtlasmithDiagnostic)
      if (mine.length === 0) return []
      const action = new vs.CodeAction(OPEN_IN_GRAPH_TITLE, vs.CodeActionKind.QuickFix)
      action.diagnostics = [...mine]
      action.command = {
        command: COMMANDS.showFileGraph,
        title: OPEN_IN_GRAPH_TITLE,
        arguments: [document.uri]
      }
      return [action]
    }
  }
}

export function registerDiagnosticActions(vs: typeof vscode): vscode.Disposable {
  return vs.languages.registerCodeActionsProvider(
    { scheme: 'file' },
    createDiagnosticActions(vs),
    { providedCodeActionKinds: [vs.CodeActionKind.QuickFix] }
  )
}
