import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CONFIG_FILE, loadArchitectureFromYaml } from '@atlasmith/engine'
import { COMMANDS } from './commands.js'
import {
  GUIDED_COPY,
  createMissingFolders,
  detectModules,
  renderStarterYaml,
  resolveContainedPath,
  runGuidedProjectStart,
  templateModules,
  validateStarterYaml,
  writeRulesFile
} from './guided-start.js'
import { Uri } from './test-support/vscode-mock.js'

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'atlasmith-guided-'))
}

test('each fixed template renders YAML the engine accepts', () => {
  for (const id of ['web-app', 'ts-library', 'python-service'] as const) {
    const modules = templateModules(id)
    const arch = loadArchitectureFromYaml(renderStarterYaml(modules, id), CONFIG_FILE)
    assert.ok(arch, id)
    assert.equal(arch.modules.length, modules.length)
  }
  const web = loadArchitectureFromYaml(renderStarterYaml(templateModules('web-app'), 'w'), CONFIG_FILE)!
  assert.deepEqual(web.modules.find((m) => m.name === 'web')?.allow, ['shared'])
  assert.deepEqual(web.modules.find((m) => m.name === 'api')?.allow, ['shared'])
})

test('detect: flat folders, ignored folders, monorepo, empty fallback', () => {
  const root = tempRoot()
  try {
    assert.deepEqual(detectModules(root), [{ name: 'src', dir: 'src', allow: [] }])
    for (const d of ['server', 'client', 'node_modules', '.git', 'dist', 'tests', 'docs', '__pycache__', '.venv', 'venv']) mkdirSync(join(root, d))
    assert.deepEqual(detectModules(root).map((m) => m.dir), ['client', 'server'])
    mkdirSync(join(root, 'apps', 'web'), { recursive: true })
    mkdirSync(join(root, 'packages', 'core'), { recursive: true })
    mkdirSync(join(root, 'packages', 'web'), { recursive: true })
    const mods = detectModules(root)
    assert.deepEqual(mods.map((m) => m.dir).sort(), ['apps/web', 'client', 'packages/core', 'packages/web', 'server'])
    assert.equal(new Set(mods.map((m) => m.name)).size, mods.length)
    assert.ok(loadArchitectureFromYaml(renderStarterYaml(mods, 'detect'), CONFIG_FILE))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('validateStarterYaml reports broken YAML and bad policies', () => {
  assert.equal(validateStarterYaml('architecture: [unclosed').ok, false)
  const bad = validateStarterYaml('architecture:\n  defaultPolicy: nope\n  modules: []\n')
  assert.equal(bad.ok, false)
  assert.equal(validateStarterYaml(renderStarterYaml(templateModules('web-app'), 'w')).ok, true)
})

test('path containment rejects .., absolute paths and symlink escapes', () => {
  const root = tempRoot()
  const outside = tempRoot()
  try {
    symlinkSync(outside, join(root, 'link'))
    symlinkSync(join(outside, 'x.yml'), join(root, 'dangling.yml'))
    assert.equal(resolveContainedPath(root, '../outside.yml'), undefined)
    assert.equal(resolveContainedPath(root, 'a/../../x.yml'), undefined)
    assert.equal(resolveContainedPath(root, join(outside, 'x.yml')), undefined)
    assert.equal(resolveContainedPath(root, 'link/atlasmith.yml'), undefined)
    assert.equal(resolveContainedPath(root, 'link/deep/new.yml'), undefined)
    assert.equal(resolveContainedPath(root, 'dangling.yml'), undefined)
    assert.equal(writeRulesFile(root, '../outside.yml', 'x', true), 'unsafe')
    assert.equal(writeRulesFile(root, 'link/atlasmith.yml', 'x', true), 'unsafe')
    assert.equal(existsSync(join(outside, 'atlasmith.yml')), false)
    assert.equal(resolveContainedPath(root, 'config/atlasmith.yml'), join(root, 'config', 'atlasmith.yml'))
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('rules file is never replaced without overwrite; folders never clobbered', () => {
  const root = tempRoot()
  try {
    writeFileSync(join(root, CONFIG_FILE), 'old', 'utf8')
    assert.equal(writeRulesFile(root, CONFIG_FILE, 'new', false), 'exists')
    assert.equal(readFileSync(join(root, CONFIG_FILE), 'utf8'), 'old')
    assert.equal(writeRulesFile(root, CONFIG_FILE, 'new', true), 'written')
    assert.equal(readFileSync(join(root, CONFIG_FILE), 'utf8'), 'new')
    mkdirSync(join(root, 'web'))
    writeFileSync(join(root, 'web', 'keep.ts'), 'k', 'utf8')
    writeFileSync(join(root, 'api'), 'a file, not a folder', 'utf8')
    const created = createMissingFolders(root, templateModules('web-app'))
    assert.deepEqual(created, ['shared'])
    assert.equal(readFileSync(join(root, 'web', 'keep.ts'), 'utf8'), 'k')
    assert.equal(readFileSync(join(root, 'api'), 'utf8'), 'a file, not a folder')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

interface Script {
  picks: Array<string | undefined>
  input?: string
  warningAnswer?: string
  infoAnswer?: string
}

function fakeVs(root: string | null, script: Script) {
  const log = { opened: [] as string[], commands: [] as string[], info: [] as string[], warnings: [] as string[], errors: [] as string[] }
  let pickIndex = 0
  const vs = {
    workspace: {
      workspaceFolders: root ? [{ uri: Uri.file(root), name: 'demo', index: 0 }] : undefined,
      openTextDocument: async (uri: Uri) => ({ uri })
    },
    Uri,
    window: {
      showQuickPick: async (items: Array<string | { label: string }>) => {
        const want = script.picks[pickIndex++]
        if (want === undefined) return undefined
        return items.find((item) => (typeof item === 'string' ? item : item.label) === want)
      },
      showInputBox: async (opts: { value: string; validateInput: (v: string) => string | undefined }) => {
        const value = script.input ?? opts.value
        return opts.validateInput(value) ? undefined : value
      },
      showWarningMessage: async (message: string) => {
        log.warnings.push(message)
        return script.warningAnswer
      },
      showInformationMessage: async (message: string) => {
        log.info.push(message)
        return message === GUIDED_COPY.done ? script.infoAnswer : undefined
      },
      showErrorMessage: async (message: string) => {
        log.errors.push(message)
        return undefined
      },
      showTextDocument: async (doc: { uri: Uri }) => {
        log.opened.push(doc.uri.fsPath)
        return {}
      }
    },
    commands: {
      executeCommand: async (id: string) => {
        log.commands.push(id)
      }
    }
  }
  return { vs: vs as unknown as typeof import('vscode'), log }
}

test('wizard: web app end to end creates folders, opens rules, runs scan', async () => {
  const root = tempRoot()
  try {
    const { vs, log } = fakeVs(root, { picks: ['Web App (UI + API + Shared)', GUIDED_COPY.yes], infoAnswer: GUIDED_COPY.runScan })
    assert.equal(await runGuidedProjectStart(vs), 'written')
    assert.ok(loadArchitectureFromYaml(readFileSync(join(root, CONFIG_FILE), 'utf8'), CONFIG_FILE))
    for (const d of ['web', 'api', 'shared']) assert.equal(existsSync(join(root, d)), true)
    assert.deepEqual(log.opened, [join(root, CONFIG_FILE)])
    assert.deepEqual(log.commands, [COMMANDS.showProjectGraph])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('wizard: cancel, no folder, decline overwrite, confirm overwrite, unsafe path', async () => {
  const root = tempRoot()
  try {
    assert.equal(await runGuidedProjectStart(fakeVs(root, { picks: [undefined] }).vs), 'cancelled')
    assert.equal(await runGuidedProjectStart(fakeVs(null, { picks: [] }).vs), 'no-folder')
    assert.equal(await runGuidedProjectStart(fakeVs(root, { picks: ['TypeScript Library'], input: '../outside.yml' }).vs), 'cancelled')
    assert.equal(existsSync(join(root, '..', 'outside.yml')), false)

    writeFileSync(join(root, CONFIG_FILE), 'mine', 'utf8')
    const declined = fakeVs(root, { picks: ['Python Service', GUIDED_COPY.yes], warningAnswer: GUIDED_COPY.keep })
    assert.equal(await runGuidedProjectStart(declined.vs), 'kept')
    const dismissed = fakeVs(root, { picks: ['Python Service', GUIDED_COPY.no] })
    assert.equal(await runGuidedProjectStart(dismissed.vs), 'kept')
    assert.equal(readFileSync(join(root, CONFIG_FILE), 'utf8'), 'mine')
    assert.equal(existsSync(join(root, 'app')), false)

    const confirmed = fakeVs(root, { picks: ['Python Service', GUIDED_COPY.no], warningAnswer: GUIDED_COPY.overwrite })
    assert.equal(await runGuidedProjectStart(confirmed.vs), 'written')
    assert.match(readFileSync(join(root, CONFIG_FILE), 'utf8'), /deny-undeclared/)
    assert.equal(existsSync(join(root, 'app')), false)
    assert.deepEqual(confirmed.log.commands, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
