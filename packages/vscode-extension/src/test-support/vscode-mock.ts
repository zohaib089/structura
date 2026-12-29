/**
 * Test-only stand-in for the `vscode` module. Not used by the extension at runtime.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export class Uri {
  readonly authority = ''
  readonly query = ''
  readonly fragment = ''

  constructor(
    readonly scheme: string,
    readonly path: string,
    readonly fsPath: string
  ) {}

  toString(): string {
    return `${this.scheme}:${this.path}`
  }

  toJSON(): { scheme: string; path: string } {
    return { scheme: this.scheme, path: this.path }
  }

  with(change: { scheme?: string; path?: string }): Uri {
    return new Uri(change.scheme ?? this.scheme, change.path ?? this.path, this.fsPath)
  }

  static file(fsPath: string): Uri {
    const path = fsPath.replace(/\\/g, '/')
    return new Uri('file', path, fsPath)
  }

  static joinPath(base: Uri, ...parts: string[]): Uri {
    return Uri.file(join(base.fsPath, ...parts))
  }
}

export class Position {
  constructor(readonly line: number, readonly character: number) {}
}

export class Range {
  constructor(readonly start: Position, readonly end: Position) {}
}

export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 } as const

export class Diagnostic {
  source: string | undefined
  code: string | number | { value: string | number; target?: Uri } | undefined

  constructor(public range: Range, public message: string, public severity: number = DiagnosticSeverity.Error) {}
}

export class DiagnosticCollection {
  readonly entries = new Map<string, { uri: Uri; diagnostics: readonly Diagnostic[] }>()
  disposed = false

  constructor(readonly name: string) {}

  set(uri: Uri, diagnostics: readonly Diagnostic[] | undefined): void {
    if (diagnostics === undefined) this.entries.delete(uri.fsPath)
    else this.entries.set(uri.fsPath, { uri, diagnostics: [...diagnostics] })
  }

  get(uri: Uri): readonly Diagnostic[] | undefined {
    return this.entries.get(uri.fsPath)?.diagnostics
  }

  has(uri: Uri): boolean {
    return this.entries.has(uri.fsPath)
  }

  delete(uri: Uri): void {
    this.entries.delete(uri.fsPath)
  }

  clear(): void {
    this.entries.clear()
  }

  dispose(): void {
    this.clear()
    this.disposed = true
  }

  [Symbol.iterator](): Iterator<[Uri, readonly Diagnostic[]]> {
    return (function* (entries: DiagnosticCollection['entries']) {
      for (const entry of entries.values()) yield [entry.uri, entry.diagnostics] as [Uri, readonly Diagnostic[]]
    })(this.entries)
  }
}

export class Disposable {
  constructor(private readonly finish?: () => void) {}
  dispose(): void {
    this.finish?.()
  }
}

export class EventBus<T> extends EventEmitter {
  event = (listener: (value: T) => unknown): Disposable => {
    this.on('data', listener)
    return new Disposable(() => this.off('data', listener))
  }
  fire(value: T): void {
    this.emit('data', value)
  }
}

export class TreeItem {
  id?: string
  tooltip?: string
  command?: { command: string; title: string }
  contextValue?: string
  iconPath?: ThemeIcon
  constructor(
    public label: string,
    public collapsibleState: number
  ) {}
}

export class ThemeIcon {
  constructor(public id: string) {}
}

export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 } as const
export const StatusBarAlignment = { Left: 1, Right: 2 } as const

export class StatusBarItemMock {
  text = ''
  tooltip: unknown = undefined
  command: unknown = undefined
  name: string | undefined
  visible = false
  disposed = false
  constructor(readonly id: string | undefined, readonly alignment: number | undefined, readonly priority: number | undefined) {}
  show(): void {
    this.visible = true
  }
  hide(): void {
    this.visible = false
  }
  dispose(): void {
    this.disposed = true
    this.visible = false
  }
}

export const CodeActionKind = {
  QuickFix: { value: 'quickfix' },
  Empty: { value: '' }
} as const

export class CodeAction {
  diagnostics: unknown[] | undefined
  command: unknown
  isPreferred: boolean | undefined
  constructor(readonly title: string, readonly kind?: unknown) {}
}

export const ViewColumn = { Active: -1, Beside: -2, One: 1 } as const
export const ColorThemeKind = { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 } as const

export class WebviewPanelMock {
  readonly onDidDisposeBus = new EventBus<void>()
  visible = true
  active = true
  disposed = false
  html = ''
  title: string
  readonly webview: {
    cspSource: string
    html: string
    postMessage: (message: unknown) => Thenable<boolean>
    onDidReceiveMessage: (listener: (message: unknown) => unknown) => Disposable
    asWebviewUri: (uri: Uri) => Uri
    _incoming: EventBus<unknown>
    _posted: unknown[]
  }

  viewColumn: number | undefined
  revealedTo: Array<number | undefined> = []
  constructor(public viewType: string, title: string, column: number | { viewColumn: number }, options: { localResourceRoots?: Uri[] }) {
    this.viewColumn = typeof column === 'number' ? column : column.viewColumn
    this.title = title
    const incoming = new EventBus<unknown>()
    const posted: unknown[] = []
    const panel = this
    this.webview = {
      cspSource: 'https://file+.vscode-cdn.net',
      get html() {
        return panel.html
      },
      set html(value: string) {
        panel.html = value
      },
      postMessage: async (message: unknown) => {
        posted.push(message)
        return true
      },
      onDidReceiveMessage: (listener) => incoming.event(listener),
      asWebviewUri: (uri: Uri) =>
        new Uri('https', `file+.vscode-cdn.net${uri.path}`, uri.fsPath),
      _incoming: incoming,
      _posted: posted
    }
    void options
  }

  get onDidDispose() {
    return this.onDidDisposeBus.event
  }

  reveal(column?: number): void {
    this.revealedTo.push(column)
    this.visible = true
    this.active = true
  }

  dispose(): void {
    this.disposed = true
    this.onDidDisposeBus.fire()
  }
}

export interface WorkspaceFolderMock {
  uri: Uri
  name: string
  index: number
}

export interface TestVscodeOptions {
  folders?: WorkspaceFolderMock[]
  activeFile?: string | null
  consentChoice?: string | undefined
  warningChoice?: string | undefined
  config?: Record<string, unknown>
  colorThemeKind?: number
  tabGroups?: Array<{ viewColumn: number; tabs: unknown[] }>
}

export function createVsCodeMock(options: TestVscodeOptions = {}) {
  const commands = new Map<string, (...args: unknown[]) => unknown>()
  const executed: Array<{ command: string; args: unknown[] }> = []
  const messages: Array<{ message: string; items: string[] }> = []
  const panels: WebviewPanelMock[] = []
  const treeProviders = new Map<string, unknown>()
  const documents: Array<{ uri: Uri; preview?: boolean; selection?: Range; viewColumn?: number }> = []
  let folders = options.folders ?? []
  let activeFile = options.activeFile ?? null
  let consentChoice: string | undefined = options.consentChoice
  let warningChoice: string | undefined = options.warningChoice
  const configData = new Map<string, unknown>(Object.entries(options.config ?? {}))

  const workspaceStateData = new Map<string, unknown>()
  const diagnosticCollections: DiagnosticCollection[] = []
  const workspaceFolderChanges = new EventBus<{ added: WorkspaceFolderMock[]; removed: WorkspaceFolderMock[] }>()
  const warnings: string[] = []
  const warningDialogs: Array<{ message: string; items: string[] }> = []
  const tabGroups: Array<{ viewColumn: number; tabs: unknown[] }> = options.tabGroups ?? []
  const saveListeners: Array<(doc: { uri: Uri }) => void> = []
  const themeListeners: Array<(theme: { kind: number }) => void> = []
  const activeColorTheme = { kind: options.colorThemeKind ?? ColorThemeKind.Dark }
  const statusBarItems: StatusBarItemMock[] = []
  const codeActionProviders: Array<{ selector: unknown; provider: unknown; metadata: unknown }> = []
  const quickPickCalls: Array<{ items: unknown[]; options: unknown }> = []
  const quickPickAnswers: unknown[] = []
  const saveDialogCalls: unknown[] = []
  const saveDialogAnswers: Array<Uri | undefined> = []
  const writtenFiles: Array<{ uri: Uri; text: string }> = []
  const errors: string[] = []

  const vscode = {
    Uri,
    Position,
    Range,
    Diagnostic,
    DiagnosticSeverity,
    languages: {
      createDiagnosticCollection: (name: string) => {
        const collection = new DiagnosticCollection(name)
        diagnosticCollections.push(collection)
        return collection
      },
      registerCodeActionsProvider: (selector: unknown, provider: unknown, metadata?: unknown) => {
        const entry = { selector, provider, metadata }
        codeActionProviders.push(entry)
        return new Disposable(() => codeActionProviders.splice(codeActionProviders.indexOf(entry), 1))
      }
    },
    Disposable,
    StatusBarAlignment,
    CodeAction,
    CodeActionKind,
    TreeItem,
    ThemeIcon,
    TreeItemCollapsibleState,
    ViewColumn,
    ColorThemeKind,
    window: {
      tabGroups: { all: tabGroups },
      createStatusBarItem: (idOrAlignment?: string | number, alignment?: number, priority?: number) => {
        const item = typeof idOrAlignment === 'string'
          ? new StatusBarItemMock(idOrAlignment, alignment, priority)
          : new StatusBarItemMock(undefined, idOrAlignment, alignment)
        statusBarItems.push(item)
        return item
      },
      showQuickPick: async (items: unknown[], opts?: unknown) => {
        quickPickCalls.push({ items, options: opts })
        return quickPickAnswers.length ? quickPickAnswers.shift() : undefined
      },
      showSaveDialog: async (opts?: unknown) => {
        saveDialogCalls.push(opts)
        return saveDialogAnswers.length ? saveDialogAnswers.shift() : undefined
      },
      showErrorMessage: async (message: string) => {
        errors.push(message)
        return undefined
      },
      get activeColorTheme() {
        return activeColorTheme
      },
      onDidChangeActiveColorTheme: (listener: (theme: { kind: number }) => void) => {
        themeListeners.push(listener)
        return new Disposable(() => themeListeners.splice(themeListeners.indexOf(listener), 1))
      },
      showWarningMessage: async (message: string, ...rest: unknown[]) => {
        const items = rest.filter((item): item is string => typeof item === 'string')
        warnings.push(message)
        warningDialogs.push({ message, items })
        return warningChoice
      },
      get activeTextEditor() {
        if (!activeFile) return undefined
        return { document: { uri: Uri.file(activeFile) } }
      },
      showInformationMessage: async (message: string, ...rest: unknown[]) => {
        const items = rest.filter((item): item is string => typeof item === 'string')
        messages.push({ message, items })
        return consentChoice
      },
      createWebviewPanel: (
        viewType: string,
        title: string,
        column: number | { viewColumn: number },
        panelOptions: { localResourceRoots?: Uri[] }
      ) => {
        const panel = new WebviewPanelMock(viewType, title, column, panelOptions)
        panels.push(panel)
        return panel
      },
      registerTreeDataProvider: (id: string, provider: unknown) => {
        treeProviders.set(id, provider)
        return new Disposable(() => treeProviders.delete(id))
      },
      showTextDocument: async (target: Uri | { uri: Uri }, opts?: { preview?: boolean; selection?: Range; viewColumn?: number }) => {
        const uri = target instanceof Uri ? target : target.uri
        documents.push({ uri, preview: opts?.preview, selection: opts?.selection, viewColumn: opts?.viewColumn })
        return {}
      }
    },
    workspace: {
      fs: {
        writeFile: async (uri: Uri, content: Uint8Array) => {
          writtenFiles.push({ uri, text: new TextDecoder().decode(content) })
        }
      },
      getConfiguration: (section?: string) => ({
        get: <T>(key: string, defaultValue?: T): T => {
          const fullKey = section ? `${section}.${key}` : key
          if (configData.has(fullKey)) return configData.get(fullKey) as T
          if (configData.has(key)) return configData.get(key) as T
          return defaultValue as T
        }
      }),
      openTextDocument: async (uri: Uri) => {
        const text = readFileSync(uri.fsPath, 'utf8')
        return { uri, lineCount: text.split('\n').length }
      },
      onDidSaveTextDocument: (listener: (doc: { uri: Uri }) => void) => {
        saveListeners.push(listener)
        return new Disposable(() => saveListeners.splice(saveListeners.indexOf(listener), 1))
      },
      createFileSystemWatcher: (_glob: string) => {
        const none = () => new Disposable(() => {})
        return { onDidChange: none, onDidCreate: none, onDidDelete: none, dispose() {} }
      },
      onDidChangeWorkspaceFolders: workspaceFolderChanges.event,
      get workspaceFolders() {
        return folders.length ? folders : undefined
      },
      getWorkspaceFolder: (uri: Uri) =>
        folders.find((folder) => uri.fsPath === folder.uri.fsPath || uri.fsPath.startsWith(`${folder.uri.fsPath}/`)),
      asRelativePath: (uri: Uri | string, _includeWorkspaceFolder?: boolean) => {
        const fsPath = typeof uri === 'string' ? uri : uri.fsPath
        const folder = folders.find((item) => fsPath === item.uri.fsPath || fsPath.startsWith(`${item.uri.fsPath}/`))
        if (!folder) return fsPath
        return fsPath.slice(folder.uri.fsPath.length).replace(/^[\\/]/, '')
      }
    },
    commands: {
      registerCommand: (id: string, callback: (...args: unknown[]) => unknown) => {
        commands.set(id, callback)
        return new Disposable(() => commands.delete(id))
      },
      executeCommand: async (id: string, ...args: unknown[]) => {
        executed.push({ command: id, args })
        return commands.get(id)?.(...args)
      }
    },
    _diagnosticCollections: diagnosticCollections,
    _changeFolders(next: WorkspaceFolderMock[]) {
      const previous = folders
      folders = next
      workspaceFolderChanges.fire({
        added: next.filter((folder) => !previous.some((item) => item.uri.fsPath === folder.uri.fsPath)),
        removed: previous.filter((folder) => !next.some((item) => item.uri.fsPath === folder.uri.fsPath))
      })
    },
    _setFolders(next: WorkspaceFolderMock[]) {
      folders = next
    },
    _setActiveFile(path: string | null) {
      activeFile = path
    },
    _save(path: string) {
      for (const listener of [...saveListeners]) listener({ uri: Uri.file(path) })
    },
    _setTheme(kind: number) {
      activeColorTheme.kind = kind
      for (const listener of [...themeListeners]) listener(activeColorTheme)
    },
    _warnings: warnings,
    _warningDialogs: warningDialogs,
    _setWarningChoice(choice: string | undefined) {
      warningChoice = choice
    },
    _setConfig(key: string, value: unknown) {
      configData.set(key, value)
    },
    _setConsentChoice(choice: string | undefined) {
      consentChoice = choice
    },
    _commands: commands,
    _executed: executed,
    _messages: messages,
    _panels: panels,
    _treeProviders: treeProviders,
    _documents: documents,
    _workspaceStateData: workspaceStateData,
    _statusBarItems: statusBarItems,
    _codeActionProviders: codeActionProviders,
    _quickPickCalls: quickPickCalls,
    _answerQuickPick(answer: unknown) {
      quickPickAnswers.push(answer)
    },
    _saveDialogCalls: saveDialogCalls,
    _answerSaveDialog(answer: Uri | undefined) {
      saveDialogAnswers.push(answer)
    },
    _writtenFiles: writtenFiles,
    _errors: errors
  }

  return vscode
}

export type VsCodeMock = ReturnType<typeof createVsCodeMock>

export function createExtensionContext(vs: VsCodeMock, extensionPath = '/tmp/atlasmith-extension'): {
  subscriptions: { dispose(): void }[]
  workspaceState: {
    get<T>(key: string, defaultValue?: T): T
    update(key: string, value: unknown): Thenable<void>
  }
  extensionUri: Uri
  extensionPath: string
  storageUri: Uri
  globalStorageUri: Uri
} {
  const store = vs._workspaceStateData
  return {
    subscriptions: [],
    workspaceState: {
      get<T>(key: string, defaultValue?: T): T {
        return (store.has(key) ? store.get(key) : defaultValue) as T
      },
      update: async (key: string, value: unknown) => {
        if (value === undefined) store.delete(key)
        else store.set(key, value)
      }
    },
    extensionUri: Uri.file(extensionPath),
    extensionPath,
    storageUri: Uri.file(join(extensionPath, 'storage')),
    globalStorageUri: Uri.file(join(extensionPath, 'global-storage'))
  }
}
