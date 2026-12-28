import * as vscode from 'vscode'
import { workspaceConsentStore } from './consent.js'
import { GraphSession, registerCommands, registerInvalidation, registerThemeSync } from './graph-session.js'
import { registerGraphView } from './graph-view.js'
import { registerGuidedStart } from './guided-start.js'
import { RuleDiagnostics } from './rule-diagnostics.js'
import { engineScanner } from './workspace-scan.js'

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = new RuleDiagnostics(vscode)
  const session = new GraphSession({
    vscode,
    context,
    diagnostics,
    consent: workspaceConsentStore(context),
    scanner: engineScanner
  })
  context.subscriptions.push(diagnostics, diagnostics.collection, vscode.workspace.onDidChangeWorkspaceFolders((event) => {
    session.workspaceFoldersChanged(event)
  }), session, registerGraphView(vscode), ...registerCommands(session, vscode), ...registerInvalidation(session, vscode), ...registerThemeSync(session, vscode), ...registerGuidedStart(vscode))
}

export function deactivate(): void {}
