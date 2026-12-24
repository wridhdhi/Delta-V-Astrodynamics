/**
 * KEPLER cards for Act V · Meeting Up. Built at the step of the event from
 * the sim and the rendezvous guidance; every number in an equation is read
 * from them, so each equation balances.
 */
import { G0, R_EARTH } from '@/sim/constants'
import { hillFrame } from '@/sim/cw'
import { positionSigma, velocitySigma } from '@/sim/kalman'
import { circularSpeed } from '@/sim/orbit'
import { DOCK, RCS } from '@/sim/rcs'
import type { SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { len3 } from '@/sim/vec3'
import type { KeplerCard } from './kepler'
import { catchUpOrbit, lambertCost, navSigmas, phasingGainDeg, type RendezvousFlight } from './rendezvous'

const f1 = (x: number) => x.toFixed(1)
const f2 = (x: number) => x.toFixed(2)
const f3 = (x: number) => x.toFixed(3)
const km = (m: number) => (m / 1000).toFixed(m >= 100_000 ? 0 : 1)
const min = (s: number) => (s / 60).toFixed(2)
const n0 = (x: number) => Math.round(x).toLocaleString('en-US')

/** Δv of a finished RCS burn from the event's masses (rocket equation at the quads' Isp), m/s. */
function burnDv(ev: SimEvent): number | null {
  return ev.m0 && ev.mf && ev.mf > 0 ? RCS.isp * G0 * Math.log(ev.m0 / ev.mf) : null
}

function rocketLine(ev: SimEvent): string {
  const dv = burnDv(ev)
  if (dv === null) return ''
  return `Δv = Isp · g₀ · ln(m₀ / m_f) = ${RCS.isp} · 9.807 · ln(${f2(ev.m0!)} / ${f2(ev.mf!)}) = ${f2(dv)} m/s`
}

export function rendezvousCard(type: SimEventType, sim: Simulation, ev: SimEvent, n: number, rv: RendezvousFlight): KeplerCard | null {
  switch (rv.mode) {
    case 'phasing':
      return phasingCard(type, sim, ev, n, rv)
    case 'lambert':
      return lambertCard(type, sim, ev, n, rv)
    case 'nav':
      return navCard(type, sim, ev, n, rv)
    case 'dock':
      return dockCard(type, sim, ev, rv)
  }
}

function arrivalCard(type: SimEventType, sim: Simulation, rv: RendezvousFlight): KeplerCard {
  const h = rv.toHold()
  const rel = rv.relative()
  const spent = sim.state.dvSpent
  const ideal = rv.bestDv
  const over = ideal > 0 ? ((spent - ideal) / ideal) * 100 : 0
  return {
    type,
    title: 'Arrival · on the hold point',
    text: `The chaser is ${f1(h.range)} m from the aim point, ${n0(Math.abs(rel.r[1]))} m ${rel.r[1] < 0 ? 'behind' : 'ahead of'} ${rv.spec.target.name}, and moves ${f3(h.speed)} m/s relative to it.`,
    equation: `Δv spent / ${rv.mode === 'lambert' ? 'porkchop minimum' : rv.mode === 'nav' ? 'cheapest transfer' : 'ideal'} = ${f2(spent)} / ${f2(ideal)} m/s = ${over >= 0 ? '+' : ''}${f1(over)} %`,
    more: 'The ideal counts each burn as instant. Real burns take time, and the guidance trims the error left at each cut-off. A point on V-bar stays put: in the target’s frame nothing pulls it away.',
  }
}

function phasingCard(type: SimEventType, sim: Simulation, ev: SimEvent, n: number, rv: RendezvousFlight): KeplerCard | null {
  const mu = sim.env.mu
  const s = sim.state
  const r = len3(s.r)
  const v = len3(s.v)
  const lead = phasingGainDeg(rv.level, r)
  const N = rv.choice.revs
  const T0 = 2 * Math.PI * Math.sqrt(r ** 3 / mu)
  const orbit = catchUpOrbit(lead, N, r, mu)
  const phase = rv.hud().phaseDeg
  if (type === 'rcs-on' && n === 1) {
    return {
      type,
      title: 'RCS · into the phasing orbit',
      text: `${rv.spec.target.name} is ${f1(phase)}° ahead on the same circle. A lower orbit has a shorter period: in ${N} revolutions the chaser gains ${f1(lead)}° and comes back to this point just behind the target, at the hold point.`,
      equation: `T₁ = T₀ · (1 − Δθ / (360° · N)) = ${min(T0)} min · (1 − ${f1(lead)}° / (360° · ${N})) = ${min(orbit.period)} min`,
      more:
        `a₁ = ∛(μ (T₁/2π)²) = ${km(orbit.a)} km. Braking here keeps this point as apoapsis and lowers the far side to ${km(orbit.perigeeAlt)} km: ` +
        `Δv = √(μ/r) − √(μ (2/r − 1/a₁)) = ${f2(circularSpeed(r, mu))} − ${f2(circularSpeed(r, mu) - orbit.dv)} = ${f2(orbit.dv)} m/s. ` +
        `The quads push ${f2(RCS.axial / sim.mass())} m/s², so the burn takes about ${Math.round(orbit.dv / (RCS.axial / sim.mass()))} s.`,
    }
  }
  const el = sim.elements()
  if (type === 'rcs-off' && n === 1) {
    const gain = (360 * (T0 - el.period)) / T0
    return {
      type,
      title: 'Cut-off · the phasing orbit',
      text: `The period is now ${min(el.period)} min against the target's ${min(T0)} min. Each revolution the chaser gains ${f2(gain)}° on it.`,
      equation: `Δθ per rev = 360° · (T₀ − T₁) / T₀ = 360° · (${n0(T0)} − ${n0(el.period)}) / ${n0(T0)} = ${f2(gain)}°`,
      more: `${rocketLine(ev)}. After ${N} revolutions: ${f1(gain * N)}°. Perigee is ${km(el.peAlt)} km: clear of the air. Rails warp runs to a minute before the next burn.`,
    }
  }
  if (type === 'rcs-on') {
    const vc = circularSpeed(r, mu)
    return {
      type,
      title: 'RCS · back to the circle',
      text: `${N} revolutions later the chaser is back at the burn point, at apoapsis, and ${rv.spec.target.name} is ${n0(len3(rv.relative().r))} m away. The same burn the other way rounds the orbit off.`,
      equation: `Δv = √(μ/r) − v = ${f2(vc)} − ${f2(v)} = ${f2(vc - v)} m/s`,
      more: 'The two burns are equal and opposite: the phasing orbit only borrowed the speed. Fewer revolutions need a deeper dip and cost more; the dip must stay above the air.',
    }
  }
  if (type === 'rcs-off') {
    return {
      type,
      title: 'Cut-off · on the circle',
      text: `Eccentricity is ${el.e.toFixed(5)}. The chaser shares the target's orbit, ${n0(len3(rv.relative().r))} m away.`,
      equation: rocketLine(ev) || `e = ${el.e.toFixed(5)}`,
      more: 'Two craft on one circle keep their spacing: same period, same speed.',
    }
  }
  if (type === 'arrival') return arrivalCard(type, sim, rv)
  return null
}

function lambertCard(type: SimEventType, sim: Simulation, ev: SimEvent, n: number, rv: RendezvousFlight): KeplerCard | null {
  const mu = sim.env.mu
  const c = rv.choice
  if (type === 'rcs-on' && n === 1) {
    const plan = lambertCost(rv.level, c.departS, c.tofS, mu)
    const sol = plan
    return {
      type,
      title: 'RCS · Lambert departure',
      text: `Leave now, meet the hold point ${min(c.tofS)} min from now. Two positions and the time between them fix exactly one orbit: Lambert's problem.`,
      equation: sol ? `Δv₁ + Δv₂ = ${f2(sol.dv1)} + ${f2(sol.dv2)} = ${f2(sol.total)} m/s  (Δν = ${f1(sol.dnuDeg)}°, t = ${n0(c.tofS)} s)` : `t = ${n0(c.tofS)} s`,
      more:
        'The solver finds the conic through r₁ and r₂ whose time of flight is t (universal variables, bisection on ψ). ' +
        'A transfer near 180° is a Hohmann; a shorter one costs more, a longer one may loop. The guidance re-solves every step of the burn.',
    }
  }
  if (type === 'rcs-off' && n === 1) {
    const el = sim.elements()
    return {
      type,
      title: 'Cut-off · on the intercept',
      text: `The chaser coasts on the transfer: ${km(el.peAlt)} × ${km(el.apAlt)} km. A trim at half way takes out what the burn left.`,
      equation: rocketLine(ev),
      more: 'With no further burn the chaser would pass through the hold point at the planned time, at the speed of the transfer there.',
    }
  }
  if (type === 'rcs-on') {
    const rel = rv.relative()
    return {
      type,
      title: 'RCS · match velocity',
      text: `At the hold point. The chaser moves ${f2(len3(rel.v))} m/s relative to ${rv.spec.target.name}. This burn takes it out.`,
      equation: `Δv₂ = |v_hold − v| = ${f2(rv.hud().vgo ?? 0)} m/s`,
      more: 'Matching velocity ends the transfer: in the target’s frame the chaser stops.',
    }
  }
  if (type === 'rcs-off') {
    return { type, title: 'Cut-off · matched', text: 'The relative velocity is nulled.', equation: rocketLine(ev), more: 'Arrival is judged on distance and speed to the hold point.' }
  }
  if (type === 'arrival') return arrivalCard(type, sim, rv)
  return null
}

function navCard(type: SimEventType, sim: Simulation, ev: SimEvent, n: number, rv: RendezvousFlight): KeplerCard | null {
  const nf = rv.nav
  const sensor = rv.spec.nav!.sensor
  if (type === 'first-fix' && nf) {
    const rho = len3(rv.relative().r)
    const sR = sensor.rangeSigma + sensor.rangeFrac * rho
    return {
      type,
      title: 'First fix · range and bearing',
      text: `The sensor sees ${rv.spec.target.name} at ${n0(rho)} m. Every ${sensor.period} s it measures range and two angles, each with noise. The filter blends each one with its prediction.`,
      equation: `σ_ρ = ${sensor.rangeSigma} m + ${f1(sensor.rangeFrac * 1000)}‰ · ρ = ${f1(sR)} m;  σ_across = ρ · σ_θ = ${n0(rho)} · ${sensor.angleSigma} = ${f1(rho * sensor.angleSigma)} m`,
      more:
        `Position knowledge now: σ = √(trace P_r) = ${f1(positionSigma(nf))} m, velocity ${f3(velocitySigma(nf))} m/s. ` +
        'K = P Hᵀ (H P Hᵀ + R)⁻¹: a noisy sensor (large R) moves the estimate a little; a poor estimate (large P) moves it a lot. The ellipse shrinks as fixes add up.',
    }
  }
  if (type === 'rcs-on' && n === 1 && nf) {
    const plan = navSigmas(rv.level, rv.choice.burnS, sim.env.mu)
    return {
      type,
      title: 'RCS · transfer on the estimate',
      text: `The burn aims at where the filter believes the target is. After ${nf.count} fixes that belief is good to ${f1(positionSigma(nf))} m (1σ).`,
      equation: `σ_burn = √(trace P_r) = ${f1(positionSigma(nf))} m  →  σ_arrive ≈ ${f1(plan.miss)} m`,
      more: 'Burning early saves Δv but aims at a blurry target; burning late aims well and pays more. The guidance cannot see the truth: only the debrief shows how far off the estimate was.',
    }
  }
  if (type === 'rcs-off' && n === 1) {
    return { type, title: 'Cut-off · coasting in', text: 'The filter keeps taking fixes on the way. The arrival burn uses the better estimate.', equation: rocketLine(ev), more: 'Velocity knowledge sets the miss: an error of σ_v grows to about σ_v · t over the coast.' }
  }
  if (type === 'rcs-on') {
    return {
      type,
      title: 'RCS · stop at the hold point',
      text: `Matching the estimated velocity of the hold point. Estimate now: σ = ${nf ? f1(positionSigma(nf)) : '—'} m.`,
      equation: `Δv₂ = |v_hold − v| = ${f2(rv.hud().vgo ?? 0)} m/s`,
      more: 'This burn also rests on the estimate: its error becomes the drift left after it.',
    }
  }
  if (type === 'rcs-off') return { type, title: 'Cut-off · holding', text: 'The chaser holds behind the target.', equation: rocketLine(ev), more: 'Arrival is judged against the truth, not the estimate.' }
  if (type === 'arrival') return arrivalCard(type, sim, rv)
  return null
}

function dockCard(type: SimEventType, sim: Simulation, ev: SimEvent, rv: RendezvousFlight): KeplerCard | null {
  const tg = rv.target
  const f = hillFrame(tg.r, tg.v)
  const nn = f.omega
  if (type === 'approach') {
    const p = rv.ports()
    const v = rv.choice.approachMs
    const L = Math.max(0, p.gap)
    return {
      type,
      title: 'Approach · along V-bar',
      text: `${n0(L)} m to the port. In the target's frame (Clohessy–Wiltshire) a craft moving along V-bar feels a push up of 2nẏ: the quads must cancel it all the way in.`,
      equation: `Δv = 2v + 2nL = 2 · ${f2(v)} + 2 · ${(nn * 1000).toFixed(4)}·10⁻³ · ${n0(L)} = ${f2(2 * v + 2 * nn * L)} m/s`,
      more:
        `n = √(μ/a³) = ${(nn * 1000).toFixed(4)}·10⁻³ rad/s at ${km(len3(tg.r) - R_EARTH)} km. ẍ = 3n²x + 2nẏ + aₓ, ÿ = −2nẋ + a_y, z̈ = −n²z + a_z. ` +
        `Contact limits: closing ${DOCK.closingMin}–${DOCK.closingMax} m/s, offset under ${DOCK.lateralMax} m, angle under ${DOCK.angleMaxDeg}°.`,
    }
  }
  if (type === 'contact') {
    const c = rv.contact
    if (!c) return null
    const ok = (b: boolean) => (b ? 'inside' : 'outside')
    return {
      type,
      title: c.captured ? 'Contact · latched' : 'Contact · no capture',
      text: `Closing ${f3(c.closing)} m/s (${ok(c.closing >= DOCK.closingMin && c.closing <= DOCK.closingMax)} ${DOCK.closingMin}–${DOCK.closingMax}), offset ${f3(c.lateral)} m (${ok(c.lateral <= DOCK.lateralMax)} ${DOCK.lateralMax}), angle ${f2(c.angleDeg)}° (${ok(c.angleDeg <= DOCK.angleMaxDeg)} ${DOCK.angleMaxDeg}).`,
      equation: `E = ½ m v² = ½ · ${n0(sim.mass())} · ${f3(c.closing)}² = ${f2(0.5 * sim.mass() * c.closing ** 2)} J`,
      more: `The latches absorb the closing energy. RCS propellant used: ${f2(rv.fuelUsed())} kg. ${rocketLine(ev)}`.trim(),
    }
  }
  return null
}
