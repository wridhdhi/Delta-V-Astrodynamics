/**
 * KEPLER cards of Act VI (voyages between bodies). As with every card, each
 * number in an equation is read from the sim at the event, or from the
 * planner's numbers for the flight (voyage.ts), never typed in.
 */
import { BODIES, type BodyId } from '@/sim/bodies'
import { G0 } from '@/sim/constants'
import { turnAngle } from '@/sim/conics'
import type { SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { cross3, len3 } from '@/sim/vec3'
import type { KeplerCard } from './kepler'
import { hopCard } from './otherSunsCards'
import { AU, heliocentricApsides, ionSpiral, type VoyageNumbers, type VoyageSpec } from './voyage'

/** What a voyage card needs besides the sim. */
export interface VoyageCardContext {
  spec: VoyageSpec
  numbers: VoyageNumbers
}

const km0 = (m: number) => Math.round(m / 1000).toLocaleString('en-US')
const kms = (ms: number, d = 3) => (ms / 1000).toFixed(d)
const deg = (rad: number) => ((rad * 180) / Math.PI).toFixed(1)
const name = (id: BodyId) => BODIES[id].name
const days = (s: number) => (s / 86_400).toFixed(s < 10 * 86_400 ? 2 : 1)
/** μ in km³/s², as the equations print it. */
const muKm = (mu: number) => (mu / 1e9 >= 1e6 ? (mu / 1e9).toExponential(4) : Math.round(mu / 1e9).toLocaleString('en-US'))

function state(sim: Simulation) {
  const s = sim.state
  const mu = sim.env.mu
  const r = len3(s.r)
  const v = len3(s.v)
  const c3 = v * v - (2 * mu) / r
  const b = c3 > 0 ? len3(cross3(s.r, s.v)) / Math.sqrt(c3) : NaN
  return { s, mu, r, v, c3, vInf: c3 > 0 ? Math.sqrt(c3) : 0, b, el: sim.elements(), body: BODIES[s.body] }
}

/** Δv by the rocket equation on a burn event's masses, m/s. */
function burnDv(sim: Simulation, ev: SimEvent): number {
  const spec = ev.stage ? sim.stageSpec(ev.stage) : null
  return spec && ev.m0 && ev.mf ? spec.engine.ispVac * G0 * Math.log(ev.m0 / ev.mf) : NaN
}

/** The card of one Act VI rail event (null: none for it). */
export function voyageCard(type: SimEventType, sim: Simulation, ev: SimEvent, ctx: VoyageCardContext, n: number): KeplerCard | null {
  const k = ctx.spec.kind
  // Act XII hops: their own cards first (otherSunsCards.ts).
  const hc = k === 'hop' ? hopCard(type, sim, ev, ctx, n) : null
  if (hc) return hc
  const x = state(sim)
  const target = ctx.spec.target
  const T = BODIES[target]
  const num = ctx.numbers

  if (type === 'departure-ignition') {
    // Which burn: the first leaves the parking orbit; then (lunar) the correction and LOI; (capture) the capture burn.
    if (k === 'capture' || (k === 'lunar' && n >= 3)) {
      const rp = x.el.rp
      const vInf = num.vInf ?? x.vInf
      const ra = k === 'capture' ? (num.ra ?? rp) : rp
      const vp = Math.sqrt(vInf * vInf + (2 * x.mu) / rp)
      const vEll = Math.sqrt(x.mu * (2 / rp - 2 / (rp + ra)))
      return {
        type,
        title: k === 'capture' ? 'Capture burn · Oberth' : 'LOI · capture',
        text: `Against the velocity at ${km0(rp - x.body.radius)} km over ${x.body.name}. The burn takes away the hyperbola's excess and closes the orbit.`,
        equation: `Δv = √(v∞² + 2μ/rₚ) − √(μ(2/rₚ − 2/(rₚ+rₐ))) = ${kms(vp)} − ${kms(vEll)} = ${kms(vp - vEll)} km/s`,
        more:
          `v∞ = ${kms(vInf, 2)} km/s, μ = ${muKm(x.mu)} km³/s², rₚ = ${km0(rp)} km, rₐ = ${km0(ra)} km. ` +
          'A burn changes the kinetic energy by v·Δv. Here, deep in the well, v is at its highest, so each m/s takes the most energy away. The same capture far out costs far more (Oberth).',
      }
    }
    if (k === 'lunar' && n === 2) {
      const rpT = T.radius + (ctx.spec.periapsisKm ?? 0) * 1000
      const bT = rpT * Math.sqrt(1 + (2 * x.mu) / (rpT * x.vInf * x.vInf))
      return {
        type,
        title: 'Correction · impact parameter',
        text: `Inside the Moon's sphere of influence the path is a hyperbola about the Moon. Its miss distance b sets the perilune. Periapsis now: ${km0(x.el.peAlt)} km.`,
        equation: `b = rₚ √(1 + 2μ/(rₚ v∞²)) = ${km0(rpT)} · √(1 + 2·${muKm(x.mu)}/(${km0(rpT)}·${kms(x.vInf, 3)}²)) = ${km0(bT)} km (now ${km0(x.b)} km)`,
        more: 'The burn pushes across the velocity, away from the Moon or toward it, and cuts when the perilune reaches the plan. A push δv at distance d along the track moves b by about d·δv/v∞: far out, a few m/s go a long way.',
      }
    }
    if (k === 'lunar') {
      const v1 = x.v + (num.burns[0]?.dv ?? 0)
      const a = 1 / (2 / x.r - (v1 * v1) / x.mu)
      return {
        type,
        title: 'TLI · trans-lunar injection',
        text: `Burn along the velocity. The far side of the orbit rises to the Moon's distance, ${km0(2 * a - x.r)} km from the Earth's centre. It is timed so the Moon is there on arrival.`,
        equation: `v = √(μ (2/r − 1/a)) = √(${muKm(x.mu)} · (2/${km0(x.r)} − 1/${km0(a)})) = ${kms(v1)} km/s, Δv = ${Math.round(v1 - x.v)} m/s`,
        more: `The Moon's sphere of influence reaches r_SOI = a (m/M)^0.4 = ${km0(BODIES.moon.soi)} km round it. The coast there takes about ${num.soiMet !== null ? days(num.soiMet) : '—'} days.`,
      }
    }
    // Mars: the departure to the porkchop's C3.
    const c3 = num.c3 ?? x.c3
    const vp = Math.sqrt(c3 + (2 * x.mu) / x.r)
    return {
      type,
      title: 'Departure · C3',
      text: `The Lambert arc of your porkchop cell needs C3 = v∞² = ${(c3 / 1e6).toFixed(2)} km²/s² out of Earth's sphere of influence. The burn sits where the hyperbola's asymptote points along that v∞.`,
      equation: `v_p = √(C3 + 2μ/r) = √(${(c3 / 1e6).toFixed(2)} + 2·${muKm(x.mu)}/${km0(x.r)}) = ${kms(vp)} km/s, Δv = ${Math.round(vp - x.v)} m/s`,
      more: `The window's least C3 on the grid is ${num.c3Min !== null ? (num.c3Min / 1e6).toFixed(2) : '—'} km²/s². Each km²/s² more costs about 1/(2v_p) km/s ≈ ${Math.round(1e6 / (2 * vp))} m/s of departure Δv.`,
    }
  }

  if (type === 'departure-cutoff') {
    const dv = burnDv(sim, ev)
    const dvText = Number.isFinite(dv) ? `${Math.round(dv)} m/s` : '—'
    if (x.el.e < 1 && sim.state.body === target) {
      return {
        type,
        title: `In orbit about ${x.body.name}`,
        text: `Captured: ${km0(x.el.peAlt)} × ${km0(x.el.apAlt)} km over ${x.body.name}. The burn gave ${dvText}.`,
        equation: `T = 2π √(a³/μ) = 2π √(${km0(x.el.a)}³ / ${muKm(x.mu)}) = ${(x.el.period / 3600).toFixed(2)} h`,
        more: `e = ${x.el.e.toFixed(4)}. An orbit about ${x.body.name} stays inside its sphere of influence (${km0(x.body.soi)} km): from here only ${x.body.name} pulls.`,
      }
    }
    if (sim.state.body === target) {
      return {
        type,
        title: 'Correction done',
        text: `Periapsis now ${km0(x.el.peAlt)} km over ${x.body.name}, after ${dvText}.`,
        equation: `rₚ = (μ/v∞²)(√(1 + (b v∞²/μ)²) − 1) = ${km0(x.el.rp)} km, with b = ${km0(x.b)} km and v∞ = ${kms(x.vInf)} km/s`,
        more: 'The excess speed v∞ is the same in and out: only the miss distance changed.',
      }
    }
    if (x.c3 > 0) {
      return {
        type,
        title: 'Cut-off · escape',
        text: `${dvText} put the probe on a hyperbola: it leaves Earth for good.`,
        equation: `C3 = v² − 2μ/r = ${kms(x.v)}² − 2·${muKm(x.mu)}/${km0(x.r)} = ${(x.c3 / 1e6).toFixed(3)} km²/s²`,
        more: `v∞ = √C3 = ${kms(x.vInf)} km/s out of Earth's sphere of influence, ${km0(BODIES.earth.soi)} km away. Its direction is the departure asymptote.`,
      }
    }
    return {
      type,
      title: 'Cut-off · the way out',
      text: `${dvText}. Apogee now ${km0(x.el.apAlt)} km. The coast out takes days; time warp is safe on rails.`,
      equation: `a = 1 / (2/r − v²/μ) = 1 / (2/${km0(x.r)} − ${kms(x.v)}²/${muKm(x.mu)}) = ${km0(x.el.a)} km`,
      more: `Half the orbit, π √(a³/μ) = ${days(x.el.period / 2)} days to apogee, if nothing else pulled. Near the Moon it does.`,
    }
  }

  if (type === 'soi-enter') {
    const B = x.body
    const parent = B.parent ? BODIES[B.parent] : null
    return {
      type,
      title: `${B.name}'s sphere of influence`,
      text: `From here ${B.name} pulls harder than ${parent?.name ?? 'anything else'} on the probe's path: the flight is a hyperbola about ${B.name}. v∞ = ${kms(x.vInf)} km/s; on this path periapsis falls at ${km0(x.el.peAlt)} km.`,
      equation: `r_SOI = a (m/M)^0.4 = ${km0(B.orbit?.a ?? 0)} · (${(B.mu / (parent?.mu ?? 1)).toExponential(3)})^0.4 = ${km0(B.soi)} km`,
      more: `Patched conics: inside, only ${B.name}; outside, only ${parent?.name ?? 'the parent'}. At the boundary r and v are re-expressed about the new body: r' = r + r_${B.name.toLowerCase()}, v' = v + v_${B.name.toLowerCase()}.`,
    }
  }

  if (type === 'soi-exit') {
    const left = ev.body ?? 'earth'
    if (k === 'flyby' && sim.state.body === 'sun') {
      const a = heliocentricApsides(x.s.r, x.s.v)
      return {
        type,
        title: 'Out past Venus · the new orbit',
        text: `Back on the Sun. Perihelion ${a.perihelionAu.toFixed(3)} AU, aphelion ${a.aphelionAu.toFixed(3)} AU. The flyby changed the orbit without a burn.`,
        equation: `r_p = a(1 − e) = ${(x.el.a / AU).toFixed(3)} AU · (1 − ${x.el.e.toFixed(4)}) = ${a.perihelionAu.toFixed(3)} AU`,
        more: `Planned before the flyby: ${num.perihelionAu !== null ? num.perihelionAu.toFixed(3) : '—'} AU. Relative to Venus the speed out equals the speed in; relative to the Sun it does not, because v∞ turned.`,
      }
    }
    return {
      type,
      title: `Out of ${name(left)}'s sphere of influence`,
      text: `The Sun pulls hardest now. Speed about the Sun ${kms(x.v, 2)} km/s at ${(x.r / AU).toFixed(4)} AU.`,
      equation: `v☉ = v_${name(left).toLowerCase()} + v∞: |v☉| = ${kms(x.v, 2)} km/s, C3 about the Sun ${(x.c3 / 1e6).toFixed(1)} km²/s²`,
      more: 'The probe flies the Lambert arc of its porkchop cell, give or take what the finite burn and the patched boundary moved. The ion engine re-aims on a fresh Lambert arc from here.',
    }
  }

  if (type === 'periapsis') {
    const rp = x.r
    if (k === 'capture') {
      return {
        type,
        title: 'Periapsis · Oberth',
        text: `${km0(rp - x.body.radius)} km over ${x.body.name}, at ${kms(x.v, 2)} km/s.`,
        equation: `v_p = √(v∞² + 2μ/rₚ) = √(${kms(x.vInf, 2)}² + 2·${muKm(x.mu)}/${km0(rp)}) = ${kms(x.v, 2)} km/s`,
        more: 'ΔE = v·Δv: the faster the probe moves when it burns, the more orbital energy each m/s changes.',
      }
    }
    const d = turnAngle(rp, x.vInf, x.mu)
    return {
      type,
      title: `Periapsis · ${x.body.name}`,
      text: `${km0(rp - x.body.radius)} km over ${x.body.name}, at ${kms(x.v, 2)} km/s. ${k === 'flyby' ? 'The pass turns v∞ by δ.' : 'The pass is the encounter.'}`,
      equation: `δ = 2 asin(1 / (1 + rₚv∞²/μ)) = 2 asin(1 / (1 + ${km0(rp)}·${kms(x.vInf)}²/${muKm(x.mu)})) = ${deg(d)}°`,
      more: `A closer pass turns v∞ further. ${x.body.name}'s air starts about ${km0(x.body.atmosphere?.top ?? 0)} km up.`,
    }
  }

  if (type === 'thrusters-on' || type === 'thrusters-off') {
    const sat = sim.stageSpec('sat')
    if (!sat) return null
    const m = sim.mass()
    const a = sat.thrustVac / m
    if (type === 'thrusters-on') {
      const plannedDv = n === 1 ? Math.max(0, num.burns.find((b) => b.label.startsWith('Ion'))?.dv ?? 0) : 0
      const sp = ionSpiral(BODIES.earth.radius + (ctx.spec.parkingKm ?? 200) * 1000, BODIES.earth.mu, sat.thrustVac, m)
      return {
        type,
        title: 'Ion engine · low thrust',
        text: `${sat.thrustVac} N on ${(m / 1000).toFixed(2)} t. The engine steers along the Δv still to gain for a Lambert arc to ${name(target)}, recomputed as it burns. Under warp the burn is integrated in steps sized to the orbit.`,
        equation: `a = F / m = ${sat.thrustVac} N / ${Math.round(m).toLocaleString('en-US')} kg = ${(a * 1000).toFixed(2)} mm/s²${plannedDv > 0 ? `; ${plannedDv.toFixed(1)} m/s takes ${(plannedDv / a / 3600).toFixed(1)} h` : ''}`,
        more:
          `Low thrust is not Hohmann. Spiralling out of a ${ctx.spec.parkingKm ?? 200} km orbit on this engine would cost about the circular speed, Δv ≈ v_c = ${kms(sp.dv, 2)} km/s, over ${(sp.time / 86_400).toFixed(0)} days: ` +
          'gravity takes back much of each push, because the push is spread over the whole orbit instead of at periapsis.',
      }
    }
    const dv = burnDv(sim, ev)
    return {
      type,
      title: 'Ion engine off',
      text: `${Number.isFinite(dv) ? dv.toFixed(1) : '—'} m/s in ${((ev.t - (sim.state.events.filter((e) => e.type === 'thrusters-on').at(-1)?.t ?? ev.t)) / 3600).toFixed(1)} h of thrust.`,
      equation: `Δv = Isp · g₀ · ln(m₀/m_f) = ${Math.round(sat.engine.ispVac)} · 9.807 · ln(${(ev.m0 ?? m).toFixed(2)} / ${(ev.mf ?? m).toFixed(2)}) = ${Number.isFinite(dv) ? dv.toFixed(2) : '—'} m/s`,
      more: `Isp ${sat.engine.ispVac} s: ${(((ev.m0 ?? m) - (ev.mf ?? m))).toFixed(2)} kg of xenon. A chemical engine would have burned about ${(((ev.m0 ?? m) * (1 - Math.exp(-(Number.isFinite(dv) ? dv : 0) / (450 * G0))))).toFixed(1)} kg for the same Δv.`,
    }
  }
  return null
}
