import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type * as vscode from 'vscode'
import { CONFIG_FILE, PRODUCT_NAME, loadArchitectureFromYaml } from '@atlasmith/engine'
import { COMMANDS } from './commands.js'
import { resolveOpenableFile } from './workspace-paths.js'

export type StarterTemplateId = 'web-app' | 'ts-library' | 'python-service' | 'detect'

export interface StarterModule {
  name: string
  dir: string
  allow: string[]
}

export const STARTER_TEMPLATES: ReadonlyArray<{ id: StarterTemplateId; label: string; detail: string }> = [
  { id: 'web-app', label: 'Web App (UI + API + Shared)', detail: 'web and api may use shared; nothing else crosses.' },
  { id: 'ts-library', label: 'TypeScript Library', detail: 'public -> core -> utils layering under src/.' },
  { id: 'python-service', label: 'Python Service', detail: 'api -> services -> domain, with shared infra.' },
  { id: 'detect', label: 'Detect from current folders', detail: 'One module per top-level folder (and apps/*, packages/*).' }
]

export const IGNORED_FOLDERS = new Set([
  'node_modules', 'dist', 'build', 'out', 'target', 'coverage', 'venv', 'env', '__pycache__',
  'tests', 'test', '__tests__', 'spec', 'docs', 'doc', 'examples', 'fixtures', 'vendor', 'tmp', 'bin', 'obj'
])

export function templateModules(id: Exclude<StarterTemplateId, 'detect'>): StarterModule[] {
  switch (id) {
    case 'web-app':
      return [
        { name: 'api', dir: 'api', allow: ['shared'] },
        { name: 'shared', dir: 'shared', allow: [] },
        { name: 'web', dir: 'web', allow: ['shared'] }
      ]
    case 'ts-library':
      return [
        { name: 'core', dir: 'src/core', allow: ['utils'] },
        { name: 'public', dir: 'src/public', allow: ['core', 'utils'] },
        { name: 'utils', dir: 'src/utils', allow: [] }
      ]
    case 'python-service':
      return [
        { name: 'api', dir: 'app/api', allow: ['services', 'domain', 'shared'] },
        { name: 'domain', dir: 'app/domain', allow: ['shared'] },
        { name: 'services', dir: 'app/services', allow: ['domain', 'shared'] },
        { name: 'shared', dir: 'app/shared', allow: [] }
      ]
  }
}

function moduleName(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'module'
}

function listDirs(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_FOLDERS.has(entry.name.toLowerCase()))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

/** One module per non-ignored top-level folder; apps/* and packages/* each become their own module. */
export function detectModules(root: string): StarterModule[] {
  const dirs: string[] = []
  for (const top of listDirs(root)) {
    if (top === 'apps' || top === 'packages') {
      const inner = listDirs(join(root, top))
      if (inner.length > 0) {
        for (const child of inner) dirs.push(top + '/' + child)
        continue
      }
    }
    dirs.push(top)
  }
  if (dirs.length === 0) return [{ name: 'src', dir: 'src', allow: [] }]
  const used = new Set<string>()
  const modules: StarterModule[] = []
  for (const dir of dirs) {
    let name = moduleName(dir.split('/').at(-1) ?? dir)
    if (used.has(name)) name = moduleName(dir)
    let n = 2
    const base = name
    while (used.has(name)) name = base + '-' + String(n++)
    used.add(name)
    modules.push({ name, dir, allow: [] })
  }
  return modules.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

export function renderStarterYaml(modules: readonly StarterModule[], label: string): string {
  const lines = [
    '# ' + PRODUCT_NAME + ' starter rules (' + label + ').',
    '# Imports between modules that are not allowed below are reported as drift.',
    'architecture:',
    '  defaultPolicy: deny-undeclared',
    '  modules:'
  ]
  for (const mod of modules) {
    lines.push('    - name: ' + mod.name, '      paths:', '        - ' + JSON.stringify(mod.dir + '/**'))
    if (mod.allow.length > 0) lines.push('      allow:', ...mod.allow.map((name) => '        - ' + name))
    else lines.push('      allow: []')
  }
  return lines.join('\n') + '\n'
}

export type ValidationResult = { ok: true; modules: number } | { ok: false; error: string }

export function validateStarterYaml(text: string, configPath = CONFIG_FILE): ValidationResult {
  try {
    const arch = loadArchitectureFromYaml(text, configPath)
    if (!arch) return { ok: false, error: 'The rules file has no architecture section.' }
    return { ok: true, modules: arch.modules.length }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * Resolve a user-typed workspace-relative path to an absolute path that stays inside root,
 * following symlinks on the nearest existing ancestor (and on the target itself if it exists).
 */
export function resolveContainedPath(root: string, input: string): string | undefined {
  const trimmed = input.trim().replace(/\\/g, '/')
  if (!trimmed || trimmed.includes('\0') || isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return undefined
  const parts = trimmed.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return undefined
  let realRoot: string
  try {
    realRoot = realpathSync(root)
  } catch {
    return undefined
  }
  const target = join(root, ...parts)
  try {
    if (lstatSync(target, { throwIfNoEntry: false })) {
      const real = realpathSync(target)
      return inside(realRoot, real) && real !== realRoot ? target : undefined
    }
  } catch {
    return undefined
  }
  let ancestor = dirname(target)
  while (!existsSync(ancestor)) {
    if (lstatSync(ancestor, { throwIfNoEntry: false })) return undefined // dangling symlink
    const next = dirname(ancestor)
    if (next === ancestor) return undefined
    ancestor = next
  }
  try {
    return inside(realRoot, realpathSync(ancestor)) ? target : undefined
  } catch {
    return undefined
  }
}

/** Create missing module folders; existing paths are never touched. Returns the folders created. */
export function createMissingFolders(root: string, modules: readonly StarterModule[]): string[] {
  const created: string[] = []
  for (const mod of modules) {
    const target = resolveContainedPath(root, mod.dir)
    if (!target || lstatSync(target, { throwIfNoEntry: false })) continue
    mkdirSync(target, { recursive: true })
    created.push(mod.dir)
  }
  return created
}

export type WriteOutcome = 'written' | 'exists' | 'unsafe'

/** Write the rules file inside root. Refuses to replace an existing file unless overwrite is true. */
export function writeRulesFile(root: string, relativePath: string, text: string, overwrite: boolean): WriteOutcome {
  const target = resolveContainedPath(root, relativePath)
  if (!target) return 'unsafe'
  const existing = lstatSync(target, { throwIfNoEntry: false })
  if (existing && (!overwrite || !existing.isFile())) return 'exists'
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text, { encoding: 'utf8', flag: existing ? 'w' : 'wx' })
  return 'written'
}

export const GUIDED_COPY = {
  pickTemplate: 'Step 1 of 3: Which starter fits this project?',
  rulesPath: 'Step 2 of 3: Where should the rules file go? (inside this folder)',
  rulesPathInvalid: 'Use a path inside this folder, without ".." or links that leave it.',
  createFolders: 'Create missing starter folders? Existing folders and files are never changed.',
  yes: 'Yes, create missing folders',
  no: 'No, only write the rules file',
  overwritePrompt: 'already exists. Replace it with the new starter rules?',
  overwrite: 'Replace',
  keep: 'Keep existing',
  noFolder: 'Open a folder first, then run Guided Project Setup.',
  invalid: 'The starter rules did not pass validation:',
  unsafe: 'That path leaves this folder, so nothing was written.',
  kept: 'Kept the existing rules file. Nothing was written.',
  done: 'Step 3 of 3: Starter rules saved. Scan now to check the project against them?',
  runScan: 'Run Scan'
} as const

export type GuidedOutcome = 'cancelled' | 'no-folder' | 'invalid' | 'unsafe' | 'kept' | 'written'

/** Plain-language three-step wizard. Offline: only reads folder names and writes inside the workspace. */
export async function runGuidedProjectStart(vs: typeof vscode): Promise<GuidedOutcome> {
  const folder = vs.workspace.workspaceFolders?.[0]
  if (!folder) {
    void vs.window.showWarningMessage(GUIDED_COPY.noFolder)
    return 'no-folder'
  }
  const root = folder.uri.fsPath
  const picked = await vs.window.showQuickPick(
    STARTER_TEMPLATES.map((t) => ({ label: t.label, detail: t.detail, id: t.id })),
    { placeHolder: GUIDED_COPY.pickTemplate, ignoreFocusOut: true }
  )
  if (!picked) return 'cancelled'
  const modules = picked.id === 'detect' ? detectModules(root) : templateModules(picked.id)

  const rulesPath = await vs.window.showInputBox({
    prompt: GUIDED_COPY.rulesPath,
    value: CONFIG_FILE,
    ignoreFocusOut: true,
    validateInput: (value: string) => (resolveContainedPath(root, value) ? undefined : GUIDED_COPY.rulesPathInvalid)
  })
  if (rulesPath === undefined) return 'cancelled'
  const target = resolveContainedPath(root, rulesPath)
  if (!target) {
    void vs.window.showWarningMessage(GUIDED_COPY.unsafe)
    return 'unsafe'
  }
  const relPath = relative(root, target).split(sep).join('/')

  const folderChoice = await vs.window.showQuickPick([GUIDED_COPY.yes, GUIDED_COPY.no], {
    placeHolder: GUIDED_COPY.createFolders,
    ignoreFocusOut: true
  })
  if (folderChoice === undefined) return 'cancelled'

  let overwrite = false
  if (lstatSync(target, { throwIfNoEntry: false })) {
    const answer = await vs.window.showWarningMessage(
      relPath + ' ' + GUIDED_COPY.overwritePrompt,
      { modal: true },
      GUIDED_COPY.overwrite,
      GUIDED_COPY.keep
    )
    if (answer !== GUIDED_COPY.overwrite) {
      void vs.window.showInformationMessage(GUIDED_COPY.kept)
      return 'kept'
    }
    overwrite = true
  }

  const yaml = renderStarterYaml(modules, picked.label)
  const validation = validateStarterYaml(yaml, relPath)
  if (!validation.ok) {
    void vs.window.showErrorMessage(GUIDED_COPY.invalid + ' ' + validation.error)
    return 'invalid'
  }
  const outcome = writeRulesFile(root, relPath, yaml, overwrite)
  if (outcome === 'unsafe') {
    void vs.window.showWarningMessage(GUIDED_COPY.unsafe)
    return 'unsafe'
  }
  if (outcome === 'exists') {
    void vs.window.showInformationMessage(GUIDED_COPY.kept)
    return 'kept'
  }
  if (folderChoice === GUIDED_COPY.yes) createMissingFolders(root, modules)

  const uri = await resolveOpenableFile(vs, folder, relPath)
  if (uri) {
    try {
      await vs.window.showTextDocument(await vs.workspace.openTextDocument(uri), { preview: false })
    } catch {
      // Opening is a convenience; the file is already written.
    }
  }
  const action = await vs.window.showInformationMessage(GUIDED_COPY.done, GUIDED_COPY.runScan)
  if (action === GUIDED_COPY.runScan) await vs.commands.executeCommand(COMMANDS.showProjectGraph)
  return 'written'
}

export function registerGuidedStart(vs: typeof vscode): vscode.Disposable[] {
  return [vs.commands.registerCommand(COMMANDS.guidedStart, () => runGuidedProjectStart(vs))]
}
