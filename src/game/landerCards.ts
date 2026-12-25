/**
 * Act VII KEPLER cards: what each lander event means, with the flight's own
 * numbers (sim state at the event; the formulas are the sim's force model).
 */
import { BODIES } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { landerCdA, LANDERS } from '@/sim/lander'
import type { SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { len3, normalize3, dot3, reject3 } from '@/sim/vec3'
import type { KeplerCard } from './kepler'
import type { LanderFlight } from './lander'
import { maxAccel } from './landerGuidance'

const f = (x: number, d: number) => (Number.isFinite(x) ? x.toFixed(d) : '—')
const km = (m: number, d = 1) => f(m / 1000, d)

/** Gravity at the craft, m/s². */
function gHere(sim: Simulation): number {
  const r = len3(sim.state.r)
  return sim.env.mu / (r * r)
}

/** Terminal speed under the present drag area at height h: √(2mg / ρC_dA), m/s; with ρ and C_dA. */
function terminal(sim: Simulation, h: number) {
  const l = sim.state.lander!
  const air = BODIES[sim.state.body].atmosphere
  const rho = air ? air.density(Math.max(0, h)) : 0
  const cdA = landerCdA(l, 0.5, sim.state.t + 60)
  const m = sim.mass()
  const g = gHere(sim)
  return { v: rho > 0 && cdA > 0 ? Math.sqrt((2 * m * g) / (rho * cdA)) : Infinity, rho, cdA, m, g }
}

export function landerCard(type: SimEventType, sim: Simulation, ev: SimEvent, flight: LanderFlight, n: number): KeplerCard | null {
  const s = sim.state
  const l = s.lander
  if (!l) return null
  const kind = flight.spec.kind
  const up = normalize3(s.r)
  const vr = sim.relativeVelocity()
  const vz = dot3(vr, up)
  const vh = len3(reject3(vr, up))
  const h = sim.altitude
  const body = BODIES[flight.spec.body]

  if (type === 'descent-engine' && kind === 'heron') {
    const range = flight.rangeToSite()
    const a = maxAccel(sim)
    const need = (vh * vh) / (2 * range)
    return {
      type,
      title: 'PDI · braking from orbit',
      text: `The descent engine lights ${km(range, 0)} km short of the site at ${km(h)} km, moving ${f(vh, 0)} m/s over the ground. With no air, the engine must take off all of it.`,
      equation: `mean braking v²/2s = ${f(vh, 0)}² / (2 · ${km(range, 0)} km) = ${f(need, 2)} m/s²  vs  T/m = ${f(a, 2)} m/s²`,
      more:
        `Thrust ${f(sim.stageSpec('kick')!.thrustVac / 1000, 0)} kN on ${f(sim.mass(), 0)} kg. The explicit guidance flies a linear acceleration profile to the low gate: a = 6(r_T − r)/T² − (4v + 2v_T)/T − g. ` +
        `A shorter range asks for more than full thrust. A longer one stays up longer: each second costs g = ${f(gHere(sim), 2)} m/s of Δv to hold height.`,
    }
  }
  if (type === 'descent-engine') {
    const a = maxAccel(sim) - gHere(sim)
    const v = Math.abs(vz)
    return {
      type,
      title: 'Engine on · stopping height',
      text: `Clear of the backshell at ${f(h, 0)} m, falling at ${f(v, 1)} m/s. The engine has ${f(a, 2)} m/s² to spare over the weight.`,
      equation: `h_stop = v² / 2(T/m − g) = ${f(v, 1)}² / (2 · ${f(a, 2)}) = ${f((v * v) / (2 * a), 0)} m`,
      more: `T/m = ${f(maxAccel(sim), 2)} m/s², g = ${f(gHere(sim), 2)} m/s². The computer flies a constant deceleration to a hover 20 m up, then descends at under 1 m/s. Every second of burning costs g of Δv.`,
    }
  }
  if (type === 'parachute') {
    const name = LANDERS[l.kind].canopies[Math.min(n - 1, l.canopies.length - 1)]?.name ?? 'Parachute'
    const tv = terminal(sim, h)
    const t0 = terminal(sim, 0)
    const air = body.atmosphere
    return {
      type,
      title: `${name} · Mach ${f(l.mach, 2)}`,
      text: `Open at ${km(h)} km, q = ${f(l.q, 0)} Pa. Here the terminal speed is ${f(tv.v, 1)} m/s. The air gets thicker lower down, so the craft slows as it falls.`,
      equation: `v_t = √(2mg / ρC_dA) = √(2 · ${f(tv.m, 0)} · ${f(tv.g, 2)} / (${tv.rho.toPrecision(3)} · ${f(tv.cdA, 1)})) = ${f(tv.v, 1)} m/s`,
      more:
        `Air density grows as ρ = ρ₀ e^(−h/H), ρ₀ = ${air ? air.rho0 : 0} kg/m³. Speed falls as 1/√ρ. ` +
        (kind === 'lantern' ? `At this rate the last kilometres take about h / v. ${n >= 2 ? `At the ground, v_t ≈ ${f(t0.v, 1)} m/s.` : ''}` : 'Is that slow enough to land on?'),
    }
  }
  if (type === 'shield-sep') {
    return {
      type,
      title: 'Heat shield off',
      text: `The shield took a peak of ${f(l.peakHeatFlux / 1000, 0)} kW/m² and ${f(l.peakG, 1)} g. It falls away at ${km(h)} km.`,
      equation: `q̇ = k √(ρ/rₙ) v³ (Sutton–Graves), peak ${f(l.peakHeatFlux / 1000, 0)} kW/m², load ${f(l.heatLoad / 1e6, 1)} MJ/m²`,
      more: 'Most of the entry energy went into the air as heat. Under the canopy the shield is dead weight. Dropping it also frees the radar and, on Mars, the legs.',
    }
  }
  if (type === 'backshell-sep') {
    return {
      type,
      title: 'Backshell separation',
      text: `The lander drops free at ${f(h, 0)} m, ${f(-vz, 1)} m/s down. The backshell and parachute fly on.`,
      equation: `free fall for ${f(0.5, 1)} s: Δv = g t = ${f(gHere(sim), 2)} · 0.5 = ${f(gHere(sim) * 0.5, 2)} m/s`,
      more: 'The engine lights once the lander is clear, so the plume does not hit the backshell.',
    }
  }
  if (type === 'touchdown') {
    const td = l.touchdown
    const fl = flight.flown()
    const lim = fl.limits
    return {
      type,
      title: l.landed ? `Touchdown · ${body.name}` : 'Contact',
      text: td ? `${f(td.vertical, 2)} m/s down, ${f(td.horizontal, 2)} m/s sideways, tilt ${f(td.tiltDeg, 1)}°. Limits ${lim.vertical} m/s, ${lim.horizontal} m/s, ${lim.tiltDeg.toFixed(0)}°.` : 'On the ground.',
      equation:
        fl.fuelUsedKg > 0
          ? `Δv = Isp g₀ ln(m₀/m_f): ${f(fl.dvSpent, 0)} m/s on ${f(fl.fuelUsedKg, 0)} kg of propellant`
          : `v_t = √(2mg / ρ₀C_dA) at the ground, g = ${f(gHere(sim), 2)} m/s²`,
      more: kind === 'lantern' ? `Down after ${f(s.t / 60, 0)} min on a ${flight.spec.batteryMin ?? 0} min battery.` : `Isp 311 s: each m/s costs m · g₀ Isp⁻¹ kg/s of thrust time.`,
    }
  }
  if (type === 'liftoff') {
    const T = sim.stageSpec('sat')!.thrustVac
    const m = sim.mass()
    const rel = flight.relative()
    const phase = rel && s.target ? Math.atan2(s.target.r[1], s.target.r[0]) - Math.atan2(s.r[1], s.r[0]) : NaN
    const deg = ((((phase / DEG) % 360) + 540) % 360) - 180
    return {
      type,
      title: 'Liftoff · ascent stage',
      text: `The orbiter is ${f(deg, 1)}° ${deg >= 0 ? 'ahead' : 'behind'}. The ascent engine pushes ${f(T / 1000, 0)} kN and cannot throttle.`,
      equation: `T/W = T / (m g) = ${f(T, 0)} / (${f(m, 0)} · ${f(gHere(sim), 2)}) = ${f(T / (m * gHere(sim)), 2)}`,
      more: `The orbiter gains on the ground at n − ω = 360° / ${f((2 * Math.PI) / (Math.sqrt(sim.env.mu / Math.pow(len3(s.target?.r ?? s.r), 3)) - sim.env.rotationRate) / 60, 0)} min. Lift off so that the intercept arc meets it.`,
    }
  }
  if (type === 'insertion') {
    const el = sim.elements()
    const rp = el.rp
    const ra = el.ra
    const vp = Math.sqrt(sim.env.mu * (2 / rp - 2 / (rp + ra)))
    return {
      type,
      title: 'Insertion · in orbit',
      text: `Engine off: ${km(el.peAlt)} × ${km(el.apAlt)} km. The apolune sits at the orbiter's height.`,
      equation: `vₚ = √(μ(2/rₚ − 2/(rₚ+rₐ))) = ${f(vp, 0)} m/s`,
      more: `Ascent propellant left ${f(s.stages.sat.fuel, 0)} kg. Ten minutes on, a Lambert arc aims at where the orbiter will be in 40 minutes.`,
    }
  }
  void ev
  return null
}
