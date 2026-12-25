import { create } from 'zustand'
import { buildHud, type FlightHud } from '@/game/hud'
import { getLevel, type FlightPlanChoice } from '@/game/levels'
import { FlightSession, type FlightPhase } from '@/game/session'
import type { VehicleConfig } from '@/sim/vehicle'
import { useProgress } from './progress'

export type { FlightPhase }

/**
 * Launch-view state. The FlightSession is the live sim (mutable, stepped by
 * the scene every frame); `hud` is a snapshot of it, refreshed ~10×/s and
 * after every command, that the HUD cards read through selectors.
 */

/** Zoom stops; the zoom value is continuous between them (0 = Pad … 4 = Deep). */
export const ZOOM_STOPS = ['Pad', 'Ascent', 'Orbit', 'System', 'Deep'] as const
export const ZOOM_MAX = ZOOM_STOPS.length - 1
/** Snap to a stop when a scroll ends this close to it. */
const SNAP_RADIUS = 0.2
const SNAP_DELAY_MS = 220
const PUBLISH_PERIOD = 0.1 // s

/** Altitude exaggeration when "Altitude ×5" is on (display only). */
export const ALTITUDE_EXAGGERATION = 5

interface FlightStore {
  session: FlightSession | null
  sessionKey: string
  hud: FlightHud | null
  zoomTarget: number
  exaggerate: boolean
  /** Session whose debrief the player closed (it stays closed for that flight). */
  debriefClosed: number | null

  /** Make sure a flight exists for this build, level, site and plan; keeps the current one if unchanged. */
  ensureSession: (config: VehicleConfig, levelId: string, siteId: string | null, plan?: FlightPlanChoice) => void
  restart: () => void
  /** Run a command on the session, then refresh the HUD at once. */
  command: (fn: (s: FlightSession) => void) => void
  publish: () => void
  /** Called every frame by the scene with the real frame time. */
  framePublish: (frameSeconds: number) => void
  setZoom: (z: number) => void
  zoomBy: (dz: number) => void
  toggleExaggerate: () => void
  togglePause: () => void
  closeDebrief: () => void
}

let snapTimer: ReturnType<typeof setTimeout> | null = null
let sincePublish = 0

const keyOf = (config: VehicleConfig, levelId: string, siteId: string | null, plan: FlightPlanChoice) =>
  `${levelId}|${siteId ?? ''}|${JSON.stringify(config)}|${JSON.stringify(plan)}`
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(0, z))
/** Opening zoom: the pad, or the Orbit stop for a level that starts in orbit. */
// Act V close work starts close in: the dock at 245 m half height, the navigation level at 8 km.
const RV_ZOOM = { dock: 0.1, nav: 0.45 } as const
const startZoom = (s: FlightSession) => {
  const m = s.level.rendezvous?.mode
  if (m === 'dock' || m === 'nav') return RV_ZOOM[m]
  // Acts IX–X: the whole system in view (FieldScene maps the stops to its own scale).
  if (s.field) return 3
  return s.level.start || s.level.voyage ? 2 : 0
}

export const useFlight = create<FlightStore>((set, get) => ({
  session: null,
  sessionKey: '',
  hud: null,
  zoomTarget: 0,
  exaggerate: true,
  debriefClosed: null,

  ensureSession: (config, levelId, siteId, plan = {}) => {
    const key = keyOf(config, levelId, siteId, plan)
    if (get().session && get().sessionKey === key) return
    const session = new FlightSession(config, getLevel(levelId), { siteId, plan })
    set({ session, sessionKey: key, hud: buildHud(session), zoomTarget: startZoom(session) })
  },

  restart: () => {
    const old = get().session
    if (!old) return
    const session = new FlightSession(old.config, old.level, { siteId: old.site.id, plan: old.planChoice })
    set({ session, hud: buildHud(session), zoomTarget: startZoom(session) })
  },

  command: (fn) => {
    const s = get().session
    if (!s) return
    fn(s)
    get().publish()
  },

  publish: () => {
    const s = get().session
    sincePublish = 0
    if (!s) return
    // A finished flight counts once toward progress.
    if (s.result) useProgress.getState().record(s.id, s.level.id, s.result.stars.stars, s.result.outcome === 'success' ? s.result.margin : null)
    set({ hud: buildHud(s) })
  },

  framePublish: (frameSeconds) => {
    sincePublish += frameSeconds
    if (sincePublish >= PUBLISH_PERIOD) get().publish()
  },

  setZoom: (z) => {
    if (snapTimer) clearTimeout(snapTimer)
    set({ zoomTarget: clampZoom(z) })
  },

  zoomBy: (dz) => {
    set((st) => ({ zoomTarget: clampZoom(st.zoomTarget + dz) }))
    if (snapTimer) clearTimeout(snapTimer)
    snapTimer = setTimeout(() => {
      const z = get().zoomTarget
      const stop = Math.round(z)
      if (Math.abs(z - stop) < SNAP_RADIUS) set({ zoomTarget: stop })
    }, SNAP_DELAY_MS)
  },

  toggleExaggerate: () => set((st) => ({ exaggerate: !st.exaggerate })),

  togglePause: () => get().command((s) => s.togglePause()),

  closeDebrief: () => set((st) => ({ debriefClosed: st.session?.id ?? null })),
}))

declare global {
  interface Window {
    /** Dev only: the flight store, for driving the sim from automation. */
    __deltavFlight?: typeof useFlight
  }
}
if (import.meta.env.DEV && typeof window !== 'undefined') window.__deltavFlight = useFlight
