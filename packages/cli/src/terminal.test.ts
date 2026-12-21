import assert from 'node:assert/strict'
import test from 'node:test'
import { escapeTerminalLines, escapeTerminalMultiline } from './terminal.js'

test('escapeTerminalLines joins logical lines with real newlines and escapes embedded newlines and controls', () => {
  const out = escapeTerminalLines([
    'id: file:src/app.ts',
    'label: bad\x1b[31mname\r\x07\u202e\nspoofed: line',
    'other: \x00\x7f\x9b'
  ])
  const lines = out.split('\n')
  assert.equal(lines.length, 3)
  assert.equal(lines[0], 'id: file:src/app.ts')
  assert.equal(lines[1], 'label: bad\\u{1b}[31mname\\u{d}\\u{7}\\u{202e}\\u{a}spoofed: line')
  assert.equal(lines[2], 'other: \\u{0}\\u{7f}\\u{9b}')
})

test('escapeTerminalMultiline preserves real newlines while escaping ANSI, control chars, and bidi overrides', () => {
  const out = escapeTerminalMultiline('line1: \x1b[31mred\x1b[0m\nline2: \r\x07\u202eok')
  assert.equal(out.includes('\\u{a}'), false)
  assert.deepEqual(out.split('\n'), [
    'line1: \\u{1b}[31mred\\u{1b}[0m',
    'line2: \\u{d}\\u{7}\\u{202e}ok'
  ])
})
