import { useEffect, useRef } from 'react'
import { isEditableTarget, keyboard } from './controller'
import type { ActionId, View } from './keymap'

/** Attach the controller to window. Mount once, at the app root. */
export function useKeyboardLayer(view: View, modalOpen: boolean) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target, e.key)) return
      if (keyboard.handleKeyDown(e)) e.preventDefault()
    }
    const up = (e: KeyboardEvent) => keyboard.handleKeyUp(e)
    const blur = () => keyboard.releaseAll()
    // A clicked button keeps focus; the next game key would then show its focus
    // ring (and Space would press it again). Drop focus after pointer clicks.
    const pointerUp = () =>
      setTimeout(() => {
        const el = document.activeElement
        if (el instanceof HTMLButtonElement && !el.closest('[role="dialog"]')) el.blur()
      }, 0)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    window.addEventListener('pointerup', pointerUp)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
      window.removeEventListener('pointerup', pointerUp)
    }
  }, [])

  useEffect(() => keyboard.setView(view), [view])
  useEffect(() => keyboard.setModalOpen(modalOpen), [modalOpen])
}

/** Run `handler` when `action` fires. The latest handler is always used. */
export function useAction(action: ActionId, handler: () => void) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => keyboard.on(action, () => ref.current()), [action])
}
