/**
 * Act VIII in the Launch scene: what J₂ turns, drawn from the mean orbit so
 * the drift shows at warp. Sun-sync: the ascending node and the Sun's right
 * ascension, two lines from the Earth's centre in the equator (the angle
 * between them is the node's local time, which holds when the orbit is
 * sun-synchronous). Molniya: the line through the mean perigee (it holds at the
 * critical inclination, turns off it). Two lines, two DOM tags.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import type * as THREE from 'three'
import { toDisplay } from '@/game/flightMath'
import { sunRa } from '@/game/realOrbits'
import { perifocalBasis } from '@/sim/orbit'
import { vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { accent } from '@/styles/tokens'
import { DynamicLine } from './DynamicLine'
import { view } from './view'

const SUN_COLOR = '#F59E0B'
/** Node and Sun lines reach past the orbit by these factors (the Sun's further, so the tags part). */
const REACH = 1.7
const SUN_REACH = 2.6
/** The perigee line runs on past the perigee (clear of its Pe marker). */
const PERIGEE_REACH = 2

export function RealOrbitCues() {
  const lines = useMemo(
    () => ({
      a: new DynamicLine(2, { color: accent.emerald, width: 2, opacity: 0.9 }),
      b: new DynamicLine(2, { color: SUN_COLOR, width: 2, opacity: 0.9, dash: [6, 4] }),
    }),
    [],
  )
  useEffect(() => () => Object.values(lines).forEach((l) => l.dispose()), [lines])
  const buf = useMemo(() => ({ w: new Float64Array(6), p: vec3(), d: vec3(), o: vec3() }), [])
  const tagA = useRef<THREE.Group>(null)
  const tagB = useRef<THREE.Group>(null)
  const textA = useRef<HTMLSpanElement>(null)
  const textB = useRef<HTMLSpanElement>(null)

  useFrame((state) => {
    const sess = useFlight.getState().session
    const real = sess?.real
    const goal = real?.goal.type
    const m = real && goal !== 'decay' ? real.meanNow() : null
    const show = (el: HTMLSpanElement | null, on: boolean) => {
      if (el && el.style.display !== (on ? '' : 'none')) el.style.display = on ? '' : 'none'
    }
    if (!sess || !real || !m || !view.ready) {
      lines.a.hide()
      lines.b.hide()
      show(textA.current, false)
      show(textB.current, false)
      return
    }
    const { width, height } = state.size
    const { k, mPerPx, anchor } = view
    const { w, p, d, o } = buf
    const seg = (line: DynamicLine, dir: Readonly<Vec3>, len: number, tag: THREE.Group | null) => {
      toDisplay([0, 0, 0], k, o)
      for (let j = 0; j < 3; j++) p[j] = dir[j]! * len
      toDisplay(p, k, d)
      for (let j = 0; j < 3; j++) {
        w[j] = o[j]! - anchor[j]!
        w[3 + j] = d[j]! - anchor[j]!
      }
      line.set(w, 2, mPerPx, width, height)
      tag?.position.set(w[3]!, w[4]!, w[5]!)
    }
    if (goal === 'sunsync') {
      seg(lines.a, [Math.cos(m.raan), Math.sin(m.raan), 0], m.a * REACH, tagA.current)
      const s = sunRa(real.spec, sess.sim.state.t)
      seg(lines.b, [Math.cos(s), Math.sin(s), 0], m.a * SUN_REACH, tagB.current)
      if (textA.current && textA.current.textContent !== 'Ascending node') textA.current.textContent = 'Ascending node'
      show(textA.current, true)
      show(textB.current, true)
    } else {
      const b = perifocalBasis(m.inc, m.raan, m.argp)
      seg(lines.a, b.p, m.a * (1 - m.e) * PERIGEE_REACH, tagA.current)
      if (textA.current && textA.current.textContent !== 'Mean perigee') textA.current.textContent = 'Mean perigee'
      show(textA.current, true)
      lines.b.hide()
      show(textB.current, false)
    }
  })

  const tag = 'whitespace-nowrap rounded-md bg-ink/80 px-1.5 py-0.5 text-[11px] font-medium text-white'
  return (
    <>
      <primitive object={lines.a.line} />
      <primitive object={lines.b.line} />
      <group ref={tagA}>
        <Html zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }} center>
          <span ref={textA} className={tag} style={{ display: 'none' }} />
        </Html>
      </group>
      <group ref={tagB}>
        <Html zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }} center>
          <span ref={textB} className={tag} style={{ display: 'none' }}>
            Sun
          </span>
        </Html>
      </group>
    </>
  )
}
