/**
 * KEPLER cards of the Act XII hops (43–44): the departure in (or off)
 * the window, the tug's re-aim and trim, the way out of the start planet's
 * sphere of influence and the pass at the target. Every number is read from
 * the sim at the event or from the planner's numbers (voyage.ts, otherSuns.ts).
 * Events these cards do not cover fall through to voyageCards.ts.
 */
import { BODIES, bodyState } from '@/sim/bodies'
import { G0 } from '@/sim/constants'
import { departureDv, turnAngle } from '@/sim/conics'
import type { SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { cross3, len3 } from '@/sim/vec3'
import type { KeplerCard } from './kepler'
import { hopNumbers } from './otherSuns'
import { DAY_S, porkchop, type VoyageNumbers, type VoyageSpec } from './voyage'

const km0 = (m: number) => Math.round(m / 1000).toLocaleString('en-US')
const kms = (ms: number, d = 2) => (ms / 1000).toFixed(d)
const c3t = (c3: number) => (c3 / 1e6).toFixed(2)
const days = (s: number) => (s / DAY_S).toFixed(2)
const muKm = (mu: number) => (mu / 1e9 >= 1e6 ? (mu / 1e9).toExponential(4) : Math.round(mu / 1e9).toLocaleString('en-US'))

function burnDv(sim: Simulation, ev: SimEvent): number {
  const spec = ev.stage ? sim.stageSpec(ev.stage) : null
  return spec && ev.m0 && ev.mf ? spec.engine.ispVac * G0 * Math.log(ev.m0 / ev.mf) : NaN
}

/** The card of one hop rail event (null: the generic voyage card stands). */
export function hopCard(type: SimEventType, sim: Simulation, ev: SimEvent, ctx: { spec: VoyageSpec; numbers: VoyageNumbers }, n: number): KeplerCard | null {
  const v = ctx.spec
  const num = ctx.numbers
  const from = BODIES[v.from ?? 'earth'], to = BODIES[v.target]
  const h = hopNumbers(v)
  const star = BODIES[h.star]
  const s = sim.state
  const mu = sim.env.mu
  const r = len3(s.r), speed = len3(s.v)
  const c3Now = speed * speed - (2 * mu) / r
  const el = sim.elements()
  const kick = sim.stageSpec('kick')
  const left = sim.remainingDeltaV().total
  const plannedC3 = num.c3 ?? 0
  const vInfOut = Math.sqrt(Math.max(0, plannedC3))
  const X = (2 * from.mu) / (from.soi * vInfOut * vInfOut)

  if (type === 'departure-ignition' && s.body === v.from) {
    const vp = Math.sqrt(plannedC3 + (2 * mu) / r)
    const pc = porkchop(v)
    // Off the window: the cell costs over a quarter more than the porkchop's least.
    const off = departureDv(r, vInfOut, mu) > 1.25 * h.departureMin
    return {
      type,
      title: off ? 'Departure · off the window' : 'Departure · the window',
      text: `Your porkchop cell needs C3 = ${c3t(plannedC3)} km²/s² out of ${from.name}'s sphere of influence. The least on the grid is ${c3t(pc.min.c3)} km²/s², leaving on day ${pc.min.departDay}. ${from.name} and ${to.name} line up again every ${days(h.synodic)} days.`,
      equation: `v_p = √(C3 + 2μ/r) = √(${c3t(plannedC3)} + 2·${muKm(mu)}/${km0(r)}) = ${kms(vp, 3)} km/s, Δv = ${Math.round(vp - speed)} m/s`,
      more:
        `S = 1/|1/T₁ − 1/T₂| = 1/|1/${days(h.periodFrom)} − 1/${days(h.periodTo)}| = ${days(h.synodic)} days. ` +
        `A Hohmann transfer needs ${to.name} ${((h.phaseNeed * 180) / Math.PI).toFixed(0)}° ahead of ${from.name}: φ = π − n·t_H, with t_H = ${days(h.hohmannTof)} days. ` +
        `On board: ${kms(left)} km/s on the tug${kick ? ` (Isp ${kick.engine.ispVac} s: Δv = Isp·g₀·ln(m₀/m_f))` : ''}.`,
    }
  }

  if (type === 'departure-ignition' && s.body === h.star) {
    const vSoi = Math.sqrt(vInfOut * vInfOut + (2 * from.mu) / from.soi)
    return {
      type,
      title: 'Tug re-aim · Lambert',
      text: `Patched conics drop ${from.name}'s pull at its sphere of influence, so the craft crossed it faster than v∞. The tug steers onto a fresh Lambert arc from here to the aim point beside ${to.name}, arriving on the plan's date.`,
      equation: `v = √(v∞² + 2μ/r_SOI) = √(${kms(vInfOut, 3)}² + 2·${muKm(from.mu)}/${km0(from.soi)}) = ${kms(vSoi, 3)} km/s against v∞ = ${kms(vInfOut, 3)} km/s`,
      more:
        `X = 2μ/(r_SOI v∞²) = ${X.toFixed(3)}: the share of v∞² the model drops at the boundary. Earth to Mars has X ≈ 0.1. ` +
        `X = 2q^0.6/f² (q = m/M★, f = v∞/v_orbit) does not depend on the orbit's size, so a compact system only stays patched-conic with small planets: ${from.name} is Mars-sized.`,
    }
  }

  if (type === 'departure-ignition' && s.body === v.target) {
    const rpT = to.radius + (v.periapsisKm ?? 0) * 1000
    const vInf = Math.sqrt(Math.max(0, c3Now))
    const bT = rpT * Math.sqrt(1 + (2 * mu) / (rpT * vInf * vInf))
    const b = c3Now > 0 ? len3(cross3(s.r, s.v)) / vInf : NaN
    return {
      type,
      title: 'Tug trim · impact parameter',
      text: `Inside ${to.name}'s sphere of influence (${km0(to.soi)} km) the path is a hyperbola about ${to.name}. Its miss distance b sets the periapsis, now ${km0(el.peAlt)} km.`,
      equation: `b = rₚ √(1 + 2μ/(rₚ v∞²)) = ${km0(rpT)} · √(1 + 2·${muKm(mu)}/(${km0(rpT)}·${kms(vInf, 3)}²)) = ${km0(bT)} km (now ${km0(b)} km)`,
      more: 'The tug pushes across the velocity and cuts when the periapsis reaches the plan. Far out, a push δv moves b by about d·δv/v∞.',
    }
  }

  if (type === 'departure-cutoff') {
    const dv = burnDv(sim, ev)
    const dvText = Number.isFinite(dv) ? `${Math.round(dv)} m/s` : '—'
    const dry = s.stages.kick.fuel <= 0
    if (s.body === v.from && c3Now < plannedC3 * 0.98) {
      return {
        type,
        title: dry ? 'Tug dry · short of the window' : 'Cut-off · short',
        text: `${dvText} and the tug is ${dry ? 'empty' : 'off'} at C3 = ${c3t(c3Now)} km²/s². The arc of your cell needs ${c3t(plannedC3)} km²/s²: this one goes nowhere near ${to.name}.`,
        equation: `Δv_tug = Isp·g₀·ln(m₀/m_f) = ${kick ? kick.engine.ispVac : '—'} · 9.807 · ln(${(ev.m0 ?? 0).toFixed(0)} / ${(ev.mf ?? 0).toFixed(0)}) = ${dvText}`,
        more: `A cell in the window needs less: ${kms(h.departureMin)} km/s at the porkchop's least, on day ${porkchop(v).min.departDay}. A parking orbit costs nothing to wait in. A lighter payload leaves the tug more: m₀/m_f grows as the dry mass shrinks.`,
      }
    }
    if (s.body === v.from) {
      return {
        type,
        title: 'Cut-off · escape',
        text: `${dvText} put the craft on a hyperbola out of ${from.name}. ${kms(left)} km/s left on the tug for the corrections.`,
        equation: `C3 = v² − 2μ/r = ${kms(speed, 3)}² − 2·${muKm(mu)}/${km0(r)} = ${c3t(c3Now)} km²/s²`,
        more: `v∞ = √C3 = ${kms(Math.sqrt(Math.max(0, c3Now)), 3)} km/s. ${from.name} is small (g = ${(from.mu / from.radius ** 2).toFixed(2)} m/s²): little Oberth gain, so the burn is close to v∞ itself.`,
      }
    }
    if (s.body === h.star) {
      return {
        type,
        title: 'Re-aim done',
        text: `${dvText} on the tug. ${kms(left)} km/s left. The arc now ends beside ${to.name}.`,
        equation: `Δv = Isp·g₀·ln(m₀/m_f) = ${dvText}`,
        more: `Flight time on the plan: ${num.periapsisMet !== null ? days(num.periapsisMet) : '—'} days to periapsis.`,
      }
    }
    if (s.body === v.target) {
      return {
        type,
        title: 'Trim done',
        text: `Periapsis now ${km0(el.peAlt)} km over ${to.name}, after ${dvText}. ${kms(left)} km/s left on the tug.`,
        equation: `rₚ = a(1 − e) = ${km0(el.rp)} km, e = ${el.e.toFixed(3)}`,
        more: 'The excess speed v∞ is the same in and out: only the miss distance changed.',
      }
    }
  }

  if (type === 'soi-exit' && (ev.body ?? v.from) === v.from) {
    const p = bodyState(from.id, h.star, sim.epoch + s.t)
    const vp = len3(p.v)
    return {
      type,
      title: `Out of ${from.name}'s sphere of influence`,
      text: `${star.name} pulls hardest now. Speed about ${star.name} ${kms(speed)} km/s; ${from.name} itself moves at ${kms(vp)} km/s.`,
      equation: `v★ = v_${from.name.toLowerCase()} + v_rel: |v★| = ${kms(speed)} km/s at ${km0(r)} km from ${star.name}`,
      more: `${star.name} is a red dwarf of ${(star.mu / 1.32712440018e20).toFixed(2)} Sun masses. Its planets are close and fast: a year on ${from.name} is ${days(h.periodFrom)} days.`,
    }
  }

  if (type === 'periapsis' && s.body === v.target) {
    const vInf = Math.sqrt(Math.max(0, c3Now))
    const d = turnAngle(r, vInf, mu)
    return {
      type,
      title: `Periapsis · ${to.name}`,
      text: `${km0(r - to.radius)} km over ${to.name}, at ${kms(speed)} km/s: the encounter. ${to.name} has no air (the star's flares took it).`,
      equation: `δ = 2 asin(1 / (1 + rₚv∞²/μ)) = 2 asin(1 / (1 + ${km0(r)}·${kms(vInf, 3)}²/${muKm(mu)})) = ${((d * 180) / Math.PI).toFixed(1)}°`,
      more: `v∞ = ${kms(vInf, 3)} km/s. The trip took ${days(sim.met)} days; between Earth and Mars it takes months.`,
    }
  }
  void n
  return null
}
