import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { directionToDisplay } from '@/game/flightMath'
import { cross3, normalize3, quatRotate, reject3, rotateAxis3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { DynamicLine } from './DynamicLine'
import { placeLabel } from './labels'
import { sky } from './skyState'
import { behindPlanet, craftArrowStrength, displayToScreen, ringRadius, spinToDisplay, view } from './view'

const SEGMENTS = 120
/** Room for the circle plus an out-and-back spike per tick. */
const RING_CAP = SEGMENTS + 1 + 3 * 36
const MARK_CAP = 16
/** Roll ring radius as a share of the pitch/yaw rings. */
const ROLL_SCALE = 0.42
const GREEN = '#059669'
/** Direction arrows past the ring edge, px: the nose, and the velocity (prograde). */
const NOSE_ARROW_PX = 26
const PROGRADE_ARROW_PX = 40
/** The prograde arrow's tint on a light and on a dark sky. */
const PROGRADE_LIGHT = new THREE.Color(text.ink)
const PROGRADE_DARK = new THREE.Color('#E2E8F0')

interface Ring {
  line: DynamicLine
  /** One polyline per mark (a polyline cannot jump between them). */
  marks: [DynamicLine, DynamicLine]
}

/**
 * A gimbal round the rocket (overlay pass, depth tested against it), so the
 * nose can be read in 3D:
 *  - pitch (orange): the vertical circle through the nose's heading; ticks
 *    every 15°, long ones at the horizon; the nose marker sits on it.
 *  - yaw (blue): the horizontal circle; ticks every 30°, north marked; a
 *    diamond at the nose's heading, a bar at the reference (flight) heading:
 *    the arc between them is the yaw.
 *  - roll (green): the circle round the axis; a bar at zero roll, a diamond
 *    at the body's +x side, which turns with the roll.
 * Close in the rings wrap the rocket as drawn; zoomed out they keep
 * RING_MIN_PX on screen about the craft, and once the craft is small inside
 * them two arrows leave the ring: the nose (orange) and the velocity
 * (prograde, ink). Every scene that flies a craft draws them: the scene sets
 * view.centre, axis, rocketQuat, stackLength and sDisp, and view.body and
 * view.spin when its frame is not the Earth-centred one.
 */
export function AttitudeRings() {
  const rings = useMemo(() => {
    const make = (color: string): Ring => ({
      line: new DynamicLine(RING_CAP, { color, width: 1.25, opacity: 0.75 }),
      marks: [new DynamicLine(MARK_CAP, { color, width: 2, opacity: 1 }), new DynamicLine(MARK_CAP, { color, width: 2, opacity: 1 })],
    })
    return { pitch: make(accent.orange), yaw: make(accent.blue), roll: make(GREEN) }
  }, [])
  const arrows = useMemo(
    () => ({
      nose: new DynamicLine(5, { color: accent.orange, width: 2, opacity: 1 }),
      prograde: new DynamicLine(5, { color: text.ink, width: 1.75, opacity: 0.85 }),
    }),
    [],
  )
  useEffect(
    () => () => {
      for (const r of Object.values(rings)) {
        r.line.dispose()
        for (const m of r.marks) m.dispose()
      }
      arrows.nose.dispose()
      arrows.prograde.dispose()
    },
    [rings, arrows],
  )
  const buf = useMemo(
    () => ({
      w: new Float64Array(RING_CAP * 3),
      m: new Float64Array(MARK_CAP * 3),
      a: new Float64Array(5 * 3),
      up: vec3(),
      east: vec3(),
      north: vec3(),
      h: vec3(),
      ref: vec3(),
      bx: vec3(),
      bx0: vec3(),
      bz0: vec3(),
      vel: vec3(),
      U: vec3(),
      s: [0, 0] as [number, number],
    }),
    [],
  )

  useFrame(() => {
    const sess = useFlight.getState().session
    const all = Object.values(rings)
    if (!sess || !view.ready || sess.sim.state.crashed || behindPlanet(view.centre)) {
      for (const r of all) {
        r.line.hide()
        for (const m of r.marks) m.hide()
      }
      arrows.nose.hide()
      arrows.prograde.hide()
      placeLabel('ringN', false)
      return
    }
    const sim = sess.sim
    const s = sim.state
    const { mPerPx, widthPx, heightPx, anchor } = view
    const c = view.centre
    const A = view.axis
    const rho = ringRadius()
    const px = mPerPx

    // Local frame at the rocket (horizontal directions are not exaggerated), turned into the display frame.
    sim.localFrame(s.r, buf.up, buf.east, buf.north)
    spinToDisplay(buf.east, buf.east)
    spinToDisplay(buf.north, buf.north)
    // Up: from the centre of the body under the craft (the Earth at the origin in the Earth view).
    const bc = view.body.c
    buf.U[0] = c[0] - bc[0]
    buf.U[1] = c[1] - bc[1]
    buf.U[2] = c[2] - bc[2]
    const U = normalize3(buf.U, buf.U)
    // The nose's heading, or the flight's reference heading when the nose is vertical.
    sim.referenceHeading(buf.ref)
    directionToDisplay(s.r, buf.ref, view.k, buf.ref)
    spinToDisplay(buf.ref, buf.ref)
    reject3(A, U, buf.h)
    const vertical = Math.hypot(buf.h[0], buf.h[1], buf.h[2]) < 0.03
    if (vertical) for (let j = 0; j < 3; j++) buf.h[j] = buf.ref[j]!
    normalize3(buf.h, buf.h)

    /**
     * A circle c + r(cos θ·e1 + sin θ·e2), with an outward spike of `tick(θ)` px
     * at every `step` rad (0 = none).
     */
    const circle = (ring: Ring, e1: Readonly<Vec3>, e2: Readonly<Vec3>, r: number, step: number, tick: (k: number) => number) => {
      const w = buf.w
      let n = 0
      const put = (theta: number, rr: number) => {
        const ct = Math.cos(theta), st = Math.sin(theta)
        for (let j = 0; j < 3; j++) w[3 * n + j] = c[j]! + rr * (ct * e1[j]! + st * e2[j]!) - anchor[j]!
        n++
      }
      const perTick = Math.round(step / ((2 * Math.PI) / SEGMENTS))
      for (let i = 0; i <= SEGMENTS; i++) {
        const theta = (i / SEGMENTS) * 2 * Math.PI
        put(theta, r)
        if (perTick > 0 && i % perTick === 0 && i < SEGMENTS && n + 2 < RING_CAP) {
          const len = tick(i / perTick) * px
          if (len > 0) {
            put(theta, r + len)
            put(theta, r)
          }
        }
      }
      ring.line.set(w, n, mPerPx, widthPx, heightPx)
    }

    /** Marks: diamonds (filled look from a doubled outline) and bars, at directions d from the centre. */
    const marks = (ring: Ring, items: { d: Readonly<Vec3>; r: number; kind: 'diamond' | 'bar'; plane: Readonly<Vec3> }[]) => {
      const m = buf.m
      ring.marks.forEach((line, i) => {
        const it = items[i]
        if (!it) return line.hide()
        let n = 0
        const put = (q: Readonly<Vec3>) => {
          m[3 * n] = q[0] - anchor[0]
          m[3 * n + 1] = q[1] - anchor[1]
          m[3 * n + 2] = q[2] - anchor[2]
          n++
        }
        const p: Vec3 = [c[0] + it.d[0] * it.r, c[1] + it.d[1] * it.r, c[2] + it.d[2] * it.r]
        // In-plane tangent, and the radial direction.
        const t = normalize3(cross3(it.plane, it.d), vec3(), view.right)
        const at = (a: number, b: number): Vec3 => [p[0] + it.d[0] * a + t[0] * b, p[1] + it.d[1] * a + t[1] * b, p[2] + it.d[2] * a + t[2] * b]
        if (it.kind === 'diamond') {
          const k = 5 * px
          put(at(k, 0)); put(at(0, k)); put(at(-k, 0)); put(at(0, -k)); put(at(k, 0))
          put(at(0, k * 0.5)); put(at(-k * 0.5, 0)); put(at(0, -k * 0.5)); put(at(k * 0.5, 0))
        } else {
          put(at(-6 * px, 0)); put(at(9 * px, 0))
        }
        line.set(m, n, mPerPx, widthPx, heightPx)
      })
    }

    // Pitch: the vertical plane through the heading; the nose sits on it.
    const pitchNormal = cross3(buf.h, U)
    circle(rings.pitch, buf.h, U, rho, (15 * Math.PI) / 180, (k) => (k % 12 === 0 ? 10 : k % 6 === 0 ? 7 : k % 2 === 0 ? 5 : 3))
    marks(rings.pitch, [{ d: A, r: rho, kind: 'diamond', plane: pitchNormal }])

    // Yaw: the horizontal circle, from north (k = 0) clockwise to east (k = 3).
    const N = buf.north, E = buf.east
    circle(rings.yaw, N, E, rho, (30 * Math.PI) / 180, (k) => (k === 0 ? 12 : k % 3 === 0 ? 7 : 4))
    marks(rings.yaw, [
      { d: buf.ref, r: rho, kind: 'bar', plane: U },
      ...(vertical ? [] : [{ d: buf.h, r: rho, kind: 'diamond' as const, plane: U }]),
    ])
    const nTip: Vec3 = [c[0] + N[0] * (rho + 18 * px), c[1] + N[1] * (rho + 18 * px), c[2] + N[2] * (rho + 18 * px)]
    displayToScreen(nTip, buf.s)
    placeLabel('ringN', true, buf.s[0], buf.s[1])

    // Roll: round the axis. Body +x from the model attitude; zero roll is that turned back by the roll.
    const q = view.rocketQuat
    quatRotate(q, [1, 0, 0], buf.bx)
    rotateAxis3(buf.bx, A, -s.attitude.roll, buf.bx0)
    cross3(buf.bx0, A, buf.bz0)
    normalize3(buf.bx0, buf.bx0)
    normalize3(buf.bz0, buf.bz0)
    const rr = rho * ROLL_SCALE
    circle(rings.roll, buf.bx0, buf.bz0, rr, Math.PI / 4, (k) => (k === 0 ? 0 : 4))
    marks(rings.roll, [
      { d: buf.bx0, r: rr, kind: 'bar', plane: A },
      { d: normalize3(buf.bx, buf.bx), r: rr, kind: 'diamond', plane: A },
    ])

    // Direction arrows, once the craft is small inside its rings: the nose, and the velocity
    // (in the frame drawn: about the body below, or the rotating frame's own).
    const fade = craftArrowStrength()
    const flying = !s.landed
    const arrow = (line: DynamicLine, d: Readonly<Vec3>, len: number) => {
      // Chevron tip in the screen plane; skipped when the direction points at the viewer.
      const side = cross3(d, view.back)
      if (Math.hypot(side[0], side[1], side[2]) < 0.05) return line.hide()
      normalize3(side, side)
      const a0 = rho * 1.04
      const a1 = a0 + len * px
      const hw = 6 * px
      const w = buf.a
      const at = (i: number, along: number, across: number) => {
        for (let j = 0; j < 3; j++) w[3 * i + j] = c[j]! + d[j]! * along + side[j]! * across - anchor[j]!
      }
      at(0, a0, 0)
      at(1, a1, 0)
      at(2, a1 - 1.4 * hw, hw)
      at(3, a1, 0)
      at(4, a1 - 1.4 * hw, -hw)
      line.set(w, 5, mPerPx, widthPx, heightPx)
    }
    if (fade > 0.01) {
      arrows.nose.material.opacity = fade
      arrow(arrows.nose, A, NOSE_ARROW_PX)
      const om = view.spinRate
      const v = buf.vel
      v[0] = s.v[0] + om * s.r[1]
      v[1] = s.v[1] - om * s.r[0]
      v[2] = s.v[2]
      if (flying && Math.hypot(v[0], v[1], v[2]) > 1) {
        normalize3(v, v)
        directionToDisplay(s.r, v, view.k, v)
        spinToDisplay(v, v)
        arrows.prograde.material.color.copy(PROGRADE_LIGHT).lerp(PROGRADE_DARK, sky.dark)
        arrows.prograde.material.opacity = 0.85 * fade
        arrow(arrows.prograde, v, PROGRADE_ARROW_PX)
      } else arrows.prograde.hide()
    } else {
      arrows.nose.hide()
      arrows.prograde.hide()
    }
  })

  return (
    <>
      {Object.values(rings).map((r, i) => (
        <group key={i}>
          <primitive object={r.line.line} />
          <primitive object={r.marks[0].line} />
          <primitive object={r.marks[1].line} />
        </group>
      ))}
      <primitive object={arrows.nose.line} />
      <primitive object={arrows.prograde.line} />
    </>
  )
}
