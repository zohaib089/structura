import { join } from 'node:path'
import type * as vscode from 'vscode'
import type { Graph, ScanOutput } from '@atlasmith/engine'
import { RuleDiagnostics } from './rule-diagnostics.js'
import { COMMANDS, type GraphCommandMode } from './commands.js'
import { markWalkthroughProgress, WALKTHROUGH_CONTEXT } from './walkthrough.js'
import { ensureScanConsent, grantConsent, type ConsentStore } from './consent.js'
import { createGraphPanel, type GraphPanel } from './graph-panel.js'
import { copy } from './messages.js'
import type { GraphMode, ViewerState } from './protocol.js'
import {
  DuplicateWarningNotifier,
  workspaceDuplicateMuteStore,
  type DuplicateWarningMuteStore
} from './duplicate-warning.js'
import { buildImpactAlert } from './impact-alert.js'
import { type Scanner } from './workspace-scan.js'
import { resolveWorkspaceRef, toRelativePath, type WorkspaceRef } from './workspace-paths.js'
import { summarizeHealth, type LocalHealthSummary } from './health-summary.js'

export interface SessionDeps {
  vscode: typeof vscode
  context: vscode.ExtensionContext
  consent: ConsentStore
  scanner: Scanner
  diagnostics?: RuleDiagnostics
  duplicateMuteStore?: DuplicateWarningMuteStore
  /** Live status bar health pill (optional). */
  statusBar?: HealthStatusSink
}

export interface HealthStatusSink {
  scanning(): void
  updated(health: LocalHealthSummary): void
  failed(): void
  cleared(): void
}

interface CachedScan {
  root: string
  output: ScanOutput
  graph: Graph
}

export class GraphSession {
  private panel: GraphPanel | undefined
  private state: ViewerState = { kind: 'empty-folder' }
  private mode: GraphMode = 'project'
  private ref: WorkspaceRef | undefined
  private cache: CachedScan | undefined
  /** Workspace folder of the last graph rendered in this session. */
  private renderedRoot: string | undefined
  private inflight: AbortController | undefined
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  /** File whose dependents should be shown (saved file, or the file the user asked about). */
  private impactPath: string | undefined
  /** Saved file awaiting a post-scan duplicate-functionality check. */
  private lastSavedPath: string | undefined
  private readonly duplicateMuteStore: DuplicateWarningMuteStore
  private readonly duplicateNotifier: DuplicateWarningNotifier
  private readonly diagnostics: RuleDiagnostics
  private diagnosticRoot: string | undefined
  private disposed = false
  /** Health of the latest successful scan; kept when the graph cache is dropped after edits. */
  private lastHealth: LocalHealthSummary | undefined
  /** Delay after a save before the open graph refreshes (several quick saves → one scan). */
  static readonly SAVE_REFRESH_MS = 800

  constructor(private readonly deps: SessionDeps) {
    this.diagnostics = deps.diagnostics ?? new RuleDiagnostics(deps.vscode)
    this.duplicateMuteStore = deps.duplicateMuteStore ?? workspaceDuplicateMuteStore(deps.context)
    this.duplicateNotifier = new DuplicateWarningNotifier({
      vscode: deps.vscode,
      muteStore: this.duplicateMuteStore
    })
  }

  async show(mode: GraphCommandMode): Promise<void> {
    this.mode = mode
    this.ref = resolveWorkspaceRef(this.deps.vscode)
    this.syncWorkspace(this.ref)
    if (!this.ref) {
      this.setState({ kind: 'empty-folder' })
      this.ensurePanel()
      return
    }
    if (mode === 'file' && !this.ref.activeRelativePath) {
      this.setState({ kind: 'empty-file' })
      this.ensurePanel()
      return
    }

    const key = this.ref.folder.uri.toString()
    const decision = await ensureScanConsent(this.deps.consent, key, this.deps.vscode.window)
    if (decision !== 'granted') {
      this.setState({ kind: 'declined' })
      this.ensurePanel()
      return
    }

    const hadPanel = Boolean(this.panel)
    this.ensurePanel()
    // Reopening or switching views after an edit: keep this workspace's graph on screen.
    const quiet =
      hadPanel &&
      this.state.kind === 'graph' &&
      this.renderedRoot === this.ref.folder.uri.fsPath
    await this.runScanAndRender(quiet ? { quiet: true } : {})
  }

  async scanFromWebview(): Promise<void> {
    this.ref = resolveWorkspaceRef(this.deps.vscode) ?? this.ref
    this.syncWorkspace(this.ref)
    if (!this.ref) {
      this.setState({ kind: 'empty-folder' })
      this.ensurePanel()
      return
    }
    await grantConsent(this.deps.consent, this.ref.folder.uri.toString())
    this.ensurePanel()
    this.cache = undefined
    await this.runScanAndRender()
  }

  async showProjectFromWebview(): Promise<void> {
    this.mode = 'project'
    if (!this.ref && !resolveWorkspaceRef(this.deps.vscode)) {
      this.setState({ kind: 'empty-folder' })
      this.ensurePanel()
      return
    }
    await this.show('project')
  }

  openFolder(): void {
    void this.deps.vscode.commands.executeCommand('workbench.action.files.openFolder')
  }

  /**
   * Scan again and redraw the open graph in place: same mode and focus file, the graph stays on
   * screen while the scan runs (the toolbar button spins), no consent prompt (already granted).
   */
  async refresh(): Promise<void> {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    if (!this.panel || !this.ref) return
    this.cache = undefined
    await this.runScanAndRender({ quiet: this.state.kind === 'graph' })
  }

  /** After a save: refresh the open graph once things settle. Nothing happens without a shown graph. */
  scheduleRefresh(delayMs = GraphSession.SAVE_REFRESH_MS, relativePath?: string): void {
    if (relativePath) {
      this.impactPath = relativePath
      this.lastSavedPath = relativePath
    }
    if (!this.panel || this.state.kind !== 'graph') return
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      void this.refresh()
    }, delayMs)
  }

  /**
   * Show which files depend on the file open in the editor. Opens the file graph if none is shown.
   * Reuses the cached scan when one is already on screen.
   */
  async requestImpact(): Promise<void> {
    const next = resolveWorkspaceRef(this.deps.vscode)
    const path = next?.activeRelativePath ?? this.ref?.activeRelativePath
    if (!path) {
      void this.deps.vscode.window.showWarningMessage?.(copy('impactNeedsFile'))
      return
    }
    // Do not drop the file-graph focus if the webview has stolen the editor's focus.
    if (next?.activeRelativePath) {
      this.ref = next
      this.syncWorkspace(next)
    }
    this.impactPath = path
    if (!this.panel) {
      await this.show('file')
      return
    }
    if (this.cache) {
      this.renderGraph(this.cache)
      return
    }
    await this.runScanAndRender({ quiet: this.state.kind === 'graph' })
  }

  dispose(): void {
    this.disposed = true
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.inflight?.abort()
    this.diagnostics.dispose()
    this.lastHealth = undefined
    this.deps.statusBar?.cleared()
    this.panel?.dispose()
    this.panel = undefined
  }

  /** The active workspace folder was removed or replaced: discard its scan and diagnostics. */
  workspaceFoldersChanged(event: vscode.WorkspaceFoldersChangeEvent): void {
    const current = this.ref?.folder.uri.fsPath ?? this.diagnosticRoot
    if (!current) return
    const folders = this.deps.vscode.workspace.workspaceFolders
    const removed = event.removed.some((folder) => folder.uri.fsPath === current) ||
      !folders?.some((folder) => folder.uri.fsPath === current)
    const nextRoot = resolveWorkspaceRef(this.deps.vscode)?.folder.uri.fsPath
    if (!removed && nextRoot === current) return
    this.inflight?.abort()
    this.inflight = undefined
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    this.cache = undefined
    this.ref = undefined
    this.diagnosticRoot = undefined
    this.impactPath = undefined
    this.lastSavedPath = undefined
    this.diagnostics.clear()
    this.lastHealth = undefined
    this.deps.statusBar?.cleared()
    this.panel?.postBusy(false)
    this.setState({ kind: 'empty-folder' })
  }

  private syncWorkspace(next: WorkspaceRef | undefined): void {
    const root = next?.folder.uri.fsPath
    if (this.diagnosticRoot !== undefined && this.diagnosticRoot !== root) {
      this.inflight?.abort()
      this.inflight = undefined
      this.cache = undefined
      this.diagnostics.clear()
      this.lastHealth = undefined
      this.deps.statusBar?.cleared()
    }
    if (!root) {
      this.diagnostics.clear()
      this.lastHealth = undefined
      this.deps.statusBar?.cleared()
    }
    this.diagnosticRoot = root
  }

  /** Toggle workspace-level mute for save-time duplicate-functionality warnings. */
  async toggleDuplicateWarnings(): Promise<void> {
    const ref = resolveWorkspaceRef(this.deps.vscode) ?? this.ref
    if (!ref) {
      void this.deps.vscode.window.showWarningMessage?.(copy('openFolderError'))
      return
    }
    const key = ref.folder.uri.toString()
    const nextMuted = !this.duplicateMuteStore.isMuted(key)
    await this.duplicateMuteStore.setMuted(key, nextMuted)
    if (!nextMuted) this.duplicateNotifier.reset()
    void this.deps.vscode.window.showInformationMessage?.(
      copy(nextMuted ? 'duplicateWarningsMuted' : 'duplicateWarningsEnabled')
    )
  }

  /** A workspace file changed: the next show / command rescans instead of reusing the cached graph. */
  invalidate(): void {
    this.cache = undefined
  }

  /** Light and high-contrast light themes draw the light graph; everything else the dark one. */
  currentTheme(): 'light' | 'dark' {
    const kinds = this.deps.vscode.ColorThemeKind
    const kind = this.deps.vscode.window.activeColorTheme?.kind
    return kind !== undefined && (kind === kinds?.Light || kind === kinds?.HighContrastLight) ? 'light' : 'dark'
  }

  /** VS Code changed colour theme: recolour the open graph in place (no rescan, view kept). */
  syncTheme(): void {
    const theme = this.currentTheme()
    if (this.state.kind === 'graph') {
      if (this.state.theme === theme) return
      this.state = { ...this.state, theme }
    }
    this.panel?.postTheme(theme)
  }

  /** Health of the latest successful scan of the current workspace, if any. */
  latestHealth(): LocalHealthSummary | null {
    return this.lastHealth ?? null
  }

  /** Scan the current workspace for the health export when nothing has been scanned yet. */
  async scanForHealth(): Promise<void> {
    await this.show('project')
  }

  /** Open the file graph for a specific file (from a Problems Panel lightbulb action). */
  async showFileAt(uri: vscode.Uri): Promise<void> {
    if (uri && typeof uri.fsPath === 'string') {
      try {
        await this.deps.vscode.window.showTextDocument(uri, { preview: false })
      } catch {
        // Fall back to whatever file is active.
      }
    }
    await this.show('file')
  }

  getState(): ViewerState {
    return this.state
  }

  private ensurePanel(): void {
    if (this.panel) {
      this.panel.reveal()
      this.panel.postState(this.state)
      return
    }
    const session = this
    this.panel = createGraphPanel(this.deps.vscode, this.deps.context.extensionUri, {
      get folder() {
        return session.ref?.folder
      },
      get mode() {
        return session.mode
      },
      getState: () => session.state,
      onScan: () => {
        void session.scanFromWebview()
      },
      onRescan: () => {
        void session.refresh()
      },
      onShowImpact: () => {
        void session.requestImpact()
      },
      onShowProjectGraph: () => {
        void session.showProjectFromWebview()
      },
      onOpenFolder: () => session.openFolder()
    })
    this.panel.panel.onDidDispose(() => {
      this.panel = undefined
    })
    this.panel.postState(this.state)
  }

  private setState(state: ViewerState): void {
    this.state = state
    if (state.kind === 'graph' && state.mode === 'project' && !this.disposed) {
      markWalkthroughProgress(this.deps.vscode, WALKTHROUGH_CONTEXT.projectGraphViewed)
    }
    this.panel?.postState(state)
  }

  private async runScanAndRender(options: { quiet?: boolean } = {}): Promise<void> {
    if (this.disposed) return
    const current = this.ref
    this.syncWorkspace(current)
    if (!current) {
      this.setState({ kind: 'empty-folder' })
      return
    }

    if (this.cache && this.cache.root === current.folder.uri.fsPath) {
      this.renderGraph(this.cache)
      return
    }

    this.inflight?.abort()
    const abort = new AbortController()
    this.inflight = abort
    // Quiet refresh: keep the graph on screen and spin the Scan again button instead.
    if (options.quiet) this.panel?.postBusy(true)
    else this.setState({ kind: 'loading', message: copy('loadingTitle') })
    this.deps.statusBar?.scanning()

    try {
      const storage = this.deps.context.storageUri ?? this.deps.context.globalStorageUri
      const outDir = storage ? join(storage.fsPath, 'scans') : undefined
      const output = await this.deps.scanner.scan({
        root: current.folder.uri.fsPath,
        outDir,
        signal: abort.signal
      })
      if (abort.signal.aborted || this.disposed) return
      this.cache = { root: current.folder.uri.fsPath, output, graph: output.graph }
      this.diagnostics.update(current.folder, { graph: output.graph })
      this.lastHealth = summarizeHealth(output.graph, current.folder.uri.fsPath)
      this.deps.statusBar?.updated(this.lastHealth)
      markWalkthroughProgress(this.deps.vscode, WALKTHROUGH_CONTEXT.scanCompleted)
      this.renderGraph(this.cache)
      if (this.lastSavedPath) {
        const savedPath = this.lastSavedPath
        this.lastSavedPath = undefined
        void this.duplicateNotifier.notifyForFile(output.graph, savedPath, current.folder)
      }
    } catch (cause) {
      if (abort.signal.aborted) return
      this.deps.statusBar?.failed()
      const message = cause instanceof Error && cause.message.trim() ? cause.message : copy('errorTitle')
      if (options.quiet) void this.deps.vscode.window.showWarningMessage?.(`${copy('refreshFailed')} ${message}`)
      else this.setState({ kind: 'error', message })
    } finally {
      if (options.quiet && this.inflight === abort) this.panel?.postBusy(false)
    }
  }

  private renderGraph(cache: CachedScan): void {
    // Project mode leaves focusPath null so ViewerApp uses the same default
    // entry as the web dashboard (collectEntryPoints()[0]).
    const focusPath = this.mode === 'file' ? this.ref?.activeRelativePath ?? null : null
    if (this.mode === 'file' && focusPath) {
      const lookup = this.deps.scanner.fileInGraph(cache.graph, focusPath)
      if (!lookup.found) {
        this.setState({ kind: 'file-missing', path: focusPath })
        return
      }
    }

    const theme = this.currentTheme()
    this.renderedRoot = cache.root
    // File graphs always show impact for the focus file. Project graphs show it after a save
    // or when the user asks (impactPath).
    const impactSource = this.mode === 'file' ? (focusPath ?? this.impactPath) : this.impactPath
    const impact = impactSource ? buildImpactAlert(cache.graph, impactSource) : null

    this.setState({
      kind: 'graph',
      mode: this.mode,
      graph: this.deps.scanner.toGraphPayload(cache.graph),
      focusPath,
      theme,
      fileSummaries: cache.output.fileSummaries,
      impact
    })
  }
}

/** Source edits (saves, or changes on disk outside node_modules / .git) drop the cached scan. */
export function registerInvalidation(session: GraphSession, vs: typeof vscode): vscode.Disposable[] {
  const skip = (path: string) => /[\\/](node_modules|\.git)[\\/]/.test(path)
  const drop = (uri: vscode.Uri) => {
    if (!skip(uri.fsPath)) session.invalidate()
  }
  const watcher = vs.workspace.createFileSystemWatcher('**/*')
  return [
    vs.workspace.onDidSaveTextDocument((doc) => {
      if (skip(doc.uri.fsPath)) return
      session.invalidate()
      const folder = vs.workspace.getWorkspaceFolder(doc.uri) ?? vs.workspace.workspaceFolders?.[0]
      const relative = folder ? toRelativePath(vs, folder, doc.uri) : null
      // An open graph redraws itself after a save (debounced); other edits only drop the cache.
      session.scheduleRefresh(GraphSession.SAVE_REFRESH_MS, relative ?? undefined)
    }),
    watcher,
    watcher.onDidChange(drop),
    watcher.onDidCreate(drop),
    watcher.onDidDelete(drop)
  ]
}

/** Keep an open graph in step with VS Code's light / dark colour theme. */
export function registerThemeSync(session: GraphSession, vs: typeof vscode): vscode.Disposable[] {
  return [vs.window.onDidChangeActiveColorTheme(() => session.syncTheme())]
}

export function registerCommands(session: GraphSession, vs: typeof vscode): vscode.Disposable[] {
  return [
    vs.commands.registerCommand(COMMANDS.showFileGraph, (uri?: unknown) =>
      uri && typeof uri === 'object' && typeof (uri as vscode.Uri).fsPath === 'string'
        ? session.showFileAt(uri as vscode.Uri)
        : session.show('file')
    ),
    vs.commands.registerCommand(COMMANDS.showProjectGraph, () => session.show('project')),
    vs.commands.registerCommand(COMMANDS.showImpact, () => session.requestImpact()),
    vs.commands.registerCommand(COMMANDS.toggleDuplicateWarnings, () => session.toggleDuplicateWarnings())
  ]
}
