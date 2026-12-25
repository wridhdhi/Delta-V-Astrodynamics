/**
 * KEPLER, the flight computer: one card per breakpoint, built from the sim
 * at the step the event happened. Every number in an equation is read from
 * the sim (never typed in), so the equation always balances.
 */
import { density, ispAt, pressureRatio } from '@/sim/atmosphere'
import { DEG, G0, R_EARTH } from '@/sim/constants'
import { BOOSTER } from '@/sim/booster'
import { BOOSTBACK_G } from '@/sim/boosterGuidance'
import { CAPSULE, CHUTES, chuteCdA, heatFlux } from '@/sim/capsule'
import { dot3, len3, normalize3, reject3 } from '@/sim/vec3'
import { ENTRY_INTERFACE } from '@/sim/entry'
import { circularSpeed, visViva } from '@/sim/orbit'
import type { SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import type { RendezvousFlight } from './rendezvous'
import { rendezvousCard } from './rendezvousCards'
import { voyageCard, type VoyageCardContext } from './voyageCards'
import type { LanderFlight } from './lander'
import { landerCard } from './landerCards'
import type { FieldFlight } from './fieldFlight'
import { sloshCard } from './sloshCards'

export interface KeplerCard {
  type: SimEventType
  title: string
  text: string
  /** The equation with live numbers, one line. */
  equation: string
  /** "Explain more" text (H). */
  more: string
}

const t = (kg: number) => (kg / 1000).toFixed(kg >= 100_000 ? 0 : 1)
const kms = (ms: number) => (ms / 1000).toFixed(2)
const fix = (x: number, d: number) => x.toFixed(d)

/** The rocket equation, written out with its numbers. */
function rocketEq(isp: number, m0: number, mf: number) {
  const dv = isp * G0 * Math.log(m0 / mf)
  return {
    dv,
    text: `Δv = Isp · g₀ · ln(m₀ / m_f) = ${Math.round(isp)} · 9.807 · ln(${t(m0)} / ${t(mf)}) = ${kms(dv)} km/s`,
  }
}

/** Level context for cards that depend on the goal. */
export interface KeplerContext {
  /** The flight began in orbit and aims Ap at this altitude, m (vis-viva cards). */
  transferApoapsis?: number
  /** The goal fixes ω (Six Numbers): the first burn's cards explain where periapsis goes. */
  argPeriapsis?: boolean
  /** Ground track: the period before the burn, s, the pass time aimed at (sim s) and the site latitude, deg. */
  phasing?: { period0: number; passT: number; latitudeDeg: number }
  /** Bi-elliptic transfer radii, m: start, turn-around, goal. */
  biElliptic?: { r1: number; rb: number; r2: number }
  /** Which occurrence of the event type this is (1-based): the 2nd SECO of a three-burn plan. */
  occurrence?: number
  /** Plane change on the transfer: Δi and the goal inclination (rad), the start radius r₁ (m) and the goal apoapsis altitude (m). */
  planeChange?: { di: number; goalInc: number; r1: number; apTarget: number }
  /** GEO slot: the slot longitude (deg E), the revolutions planned, and the sub-satellite longitude now (deg E). */
  slot?: { lonGoal: number; revs: number; lonNow: number }
  /** Capsule entry: the crew's g limit and the heat shield budget, MJ/m². */
  entry?: { gMax: number; heatBudgetMJ: number }
  /** Booster landing: the pad's radius, m. */
  landing?: { padRadiusM: number }
  /** Rendezvous (Act V): the guidance flying the meeting (its plan, filter and ports). */
  rendezvous?: RendezvousFlight
  /** Act VI: a voyage between bodies (its cards live in voyageCards.ts). */
  voyage?: VoyageCardContext
  /** Act VII: the lander's flight (its cards live in landerCards.ts). */
  lander?: LanderFlight
  /** Acts IX–X: a flight in a three-body or n-body field (its cards live with the level logic). */
  field?: FieldFlight
}

/** Degrees in [0, 360), with 359.96 shown as 0.0 rather than 360.0. */
function wrapDeg(x: number): number {
  const w = ((x % 360) + 360) % 360
  return w >= 359.95 ? 0 : w
}

const km0 = (m: number) => Math.round(m / 1000).toLocaleString('en-US')

/** Vis-viva cards for a burn from orbit: the plan at ignition, the new orbit at cut-off. */
function transferCard(type: SimEventType, sim: Simulation, apTarget: number): KeplerCard | null {
  const s = sim.state
  const mu = sim.env.mu
  const r = Math.hypot(s.r[0], s.r[1], s.r[2])
  const v = Math.hypot(s.v[0], s.v[1], s.v[2])
  const muKm = mu / 1e9
  if (type === 'ignition') {
    const ra = R_EARTH + apTarget
    const a = (r + ra) / 2
    const vNeed = Math.sqrt(mu * (2 / r - 1 / a))
    return {
      type,
      title: 'Ignition · vis-viva',
      text: `Speed here fixes the size of the orbit. For Ap = ${km0(apTarget)} km the orbit through this point needs a = (r + rₐ) / 2 = ${km0(a)} km.`,
      equation: `v = √(μ (2/r − 1/a)) = √(${Math.round(muKm)} · (2/${km0(r)} − 1/${km0(a)})) = ${(vNeed / 1000).toFixed(3)} km/s, Δv = ${Math.round(vNeed - v)} m/s`,
      more:
        `You fly at ${(v / 1000).toFixed(3)} km/s now. Burn prograde until the speed reaches ${(vNeed / 1000).toFixed(3)} km/s: the far side of the orbit rises to the target, and this point becomes periapsis. ` +
        'Burning at any other angle wastes Δv on turning the velocity instead of lengthening it.',
    }
  }
  if (type === 'seco') {
    const el = sim.elements()
    if (!(el.e < 1) || !Number.isFinite(el.ra)) return null
    const a = 1 / (2 / r - (v * v) / mu)
    return {
      type,
      title: 'Cut-off · the new orbit',
      text: `The burn is over. Speed ${(v / 1000).toFixed(3)} km/s at r = ${km0(r)} km sets the new orbit: apoapsis ${km0(el.apAlt)} km, periapsis ${km0(el.peAlt)} km.`,
      equation: `a = 1 / (2/r − v²/μ) = 1 / (2/${km0(r)} − ${(v / 1000).toFixed(3)}²/${Math.round(muKm)}) = ${km0(a)} km`,
      more:
        `The apoapsis radius is 2a − r_p = ${km0(2 * a - el.rp)} km from the centre of the Earth. ` +
        `The period grew to T = 2π √(a³/μ) = ${fmtDuration(el.period)}, so the coast up to apoapsis takes half of it: π √(a³/μ) = ${fmtDuration(el.period / 2)}. Nothing changes until the next burn.`,
    }
  }
  return null
}

/** Minutes below two hours, hours below two days, else days. */
function fmtDuration(s: number): string {
  if (s < 7200) return `${(s / 60).toFixed(1)} min`
  if (s < 2 * 86400) return `${(s / 3600).toFixed(2)} h`
  return `${(s / 86400).toFixed(2)} days`
}

/** A relight from orbit (a Hohmann's second burn): round the orbit off here. */
function relightCard(sim: Simulation): KeplerCard | null {
  const el = sim.elements()
  if (!(el.e < 1)) return null
  const s = sim.state
  const r = Math.hypot(s.r[0], s.r[1], s.r[2])
  const vc = circularSpeed(r, sim.env.mu)
  const vh = el.h / r
  return {
    type: 'relight',
    title: 'Relight · round it off',
    text: `Stage 2 burns again ${km0(r - R_EARTH)} km up. Moving at ${(vh / 1000).toFixed(3)} km/s, it needs ${(vc / 1000).toFixed(3)} km/s for a circle here.`,
    equation: `Δv = √(μ/r) − v = ${(vc / 1000).toFixed(3)} − ${(vh / 1000).toFixed(3)} = ${Math.round(vc - vh)} m/s`,
    more: 'A liquid engine can stop and start: it cuts off the moment the orbit is round. A solid would have to carry exactly this Δv.',
  }
}

/**
 * Bi-elliptic transfer, burn by burn: out past the goal, lift periapsis where
 * the vehicle is slowest, then brake to a circle at the goal.
 */
function biEllipticCard(type: SimEventType, sim: Simulation, n: number, b: NonNullable<KeplerContext['biElliptic']>): KeplerCard | null {
  const s = sim.state
  const mu = sim.env.mu
  const muKm = Math.round(mu / 1e9)
  const r = Math.hypot(s.r[0], s.r[1], s.r[2])
  const v = Math.hypot(s.v[0], s.v[1], s.v[2])
  const el = sim.elements()
  const a1 = (b.r1 + b.rb) / 2
  const a2 = (b.r2 + b.rb) / 2
  const half = (a: number) => Math.PI * Math.sqrt((a * a * a) / mu)
  const hoh = (() => {
    const at = (b.r1 + b.r2) / 2
    return visViva(b.r1, at, mu) - circularSpeed(b.r1, mu) + circularSpeed(b.r2, mu) - visViva(b.r2, at, mu)
  })()
  if (type === 'ignition') {
    const vNeed = visViva(r, a1, mu)
    return {
      type,
      title: 'Burn 1 · out past the goal',
      text: `Aim apoapsis at r_b = ${km0(b.rb)} km from the centre, ${(b.rb / b.r2).toFixed(1)} times the goal radius. The vehicle overshoots on purpose.`,
      equation: `v = √(μ (2/r − 1/a)) = √(${muKm} · (2/${km0(r)} − 1/${km0(a1)})) = ${(vNeed / 1000).toFixed(3)} km/s, Δv = ${Math.round(vNeed - v)} m/s`,
      more:
        `This burn costs more than a Hohmann's first burn. It buys a trip far out, where the vehicle crawls: at r_b it will move at only ${(visViva(b.rb, a1, mu) / 1000).toFixed(3)} km/s. ` +
        'Changing an orbit is cheapest where the speed is lowest.',
    }
  }
  if (type === 'seco' && n === 1) {
    if (!(el.e < 1)) return null
    return {
      type,
      title: 'Cut-off · the long ellipse',
      text: `Apoapsis ${km0(el.apAlt)} km. The climb to it is half an orbit: ${fmtDuration(el.period / 2)}. Use 10,000× warp.`,
      equation: `t = π √(a³/μ) = π √(${km0(el.a)}³ / ${muKm}) = ${fmtDuration(el.period / 2)}`,
      more: 'A Hohmann to the goal would arrive in hours. The bi-elliptic trades days of coasting for Δv.',
    }
  }
  if (type === 'relight' && n === 1) {
    const vNeed = visViva(r, a2, mu)
    return {
      type,
      title: 'Burn 2 · lift periapsis far out',
      text: `At r_b the vehicle moves at ${(v / 1000).toFixed(3)} km/s. A small prograde push here lifts periapsis from ${km0(el.peAlt)} km to the goal.`,
      equation: `v = √(μ (2/r − 1/a₂)) = √(${muKm} · (2/${km0(r)} − 1/${km0(a2)})) = ${(vNeed / 1000).toFixed(3)} km/s, Δv = ${Math.round(vNeed - v)} m/s`,
      more: `a₂ = (r₂ + r_b) / 2 = ${km0(a2)} km. The same change of periapsis made down low would cost far more: speed, and so every change of it, scales with √(μ/r).`,
    }
  }
  if (type === 'seco' && n === 2) {
    if (!(el.e < 1)) return null
    return {
      type,
      title: 'Cut-off · falling to the goal',
      text: `Periapsis now ${km0(el.peAlt)} km, the goal. The fall back takes half of the new orbit: ${fmtDuration(half(el.a))}.`,
      equation: `t = π √(a³/μ) = π √(${km0(el.a)}³ / ${muKm}) = ${fmtDuration(half(el.a))}`,
      more: 'At periapsis the vehicle arrives faster than a circle there. The last burn is retrograde: a brake.',
    }
  }
  if (type === 'relight' && n === 2) {
    const vc = circularSpeed(r, mu)
    return {
      type,
      title: 'Burn 3 · brake into the circle',
      text: `At ${km0(r - R_EARTH)} km the vehicle moves at ${(v / 1000).toFixed(3)} km/s, more than the circular ${(vc / 1000).toFixed(3)} km/s. Burn retrograde.`,
      equation: `Δv = v − √(μ/r) = ${(v / 1000).toFixed(3)} − ${(vc / 1000).toFixed(3)} = ${Math.round(v - vc)} m/s`,
      more: `A Hohmann would have arrived here at apoapsis, too slow, and burned prograde. Total for the Hohmann: ${Math.round(hoh)} m/s.`,
    }
  }
  if (type === 'seco' && n === 3) {
    const spent = s.dvSpent
    return {
      type,
      title: 'Circular · the tally',
      text: `e = ${el.e.toFixed(4)}. Three burns spent ${Math.round(spent)} m/s; a Hohmann needs ${Math.round(hoh)} m/s from the same start.`,
      equation: `Δv₁ + Δv₂ + Δv₃ = ${Math.round(spent)} m/s vs Hohmann ${Math.round(hoh)} m/s: ${spent < hoh ? 'saved' : 'lost'} ${Math.abs(Math.round(hoh - spent))} m/s`,
      more:
        `For r₂/r₁ = ${(b.r2 / b.r1).toFixed(1)} the bi-elliptic wins once r_b is large enough. Above r₂/r₁ = 15.58 it always wins; below 11.94 never. ` +
        `The price was time: ${fmtDuration(half(a1) + half(a2))} of coasting.`,
    }
  }
  return null
}

/** Kick motor: a solid's Δv is fixed by its load (the rocket equation); vis-viva says what the burn needs. */
function kickCard(type: SimEventType, sim: Simulation, ev: SimEvent): KeplerCard | null {
  const s = sim.state
  const spec = sim.stageSpec('kick')
  const el = sim.elements()
  if (!spec || !(el.e < 1) || !Number.isFinite(el.ra)) return null
  const mu = sim.env.mu
  if (type === 'kick-ignition') {
    const m0 = sim.mass()
    const mf = m0 - s.stages.kick.fuel
    const eq = rocketEq(spec.engine.ispVac, m0, mf)
    const vc = circularSpeed(el.ra, mu)
    const va = el.h / el.ra
    return {
      type,
      title: 'Kick motor · all at once',
      text: `The solid lights half its burn before apoapsis. It carries ${Math.round(s.stages.kick.fuel).toLocaleString('en-US')} kg, and every gram goes into this one burn: no throttle, no cut-off.`,
      equation: eq.text,
      more:
        `Rounding off the orbit at apoapsis needs √(μ/rₐ) − v_a = ${(vc / 1000).toFixed(3)} − ${(va / 1000).toFixed(3)} km/s = ${Math.round(vc - va)} m/s. ` +
        `This motor gives ${Math.round(eq.dv)} m/s. Real apogee motors are off-loaded before launch to match their mission: the load is the only throttle a solid has.`,
    }
  }
  if (type === 'kick-burnout') {
    const v = Math.hypot(s.v[0], s.v[1], s.v[2])
    const perMs = (4 * el.a) / v
    return {
      type,
      title: 'Kick burnout · the final orbit',
      text: `The motor is empty. Apoapsis ${km0(el.apAlt)} km, periapsis ${km0(el.peAlt)} km${ev.m0 && ev.mf ? `, after a burn from ${t(ev.m0)} t to ${t(ev.mf)} t` : ''}.`,
      equation: `e = (rₐ − r_p) / (rₐ + r_p) = (${km0(el.ra)} − ${km0(el.rp)}) / (${km0(el.ra)} + ${km0(el.rp)}) = ${el.e.toFixed(4)}`,
      more:
        `From vis-viva, each m/s at one apsis moves the other by about 4a/v = ${km0(perMs)} km. ` +
        'Satellites trim what the kick motor leaves with their own small thrusters.',
    }
  }
  return null
}

/**
 * Plane change (Tilt at the Node): burn 1 at a node puts apoapsis on the line
 * of nodes; there the kick motor turns the plane and rounds the orbit off in
 * one burn, the third side of the velocity triangle.
 */
function planeChangeCard(type: SimEventType, sim: Simulation, ev: SimEvent, pc: NonNullable<KeplerContext['planeChange']>): KeplerCard | null {
  const el = sim.elements()
  const mu = sim.env.mu
  const s = sim.state
  const incDeg = (x: number) => `${(x / DEG).toFixed(x / DEG < 1 ? 3 : 1)}°`
  if (type === 'ignition') {
    const base = transferCard(type, sim, pc.apTarget)
    if (!base) return null
    return {
      ...base,
      title: 'Ignition · at the node',
      text: `The orbit crosses the equator here, going south: the descending node. This burn makes it periapsis, so apoapsis lands on the opposite node. That is the one point where a burn up at ${km0(pc.apTarget)} km can lay the orbit into the equator.`,
      more:
        `The parking orbit is tilted i = ${incDeg(el.inc)}: Kestrel Point is that far north, and a direct ascent cannot fly a lower inclination than the launch latitude. ` +
        'Every orbit plane passes through the centre of the Earth, so a tilted orbit meets the equator plane along one line, the line of nodes. A plane change has to happen on it.',
    }
  }
  if (type === 'seco') {
    const base = transferCard(type, sim, pc.apTarget)
    if (!base) return null
    return {
      ...base,
      title: 'Cut-off · apoapsis on the node',
      more:
        `Periapsis is at ω = ${wrapDeg(el.argp / DEG).toFixed(1)}° from the ascending node, so apoapsis sits at ${wrapDeg(el.argp / DEG + 180).toFixed(1)}°, on the node. ` +
        `Coast up there: ${fmtDuration(el.period / 2)}. The plane is still tilted ${incDeg(el.inc)}.`,
    }
  }
  if (type === 'kick-ignition') {
    if (!(el.e < 1) || !Number.isFinite(el.ra)) return null
    const spec = sim.stageSpec('kick')
    const r = Math.hypot(s.r[0], s.r[1], s.r[2])
    const v1 = visViva(r, el.a, mu)
    const v2 = circularSpeed(r, mu)
    const di = Math.abs(el.inc - pc.goalInc)
    const dv = Math.sqrt(v1 * v1 + v2 * v2 - 2 * v1 * v2 * Math.cos(di))
    const leo = 2 * circularSpeed(pc.r1, mu) * Math.sin(pc.di / 2)
    const motor = spec ? rocketEq(spec.engine.ispVac, sim.mass(), sim.mass() - s.stages.kick.fuel).dv : NaN
    return {
      type,
      title: 'Kick motor · turn and round off',
      text: `Here the vehicle crawls at ${(v1 / 1000).toFixed(3)} km/s. One burn takes that velocity to ${(v2 / 1000).toFixed(3)} km/s and turns it ${incDeg(di)} into the equator: the third side of the velocity triangle. The motor points along the velocity still to gain.`,
      equation: `Δv = √(v₁² + v₂² − 2 v₁ v₂ cos Δi) = √(${(v1 / 1000).toFixed(3)}² + ${(v2 / 1000).toFixed(3)}² − 2 · ${(v1 / 1000).toFixed(3)} · ${(v2 / 1000).toFixed(3)} · cos ${(di / DEG).toFixed(1)}°) = ${Math.round(dv)} m/s`,
      more:
        `Rounding off alone would be ${Math.round(v2 - v1)} m/s, so the turn adds ${Math.round(dv - (v2 - v1))} m/s. ` +
        `Turning the same ${(pc.di / DEG).toFixed(1)}° in the parking orbit costs 2v·sin(Δi/2) = ${Math.round(leo)} m/s, more than the whole transfer. ` +
        (Number.isFinite(motor) ? `The motor's load gives ${Math.round(motor)} m/s. It burns centred on the node: as the plane turns, the climb out of the old plane starts as far south of the equator as it ends north.` : ''),
    }
  }
  if (type === 'kick-burnout') {
    const base = kickCard(type, sim, ev)
    if (!base) return null
    return {
      ...base,
      title: 'Kick burnout · on the equator',
      text: `${base.text} Inclination ${incDeg(el.inc)}.`,
      more: `${base.more} A tilt left over is fixed by a burn at a node, 2v·sin(Δi/2): at GEO each 0.1° costs ${(2 * circularSpeed(el.ra, mu) * Math.sin(0.05 * DEG)).toFixed(1)} m/s.`,
    }
  }
  return null
}

/**
 * GEO slot: the period sets the drift over the ground. Burn 1 shortens (or
 * lengthens) it; whole revolutions later, back at the burn point, burn 2
 * restores one sidereal day.
 */
function slotCard(type: SimEventType, sim: Simulation, ev: SimEvent, n: number, sl: NonNullable<KeplerContext['slot']>): KeplerCard | null {
  const el = sim.elements()
  if (!(el.e < 1) || !Number.isFinite(el.period)) return null
  const mu = sim.env.mu
  const omega = sim.env.rotationRate
  const T0 = (2 * Math.PI) / omega
  const s = sim.state
  const r = Math.hypot(s.r[0], s.r[1], s.r[2])
  const v = Math.hypot(s.v[0], s.v[1], s.v[2])
  const dLon = ((((sl.lonGoal - sl.lonNow) % 360) + 540) % 360) - 180
  const east = dLon >= 0 ? 'east' : 'west'
  const h = (x: number) => (x / 3600).toFixed(3)
  const lonTxt = (x: number) => `${Math.abs(x).toFixed(2)}° ${x >= 0 ? 'E' : 'W'}`
  const spec = sim.stageSpec('sat')
  const accel = spec ? spec.thrustVac / sim.mass() : 0
  const driftDay = ((Math.sqrt(mu / el.a ** 3) - omega) / DEG) * 86_400
  if (type === 'thrusters-on' && n === 1) {
    const T1 = T0 * (1 - dLon / (360 * sl.revs))
    const a1 = Math.cbrt(mu * (T1 / (2 * Math.PI)) ** 2)
    const dv = Math.abs(Math.sqrt(mu / r) - visViva(r, a1, mu))
    return {
      type,
      title: 'Thrusters · into the drift orbit',
      text: `Relay-1 is over ${lonTxt(sl.lonNow)}; the slot is ${Math.abs(dLon).toFixed(1)}° ${east}. Over ${sl.revs} revolution${sl.revs > 1 ? 's' : ''} it has to gain ${(Math.abs(dLon) / sl.revs).toFixed(2)}° each, so each revolution must be that much ${dLon >= 0 ? 'shorter' : 'longer'} than the Earth's turn.`,
      equation: `T₁ = T₀ · (1 − Δλ / (360° · N)) = ${h(T0)} h · (1 − ${dLon.toFixed(1)}° / (360° · ${sl.revs})) = ${h(T1)} h`,
      more:
        `A ${dLon >= 0 ? 'shorter' : 'longer'} period means a ${dLon >= 0 ? 'lower' : 'higher'} orbit: a = ∛(μ (T₁/2π)²) = ${km0(a1)} km. ` +
        `${dLon >= 0 ? 'Braking' : 'Pushing'} here moves the far side and leaves this point as ${dLon >= 0 ? 'apoapsis' : 'periapsis'}: Δv = |√(μ/r) − √(μ (2/r − 1/a₁))| = ${dv.toFixed(2)} m/s. ` +
        (accel > 0 ? `Four 22 N thrusters push ${(sim.mass() / 1000).toFixed(2)} t at ${accel.toFixed(3)} m/s², so the burn takes about ${Math.round(dv / accel / 60)} min.` : ''),
    }
  }
  if (type === 'thrusters-off' && n === 1) {
    const perRev = (360 * (T0 - el.period)) / T0
    return {
      type,
      title: 'Cut-off · the drift orbit',
      text: `The period is ${h(el.period)} h against the Earth's ${h(T0)} h. Every revolution Relay-1 comes back to this point in space while the ground has turned ${dLon >= 0 ? 'less' : 'more'} than a full circle.`,
      equation: `Δλ per revolution = 360° · (T₀ − T) / T₀ = 360° · (${Math.round(T0).toLocaleString('en-US')} − ${Math.round(el.period).toLocaleString('en-US')}) / ${Math.round(T0).toLocaleString('en-US')} = ${perRev.toFixed(3)}°`,
      more:
        `It drifts ${Math.abs(driftDay).toFixed(2)}° per day ${driftDay >= 0 ? 'east' : 'west'}. After ${sl.revs} revolution${sl.revs > 1 ? 's' : ''} it is back here, ${(perRev * sl.revs).toFixed(2)}° further on: then the same burn the other way stops it. ` +
        'Time warp on rails runs up to a minute before that burn.',
    }
  }
  if (type === 'thrusters-on') {
    const dv = Math.abs(Math.sqrt(mu / r) - v)
    return {
      type,
      title: 'Thrusters · stop the drift',
      text: `Back at the burn point, over ${lonTxt(sl.lonNow)}. A ${dLon >= 0 ? 'prograde' : 'retrograde'} burn of the same size rounds the orbit off at one sidereal day: the drift stops where it is.`,
      equation: `Δv = |√(μ/r) − v| = |${(Math.sqrt(mu / r) / 1000).toFixed(4)} − ${(v / 1000).toFixed(4)}| km/s = ${dv.toFixed(2)} m/s`,
      more: 'The two burns are equal and opposite: the drift orbit only borrowed the speed. Moving faster costs more: halve the days and each burn roughly doubles.',
    }
  }
  if (type === 'thrusters-off') {
    return {
      type,
      title: 'On station',
      text: `Relay-1 is over ${lonTxt(sl.lonNow)}, drifting ${Math.abs(driftDay).toFixed(3)}° a day${ev.m0 && ev.mf ? `. The move used ${Math.round(ev.m0 - ev.mf)} kg of hydrazine on this burn` : ''}.`,
      equation: `drift = (n − ω⊕) = (√(μ/a³) − ω⊕) = ${driftDay.toFixed(3)}°/day`,
      more:
        'Only one radius, 42,164 km, turns with the Earth. Real geostationary satellites keep making small burns like these all their lives, against the Sun, the Moon and the uneven Earth, which pull them off station. This game leaves those out.',
    }
  }
  return null
}

/** Six Numbers: a prograde burn puts periapsis where the burn is; ω is read from the new orbit. */
function elementsCard(type: SimEventType, sim: Simulation, apTarget: number): KeplerCard | null {
  const el = sim.elements()
  if (type === 'ignition') {
    const base = transferCard(type, sim, apTarget)
    if (!base) return null
    const u = el.argLat / DEG
    return {
      ...base,
      title: 'Ignition · placing periapsis',
      text: `A prograde burn makes the burn point the new periapsis. You are u = ${u.toFixed(1)}° past the ascending node, so the new orbit gets ω ≈ ${u.toFixed(0)}°. Apoapsis rises to ${km0(apTarget)} km on the far side.`,
      more:
        'Six numbers fix an orbit. a and e give its size and shape. i and Ω give its plane. ω says where periapsis sits in that plane, measured from the ascending node. ν says where you are on it now. ' +
        'Burn 1 sets a, e and ω. Burn 2 at apoapsis raises periapsis to its goal: a prograde push at Ap lifts the opposite point, so ω stays where burn 1 put it.',
    }
  }
  if (type === 'seco') {
    if (!(el.e < 1) || !Number.isFinite(el.ra)) return null
    return {
      type,
      title: 'Cut-off · the six numbers',
      text: `New orbit: a = ${km0(el.a)} km, e = ${el.e.toFixed(4)}, i = ${(el.inc / DEG).toFixed(2)}°, Ω = ${wrapDeg(el.raan / DEG).toFixed(1)}°, ω = ${wrapDeg(el.argp / DEG).toFixed(1)}°, ν = ${wrapDeg((el.argLat - el.argp) / DEG).toFixed(1)}°.`,
      equation: `e = (rₐ − r_p) / (rₐ + r_p) = (${km0(el.ra)} − ${km0(el.rp)}) / (${km0(el.ra)} + ${km0(el.rp)}) = ${el.e.toFixed(4)}`,
      more:
        `ω is the angle from the ascending node to periapsis, along the orbit. Periapsis is ${km0(el.peAlt)} km up, at u = ω. ` +
        'Coast to apoapsis (half an orbit) and burn prograde again to lift periapsis. Time warp runs on rails (Kepler’s equation) up to a minute before the burn.',
    }
  }
  return null
}

/**
 * Re-entry, event by event: the retro burn lowers perigee into the air, the
 * entry angle at 120 km decides heating against loads, then the canopies.
 */
function entryCard(type: SimEventType, sim: Simulation, ev: SimEvent, e: NonNullable<KeplerContext['entry']>): KeplerCard | null {
  const s = sim.state
  const c = s.capsule
  const mu = sim.env.mu
  const r = Math.hypot(s.r[0], s.r[1], s.r[2])
  const v = Math.hypot(s.v[0], s.v[1], s.v[2])
  const m = sim.mass()
  const rEI = R_EARTH + ENTRY_INTERFACE
  switch (type) {
    case 'retro-fire': {
      const spec = sim.spec.kick
      if (!spec) return null
      const fuel = s.stages.kick.fuel
      const dv = spec.engine.ispVac * G0 * Math.log(m / (m - fuel))
      // Impulsive estimate: brake here, and this point becomes apogee.
      const v2 = v - dv
      const a = 1 / (2 / r - (v2 * v2) / mu)
      const rp = 2 * a - r
      return {
        type,
        title: 'Retro fire · lower the far side',
        text: `The retro pack fires against the velocity, heat shield first. Slowing down here lowers the opposite side of the orbit, half a lap ahead, into the air.`,
        equation: `Δv = Isp · g₀ · ln(m₀ / m_f) = ${Math.round(spec.engine.ispVac)} · 9.807 · ln(${Math.round(m).toLocaleString('en-US')} / ${Math.round(m - fuel).toLocaleString('en-US')}) = ${Math.round(dv)} m/s`,
        more:
          `With ${Math.round(dv)} m/s off the ${(v / 1000).toFixed(3)} km/s here, vis-viva gives a = ${km0(a)} km and a perigee ${km0(rp - R_EARTH)} km up (below zero: inside the Earth, as if there were no air). ` +
          'The air takes over long before perigee. Where it bites depends on how steeply the capsule falls into it.',
      }
    }
    case 'retro-burnout': {
      const el = sim.elements()
      if (!(el.e < 1)) return null
      const vEI = Math.sqrt(mu * (2 / rEI - 1 / el.a))
      const cosG = Math.min(1, Math.abs(el.h) / (rEI * vEI))
      const gamma = -Math.acos(cosG) / DEG
      return {
        type,
        title: 'Burnout · the entry angle',
        text: `The pack is spent: perigee ${km0(el.peAlt)} km. Angular momentum h = r·v·cos γ is the same all round the orbit, so it fixes the angle γ at which the capsule will cross 120 km.`,
        equation: `cos γ = h / (r·v) = ${Math.round(Math.abs(el.h) / 1e6).toLocaleString('en-US')} / (${km0(rEI)} · ${(vEI / 1000).toFixed(3)}) → γ = ${gamma.toFixed(2)}°`,
        more:
          'The corridor is a fraction of a degree to a few degrees wide. Shallower than about −0.6° the capsule skims the thin air for so long that the heat soaks through the shield, or it skips back out. ' +
          `Steeper, it plunges into thick air at full speed and sheds it in seconds: the deceleration passes the crew limit of ${e.gMax} g. The spent pack drops a few seconds after burnout.`,
      }
    }
    case 'entry-interface': {
      const gamma = ev.gammaDeg ?? c.entryGammaDeg ?? 0
      return {
        type,
        title: 'Entry interface · 120 km',
        text: `The air begins. The capsule falls in at γ = ${gamma.toFixed(2)}°, ${(v / 1000).toFixed(2)} km/s. From here it flies itself, heat shield first, trimmed by its offset centre of mass: about 0.3 of its drag comes back as lift.`,
        equation: `ρ = ρ₀ · e^(−h/H) = 1.225 · e^(−${km0(ev.alt)}/7.2) = ${density(ev.alt).toExponential(1)} kg/m³`,
        more:
          'Every 7.2 km down the air gets e ≈ 2.7 times thicker, so drag and heating build quickly. The lift points where the capsule is rolled (the bank angle): up stretches the entry and keeps the loads low, down steepens it. ' +
          `This flight's limits: peak deceleration ${e.gMax} g, heat load ${e.heatBudgetMJ} MJ/m².`,
      }
    }
    case 'peak-heating': {
      const rho = density(ev.alt)
      const va = Math.hypot(...sim.relativeVelocity())
      const qd = heatFlux(rho, va)
      return {
        type,
        title: 'Peak heating',
        text: `The heat flux at the stagnation point has peaked, ${km0(ev.alt)} km up. Above, the air was too thin; from here the capsule is slowing faster than the air thickens.`,
        equation: `q̇ = k √(ρ/rₙ) v³ = 1.74e-4 · √(${rho.toExponential(2)} / ${CAPSULE.noseRadius}) · ${(va / 1000).toFixed(2)}³ km³/s³ = ${(qd / 1e4).toFixed(0)} W/cm²`,
        more:
          `Sutton–Graves: heating grows with the cube of speed. What chars the shield is the total, the heat load ∫q̇ dt: ${(c.heatLoad / 1e6).toFixed(0)} MJ/m² so far of a ${e.heatBudgetMJ} MJ/m² budget. ` +
          'A steeper entry peaks higher but ends sooner, and the total is smaller. A broad nose (large rₙ) heats less: blunt bodies push the shock wave off the surface.',
      }
    }
    case 'drogue':
    case 'mains': {
      const id = type
      const spec = CHUTES[id]
      const cdA = chuteCdA(id)
      // Terminal speed under this canopy (and the capsule's own drag): at the deploy altitude for the drogues, at sea level for the mains.
      const alt = id === 'drogue' ? Math.max(0, ev.alt) : 0
      const rho = density(alt)
      const cdAAll = cdA + 0.8 * CAPSULE.area
      const vt = Math.sqrt((2 * m * G0) / (rho * cdAAll))
      return {
        type,
        title: id === 'drogue' ? 'Drogues out' : 'Mains out',
        text:
          id === 'drogue'
            ? `Two drogues open at Mach ${c.mach.toFixed(2)} and ${(c.q / 1000).toFixed(1)} kPa (limits Mach ${spec.machMax}, ${spec.qMax / 1000} kPa). They steady the capsule and slow it for the mains.`
            : `Three ${spec.diameter} m mains open at ${(c.q / 1000).toFixed(2)} kPa (limit ${spec.qMax / 1000} kPa) and fill over ${spec.inflateS} s. The drogues are cut away once they have filled.`,
        equation: `v_t = √(2mg / (ρ C_dA)) = √(2 · ${Math.round(m).toLocaleString('en-US')} · 9.807 / (${rho.toFixed(3)} · ${Math.round(cdAAll)})) = ${vt.toFixed(1)} m/s`,
        more:
          id === 'drogue'
            ? 'Terminal speed: drag balances weight. The drogues are small and strong; the mains are large and would tear at this speed. Each canopy jolts the capsule as it fills: the faster it is moving, the harder the jolt.'
            : 'Thick air near the sea and the mains’ huge drag area bring terminal speed down to a few metres a second. Opened too late, they have no time to fill.',
      }
    }
    case 'splashdown': {
      const speed = ev.impactSpeed ?? 0
      return {
        type,
        title: 'Splashdown',
        text: `Down at ${speed.toFixed(1)} m/s. Peak deceleration ${c.peakG.toFixed(2)} g in the entry, ${c.canopyG.toFixed(2)} g under the canopies.`,
        equation: `Q = ∫ q̇ dt = ${(c.heatLoad / 1e6).toFixed(1)} MJ/m² of ${e.heatBudgetMJ} (${((c.heatLoad / (e.heatBudgetMJ * 1e6)) * 100).toFixed(0)}%)`,
        more: 'From 7.7 km/s to a few metres a second, all of it spent as heat in the air around the shield. The retro pack paid only the first few dozen metres a second; the atmosphere did the rest for free.',
      }
    }
    default:
      return null
  }
}

/**
 * The booster flies home: turn around, brake into the air, then one
 * landing burn that cannot hover, timed so the speed reaches zero at the ground.
 */
function boosterCard(type: SimEventType, sim: Simulation, ev: SimEvent, l: NonNullable<KeplerContext['landing']>): KeplerCard | null {
  const s = sim.state
  const b = s.booster
  const st = sim.stageSpec('s1')
  if (!st) return null
  const up = normalize3(s.r)
  const vr = sim.relativeVelocity()
  const vz = dot3(vr, up)
  const vh = len3(reject3(vr, up))
  const va = len3(vr)
  const m = sim.mass()
  const fuel = s.stages.s1.fuel
  const pad = sim.padPosition(s.t)
  const toPad = Math.acos(Math.min(1, dot3(up, normalize3(pad)))) * R_EARTH
  const g = sim.env.mu / (R_EARTH + ev.alt) ** 2
  const pr = pressureRatio(Math.max(0, ev.alt))
  const isp = ispAt(st.engine.ispSl, st.engine.ispVac, pr)
  const n = st.engineCount
  // Full thrust of k engines here, N.
  const thrustOf = (k: number) => st.mdot * (k / n) * G0 * isp
  const kg = (x: number) => Math.round(x).toLocaleString('en-US')
  switch (type) {
    case 'stage-sep': {
      const gamma = Math.atan2(vz, vh) / DEG
      return {
        type,
        title: 'Stage separation · the booster turns home',
        text: `Stage 2 flies on. Stage 1 is ${km0(ev.alt)} km up, ${km0(toPad)} km from the pad, moving away at ${kms(vh)} km/s and still climbing (γ = ${gamma.toFixed(1)}°). Its ${t(fuel)} t of kerolox is all it has for the way home.`,
        equation: `Δv left = Isp · g₀ · ln(m₀ / m_f) = ${Math.round(st.engine.ispVac)} · 9.807 · ln(${t(m)} / ${t(m - fuel)}) = ${kms(st.engine.ispVac * G0 * Math.log(m / (m - fuel)))} km/s`,
        more:
          `To come back it must cancel ${kms(vh)} km/s of downrange speed and then fly ${km0(toPad)} km back: that is the boostback. ` +
          'What is left pays for an entry burn, to slow down before the thick air, and the landing burn. Every kilogram kept for the return was taken from the ascent: that is the price of a reusable first stage.',
      }
    }
    case 'boostback': {
      const T = thrustOf(BOOSTER.engines.boostback)
      return {
        type,
        title: 'Boostback',
        text: `The booster has flipped to point back at the launch site. ${BOOSTER.engines.boostback} engines light: first they cancel the ${kms(vh)} km/s downrange, then they push it home until the predicted impact point sits on the pad.`,
        equation: `a = T / m = ${fix(T / 1e6, 2)} MN / ${t(m)} t = ${fix(T / m / G0, 1)} g`,
        more:
          `The flight computer integrates the fall to the ground, air and entry burn included, again and again, and steers the burn so the impact point slides onto the pad. ` +
          `A light booster on nine engines would pass ${BOOSTBACK_G} g, so the throttle holds it there. The burn ends when the predicted miss stops shrinking.`,
      }
    }
    case 'entry-burn': {
      const rho = density(ev.alt)
      const q = 0.5 * rho * va * va
      return {
        type,
        title: 'Entry burn',
        text: `Falling into the air at ${kms(va)} km/s, ${km0(ev.alt)} km up. ${BOOSTER.engines.entry} engines fire into the airflow and take the speed down to ${(BOOSTER.entrySpeed / 1000).toFixed(1)} km/s before the air thickens.`,
        equation: `q = ½ ρ v² = ½ · ${rho.toExponential(2)} kg/m³ · (${Math.round(va)} m/s)² = ${fix(q / 1000, 2)} kPa`,
        more:
          'Without it, the booster would meet the dense air at full speed: dynamic pressure grows with v² and heating with about v³. ' +
          'The exhaust plume also pushes the hot shock away from the engines. Every metre a second taken off here costs propellant the landing burn will not have.',
      }
    }
    case 'landing-burn': {
      const T = thrustOf(BOOSTER.engines.landing)
      const aNet = T / m - g
      const hStop = (vz * vz) / (2 * aNet)
      const floor = BOOSTER.minThrottle * T
      return {
        type,
        title: 'Landing burn',
        text: `Legs out. ${BOOSTER.engines.landing} engines light ${kg(ev.alt)} m up, falling at ${Math.round(-vz)} m/s. At their 40% floor they still push ${(floor / (m * g)).toFixed(2)}× the booster's weight: it cannot hover. The burn must reach zero speed exactly at the ground.`,
        equation: `h_stop = v² / (2(T/m − g)) = ${Math.round(-vz)}² / (2 · (${fix(T / m, 1)} − ${fix(g, 2)})) = ${kg(hStop)} m`,
        more:
          `At full thrust it would stop in ${kg(hStop)} m. The guidance throttles between that and the floor so the speed reaches zero at the pad: lit too high and it stops in the air and falls; lit too low and even full thrust cannot stop it. ` +
          `Light it late (a "hoverslam") and less propellant is spent fighting gravity: each second of burning costs ${fix(g, 1)} m/s.`,
      }
    }
    case 'touchdown': {
      const td = b.touchdown
      if (!td) return null
      const burn = sim.boosterBurnSoFar('landing')
      return {
        type,
        title: toPad <= l.padRadiusM ? 'Touchdown · on the pad' : 'Touchdown · off the pad',
        text: `Down at ${td.vertical.toFixed(1)} m/s, drifting ${td.horizontal.toFixed(1)} m/s, ${td.tiltDeg.toFixed(1)}° from vertical, ${toPad.toFixed(1)} m from the pad's centre (pad radius ${l.padRadiusM} m). ${kg(fuel)} kg of kerolox left in the tanks.`,
        equation: `Δv_landing = ${Math.round(burn.dv)} m/s for ${kg(burn.fuel)} kg · lit at ${kg(b.landingAlt ?? 0)} m`,
        more:
          `The legs take ${BOOSTER.touchdown.vertical} m/s down, ${BOOSTER.touchdown.horizontal} m/s sideways and ${BOOSTER.touchdown.tilt / DEG}° of tilt. ` +
          `Peak load on the way home ${b.peakG.toFixed(1)} g, peak dynamic pressure ${fix(b.peakQ / 1000, 1)} kPa. The stage that lifted the whole rocket is back, ready to fly again.`,
      }
    }
    default:
      return null
  }
}

/** Ground track: a longer period makes the vehicle late; the Earth turns on, and the track moves west. */
function phasingCard(type: SimEventType, sim: Simulation, ph: NonNullable<KeplerContext['phasing']>): KeplerCard | null {
  const el = sim.elements()
  const muKm = sim.env.mu / 1e9
  const omegaE = sim.env.rotationRate
  const T0 = ph.period0
  if (type === 'ignition') {
    const laps = (ph.passT - sim.state.t) / T0
    return {
      type,
      title: 'Ignition · phasing',
      text: `The pass over the site is ${laps.toFixed(1)} laps away. A small prograde burn makes each lap a little longer, so the vehicle reaches the pass later, and the Earth turns east under it meanwhile.`,
      equation: `T = 2π √(a³/μ) = 2π √(${km0(el.a)}³ / ${Math.round(muKm)}) = ${(T0 / 60).toFixed(2)} min`,
      more:
        'The ground track is where the orbit meets a turning Earth. Arriving Δt late moves the track west by about ω⊕ · Δt · R cos φ at the site latitude. ' +
        'The planner sizes the burn so that the shift cancels the miss you see in the Mission card.',
    }
  }
  if (type === 'seco') {
    if (!(el.e < 1) || !Number.isFinite(el.period)) return null
    const dT = el.period - T0
    const laps = (ph.passT - sim.state.t) / el.period
    const delay = dT * laps
    const shift = omegaE * delay * R_EARTH * Math.cos(ph.latitudeDeg * DEG)
    return {
      type,
      title: 'Cut-off · the track moves',
      text: `The period grew by ${dT.toFixed(1)} s. Over ${laps.toFixed(1)} laps the vehicle is ${Math.round(delay)} s late at the pass.`,
      equation: `shift ≈ ω⊕ · Δt · R cos φ = 7.292e-5 · ${Math.round(delay)} s · ${km0(R_EARTH)} km · cos ${ph.latitudeDeg}° = ${(shift / 1000).toFixed(0)} km west`,
      more:
        'This is an estimate on a flat map. The game measures the real miss on the sphere. Coast to the window at time warp: on rails, Kepler’s equation moves the vehicle exactly along the orbit.',
    }
  }
  return null
}

export function keplerCard(type: SimEventType, sim: Simulation, ev: SimEvent, ctx: KeplerContext = {}): KeplerCard | null {
  // Slosh: settling, ullage and starvation (a level puts 'ullage' or 'starve' on its rail).
  if (type === 'ullage' || type === 'starve') return sloshCard(type, sim, ev)
  if (ctx.voyage) return voyageCard(type, sim, ev, ctx.voyage, ctx.occurrence ?? 1)
  if (ctx.lander) return landerCard(type, sim, ev, ctx.lander, ctx.occurrence ?? 1)
  if (ctx.field) return ctx.field.card(type, ev, ctx.occurrence ?? 1)
  if (ctx.biElliptic && (type === 'ignition' || type === 'seco' || type === 'relight')) {
    return biEllipticCard(type, sim, ctx.occurrence ?? 1, ctx.biElliptic)
  }
  if (ctx.rendezvous) return rendezvousCard(type, sim, ev, ctx.occurrence ?? 1, ctx.rendezvous)
  if (ctx.entry) return entryCard(type, sim, ev, ctx.entry)
  if (ctx.landing && sim.boosterMode()) return boosterCard(type, sim, ev, ctx.landing)
  if (type === 'relight') return relightCard(sim)
  if (ctx.slot && (type === 'thrusters-on' || type === 'thrusters-off')) return slotCard(type, sim, ev, ctx.occurrence ?? 1, ctx.slot)
  if (ctx.planeChange && (type === 'ignition' || type === 'seco' || type === 'kick-ignition' || type === 'kick-burnout')) {
    return planeChangeCard(type, sim, ev, ctx.planeChange)
  }
  if (ctx.phasing && (type === 'ignition' || type === 'seco')) return phasingCard(type, sim, ctx.phasing)
  if (ctx.argPeriapsis && ctx.transferApoapsis !== undefined && (type === 'ignition' || type === 'seco')) {
    return elementsCard(type, sim, ctx.transferApoapsis)
  }
  if (ctx.transferApoapsis !== undefined && (type === 'ignition' || type === 'seco')) {
    return transferCard(type, sim, ctx.transferApoapsis)
  }
  if (type === 'kick-ignition' || type === 'kick-burnout') return kickCard(type, sim, ev)
  const s = sim.state
  const pr = pressureRatio(ev.alt)
  switch (type) {
    case 'liftoff': {
      const T = sim.thrust()
      const m = sim.mass()
      const twr = T / (m * G0)
      return {
        type,
        title: 'Liftoff',
        text: 'Thrust is now larger than weight. The thrust that is left over accelerates the rocket up.',
        equation: `TWR = T / (m · g₀) = ${fix(T / 1e6, 2)} MN / (${t(m)} t · 9.807) = ${fix(twr, 2)}`,
        more:
          'Each second the rocket hangs against gravity costs about 9.8 m/s of Δv (gravity loss). A higher TWR climbs out faster and wastes less. ' +
          'TWR rises during the burn: propellant mass falls while the thrust stays the same.',
      }
    }
    case 'maxq': {
      const rho = density(ev.alt)
      const v = Math.sqrt((2 * ev.q) / rho)
      return {
        type,
        title: 'Max-Q',
        text: 'Dynamic pressure has peaked. From here the air thins faster than the rocket speeds up, so aerodynamic load falls.',
        equation: `q = ½ ρ v² = ½ · ${rho.toPrecision(3)} kg/m³ · (${Math.round(v)} m/s)² = ${fix(ev.q / 1000, 1)} kPa`,
        more:
          'v is the speed relative to the air, which turns with the Earth. Near Max-Q the rocket must fly almost exactly along its velocity: ' +
          `bending load is q·α, and the structure holds 150 kPa·deg. The highest q·α so far is ${fix(s.qAlphaMax / (Math.PI / 180) / 1000, 1)} kPa·deg.`,
      }
    }
    case 'booster-sep': {
      const st = sim.stageSpec('s1')
      if (!st) return null
      const m0 = sim.mass()
      const mf = m0 - s.stages.s1.fuel
      const isp = ispAt(st.engine.ispSl, st.engine.ispVac, pr)
      return {
        type,
        title: 'Booster separation',
        text: 'The boosters are empty. Dropping them removes dead mass. Stage 1 now has a higher mass ratio.',
        equation: rocketEq(isp, m0, mf).text,
        more:
          'm₀ is the mass now and m_f the mass when Stage 1 runs dry. Δv depends on the ratio, not on the size: carrying empty casings would lower m₀ / m_f for nothing. ' +
          `Isp is ${Math.round(isp)} s at this air pressure; it rises toward ${st.engine.ispVac} s in vacuum.`,
      }
    }
    case 'meco': {
      const st = sim.stageSpec('s1')
      if (!st || !ev.m0 || !ev.mf) return null
      const left = s.stages.s1.fuel
      return {
        type,
        title: 'MECO · main engine cut-off',
        text:
          left > 1
            ? `Stage 1 shut down with ${t(left)} t of propellant left. This burn took it from ${t(ev.m0)} t down to ${t(ev.mf)} t.`
            : `Stage 1 is empty. It burned from ${t(ev.m0)} t down to ${t(ev.mf)} t.`,
        equation: rocketEq(st.engine.ispVac, ev.m0, ev.mf).text,
        more:
          'This is the ideal (vacuum) Δv of the burn. Gravity, drag and steering took part of it: the losses panel shows how much. ' +
          'The rest is now speed and height.',
      }
    }
    case 'stage-sep': {
      const st = sim.stageSpec('s2')
      // Dropping Stage 2 from under a kick motor is not the ascent's staging.
      if (!st || ev.stage === 's2') return null
      const m0 = sim.mass()
      const mf = m0 - s.stages.s2.fuel
      return {
        type,
        title: 'Stage separation',
        text: 'Stage 1 is dropped. Stage 2 starts light, so the same rocket equation gives it a large Δv.',
        equation: rocketEq(st.engine.ispVac, m0, mf).text,
        more:
          'Staging is why rockets reach orbit: one tank big enough for the whole flight would carry its empty mass to the end. ' +
          'The vacuum nozzle of Stage 2 also has a higher Isp, which multiplies everything.',
      }
    }
    case 'fairing-sep': {
      const q = ev.q
      return {
        type,
        title: 'Fairing jettison',
        text: 'The air is now too thin to harm the payload. The fairing is dead mass, so it goes.',
        equation: `q = ½ ρ v² = ½ · ${density(ev.alt).toPrecision(2)} kg/m³ · v² = ${q < 10 ? fix(q, 2) : Math.round(q)} Pa`,
        more:
          'The fairing protects the payload from heating and pressure low down. Above about 100 km the dynamic pressure is a few pascals. ' +
          'Every kilogram dropped from Stage 2 adds Δv through the mass ratio.',
      }
    }
    case 'seco': {
      const el = sim.elements()
      if (!(el.e < 1) || !Number.isFinite(el.ra)) return null
      const vc = circularSpeed(el.ra, sim.env.mu)
      const va = el.h / el.ra
      const dv = vc - va
      const low = el.peAlt < 120_000
      return {
        type,
        title: low ? 'SECO · now coast to Ap' : 'SECO · orbit',
        text: low
          ? 'Periapsis is still too low. One small prograde burn at apoapsis makes the orbit circular.'
          : 'Periapsis is above the air: this is an orbit. A burn at apoapsis can still make it rounder.',
        equation: `Δv = √(μ / r) − v_a = ${fix(vc / 1000, 3)} − ${fix(va / 1000, 3)} = ${fix(dv, 1)} m/s`,
        more:
          'At apoapsis the velocity is horizontal. √(μ/r) is the speed of a circular orbit at that height. ' +
          'Burning there raises periapsis without moving apoapsis. Coast with time warp, then burn prograde close to Ap.',
      }
    }
    case 'payload-sep': {
      const el = sim.elements()
      if (!(el.e < 1) || !Number.isFinite(el.period)) return null
      return {
        type,
        title: 'Payload separation',
        text: `${sim.spec.payloadName} flies on its own now. Its orbit is set: it has no engine.`,
        equation: `T = 2π √(a³ / μ) = 2π √(${fix(el.a / 1000, 0)} km³ / μ) = ${fix(el.period / 60, 1)} min`,
        more:
          'The period depends only on the semi-major axis a. Lower orbits are faster. Over the next laps the Earth turns under the orbit, ' +
          'so the ground track moves west each time.',
      }
    }
    default:
      return null
  }
}
