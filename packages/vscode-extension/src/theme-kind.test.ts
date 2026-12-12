import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { shellThemeForKind, shellThemeFromClasses, themeKindFromClasses } from './theme-kind.js'

const classes = (...names: string[]) => ({ contains: (n: string) => names.includes(n) })

test('theme kind comes from the four VS Code body classes', () => {
  assert.equal(themeKindFromClasses(classes('vscode-light')), 'light')
  assert.equal(themeKindFromClasses(classes('vscode-dark')), 'dark')
  assert.equal(themeKindFromClasses(classes('vscode-high-contrast')), 'high-contrast')
  assert.equal(themeKindFromClasses(classes('vscode-high-contrast', 'vscode-high-contrast-light')), 'high-contrast-light')
  assert.equal(themeKindFromClasses(classes()), 'dark')
})

test('high-contrast light uses the light palette (it was read as dark before)', () => {
  assert.equal(shellThemeForKind('light'), 'light')
  assert.equal(shellThemeForKind('high-contrast-light'), 'light')
  assert.equal(shellThemeForKind('dark'), 'dark')
  assert.equal(shellThemeForKind('high-contrast'), 'dark')
  assert.equal(shellThemeFromClasses(classes('vscode-high-contrast-light')), 'light')
})

const css = readFileSync(new URL('../webview/vscode-theme.css', import.meta.url), 'utf8')

test('every VS Code theme class gets the editor colours as canvas, text and border', () => {
  for (const kind of ['light', 'dark', 'high-contrast', 'high-contrast-light']) {
    assert.ok(css.includes('body.vscode-' + kind), 'missing body.vscode-' + kind)
    assert.ok(css.includes('body.vscode-' + kind + ' .canvas.graph-surface'), 'missing canvas override for ' + kind)
  }
  assert.match(css, /--vt-bg: var\(--vscode-editor-background/)
  assert.match(css, /--vt-fg: var\(--vscode-editor-foreground/)
  assert.match(css, /--vt-border: var\(--vscode-panel-border/)
  assert.match(css, /--color-canvas: var\(--vt-bg\)/)
  assert.match(css, /--color-text-primary: var\(--vt-fg\)/)
  assert.match(css, /--button-primary-bg: var\(--vscode-button-background/)
  assert.match(css, /--vscode-badge-background/)
  assert.match(css, /--vscode-focusBorder/)
  assert.match(css, /--vscode-contrastBorder/)
})

test('the Nucleus amber stays, dark amber on light themes and bright amber on dark ones', () => {
  assert.match(css, /body\.vscode-dark,\s*body\.vscode-high-contrast \{[^}]*--color-brand-amber-ui: #e0a040/)
  assert.match(css, /body\.vscode-light,\s*body\.vscode-high-contrast-light \{[^}]*--color-brand-amber-ui: #9a5b00/)
})

test('the graph surface overrides outrank the web app palette (0,4,1) and spare the centre file', () => {
  assert.match(css, /:root\[data-theme\] body\.vscode-light \.graph-surface/)
  assert.match(css, /overview-node:not\(\.is-nucleus\) \.kind-mark--disc/)
})

test('the theme stays in the extension: the web app does not import it', () => {
  for (const f of ['../../../apps/web/src/main.ts', '../../../apps/web/src/style.css', '../../../apps/web/src/viewer/graph-surface.css']) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8')
    assert.ok(!text.includes('vscode-theme'), f)
  }
})
