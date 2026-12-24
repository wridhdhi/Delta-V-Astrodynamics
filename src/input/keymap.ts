/**
 * Keyboard map: pure data plus a pure matcher. No DOM, no React.
 * The shortcut sheet (?) is generated from KEYMAP, so this is the one source.
 */

export type View = 'design' | 'launch'
export type Scope = View | 'global'

export type ActionId =
  // views and app
  | 'view.design'
  | 'view.launch'
  | 'help.toggle'
  // design view
  | 'design.autosize'
  | 'design.save'
  | 'design.goLaunch'
  // engine and staging
  | 'engine.ignite'
  | 'engine.stage'
  | 'sep.boosters'
  | 'sep.fairing'
  | 'sep.payload'
  | 'abort'
  // throttle
  | 'throttle.up'
  | 'throttle.down'
  | 'throttle.max'
  | 'throttle.cut'
  // attitude (held axes)
  | 'pitch.up'
  | 'pitch.down'
  | 'yaw.left'
  | 'yaw.right'
  | 'roll.left'
  | 'roll.right'
  | 'sas.toggle'
  | 'autopilot.gravityTurn'
  // translation (Act V: the RCS quads move the craft without turning it)
  | 'translate.fore'
  | 'translate.aft'
  | 'translate.up'
  | 'translate.down'
  | 'translate.left'
  | 'translate.right'
  // time and camera
  | 'warp.down'
  | 'warp.up'
  | 'zoom.in'
  | 'zoom.out'
  | 'camera.left'
  | 'camera.right'
  | 'camera.up'
  | 'camera.down'
  | 'camera.reset'
  | 'sim.pause'
  // KEPLER
  | 'breakpoints.toggle'
  | 'kepler.continue'
  | 'kepler.explain'

/**
 * press:     fires once on keydown (and on auto-repeat if `repeat`).
 * hold:      an axis; read with isHeld() while the key is down.
 * longpress: fires after the key is held for `holdMs` without release.
 */
export type BindingMode = 'press' | 'hold' | 'longpress'

export interface Binding {
  action: ActionId
  /** Normalized key, see normalizeKey(). */
  key: string
  /** Require Ctrl (or Cmd on macOS). */
  ctrl?: boolean
  mode: BindingMode
  holdMs?: number
  repeat?: boolean
  scope: Scope
  /** Still fires while a modal dialog is open. */
  allowInModal?: boolean
  group: string
  label: string
  /** Key text for the shortcut sheet. */
  display: string
}

export const ABORT_HOLD_MS = 1000

export const KEYMAP: readonly Binding[] = [
  // Views
  { action: 'view.design', key: '1', mode: 'press', scope: 'global', group: 'Views', label: 'Design view', display: '1' },
  { action: 'view.launch', key: '2', mode: 'press', scope: 'global', group: 'Views', label: 'Launch view', display: '2' },
  { action: 'help.toggle', key: '?', mode: 'press', scope: 'global', allowInModal: true, group: 'Views', label: 'Shortcut sheet', display: '?' },

  // Design
  { action: 'design.autosize', key: 'a', mode: 'press', scope: 'design', group: 'Design', label: 'Run auto-size', display: 'A' },
  { action: 'design.save', key: 's', ctrl: true, mode: 'press', scope: 'design', group: 'Design', label: 'Save build', display: 'Ctrl S' },
  { action: 'design.goLaunch', key: 'l', mode: 'press', scope: 'design', group: 'Design', label: 'Go to launch', display: 'L' },

  // Engine and separation
  { action: 'engine.ignite', key: 'i', mode: 'press', scope: 'launch', group: 'Engine', label: 'Ignite', display: 'I' },
  { action: 'engine.stage', key: 'space', mode: 'press', scope: 'launch', group: 'Engine', label: 'Stage', display: 'Space' },
  { action: 'sep.boosters', key: 'b', mode: 'press', scope: 'launch', group: 'Engine', label: 'Separate boosters', display: 'B' },
  { action: 'sep.fairing', key: 'f', mode: 'press', scope: 'launch', group: 'Engine', label: 'Jettison fairing', display: 'F' },
  { action: 'sep.payload', key: 'j', mode: 'press', scope: 'launch', group: 'Engine', label: 'Deploy payload', display: 'J' },
  { action: 'abort', key: 'r', mode: 'longpress', holdMs: ABORT_HOLD_MS, scope: 'launch', group: 'Engine', label: 'Abort (hold 1 s)', display: 'Hold R' },

  // Throttle
  { action: 'throttle.up', key: 'shift', mode: 'press', repeat: true, scope: 'launch', group: 'Throttle', label: 'Throttle +5%', display: 'Shift' },
  { action: 'throttle.down', key: 'control', mode: 'press', repeat: true, scope: 'launch', group: 'Throttle', label: 'Throttle −5%', display: 'Ctrl' },
  { action: 'throttle.max', key: 'z', mode: 'press', scope: 'launch', group: 'Throttle', label: 'Full throttle', display: 'Z' },
  { action: 'throttle.cut', key: 'x', mode: 'press', scope: 'launch', group: 'Throttle', label: 'Cut throttle', display: 'X' },

  // Attitude
  { action: 'pitch.down', key: 'w', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Pitch down (toward horizon)', display: 'W' },
  { action: 'pitch.up', key: 's', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Pitch up (toward vertical)', display: 'S' },
  { action: 'yaw.left', key: 'a', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Yaw left', display: 'A' },
  { action: 'yaw.right', key: 'd', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Yaw right', display: 'D' },
  { action: 'roll.left', key: 'q', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Roll left', display: 'Q' },
  { action: 'roll.right', key: 'e', mode: 'hold', scope: 'launch', group: 'RCS (attitude)', label: 'Roll right', display: 'E' },
  { action: 'sas.toggle', key: 't', mode: 'press', scope: 'launch', group: 'RCS (attitude)', label: 'SAS on / off', display: 'T' },
  { action: 'autopilot.gravityTurn', key: 'g', mode: 'press', scope: 'launch', group: 'RCS (attitude)', label: 'Gravity-turn autopilot', display: 'G' },

  // Translation (Act V): the duty is the throttle setting
  { action: 'translate.fore', key: 'y', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate forward (Act V)', display: 'Y' },
  { action: 'translate.aft', key: 'n', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate back', display: 'N' },
  { action: 'translate.up', key: 'u', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate up', display: 'U' },
  { action: 'translate.down', key: 'm', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate down', display: 'M' },
  { action: 'translate.left', key: 'o', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate left', display: 'O' },
  { action: 'translate.right', key: 'l', mode: 'hold', scope: 'launch', group: 'RCS (translation)', label: 'Translate right', display: 'L' },

  // Time and camera
  { action: 'warp.down', key: ',', mode: 'press', scope: 'launch', group: 'Time & camera', label: 'Time warp down', display: ',' },
  { action: 'warp.up', key: '.', mode: 'press', scope: 'launch', group: 'Time & camera', label: 'Time warp up', display: '.' },
  { action: 'zoom.in', key: '[', mode: 'press', repeat: true, scope: 'launch', group: 'Time & camera', label: 'Zoom in', display: '[' },
  { action: 'zoom.out', key: ']', mode: 'press', repeat: true, scope: 'launch', group: 'Time & camera', label: 'Zoom out', display: ']' },
  { action: 'camera.left', key: 'arrowleft', mode: 'hold', scope: 'launch', group: 'Time & camera', label: 'Turn view left (or drag)', display: '←' },
  { action: 'camera.right', key: 'arrowright', mode: 'hold', scope: 'launch', group: 'Time & camera', label: 'Turn view right', display: '→' },
  { action: 'camera.up', key: 'arrowup', mode: 'hold', scope: 'launch', group: 'Time & camera', label: 'View from above', display: '↑' },
  { action: 'camera.down', key: 'arrowdown', mode: 'hold', scope: 'launch', group: 'Time & camera', label: 'View from below', display: '↓' },
  { action: 'camera.reset', key: 'c', mode: 'press', scope: 'launch', group: 'Time & camera', label: 'Reset view (or double-click)', display: 'C' },
  { action: 'sim.pause', key: 'p', mode: 'press', scope: 'launch', group: 'Time & camera', label: 'Pause', display: 'P' },

  // KEPLER
  { action: 'breakpoints.toggle', key: 'k', mode: 'press', scope: 'launch', group: 'KEPLER', label: 'Breakpoints on / off', display: 'K' },
  { action: 'kepler.continue', key: 'enter', mode: 'press', scope: 'launch', allowInModal: true, group: 'KEPLER', label: 'Continue', display: 'Enter' },
  { action: 'kepler.explain', key: 'h', mode: 'press', scope: 'launch', allowInModal: true, group: 'KEPLER', label: 'Explain more', display: 'H' },
]

/** Minimal shape of a keyboard event, so the matcher runs without a DOM. */
export interface KeyLike {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  repeat?: boolean
}

/** Map a KeyboardEvent.key to the names used in KEYMAP. */
export function normalizeKey(key: string): string {
  if (key === ' ' || key === 'Spacebar') return 'space'
  if (key === 'Meta') return 'control'
  if (key.length === 1) return key.toLowerCase()
  return key.toLowerCase()
}

export function inScope(binding: Binding, view: View): boolean {
  return binding.scope === 'global' || binding.scope === view
}

/** Find the binding for a key in a view, or undefined. */
export function matchBinding(
  ev: KeyLike,
  view: View,
  bindings: readonly Binding[] = KEYMAP,
): Binding | undefined {
  const key = normalizeKey(ev.key)
  const ctrl = Boolean(ev.ctrlKey || ev.metaKey)
  return bindings.find((b) => {
    if (b.key !== key || !inScope(b, view)) return false
    // A binding *on* the Ctrl key itself is pressed with ctrlKey=true.
    if (b.key === 'control') return true
    return Boolean(b.ctrl) === ctrl
  })
}

/** Bindings grouped for the shortcut sheet, in KEYMAP order. */
export function groupedBindings(bindings: readonly Binding[] = KEYMAP): [string, Binding[]][] {
  const groups = new Map<string, Binding[]>()
  for (const b of bindings) {
    const list = groups.get(b.group) ?? []
    list.push(b)
    groups.set(b.group, list)
  }
  return [...groups.entries()]
}
