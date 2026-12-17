import { describe, expect, it, vi } from 'vitest'
import { ABORT_HOLD_MS, KEYMAP, matchBinding, normalizeKey, type View } from './keymap'
import { KeyboardController } from './controller'

describe('normalizeKey', () => {
  it('maps space, letters and modifiers', () => {
    expect(normalizeKey(' ')).toBe('space')
    expect(normalizeKey('I')).toBe('i')
    expect(normalizeKey('Shift')).toBe('shift')
    expect(normalizeKey('Control')).toBe('control')
    expect(normalizeKey('Meta')).toBe('control')
    expect(normalizeKey('Enter')).toBe('enter')
  })
})

describe('KEYMAP', () => {
  it('has no two bindings on the same key and ctrl state in one view', () => {
    for (const view of ['design', 'launch'] as View[]) {
      const seen = new Map<string, string>()
      for (const b of KEYMAP) {
        if (b.scope !== 'global' && b.scope !== view) continue
        const id = `${b.key}|${Boolean(b.ctrl)}`
        expect(seen.get(id), `${view}: ${b.action} clashes with ${seen.get(id)}`).toBeUndefined()
        seen.set(id, b.action)
      }
    }
  })

  it('covers every key in the spec', () => {
    const launch = (key: string) => matchBinding({ key }, 'launch')?.action
    expect(launch('i')).toBe('engine.ignite')
    expect(launch(' ')).toBe('engine.stage')
    expect(launch('b')).toBe('sep.boosters')
    expect(launch('f')).toBe('sep.fairing')
    expect(launch('j')).toBe('sep.payload')
    expect(launch('r')).toBe('abort')
    expect(launch('Shift')).toBe('throttle.up')
    expect(launch('z')).toBe('throttle.max')
    expect(launch('x')).toBe('throttle.cut')
    expect(launch('t')).toBe('sas.toggle')
    expect(launch('g')).toBe('autopilot.gravityTurn')
    expect(launch(',')).toBe('warp.down')
    expect(launch('.')).toBe('warp.up')
    expect(launch('[')).toBe('zoom.in')
    expect(launch(']')).toBe('zoom.out')
    expect(launch('k')).toBe('breakpoints.toggle')
    expect(launch('Enter')).toBe('kepler.continue')
    expect(launch('h')).toBe('kepler.explain')
    expect(launch('p')).toBe('sim.pause')
    expect(launch('?')).toBe('help.toggle')
    expect(launch('1')).toBe('view.design')
    expect(launch('2')).toBe('view.launch')
  })
})

describe('matchBinding', () => {
  it('scopes A and S by view', () => {
    expect(matchBinding({ key: 'a' }, 'design')?.action).toBe('design.autosize')
    expect(matchBinding({ key: 'a' }, 'launch')?.action).toBe('yaw.left')
    expect(matchBinding({ key: 's' }, 'launch')?.action).toBe('pitch.up')
    expect(matchBinding({ key: 's' }, 'design')).toBeUndefined()
  })

  it('requires Ctrl for Ctrl+S and accepts Cmd', () => {
    expect(matchBinding({ key: 's', ctrlKey: true }, 'design')?.action).toBe('design.save')
    expect(matchBinding({ key: 's', metaKey: true }, 'design')?.action).toBe('design.save')
    expect(matchBinding({ key: 's', ctrlKey: true }, 'launch')).toBeUndefined()
  })

  it('matches the bare Ctrl key as throttle down', () => {
    expect(matchBinding({ key: 'Control', ctrlKey: true }, 'launch')?.action).toBe('throttle.down')
  })
})

function makeController() {
  let t = 0
  const timers: { at: number; fn: () => void; id: number }[] = []
  let nextId = 1
  const c = new KeyboardController({
    now: () => t,
    setTimer: (fn, ms) => {
      const id = nextId++
      timers.push({ at: t + ms, fn, id })
      return id
    },
    clearTimer: (id) => {
      const i = timers.findIndex((x) => x.id === id)
      if (i >= 0) timers.splice(i, 1)
    },
  })
  const advance = (ms: number) => {
    t += ms
    for (const timer of [...timers].filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(timer), 1)
      timer.fn()
    }
  }
  return { c, advance }
}

describe('KeyboardController', () => {
  it('fires press actions once and ignores auto-repeat unless allowed', () => {
    const { c } = makeController()
    c.setView('launch')
    const ignite = vi.fn()
    const throttle = vi.fn()
    c.on('engine.ignite', ignite)
    c.on('throttle.up', throttle)
    c.handleKeyDown({ key: 'i' })
    c.handleKeyDown({ key: 'i', repeat: true })
    c.handleKeyDown({ key: 'Shift' })
    c.handleKeyDown({ key: 'Shift', repeat: true })
    expect(ignite).toHaveBeenCalledTimes(1)
    expect(throttle).toHaveBeenCalledTimes(2)
  })

  it('tracks held axes until key up', () => {
    const { c } = makeController()
    c.setView('launch')
    c.handleKeyDown({ key: 'w' })
    expect(c.isHeld('pitch.down')).toBe(true)
    c.handleKeyUp({ key: 'W' })
    expect(c.isHeld('pitch.down')).toBe(false)
  })

  it('aborts only after R is held for the full second', () => {
    const { c, advance } = makeController()
    c.setView('launch')
    const abort = vi.fn()
    c.on('abort', abort)

    c.handleKeyDown({ key: 'r' })
    advance(ABORT_HOLD_MS / 2)
    expect(c.longpressProgress()?.progress).toBeCloseTo(0.5)
    c.handleKeyUp({ key: 'r' })
    advance(ABORT_HOLD_MS)
    expect(abort).not.toHaveBeenCalled()
    expect(c.longpressProgress()).toBeNull()

    c.handleKeyDown({ key: 'r' })
    advance(ABORT_HOLD_MS)
    expect(abort).toHaveBeenCalledTimes(1)
  })

  it('blocks game keys while a modal is open, except allowed ones', () => {
    const { c } = makeController()
    c.setView('launch')
    c.setModalOpen(true)
    const ignite = vi.fn()
    const help = vi.fn()
    c.on('engine.ignite', ignite)
    c.on('help.toggle', help)
    expect(c.handleKeyDown({ key: 'i' })).toBe(false)
    c.handleKeyDown({ key: '?' })
    expect(ignite).not.toHaveBeenCalled()
    expect(help).toHaveBeenCalledTimes(1)
  })

  it('releases held keys on view change', () => {
    const { c } = makeController()
    c.setView('launch')
    c.handleKeyDown({ key: 'd' })
    c.setView('design')
    expect(c.isHeld('yaw.right')).toBe(false)
  })
})
