import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import NoticeDialog from '../../src/components/ui/NoticeDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

const base = { title: 'We could not scan this project', body: 'There are no files to scan.', closeLabel: 'Close' }

describe('NoticeDialog', () => {
  it('moves focus into the dialog, closes on Escape, and restores focus', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mount(NoticeDialog, { props: { ...base, open: false }, attachTo: document.body })
    await wrapper.setProps({ open: true })
    await nextTick()
    const dialog = document.querySelector('[data-testid="notice-dialog"]') as HTMLElement
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.contains(document.activeElement)).toBe(true)

    // Tab stays inside the dialog.
    const buttons = [...dialog.querySelectorAll('button')]
    buttons[buttons.length - 1]!.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(document.activeElement).toBe(buttons[0])

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    await nextTick()
    expect(document.querySelector('[data-testid="notice-dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('closes from the Close button and the corner dismiss button', async () => {
    const wrapper = mount(NoticeDialog, { props: { ...base, open: true }, attachTo: document.body })
    await nextTick()
    ;(document.querySelector('[data-testid="notice-dialog-close"]') as HTMLButtonElement).click()
    ;(document.querySelector('[data-testid="notice-dialog-dismiss"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})
