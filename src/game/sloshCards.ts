/**
 * KEPLER's slosh card: why a liquid engine needs its propellant settled over
 * the outlet, how fast the liquid sloshes (Abramson's first mode) and what
 * ullage motors and baffles are for. Shown at an 'ullage' or 'starve' stop on
 * a level's rail; every number is read from the sim at the event.
 */
import { DEG } from '@/sim/constants'
import { pendulumLength, RESIDUAL_FRACTION, SLOSH_ZETA, sloshOmega, XI1 } from '@/sim/fluid'
import { LAYOUT, liquidHeight, type TankId } from '@/sim/layout'
import { ULLAGE_ACCEL, type SimEvent, type SimEventType, type Simulation } from '@/sim/simulation'
import type { KeplerCard } from './kepler'

const fmt = (x: number, d: number) => x.toFixed(d)

/** ω₁ = √(ξ₁ a / R · tanh(ξ₁ h / R)), written out with its numbers. */
function omegaText(a: number, h: number, R: number): { w: number; text: string } {
  const w = sloshOmega(a, h, R)
  return {
    w,
    text: `ω₁ = √(ξ₁ a / R · tanh(ξ₁ h / R)) = √(${XI1} · ${fmt(a, 2)} / ${fmt(R, 2)} · tanh(${XI1} · ${fmt(h, 2)} / ${fmt(R, 2)})) = ${fmt(w, 2)} rad/s`,
  }
}

export function sloshCard(type: SimEventType, sim: Simulation, ev: SimEvent): KeplerCard | null {
  if (type !== 'ullage' && type !== 'starve') return null
  const id: TankId = ev.stage === 's1' ? 's1' : 's2'
  const s = sim.state
  const st = s.stages[id]
  if (!st.attached) return null
  const cap = sim.spec[id].fuelCapacity
  const h = liquidHeight(id, st.fuel / cap)
  const R = LAYOUT.core.r
  const L = s.liquid[id]
  const name = id === 's1' ? 'Stage 1' : 'Stage 2'
  const tonnes = fmt(st.fuel / 1000, st.fuel < 10_000 ? 2 : 1)

  if (type === 'ullage') {
    const a = ULLAGE_ACCEL
    const om = omegaText(a, h, R)
    const why =
      'An engine lit on propellant that is not settled swallows gas: the pumps cavitate and it can fail. So upper stages carry small ullage motors, or use their RCS, and fire them before every restart, as the Saturn V third stage and Centaur did.'
    if (!L.settled) {
      // Where the liquid's centre is now, and where it rests on the bottom.
      const s0 = Math.max(0, L.u - (LAYOUT[id].tank[0] + h / 2))
      const tSettle = Math.sqrt((2 * s0) / a)
      return {
        type,
        title: 'Ullage · settle the propellant',
        text: `${name} wants to light, but its ${tonnes} t of propellant is not sitting over the outlet. In free fall nothing holds a liquid on the bottom of its tank, so the RCS pushes the whole stack forward at ${fmt(a, 1)} m/s² until it settles.`,
        equation: `t ≈ √(2 s / a) = √(2 · ${fmt(s0, 2)} m / ${fmt(a, 1)} m/s²) = ${fmt(tSettle, 1)} s`,
        more: `s is how far the centre of the liquid has to fall to rest on the bottom. Once there it still sloshes: ${om.text}, a period of ${fmt((2 * Math.PI) / om.w, 1)} s (Abramson's first mode of a cylinder, ξ₁ = 1.841). ${why}`,
      }
    }
    // Settled, but still swinging over the outlet (full-fluid levels): the push waits out the swing.
    return {
      type,
      title: 'Ullage · wait out the swing',
      text: `${name}'s propellant is on the bottom but still sloshing from side to side. Lit now, the swing would uncover the outlet, so the RCS keeps pushing at ${fmt(a, 1)} m/s² while the swing dies down.`,
      equation: `${om.text}, T = 2π / ω₁ = ${fmt((2 * Math.PI) / om.w, 1)} s`,
      more: `The liquid swings like a pendulum ${fmt(pendulumLength(h, R), 2)} m long: a slow, thin layer swings far. ${why}`,
    }
  }

  // Starve: a running engine with gas in its feed.
  const a = sim.axialSpecificForce()
  const om = omegaText(a, h, R)
  const tilt = Math.atan(Math.hypot(L.dx, L.dz) / pendulumLength(h, R)) / DEG
  const share = sim.feedFactor(id)
  return {
    type,
    title: 'Starved · gas in the feed',
    text: `${name} is down to ${fmt(h * 100, 0)} cm of liquid (${tonnes} t) and slosh tilts its surface ${fmt(tilt, 1)}°. The low side reaches the outlet at the bottom, gas gets into the pumps and thrust falls to ${fmt(share * 100, 0)}%.`,
    equation: om.text,
    more:
      `A tilted surface keeps its depth over the centre of the tank until its low side touches the bottom; past that the outlet dries out. A thin layer is a long, slow pendulum (${fmt(pendulumLength(h, R), 1)} m here) and swings far for a small push. ` +
      `Ring baffles raise the swing's damping ratio from ζ ≈ ${SLOSH_ZETA.bare} (bare walls) to ${SLOSH_ZETA.baffled}, for a little mass. ` +
      `The last ${fmt(RESIDUAL_FRACTION * 100, 1)}% of each tank is never burned: the unusable residual the outlet needs over it. ` +
      'On Falcon 1’s second flight (2007), oxygen slosh in the upper stage grew until its engine shut down early; baffles flew on the next one.',
  }
}
