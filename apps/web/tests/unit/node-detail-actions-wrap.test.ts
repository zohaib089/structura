import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, '../../src/viewer/components/NodeDetail.vue'), 'utf8')
const rules = source.slice(source.indexOf('.actions button {'))

describe('file panel action buttons', () => {
  it('wrap long labels onto a second line instead of ending in an ellipsis', () => {
    const block = rules.slice(0, rules.indexOf('}') + 1)
    expect(block).toContain('white-space: normal')
    expect(block).not.toContain('nowrap')
    expect(block).not.toMatch(/(^|\s)block-size:/)
    const span = rules.slice(rules.indexOf('.actions button span'), rules.indexOf('.actions button span') + 120)
    expect(span).not.toContain('ellipsis')
  })
})
