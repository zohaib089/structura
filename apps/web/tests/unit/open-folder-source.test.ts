import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import OpenFolderSource from '../../src/components/dashboard/open/OpenFolderSource.vue'

const props = {
  dropTitle: 'Drop a folder here',
  browseLabel: 'Browse',
  dropOr: 'or',
  hint: 'Pick a folder'
}

function mountSource() {
  return mount(OpenFolderSource, { props, attachTo: document.body })
}

/** A live FileList stand-in: clearing the input empties it, as browsers do. */
function liveFileList(input: HTMLInputElement, files: File[]) {
  let stored = [...files]
  const list = {
    get length() {
      return stored.length
    },
    item: (index: number) => stored[index] ?? null,
    *[Symbol.iterator]() {
      yield* stored
    }
  }
  Object.defineProperty(input, 'files', { configurable: true, get: () => list })
  let value = 'C:\\fakepath\\frontend'
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => value,
    set: (next: string) => {
      value = next
      if (next === '') stored = []
    }
  })
}

function setPicker(picker: unknown) {
  Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, writable: true, value: picker })
}

afterEach(() => {
  setPicker(undefined)
  document.body.innerHTML = ''
})

describe('dashboard Open project folder source', () => {
  it('keeps the chosen folder files after the input is cleared (regression: copy before clearing)', async () => {
    const wrapper = mountSource()
    const input = wrapper.get('input[type="file"]').element as HTMLInputElement
    const file = new File(['export const a = 1\n'], 'a.ts', { type: 'text/plain' })
    Object.defineProperty(file, 'webkitRelativePath', { value: 'frontend/src/a.ts' })
    liveFileList(input, [file])
    await wrapper.get('input[type="file"]').trigger('change')
    const emitted = wrapper.emitted('folderFiles')
    expect(emitted).toHaveLength(1)
    const files = emitted![0]![0] as File[]
    expect(files).toHaveLength(1)
    expect(files[0]!.webkitRelativePath).toBe('frontend/src/a.ts')
    expect(input.value).toBe('')
  })

  it('uses the directory picker for Browse when the browser has it, so no upload prompt appears', async () => {
    setPicker(vi.fn())
    const wrapper = mountSource()
    const input = wrapper.get('input[type="file"]').element as HTMLInputElement
    const click = vi.spyOn(input, 'click')
    await wrapper.get('[data-testid="open-folder-browse"]').trigger('click')
    expect(wrapper.emitted('pickDirectory')).toHaveLength(1)
    expect(click).not.toHaveBeenCalled()
  })

  it('falls back to the folder input for Browse when the directory picker is missing', async () => {
    setPicker(undefined)
    const wrapper = mountSource()
    const input = wrapper.get('input[type="file"]').element as HTMLInputElement
    const click = vi.spyOn(input, 'click').mockImplementation(() => {})
    await wrapper.get('[data-testid="open-folder-browse"]').trigger('click')
    expect(click).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('pickDirectory')).toBeUndefined()
  })
})
