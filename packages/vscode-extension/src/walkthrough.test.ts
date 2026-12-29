import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import type * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import { createVsCodeMock } from './test-support/vscode-mock.js'
import {
  markWalkthroughProgress,
  registerWalkthrough,
  showWalkthroughOnce,
  WALKTHROUGH_CONTEXT,
  WALKTHROUGH_ID,
  WALKTHROUGH_SHOWN_KEY
} from './walkthrough.js'

const root = new URL('../', import.meta.url)

function setup() {
  const vs = createVsCodeMock()
  const data = new Map<string, unknown>()
  const globalState = {
    get<T>(key: string, defaultValue?: T): T {
      return (data.has(key) ? data.get(key) : defaultValue) as T
    },
    async update(key: string, value: unknown): Promise<void> {
      data.set(key, value)
    }
  }
  const context = { globalState: globalState as unknown as vscode.ExtensionContext['globalState'] }
  const api = vs as unknown as typeof vscode
  const opened = () => vs._executed.filter((entry) => entry.command === 'workbench.action.openWalkthrough')
  return { vs, api, data, context, globalState, opened }
}

test('first activation opens the walkthrough once and saves the flag', async () => {
  const h = setup()
  await showWalkthroughOnce(h.api, h.context)
  assert.equal(h.data.get(WALKTHROUGH_SHOWN_KEY), true)
  assert.deepEqual(h.opened(), [{ command: 'workbench.action.openWalkthrough', args: ['atlasmith.atlasmith#gettingStarted'] }])

  await showWalkthroughOnce(h.api, h.context)
  await showWalkthroughOnce(h.api, { globalState: h.context.globalState })
  assert.equal(h.opened().length, 1)
})

test('registered walkthrough opens after activation and stays closed on later activations', async () => {
  const h = setup()
  const first = registerWalkthrough(h.api, h.context)
  assert.equal(h.opened().length, 0)
  await delay(10)
  assert.equal(h.opened().length, 1)
  for (const item of first) item.dispose()

  const second = registerWalkthrough(h.api, h.context)
  await delay(10)
  assert.equal(h.opened().length, 1)
  for (const item of second) item.dispose()
  assert.equal(h.vs._commands.has(COMMANDS.openWalkthrough), false)
})

test('Open Walkthrough command opens the same walkthrough whenever requested', async () => {
  const h = setup()
  h.data.set(WALKTHROUGH_SHOWN_KEY, true)
  const items = registerWalkthrough(h.api, h.context)
  try {
    await h.vs.commands.executeCommand('atlasmith.openWalkthrough')
    await h.vs.commands.executeCommand('atlasmith.openWalkthrough')
    await delay(10)
    assert.deepEqual(h.opened(), [
      { command: 'workbench.action.openWalkthrough', args: [WALKTHROUGH_ID] },
      { command: 'workbench.action.openWalkthrough', args: [WALKTHROUGH_ID] }
    ])
  } finally {
    for (const item of items) item.dispose()
  }
})

test('opening the walkthrough manually prevents a duplicate first-run opening', async () => {
  const h = setup()
  const items = registerWalkthrough(h.api, h.context)
  try {
    await h.vs.commands.executeCommand(COMMANDS.openWalkthrough)
    await delay(10)
    assert.equal(h.opened().length, 1)
    assert.equal(h.data.get(WALKTHROUGH_SHOWN_KEY), true)
  } finally {
    for (const item of items) item.dispose()
  }
})

test('disposal before the first-run opening cancels it', async () => {
  const h = setup()
  for (const item of registerWalkthrough(h.api, h.context)) item.dispose()
  await delay(10)
  assert.equal(h.opened().length, 0)
  assert.equal(h.data.has(WALKTHROUGH_SHOWN_KEY), false)
})

test('first-run failures do not throw or repeatedly open the walkthrough', async () => {
  const failedOpen = setup()
  failedOpen.vs.commands.registerCommand('workbench.action.openWalkthrough', () => {
    throw new Error('Cannot open walkthrough')
  })
  await assert.doesNotReject(showWalkthroughOnce(failedOpen.api, failedOpen.context))
  await showWalkthroughOnce(failedOpen.api, failedOpen.context)
  assert.equal(failedOpen.opened().length, 1)
  assert.equal(failedOpen.data.get(WALKTHROUGH_SHOWN_KEY), true)

  const failedRead = setup()
  failedRead.globalState.get = () => {
    throw new Error('Cannot read state')
  }
  await assert.doesNotReject(showWalkthroughOnce(failedRead.api, failedRead.context))
  assert.equal(failedRead.opened().length, 0)

  const failedWrite = setup()
  failedWrite.globalState.update = async () => {
    throw new Error('Cannot write state')
  }
  await assert.doesNotReject(showWalkthroughOnce(failedWrite.api, failedWrite.context))
  assert.equal(failedWrite.opened().length, 0)

  const items = registerWalkthrough(failedWrite.api, failedWrite.context)
  try {
    await failedWrite.vs.commands.executeCommand(COMMANDS.openWalkthrough)
    assert.equal(failedWrite.opened().length, 1)
  } finally {
    for (const item of items) item.dispose()
  }
})

test('progress updates set context and ignore failures', async () => {
  const h = setup()
  markWalkthroughProgress(h.api, WALKTHROUGH_CONTEXT.scanCompleted)
  assert.deepEqual(h.vs._executed.at(-1), { command: 'setContext', args: ['atlasmith.scanCompleted', true] })

  h.vs.commands.registerCommand('setContext', () => {
    throw new Error('Async failure')
  })
  markWalkthroughProgress(h.api, WALKTHROUGH_CONTEXT.healthExported)
  h.vs.commands.executeCommand = () => {
    throw new Error('Sync failure')
  }
  assert.doesNotThrow(() => markWalkthroughProgress(h.api, WALKTHROUGH_CONTEXT.projectGraphViewed))
  await delay(0)
})

interface Step {
  id: string
  title: string
  description: string
  media: { svg?: string; altText?: string }
  completionEvents: string[]
}

test('walkthrough manifest uses registered commands, local media and matching completion events', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
  assert.equal(pkg.version, '0.1.0')
  assert.equal(pkg.contributes.walkthroughs.length, 1)
  const walkthrough = pkg.contributes.walkthroughs[0]
  assert.equal(walkthrough.title, 'Get started with Atlasmith')
  assert.equal(`${pkg.publisher}.${pkg.name}#${walkthrough.id}`, WALKTHROUGH_ID)
  assert.ok(pkg.contributes.commands.some((item: { command: string; title: string }) =>
    item.command === COMMANDS.openWalkthrough && item.title === 'Atlasmith: Open Walkthrough'))

  const steps: Step[] = walkthrough.steps
  assert.deepEqual(steps.map((step) => step.id), ['scan', 'graph', 'health', 'export'])

  const declared = new Set<string>(pkg.contributes.commands.map((item: { command: string }) => item.command))
  const source = ['graph-session.ts', 'guided-start.ts', 'extension.ts', 'walkthrough.ts']
    .map((file) => readFileSync(new URL(`src/${file}`, root), 'utf8')).join('\n')
  for (const [name, command] of Object.entries(COMMANDS)) {
    assert.ok(declared.has(command), `${command} is not declared`)
    assert.ok(source.includes(`registerCommand(COMMANDS.${name}`), `${command} is not registered`)
  }

  const builtinCommands = new Set(['workbench.action.problems.show'])
  const views = new Set<string>([
    ...pkg.contributes.views.atlasmith.map((view: { id: string }) => view.id),
    'workbench.panel.markers.view'
  ])
  const contexts = new Set<string>(Object.values(WALKTHROUGH_CONTEXT))

  for (const step of steps) {
    const links = [...step.description.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]!)
    const commands = links.map((link) => {
      assert.ok(link.startsWith('command:'), link)
      return link.slice('command:'.length)
    })
    assert.ok(commands.some((command) => declared.has(command)), step.id)
    for (const command of commands) assert.ok(declared.has(command) || builtinCommands.has(command), command)

    assert.ok(step.completionEvents.length > 0, step.id)
    for (const event of step.completionEvents) {
      const split = event.indexOf(':')
      const kind = event.slice(0, split)
      const value = event.slice(split + 1)
      const valid = kind === 'onCommand' ? declared.has(value) || builtinCommands.has(value)
        : kind === 'onContext' ? contexts.has(value)
          : kind === 'onView' ? views.has(value) : false
      assert.ok(valid, event)
    }

    assert.ok(step.media.svg?.startsWith('media/walkthrough/'), step.id)
    assert.ok(step.media.altText, step.id)
    const media = new URL(step.media.svg!, root)
    assert.ok(existsSync(fileURLToPath(media)), step.media.svg)
    const svg = readFileSync(media, 'utf8')
    assert.match(svg, /^<svg /)
    assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''), /https?:\/\/|<script|<image/i)
    assert.doesNotMatch(svg + step.title + step.description, /structura|self-host/i)
  }
})
