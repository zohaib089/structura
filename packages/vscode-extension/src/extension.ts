import * as vscode from 'vscode'
import { workspaceConsentStore } from './consent.js'
import { GraphSession, registerCommands, registerInvalidation, registerThemeSync } from './graph-session.js'
import { registerGraphView } from './graph-view.js'
import { registerGuidedStart } from './guided-start.js'
import { registerDiagnosticActions } from './diagnostic-actions.js'
import { exportHealth } from './health-export.js'
import { RuleDiagnostics } from './rule-diagnostics.js'
import { HealthStatusBar } from './status-bar.js'
import { COMMANDS } from './commands.js'
import { markWalkthroughProgress, registerWalkthrough, WALKTHROUGH_CONTEXT } from './walkthrough.js'
import { engineScanner } from './workspace-scan.js'

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = new RuleDiagnostics(vscode)
  const statusBar = new HealthStatusBar(vscode)
  const session = new GraphSession({
    vscode,
    context,
    diagnostics,
    statusBar,
    consent: workspaceConsentStore(context),
    scanner: engineScanner
  })
  context.subscriptions.push(diagnostics, diagnostics.collection, vscode.workspace.onDidChangeWorkspaceFolders((event) => {
    session.workspaceFoldersChanged(event)
  }), session, registerGraphView(vscode), ...registerCommands(session, vscode), ...registerInvalidation(session, vscode), ...registerThemeSync(session, vscode), ...registerGuidedStart(vscode), ...registerWalkthrough(vscode, context), registerDiagnosticActions(vscode), vscode.commands.registerCommand(COMMANDS.exportHealth, () => exportHealth(vscode, {
    latest: () => session.latestHealth(),
    scan: () => session.scanForHealth()
  }).then((outcome) => {
    if (outcome === 'saved') markWalkthroughProgress(vscode, WALKTHROUGH_CONTEXT.healthExported)
    return outcome
  })), statusBar)
}

export function deactivate(): void {}
