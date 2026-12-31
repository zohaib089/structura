import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/** Trap Tab and Shift+Tab in a dialog that is mounted while open; restore focus when it closes. */
export function useDialogFocusTrap(dialog: Ref<HTMLElement | null>) {
  const active = typeof document !== 'undefined' ? document.activeElement : null
  const previous = active instanceof HTMLElement && active !== document.body ? active : null
  let fallback: HTMLElement | null = null

  function focusables(): HTMLElement[] {
    if (!dialog.value) return []
    return [...dialog.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'
    )].filter(el => el.tabIndex >= 0 && !el.closest('[hidden], [inert]'))
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Tab' || !dialog.value) return
    const items = focusables()
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) {
      event.preventDefault()
      dialog.value.focus()
      return
    }
    const current = document.activeElement
    const inside = current instanceof HTMLElement && dialog.value.contains(current)
    if (event.shiftKey && (current === first || !inside)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (current === last || !inside)) {
      event.preventDefault()
      first.focus()
    }
  }

  function onFocusIn(event: FocusEvent) {
    const container = dialog.value
    if (!container || (event.target instanceof Node && container.contains(event.target))) return
    ;(focusables()[0] ?? container).focus()
  }

  onMounted(() => {
    const viewer = dialog.value?.closest('main') ?? document
    fallback = [...viewer.querySelectorAll<HTMLElement>('[data-testid="graph-search-open"], button.search')]
      .find(el => el.getClientRects().length > 0) ?? null
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('focusin', onFocusIn)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('focusin', onFocusIn)
    const target = previous?.isConnected ? previous : fallback
    if (target?.isConnected) target.focus({ preventScroll: true })
  })
}
