/**
 * Keyboard controller. Framework-free: it takes key events and emits actions.
 * - press bindings call subscribers.
 * - hold bindings are tracked as axes; poll with isHeld() from the sim loop.
 * - longpress bindings fire after holdMs; poll progress with longpressProgress().
 */
import {
  KEYMAP,
  matchBinding,
  normalizeKey,
  type ActionId,
  type Binding,
  type KeyLike,
  type View,
} from './keymap'

export type ActionHandler = (action: ActionId) => void

export interface ControllerOptions {
  bindings?: readonly Binding[]
  /** Clock in ms. Injected so tests can drive time. */
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
}

interface PendingLongpress {
  binding: Binding
  startedAt: number
  timer: unknown
}

export class KeyboardController {
  private view: View = 'design'
  private modalOpen = false
  private readonly bindings: readonly Binding[]
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (id: unknown) => void

  private readonly handlers = new Map<ActionId, Set<ActionHandler>>()
  private readonly anyHandlers = new Set<ActionHandler>()
  /** Normalized key -> hold binding currently down. */
  private readonly heldKeys = new Map<string, Binding>()
  private pending: PendingLongpress | null = null
  /** Hold actions held by on-screen buttons (RCS), as if their keys were down. */
  private readonly virtualHeld = new Set<ActionId>()

  constructor(opts: ControllerOptions = {}) {
    this.bindings = opts.bindings ?? KEYMAP
    this.now = opts.now ?? (() => performance.now())
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>))
  }

  setView(view: View) {
    if (view === this.view) return
    this.view = view
    this.releaseAll()
  }

  /** While a modal is open only bindings with allowInModal fire. */
  setModalOpen(open: boolean) {
    this.modalOpen = open
    if (open) this.releaseAll()
  }

  on(action: ActionId, handler: ActionHandler): () => void {
    let set = this.handlers.get(action)
    if (!set) {
      set = new Set()
      this.handlers.set(action, set)
    }
    set.add(handler)
    return () => set.delete(handler)
  }

  /** Subscribe to every fired action (press and longpress). */
  onAny(handler: ActionHandler): () => void {
    this.anyHandlers.add(handler)
    return () => this.anyHandlers.delete(handler)
  }

  /** Fire an action as if its key was pressed (used by on-screen buttons). */
  trigger(action: ActionId) {
    this.handlers.get(action)?.forEach((h) => h(action))
    this.anyHandlers.forEach((h) => h(action))
  }

  isHeld(action: ActionId): boolean {
    if (this.virtualHeld.has(action)) return true
    for (const b of this.heldKeys.values()) if (b.action === action) return true
    return false
  }

  heldActions(): ActionId[] {
    return [...new Set([...this.heldKeys.values()].map((b) => b.action).concat([...this.virtualHeld]))]
  }

  /** Press or release a hold action from an on-screen button (pointer down / up). */
  setVirtualHold(action: ActionId, held: boolean) {
    if (held) this.virtualHeld.add(action)
    else this.virtualHeld.delete(action)
  }

  /** The long-press in progress and how far along it is (0..1), or null. */
  longpressProgress(): { action: ActionId; progress: number } | null {
    if (!this.pending) return null
    const { binding, startedAt } = this.pending
    const holdMs = binding.holdMs ?? 1000
    return { action: binding.action, progress: Math.min(1, (this.now() - startedAt) / holdMs) }
  }

  /** @returns true if the event was consumed (caller should preventDefault). */
  handleKeyDown(ev: KeyLike): boolean {
    const binding = matchBinding(ev, this.view, this.bindings)
    if (!binding) return false
    if (this.modalOpen && !binding.allowInModal) return false

    switch (binding.mode) {
      case 'press':
        if (ev.repeat && !binding.repeat) return true
        this.trigger(binding.action)
        return true
      case 'hold':
        this.heldKeys.set(binding.key, binding)
        return true
      case 'longpress': {
        if (ev.repeat || this.pending) return true
        const holdMs = binding.holdMs ?? 1000
        const timer = this.setTimer(() => {
          this.pending = null
          this.trigger(binding.action)
        }, holdMs)
        this.pending = { binding, startedAt: this.now(), timer }
        return true
      }
    }
  }

  handleKeyUp(ev: KeyLike) {
    const key = normalizeKey(ev.key)
    this.heldKeys.delete(key)
    if (this.pending && this.pending.binding.key === key) this.cancelLongpress()
  }

  /** Drop all held keys, e.g. on window blur, view change or modal open. */
  releaseAll() {
    this.heldKeys.clear()
    this.virtualHeld.clear()
    this.cancelLongpress()
  }

  private cancelLongpress() {
    if (!this.pending) return
    this.clearTimer(this.pending.timer)
    this.pending = null
  }
}

/** Keys that a focused button, tab or link already reacts to. */
const ACTIVATION_KEYS = new Set(['space', 'enter'])

/**
 * Should a DOM keydown be ignored by the game?
 * Text fields always win; focused controls keep Space and Enter.
 */
export function isEditableTarget(target: EventTarget | null, key: string): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  const el = target as HTMLElement
  if (el.isContentEditable) return true
  if (el.closest('input, textarea, select, [contenteditable="true"]')) return true
  if (ACTIVATION_KEYS.has(normalizeKey(key))) {
    return Boolean(el.closest('button, a[href], [role="button"], [role="tab"], [role="switch"], [role="option"]'))
  }
  return false
}

/** The app-wide controller instance. */
export const keyboard = new KeyboardController()
