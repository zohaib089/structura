import assert from 'node:assert/strict'
import test from 'node:test'
import { createDiagnosticActions, isAtlasmithDiagnostic, OPEN_IN_GRAPH_TITLE, registerDiagnosticActions } from './diagnostic-actions.js'
import { createVsCodeMock, Uri } from './test-support/vscode-mock.js'

interface Action { title: string; kind?: unknown; diagnostics?: unknown[]; command?: { command: string; arguments?: unknown[] } }

function provide(diagnostics: Array<{ source?: string }>) {
  const vs = createVsCodeMock()
  const provider = createDiagnosticActions(vs as unknown as typeof import('vscode'))
  const uri = Uri.file('/repo/demo/src/a.ts')
  const actions = provider.provideCodeActions!(
    { uri } as never,
    {} as never,
    { diagnostics } as never,
    {} as never
  ) as Action[]
  return { vs, actions, uri }
}

test('offers "Open in Atlasmith Graph" for Atlasmith diagnostics and passes the document URI', () => {
  const diagnostic = { source: 'Atlasmith' }
  const { vs, actions, uri } = provide([diagnostic])
  assert.equal(actions.length, 1)
  assert.equal(actions[0]!.title, OPEN_IN_GRAPH_TITLE)
  assert.equal(actions[0]!.title, 'Open in Atlasmith Graph')
  assert.equal(actions[0]!.kind, vs.CodeActionKind.QuickFix)
  assert.equal(actions[0]!.command?.command, 'atlasmith.showFileGraph')
  assert.equal(actions[0]!.command?.arguments?.[0], uri)
  assert.deepEqual(actions[0]!.diagnostics, [diagnostic])
})

test('ignores diagnostics from other sources and empty contexts', () => {
  assert.equal(provide([{ source: 'eslint' }, { source: 'ts' }, {}]).actions.length, 0)
  assert.equal(provide([]).actions.length, 0)
  assert.equal(isAtlasmithDiagnostic({ source: 'atlasmith' }), false)
})

test('mixed contexts keep only the Atlasmith diagnostics on the action', () => {
  const mine = { source: 'Atlasmith' }
  const { actions } = provide([{ source: 'eslint' }, mine])
  assert.equal(actions.length, 1)
  assert.deepEqual(actions[0]!.diagnostics, [mine])
})

test('registers for file documents and disposes cleanly', () => {
  const vs = createVsCodeMock()
  const disposable = registerDiagnosticActions(vs as unknown as typeof import('vscode'))
  assert.equal(vs._codeActionProviders.length, 1)
  assert.deepEqual(vs._codeActionProviders[0]!.selector, { scheme: 'file' })
  disposable.dispose()
  assert.equal(vs._codeActionProviders.length, 0)
})
