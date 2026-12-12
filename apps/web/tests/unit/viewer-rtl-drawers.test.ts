import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, '../../src/viewer/ViewerApp.vue'), 'utf8')

describe('viewer drawers in right-to-left languages', () => {
  it('slides drawers away from the side they are pinned to, mirrored for rtl', () => {
    expect(source).toContain('.viewer:dir(rtl) { --viewer-dir: -1; }')
    // A bare translateX(±110%) would push the closed drawers into the middle of the page in Urdu.
    expect(source).not.toMatch(/translateX\(-?110%\)/)
    expect(source.match(/translateX\(calc\(-?110% \* var\(--viewer-dir, 1\)\)\)/g)?.length).toBe(4)
  })
})
