import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { toDisplay } from '@/game/flightMath'
import { subPoint } from '@/game/hud'
import { DEG, R_EARTH } from '@/sim/constants'
import { vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { GRID_LABELS, placeLabel, setLabelText } from './labels'
import { behindPlanet, displayToScreen, HUD_FRAME, smoothstep, view } from './view'

/** Major graticule spacing, deg (the solid lines in the planet shader). */
const MAJOR_DEG = 30
/** Points tried along each line, deg apart. */
const SAMPLE_DEG = 3
/** A label keeps this far from the vehicle, px, and out of the rocket pill to its right. */
const CLEAR_PX = 90
const PILL = { left: -30, right: 330, up: 30, down: 56 }
/** Labels keep this far apart, px. */
const APART = { x: 84, y: 20 }
/** Only where the surface faces the camera this much (cos of the angle): the limb squeezes lines together. */
const MIN_FACING = 0.55
/** Labels prefer to sit about this far from the vehicle, px. */
const PREFER_PX = 170
/** Screen area clear of the HUD cards, px from each edge (1440 × 900 layout). */
const SAFE = { left: HUD_FRAME.side + 16, right: HUD_FRAME.side + 16, top: HUD_FRAME.top + 8, bottom: HUD_FRAME.bottom + 10 }

function fmtParallel(lat: number): string {
  return lat === 0 ? 'Equator' : `${Math.abs(lat)}° ${lat > 0 ? 'N' : 'S'}`
}

function fmtMeridian(lon: number): string {
  const l = ((((lon + 180) % 360) + 360) % 360) - 180
  if (l === 0) return '0° meridian'
  if (Math.abs(l) === 180) return '180°'
  return `${Math.abs(l)}° ${l > 0 ? 'E' : 'W'}`
}

/** The two multiples of `step` either side of x, nearest first. */
function nearestTwo(x: number, step: number): [number, number] {
  const lo = Math.floor(x / step) * step
  const hi = lo + step
  return x - lo <= hi - x ? [lo, hi] : [hi, lo]
}

/**
 * Names the major parallels and meridians nearest the vehicle (at Orbit zoom,
 * where the graticule shows), so a solid line on the globe reads as a
 * coordinate. Each label sits on the visible part of its line nearest the
 * vehicle on screen, clear of the rocket pill and the HUD cards.
 */
export function GridLabels() {
  const buf = useMemo(
    () => ({ p: vec3(), s: [0, 0] as [number, number], r: [0, 0] as [number, number], placed: [] as [number, number][] }),
    [],
  )

  useFrame(() => {
    const sess = useFlight.getState().session
    const strength = smoothstep(0.35, 1.0, view.z) * (1 - smoothstep(2.4, 2.7, view.z))
    if (!sess || !view.ready || strength < 0.6 || sess.sim.state.crashed) {
      for (const id of GRID_LABELS) placeLabel(id, false)
      return
    }
    const sim = sess.sim
    const spin = sim.env.rotationRate * sim.state.t
    const { subLatDeg, subLonDeg } = subPoint(sim.state.r, spin)
    const rocket = displayToScreen(view.centre, buf.r)
    const rx = rocket[0], ry = rocket[1]
    const c = Math.cos(spin), sn = Math.sin(spin)
    const x0 = SAFE.left, x1 = view.widthPx - SAFE.right
    const y0 = SAFE.top, y1 = view.heightPx - SAFE.bottom

    /** How far from the preferred distance to the vehicle the Earth-fixed surface point (lat, lon) is, px, or Infinity if it cannot hold a label. */
    const score = (latDeg: number, lonDeg: number) => {
      const la = latDeg * DEG, lo = lonDeg * DEG
      const ex = Math.cos(la) * Math.cos(lo), ey = Math.cos(la) * Math.sin(lo), ez = Math.sin(la)
      const p = buf.p
      p[0] = R_EARTH * (c * ex - sn * ey)
      p[1] = R_EARTH * (sn * ex + c * ey)
      p[2] = R_EARTH * ez
      toDisplay(p, view.k, p)
      const facing = (p[0] * view.back[0] + p[1] * view.back[1] + p[2] * view.back[2]) / R_EARTH
      if (facing < MIN_FACING || behindPlanet(p, 50)) return Infinity
      const s = displayToScreen(p, buf.s)
      if (s[0] < x0 || s[0] > x1 || s[1] < y0 || s[1] > y1) return Infinity
      const dx = s[0] - rx, dy = s[1] - ry
      const d = Math.hypot(dx, dy)
      if (d < CLEAR_PX) return Infinity
      if (dx > PILL.left && dx < PILL.right && dy > -PILL.up && dy < PILL.down) return Infinity
      for (const q of buf.placed) if (Math.abs(s[0] - q[0]) < APART.x && Math.abs(s[1] - q[1]) < APART.y) return Infinity
      return Math.abs(d - PREFER_PX)
    }

    const label = (id: (typeof GRID_LABELS)[number], text: string, along: (t: number) => [number, number]) => {
      let best = Infinity
      let bt = 0
      for (let t = -180; t < 180; t += SAMPLE_DEG) {
        const [la, lo] = along(t)
        const d = score(la, lo)
        if (d < best) {
          best = d
          bt = t
        }
      }
      if (!Number.isFinite(best)) return placeLabel(id, false)
      const [la, lo] = along(bt)
      score(la, lo)
      buf.placed.push([buf.s[0], buf.s[1]])
      setLabelText(id, text)
      placeLabel(id, true, buf.s[0], buf.s[1])
    }
    buf.placed.length = 0

    const [lat0, lat1] = nearestTwo(subLatDeg, MAJOR_DEG)
    const [lon0, lon1] = nearestTwo(subLonDeg, MAJOR_DEG)
    // Parallels from 60° S to 60° N (the lines nearer the poles are faded out); meridians stop short of the poles.
    for (const [id, lat] of [['lat0', lat0], ['lat1', lat1]] as const) {
      if (Math.abs(lat) <= 60) label(id, fmtParallel(lat), (t) => [lat, subLonDeg + t])
      else placeLabel(id, false)
    }
    for (const [id, lon] of [['lon0', lon0], ['lon1', lon1]] as const) {
      label(id, fmtMeridian(lon), (t) => [Math.max(-75, Math.min(75, t / 2)), lon])
    }
  }, 0)

  return null
}
