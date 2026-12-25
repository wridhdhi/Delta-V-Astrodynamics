/**
 * Act XIII · 13.3 Aerocapture. The stack is on a hyperbola toward Titan,
 * v∞ fixed by the cruise, its periapsis aimed by the player in the Design
 * view. The delivery decides how it stops:
 *
 * - Aeroshell (the Kite): one pass through Titan's air on the heat shield
 *   takes the hyperbolic excess away (drag along the air-relative velocity,
 *   Act VII's model: Cd by Mach, Sutton–Graves heating). Too shallow and it
 *   leaves still hyperbolic (skip-out); too deep and the heat load passes
 *   what the shield is rated for (burn-up). Out of the air the shell drops
 *   at the first apoapsis and the Kite's engine raises the periapsis out of
 *   the air: a circular orbit at the apoapsis the pass gave.
 * - Tug: no shield, so it must brake on its engine at a periapsis above
 *   the air (the target orbit's height). Its rocket equation falls short of
 *   the escape-to-capture Δv: it leaves Titan (no-capture).
 *
 * The corridor (the periapsis heights between skip-out and burn-up) comes
 * from `flyPass`, the same force model the sim flies (sim/lander.ts), so
 * the Design view and the HUD show real numbers.
 */
import { BODIES } from '@/sim/bodies'
import { DEG, G0 } from '@/sim/constants'
import { conicOf, timeFromPeriapsis } from '@/sim/conics'
import { aeroshellCd, LANDERS, suttonGraves } from '@/sim/lander'
import { elementsFromState } from '@/sim/orbit'
import { ENGINES } from '@/sim/parts'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { buildVehicle, DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { cross3, dot3, len3, normalize3, scale3, vec3, type Vec3 } from '@/sim/vec3'
import { deliveryOf } from './buildSpec'
import type { FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { conicXyz, fmtDv, fmtKm, fmtTime, knobValue, ringIn, Trail, validKnob, VgoBurn, type TourKnob } from './tourCommon'

/** 13.3 goal: captured in one pass, the shield within its rating, a circular orbit at the target height. */
export interface AeroGoal {
  type: 'aerocapture'
  /** Apoapsis the pass should leave (the science orbit's height), km. */
  targetApoKm: number
  /** The heat shield's rated peak heat flux, W/cm² (above it the shield burns through). */
  fluxWcm2: number
  /** Mission time limit, h. */
  withinH: number
}

export interface AeroSpec {
  kind: 'aerocapture'
  /** Hyperbolic excess speed on arrival, km/s. */
  vInfKmS: number
  /** Periapsis aim (the corridor), km. */
  choice: TourKnob
}

const BODY = 'titan' as const
const TITAN = BODIES[BODY]
const AIR = TITAN.atmosphere!
const SHELL = LANDERS.kite.aeroshell!
const AREA = (Math.PI * SHELL.diameter * SHELL.diameter) / 4
const SG = suttonGraves(BODY)
const UNIT = 1e5

const MJ = 1e6
const WCM2 = 1e4
/** An exit orbit counts as captured only if its apoapsis stays well inside Titan's sphere of influence. */
const CAPTURE_SOI = 0.5

export function validateAero(l: LevelMeta, s: AeroSpec, fail: (why: string) => never): void {
  const g = l.goal as AeroGoal
  if (g.type !== 'aerocapture' || ![g.targetApoKm, g.fluxWcm2, g.withinH].every((x) => typeof x === 'number' && x > 0)) fail('aerocapture goal')
  if (!l.start) fail("an aerocapture level has a start (the height it starts at, inbound, and the inclination)")
  if (!(s.vInfKmS > 0) || !(l.start!.altitudeKm * 1000 > AIR.top)) fail('aerocapture approach')
  if (!validKnob(s.choice) || s.choice.min * 1000 <= 0 || s.choice.max * 1000 >= AIR.top) fail('aerocapture choice (periapsis aim inside the air)')
}

// ---------------------------------------------------------------------------
// The approach and the pass (the planner's model: the sim's own forces)
// ---------------------------------------------------------------------------

/** The approach hyperbola with periapsis `aimKm` up, at radius `r` inbound. */
export function approachState(spec: AeroSpec, incDeg: number, aimKm: number, r: number): { r: Vec3; v: Vec3 } {
  const mu = TITAN.mu
  const vInf = spec.vInfKmS * 1000
  const rp = TITAN.radius + aimKm * 1000
  const e = 1 + (rp * vInf * vInf) / mu
  const p = rp * (1 + e)
  const nu = -Math.acos(Math.max(-1, Math.min(1, (p / r - 1) / e)))
  const i = incDeg * DEG
  // Periapsis on the −y axis (the node), the plane tilted about it: the craft comes in from the left of
  // the view, and the captured orbit's apoapsis stands above Titan, clear of the HUD cards.
  const P: Vec3 = [0, -1, 0], Q: Vec3 = [Math.cos(i), 0, Math.sin(i)]
  const rr = p / (1 + e * Math.cos(nu))
  const k = Math.sqrt(mu / p)
  const pos = scale3(add(scale3(P, Math.cos(nu)), scale3(Q, Math.sin(nu))), rr)
  const vel = scale3(add(scale3(P, -Math.sin(nu)), scale3(Q, e + Math.cos(nu))), k)
  return { r: pos, v: vel }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/** What one pass through the air does. */
export interface Pass {
  /** Came back out of the air (false: down on the surface, or still in the air at the time limit). */
  exit: boolean
  /** The orbit it leaves on: eccentricity, apoapsis and periapsis heights, km (apoapsis Infinity when e ≥ 1). */
  e: number
  apoKm: number
  periKm: number
  heatLoad: number
  peakFlux: number
  peakG: number
  minAltKm: number
  /** Speed lost in the air (inertial, entry to exit), m/s. */
  dvDrag: number
  durationS: number
}

/**
 * Fly the pass from the top of the air: two-body gravity, drag along the
 * air-relative velocity on the shell's Cd(Mach)·A, the drag held through
 * each RK4 step as the sim holds it, Sutton–Graves heat flux on the nose.
 */
export function flyPass(r0: Readonly<Vec3>, v0: Readonly<Vec3>, mass: number, dt = 0.05, maxS = 3 * 3_600): Pass {
  const mu = TITAN.mu
  const w = TITAN.rotationRate
  const R = TITAN.radius
  const r: Vec3 = [r0[0], r0[1], r0[2]]
  const v: Vec3 = [v0[0], v0[1], v0[2]]
  let heat = 0, peak = 0, peakG = 0, minAlt = Infinity
  const speed0 = len3(v)
  let t = 0
  let inside = false
  const acc = (x: Vec3, d: Vec3, out: Vec3) => {
    const rm = Math.hypot(x[0], x[1], x[2])
    const k = -mu / (rm * rm * rm)
    out[0] = k * x[0] + d[0]
    out[1] = k * x[1] + d[1]
    out[2] = k * x[2] + d[2]
  }
  const D: Vec3 = [0, 0, 0]
  const a1: Vec3 = [0, 0, 0], a2: Vec3 = [0, 0, 0], a3: Vec3 = [0, 0, 0], a4: Vec3 = [0, 0, 0]
  const x: Vec3 = [0, 0, 0]
  while (t < maxS) {
    const alt = len3(r) - R
    if (alt < minAlt) minAlt = alt
    if (alt <= 0) break
    if (alt < AIR.top) inside = true
    else if (inside && dot3(r, v) > 0) {
      const el = elementsFromState(r, v, mu, R)
      return { exit: true, e: el.e, apoKm: el.e < 1 ? el.apAlt / 1000 : Infinity, periKm: el.peAlt / 1000, heatLoad: heat, peakFlux: peak, peakG, minAltKm: minAlt / 1000, dvDrag: speed0 - len3(v), durationS: t }
    }
    // Drag and heating at the step's start, held through it (as the sim's lander mode does).
    D[0] = D[1] = D[2] = 0
    if (alt < AIR.top) {
      const vr: Vec3 = [v[0] + w * r[1], v[1] - w * r[0], v[2]]
      const s = len3(vr)
      const rho = AIR.density(alt)
      const q = 0.5 * rho * s * s
      const drag = (q * aeroshellCd(s / AIR.speedOfSound(alt)) * AREA) / mass
      D[0] = (-drag * vr[0]) / s
      D[1] = (-drag * vr[1]) / s
      D[2] = (-drag * vr[2]) / s
      const flux = SG * Math.sqrt(rho / SHELL.noseRadius) * s * s * s
      heat += flux * dt
      if (flux > peak) peak = flux
      if (drag / G0 > peakG) peakG = drag / G0
    }
    // RK4 on position and velocity.
    acc(r, D, a1)
    for (let j = 0; j < 3; j++) x[j] = r[j]! + 0.5 * dt * v[j]!
    acc(x, D, a2)
    for (let j = 0; j < 3; j++) x[j] = r[j]! + 0.5 * dt * (v[j]! + 0.5 * dt * a1[j]!)
    acc(x, D, a3)
    for (let j = 0; j < 3; j++) x[j] = r[j]! + dt * (v[j]! + 0.5 * dt * a2[j]!)
    acc(x, D, a4)
    for (let j = 0; j < 3; j++) {
      r[j] = r[j]! + dt * (v[j]! + (dt / 6) * (a1[j]! + a2[j]! + a3[j]!))
      v[j] = v[j]! + (dt / 6) * (a1[j]! + 2 * a2[j]! + 2 * a3[j]! + a4[j]!)
    }
    t += dt
    // So deep it can no longer climb out (its apoapsis inside the air): an entry, not a pass.
    if (alt < AIR.top && dot3(r, v) > 0 && elementsFromState(r, v, mu, R).ra < R + AIR.top) break
  }
  return { exit: false, e: 0, apoKm: 0, periKm: 0, heatLoad: heat, peakFlux: peak, peakG, minAltKm: Math.max(0, minAlt) / 1000, dvDrag: speed0 - len3(v), durationS: t }
}

/** The pass for a periapsis aim, from the top of the air. */
export function passFor(spec: AeroSpec, incDeg: number, aimKm: number, mass: number, dt = 0.05): Pass {
  const st = approachState(spec, incDeg, aimKm, TITAN.radius + AIR.top)
  return flyPass(st.r, st.v, mass, dt)
}

/** The captured outcome of a pass: out of the air on a closed orbit inside Titan's reach. */
export function captured(p: Pass): boolean {
  return p.exit && p.e < 1 && (TITAN.radius + p.apoKm * 1000) < CAPTURE_SOI * TITAN.soi!
}

export interface Corridor {
  /** Periapsis aims, km: below `burnKm` the peak heat flux passes the rating; above `skipKm` the pass leaves uncaptured. */
  burnKm: number
  skipKm: number
  /** The aim that leaves the target apoapsis, km. */
  targetKm: number
}

const corridors = new Map<string, Corridor>()

export function inCorridor(c: Corridor, aimKm: number): boolean {
  return aimKm > c.burnKm && aimKm < c.skipKm
}

function corridorText(c: Corridor): string {
  return c.burnKm < c.skipKm
    ? `periapsis ${c.burnKm.toFixed(2)}–${c.skipKm.toFixed(2)} km (burn-up · skip-out)`
    : `none: the flux passes the rating below ${c.burnKm.toFixed(1)} km, and above ${c.skipKm.toFixed(1)} km the pass is not captured`
}

/** The corridor for this mass (bisection on the pass, 1 m apart), cached. */
export function corridorFor(spec: AeroSpec, incDeg: number, goal: AeroGoal, mass: number): Corridor {
  const key = `${spec.vInfKmS}|${incDeg}|${goal.targetApoKm}|${goal.fluxWcm2}|${mass.toFixed(3)}`
  const hit = corridors.get(key)
  if (hit) return hit
  const lo0 = 100, hi0 = 300
  const bisect = (deep: (p: Pass) => boolean) => {
    let lo = lo0, hi = hi0
    for (let i = 0; i < 30 && hi - lo > 0.001; i++) {
      const mid = (lo + hi) / 2
      if (deep(passFor(spec, incDeg, mid, mass, 0.1))) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  const rating = goal.fluxWcm2 * WCM2
  const c: Corridor = {
    burnKm: bisect((p) => p.peakFlux > rating),
    skipKm: bisect((p) => !p.exit || captured(p)),
    targetKm: bisect((p) => !p.exit || p.apoKm < goal.targetApoKm),
  }
  corridors.set(key, c)
  return c
}

// ---------------------------------------------------------------------------
// Level hooks
// ---------------------------------------------------------------------------

function incOf(l: LevelMeta): number {
  return l.start!.inclinationDeg
}

function goalOf(l: LevelMeta): AeroGoal {
  return l.goal as AeroGoal
}

/** The aim the flight flies: the player's for the shell; the target orbit's height for the tug (above the air). */
function aimFor(l: LevelMeta, spec: AeroSpec, plan: FlightPlanChoice, tug: boolean): number {
  return tug ? goalOf(l).targetApoKm : knobValue(spec.choice, plan.tour)
}

export function aeroSetup(level: LevelMeta, spec: AeroSpec, plan: FlightPlanChoice, config?: VehicleConfig): FieldSetup {
  const tug = !!config && deliveryOf(config) === 'tug'
  const aim = aimFor(level, spec, plan, tug)
  const st = approachState(spec, incOf(level), aim, TITAN.radius + level.start!.altitudeKm * 1000)
  return { sim: { body: BODY, padLatitudeDeg: 0 }, r: st.r, v: st.v, keep: 'kick', create: (sim) => new AeroFlight(level, spec, sim, aim) }
}

/** The stack's mass on approach (shell and all), kg: what the pass slows. */
export function stackMass(config: VehicleConfig): number {
  const v = buildVehicle(config)
  const st = (x: { dryMass: number; fuelMass: number } | null) => (x ? x.dryMass + x.fuelMass : 0)
  const shell = config.lander && LANDERS[config.lander.kind].aeroshell ? SHELL.shieldMass + SHELL.backshellMass : 0
  return v.payloadMass + st(v.kick) + st(v.sat) + shell
}

/** Circular orbit at the target height: the burn at the first apoapsis (shell), or the whole capture (tug), m/s. */
function captureNumbers(l: LevelMeta, spec: AeroSpec) {
  const mu = TITAN.mu
  const g = goalOf(l)
  const ra = TITAN.radius + g.targetApoKm * 1000
  const vInf = spec.vInfKmS * 1000
  const vp = Math.sqrt(vInf * vInf + (2 * mu) / ra)
  const vc = Math.sqrt(mu / ra)
  const vEsc = Math.sqrt((2 * mu) / ra)
  return { ra, vp, vc, vEsc, propulsive: vp - vc, toCapture: vp - vEsc }
}

export function aeroNeed(level: LevelMeta, spec: AeroSpec): Need {
  const c = captureNumbers(level, spec)
  // The shell: the periapsis raise at the first apoapsis (from a pass that leaves the periapsis in the air).
  const rp = TITAN.radius + 0.5 * AIR.top
  const a = (rp + c.ra) / 2
  const raise = c.vc - Math.sqrt(TITAN.mu * (2 / c.ra - 1 / a))
  const loss = level.lossAllowanceKmS * 1000
  return { kind: 'lander', ideal: raise, losses: loss, spin: 0, total: raise + loss, burns: [raise] }
}

export function aeroPreview(level: LevelMeta, spec: AeroSpec, plan: FlightPlanChoice, flown?: VehicleConfig): FieldPreview {
  const g = goalOf(level)
  const inc = incOf(level)
  const tug = !!flown && deliveryOf(flown) === 'tug'
  const c = captureNumbers(level, spec)
  const k = 1 / TITAN.radius
  const plot = (aimKm: number): FieldPreview['plot'] => {
    const st = approachState(spec, inc, aimKm, TITAN.radius + level.start!.altitudeKm * 1000)
    const path = conicXyz(st.r, st.v, -2 * timeFromPeriapsis(conicOf(st.r, st.v, TITAN.mu).nu, conicOf(st.r, st.v, TITAN.mu).a, conicOf(st.r, st.v, TITAN.mu).e, TITAN.mu), TITAN.mu, TITAN.radius, 120)
    const xy = new Float32Array((path.length / 3) * 2)
    for (let i = 0; i < path.length / 3; i++) {
      xy[2 * i] = path[3 * i]!
      xy[2 * i + 1] = path[3 * i + 1]!
    }
    return {
      extent: 3.2,
      cx: 0,
      bodies: [{ name: 'Titan', x: 0, y: 0, r: 1, color: '#D9A55B' }],
      points: [],
      path: xy,
      zvc: null,
      rings: [
        { r: (TITAN.radius + AIR.top) * k, color: '#F59E0B', dash: true },
        { r: c.ra * k, color: '#38BDF8', dash: false },
      ],
    }
  }
  if (tug) {
    const v = flown ? buildVehicle(flown) : null
    const m0 = flown ? stackMass(flown) : 0
    const fuel = v?.kick?.fuelMass ?? 0
    const has = ENGINES.biprop.ispVac * G0 * Math.log(m0 / Math.max(1, m0 - fuel))
    return {
      title: 'Tug: brake on the engine, no shield',
      rows: [
        { label: 'Arrival', value: `v∞ ${spec.vInfKmS.toFixed(1)} km/s · periapsis ${g.targetApoKm.toLocaleString('en-US')} km (above the air)`, ok: null },
        { label: 'Periapsis speed', value: fmtDv(c.vp), ok: null },
        { label: 'Δv to be captured at all', value: fmtDv(c.toCapture), ok: null },
        { label: 'Δv to the circular orbit', value: fmtDv(c.propulsive), ok: null },
        { label: 'Tug Δv (rocket equation)', value: fmtDv(has), ok: has >= c.toCapture },
      ],
      ok: has >= c.propulsive,
      needMs: c.propulsive,
      note: 'Without a heat shield the tug cannot use the air: it must take the whole hyperbolic excess off on its engine, and the rocket equation does not reach.',
      plot: plot(g.targetApoKm),
    }
  }
  const mass = stackMass(flown ?? { ...DEFAULT_VEHICLE, payloadId: 'smallsat', lander: { kind: 'kite', descentFill: 1, ascentFill: 1 } })
  const aim = knobValue(spec.choice, plan.tour)
  const cor = corridorFor(spec, inc, g, mass)
  const p = passFor(spec, inc, aim, mass, 0.02)
  const ok = captured(p) && p.peakFlux <= g.fluxWcm2 * WCM2
  const beta = mass / (aeroshellCd(10) * AREA)
  const outcome = p.peakFlux > g.fluxWcm2 * WCM2 || !p.exit ? `burns up (${(p.peakFlux / WCM2).toFixed(1)} W/cm²)` : !captured(p) ? (p.e >= 1 ? `skips out (e ${p.e.toFixed(3)})` : `skips out (apoapsis ${fmtKm(p.apoKm * 1000)})`) : `apoapsis ${Math.round(p.apoKm).toLocaleString('en-US')} km`
  return {
    title: 'Aerocapture: one pass on the heat shield',
    rows: [
      { label: 'Arrival', value: `v∞ ${spec.vInfKmS.toFixed(1)} km/s · entry ${fmtDv(Math.sqrt((spec.vInfKmS * 1000) ** 2 + (2 * TITAN.mu) / (TITAN.radius + AIR.top)))} at ${AIR.top / 1000} km`, ok: null },
      { label: 'Ballistic coefficient', value: `β = m / (C_d A) = ${Math.round(beta)} kg/m² (${Math.round(mass).toLocaleString('en-US')} kg)`, ok: null },
      { label: 'Corridor', value: corridorText(cor), ok: cor.burnKm < cor.skipKm ? null : false },
      { label: 'Your aim', value: `${aim.toFixed(2)} km → ${outcome}`, ok },
      { label: 'Peak heat flux', value: `${(p.peakFlux / WCM2).toFixed(1)} of ${g.fluxWcm2} W/cm² · load ${(p.heatLoad / MJ).toFixed(0)} MJ/m² · ${p.peakG.toFixed(1)} g`, ok: p.peakFlux <= g.fluxWcm2 * WCM2 },
    ],
    ok,
    needMs: aeroNeed(level, spec).total,
    note: `The air takes ${fmtDv(p.dvDrag)} off in ${fmtTime(p.durationS)}. Each kilometre deeper the air is ${(100 * (Math.exp(1000 / AIR_H) - 1)).toFixed(0)}% thicker, so the corridor is narrow. A heavier payload raises β: it has to dip deeper to lose the same speed, where the flux is higher.`,
    plot: plot(aim),
  }
}

/** Titan's scale height in the model, m (the exponential fit). */
const AIR_H = -1000 / Math.log(AIR.density(1000) / AIR.density(0))

// ---------------------------------------------------------------------------
// The flight
// ---------------------------------------------------------------------------

type Phase = 'approach' | 'pass' | 'coast' | 'burn' | 'brake' | 'over'

export class AeroFlight implements FieldFlight {
  readonly level = 'XIII' as const
  readonly shell: boolean
  phase: Phase = 'approach'
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  entryT: number | null = null
  exitT: number | null = null
  peakT: number | null = null
  /** The orbit the pass left: apoapsis and periapsis heights, km; eccentricity. */
  exitApoKm: number | null = null
  exitPeriKm: number | null = null
  exitE: number | null = null
  heatLoad = 0
  peakFlux = 0
  peakG = 0
  burn: VgoBurn | null = null
  burnDv = 0
  final: { apoKm: number; periKm: number } | null = null
  readonly mass0: number
  readonly corridor: Corridor | null
  private readonly trail = new Trail(20, 1_500)
  private readonly guides: FieldScene['guides']
  private readonly predicted: Pass | null

  constructor(readonly lvl: LevelMeta, readonly spec: AeroSpec, readonly sim: Simulation, readonly aimKm: number) {
    const s = sim.state
    this.shell = sim.spec.config.lander?.kind === 'kite'
    sim.setThrottle(0)
    if (this.shell) sim.startLander(s.r, s.v)
    this.mass0 = sim.mass()
    this.corridor = this.shell ? corridorFor(spec, incOf(lvl), this.goal, this.mass0) : null
    this.predicted = this.shell ? passFor(spec, incOf(lvl), aimKm, this.mass0, 0.02) : null
    const i = incOf(lvl) * DEG
    const p: Vec3 = [0, -1, 0], q: Vec3 = [Math.cos(i), 0, Math.sin(i)]
    const ra = TITAN.radius + this.goal.targetApoKm * 1000
    this.guides = [
      { name: 'Top of the air', color: '#F59E0B', points: ringIn((TITAN.radius + AIR.top) / UNIT, p, q), closed: true },
      { name: 'Target orbit', color: '#38BDF8', points: ringIn(ra / UNIT, p, q), closed: true },
    ]
  }

  get goal(): AeroGoal {
    return this.lvl.goal as AeroGoal
  }

  private get altitude(): number {
    return this.sim.altitude
  }

  beforeStep(dt: number, _input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (this.result || s.crashed) return
    if (this.phase === 'burn' && this.burn) {
      if (this.burn.step(sim, dt, (d) => sim.setLanderAim(d))) this.endBurn()
      return
    }
    if (this.phase === 'brake' && this.burn) {
      s.guided = true
      if (this.burn.step(sim, dt, (d) => sim.setTargetDirection(d))) this.endBrake()
      return
    }
    if (this.phase === 'approach' && !this.shell) {
      // The tug: light so the burn is centred on periapsis.
      const c = conicOf(s.r, s.v, sim.env.mu)
      const toPe = -timeFromPeriapsis(c.nu, c.a, c.e, sim.env.mu)
      const n = captureNumbers(this.lvl, this.spec)
      const half = 0.5 * VgoBurn.duration(sim, 'kick', n.propulsive)
      s.guided = true
      sim.setTargetDirection(normalize3(scale3(s.v, -1)))
      if (toPe <= half) {
        this.burn = new VgoBurn(vec3(), 'kick', 0.05, () => this.circularVelocity())
        this.phase = 'brake'
      }
    }
  }

  /** Circular velocity where the craft is now, in its orbit plane. */
  private circularVelocity(): Vec3 {
    const s = this.sim.state
    const h = normalize3(cross3(s.r, s.v))
    const along = normalize3(cross3(h, s.r))
    return scale3(along, Math.sqrt(this.sim.env.mu / len3(s.r)))
  }

  afterStep() {
    this.watch()
  }

  afterCoast() {
    this.watch()
  }

  private watch() {
    const sim = this.sim
    const s = sim.state
    this.trail.add(s.t, s.r, UNIT)
    if (this.result) return
    if (s.t > this.goal.withinH * 3_600) {
      this.result = { outcome: 'fail', reason: 'too-late' }
      return
    }
    if (!this.shell) return
    const l = s.lander
    if (l) {
      this.heatLoad = l.heatLoad
      this.peakFlux = l.peakHeatFlux
      if (l.g > this.peakG) this.peakG = l.g
    }
    const alt = this.altitude
    if (this.phase === 'approach' && alt < AIR.top) {
      this.phase = 'pass'
      this.entryT = s.t
      sim.mark('entry-interface')
      return
    }
    if (this.phase === 'pass') {
      // Burn-up: the flux past the shield's rating; or so deep it can no longer climb out (its apoapsis in the air).
      if ((l && l.heatFlux > this.goal.fluxWcm2 * WCM2) || (dot3(s.r, s.v) > 0 && sim.elements().ra < TITAN.radius + AIR.top)) {
        this.result = { outcome: 'fail', reason: 'burn-up' }
        return
      }
      if (this.peakT === null && l && l.peakHeatFlux > 1e4 && l.heatFlux < 0.97 * l.peakHeatFlux) {
        this.peakT = s.t
        sim.mark('peak-heating', { heatFlux: l.peakHeatFlux })
      }
      if (alt >= AIR.top && dot3(s.r, s.v) > 0) this.onExit()
      return
    }
    if (this.phase === 'coast') {
      const el = sim.elements()
      // At apoapsis (radial speed through zero): drop the shell, light the Kite's engine.
      if (dot3(s.r, s.v) <= 0 || el.timeToAp < 0.5 * VgoBurn.duration(sim, 'kick', this.raiseDv()) ) this.startRaise()
    }
  }

  /** Δv to circularize where it is now (the first apoapsis), m/s. */
  private raiseDv(): number {
    return len3(this.circularVelocityMinus())
  }

  private circularVelocityMinus(): Vec3 {
    const c = this.circularVelocity()
    const v = this.sim.state.v
    return [c[0] - v[0], c[1] - v[1], c[2] - v[2]]
  }

  private onExit() {
    const sim = this.sim
    const s = sim.state
    const el = sim.elements()
    this.exitT = s.t
    this.exitE = el.e
    this.exitApoKm = el.e < 1 ? el.apAlt / 1000 : Infinity
    this.exitPeriKm = el.peAlt / 1000
    if (el.e >= 1 || el.ra > CAPTURE_SOI * TITAN.soi!) {
      this.result = { outcome: 'fail', reason: 'skip-out' }
      return
    }
    this.phase = 'coast'
  }

  private startRaise() {
    const sim = this.sim
    sim.jettisonShield()
    sim.separateBackshell()
    this.burn = new VgoBurn(vec3(), 'kick', 0.05, () => this.circularVelocity())
    this.phase = 'burn'
  }

  private endBurn() {
    const sim = this.sim
    this.burnDv = this.burn?.dv ?? 0
    const el = sim.elements()
    this.final = { apoKm: el.apAlt / 1000, periKm: el.peAlt / 1000 }
    this.phase = 'over'
    sim.mark('insertion')
    if (el.peAlt > AIR.top) this.result = { outcome: 'success', reason: null }
    else this.result = { outcome: 'fail', reason: VgoBurn.dry(sim, 'kick') ? 'fuel' : 'no-capture' }
  }

  private endBrake() {
    const sim = this.sim
    this.burnDv = this.burn?.dv ?? 0
    const el = sim.elements()
    this.phase = 'over'
    this.exitE = el.e
    this.exitApoKm = el.e < 1 ? el.apAlt / 1000 : Infinity
    const ok = el.e < 1 && el.ra < CAPTURE_SOI * TITAN.soi! && Math.abs(el.apAlt / 1000 - this.goal.targetApoKm) / this.goal.targetApoKm < 0.1
    this.final = el.e < 1 ? { apoKm: el.apAlt / 1000, periKm: el.peAlt / 1000 } : null
    this.result = ok ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'no-capture' }
  }

  nextEvent(): number {
    const s = this.sim.state
    if (this.result) return Infinity
    const c = conicOf(s.r, s.v, this.sim.env.mu)
    if (this.phase === 'approach') {
      if (!this.shell) {
        const n = captureNumbers(this.lvl, this.spec)
        return s.t - timeFromPeriapsis(c.nu, c.a, c.e, this.sim.env.mu) - 0.5 * VgoBurn.duration(this.sim, 'kick', n.propulsive)
      }
      // The top of the air, inbound.
      const r = TITAN.radius + AIR.top
      const nuTop = -Math.acos(Math.max(-1, Math.min(1, (c.p / r - 1) / c.e)))
      return s.t + timeFromPeriapsis(nuTop, c.a, c.e, this.sim.env.mu) - timeFromPeriapsis(c.nu, c.a, c.e, this.sim.env.mu)
    }
    if (this.phase === 'coast') {
      const el = this.sim.elements()
      return s.t + el.timeToAp - 0.5 * VgoBurn.duration(this.sim, 'kick', this.raiseDv())
    }
    return s.t
  }

  maxWarp(w: number): number {
    if (this.phase === 'burn' || this.phase === 'brake') return Math.min(w, 10)
    return w
  }

  checkGoal(): GoalCheck {
    return { met: this.result?.outcome === 'success' }
  }

  verdict() {
    return this.result
  }

  dvToGoal(): number {
    if (this.result) return 0
    if (!this.shell) return captureNumbers(this.lvl, this.spec).propulsive
    return this.phase === 'coast' ? this.raiseDv() : aeroNeed(this.lvl, this.spec).ideal
  }

  /** Apoapsis the pass left against the target, %. */
  apoErrorPct(): number | null {
    if (this.exitApoKm === null || !Number.isFinite(this.exitApoKm)) return null
    return (100 * Math.abs(this.exitApoKm - this.goal.targetApoKm)) / this.goal.targetApoKm
  }

  precision(): Partial<Record<FieldMetric, number>> {
    const e = this.apoErrorPct()
    return e !== null && this.result?.outcome === 'success' ? { apoErrorPct: e } : {}
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const rows: FieldRow[] = []
    const g = this.goal
    rows.push({ label: 'Delivery', value: this.shell ? 'Kite aeroshell · one pass' : 'Tug · propulsive capture', ok: this.shell })
    if (this.shell) {
      rows.push({ label: 'Periapsis aim', value: `${this.aimKm.toFixed(2)} km · ${corridorText(this.corridor!)}`, ok: inCorridor(this.corridor!, this.aimKm) })
      rows.push({ label: 'Peak heat flux', value: `${(this.peakFlux / WCM2).toFixed(1)} of ${g.fluxWcm2} W/cm² · load ${(this.heatLoad / MJ).toFixed(0)} MJ/m²`, ok: this.peakFlux <= g.fluxWcm2 * WCM2 })
      rows.push({ label: 'Peak deceleration', value: `${this.peakG.toFixed(1)} g`, ok: null })
    }
    if (this.exitApoKm !== null) rows.push({ label: this.shell ? 'Apoapsis after the pass' : 'Apoapsis after the burn', value: Number.isFinite(this.exitApoKm) ? `${Math.round(this.exitApoKm).toLocaleString('en-US')} km (target ${g.targetApoKm.toLocaleString('en-US')})` : `none: e ${this.exitE!.toFixed(3)}`, ok: this.apoErrorPct() !== null ? this.apoErrorPct()! < 10 : false })
    if (this.burn) rows.push({ label: this.shell ? 'Periapsis raise' : 'Capture burn', value: fmtDv(this.burnDv), ok: null })
    if (this.final) rows.push({ label: 'Final orbit', value: `${Math.round(this.final.periKm).toLocaleString('en-US')} × ${Math.round(this.final.apoKm).toLocaleString('en-US')} km`, ok: this.final.periKm * 1000 > AIR.top })
    rows.push({ label: 'Mission time', value: fmtTime(s.t), ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const sim = this.sim
    const s = sim.state
    const g = this.goal
    const rows: FieldRow[] = []
    const alt = this.altitude
    // Altitude and speed are in the telemetry; the card keeps to six rows.
    if (this.shell && this.corridor) {
      const c = this.corridor
      rows.push({ label: 'Corridor', value: c.burnKm < c.skipKm ? `${c.burnKm.toFixed(2)}–${c.skipKm.toFixed(2)} km · aim ${this.aimKm.toFixed(2)}` : `none for this mass · aim ${this.aimKm.toFixed(2)}`, ok: inCorridor(c, this.aimKm) })
      rows.push({ label: 'Peak heat flux', value: `${(this.peakFlux / WCM2).toFixed(1)} / ${g.fluxWcm2} W/cm² · load ${(this.heatLoad / MJ).toFixed(0)} MJ/m²`, ok: this.peakFlux <= g.fluxWcm2 * WCM2 })
      if (s.lander && (this.phase === 'pass' || this.peakFlux > 0)) rows.push({ label: 'Heat flux · g', value: `${(s.lander.heatFlux / 1e4).toFixed(0)} W/cm² · ${s.lander.g.toFixed(1)} g`, ok: null })
      if (this.exitApoKm === null && this.predicted) rows.push({ label: 'Predicted apoapsis', value: this.predicted.exit && this.predicted.e < 1 ? `${Math.round(this.predicted.apoKm).toLocaleString('en-US')} km` : this.predicted.exit ? 'none: skips out' : 'none: stays in the air', ok: null })
    }
    if (this.exitApoKm !== null) rows.push({ label: 'Apoapsis', value: Number.isFinite(this.exitApoKm) ? `${Math.round(this.exitApoKm).toLocaleString('en-US')} km (target ${g.targetApoKm.toLocaleString('en-US')})` : 'none (hyperbolic)', ok: this.apoErrorPct() !== null ? this.apoErrorPct()! < 10 : false })
    if (!this.shell || this.phase === 'burn' || this.phase === 'over') rows.push({ label: this.shell ? 'Engine propellant' : 'Tug propellant', value: `${Math.round(s.stages.kick.fuel).toLocaleString('en-US')} kg`, ok: s.stages.kick.fuel > 0 })
    const status = this.result
      ? this.result.outcome === 'success' ? 'Captured: circular orbit' : 'Goal lost'
      : this.phase === 'approach' ? (this.shell ? `Approach · the air in ${fmtTime(this.nextEvent() - s.t)}` : `Approach · capture burn in ${fmtTime(this.nextEvent() - s.t)}`)
      : this.phase === 'pass' ? 'In the air: aerocapture pass'
      : this.phase === 'coast' ? `Coasting to apoapsis · ${fmtTime(this.nextEvent() - s.t)}`
      : this.phase === 'burn' ? 'Periapsis raise burn'
      : this.phase === 'brake' ? 'Capture burn' : 'Done'
    return { level: 'XIII', kind: 'aerocapture', status, rows, progress: null, distance: { label: 'Altitude', m: alt }, fiction: false }
  }

  scene(): FieldScene {
    const s = this.sim.state
    const k = 1 / UNIT
    const R = TITAN.radius
    const ra = R + this.goal.targetApoKm * 1000
    return {
      unitM: UNIT,
      frame: 'inertial',
      bodies: [{ name: 'Titan', p: vec3(), radius: R * k, color: '#D9A55B', look: 'body' }],
      points: [],
      craft: scale3(s.r, k),
      trail: this.trail.array(),
      zvc: null,
      guides: this.guides,
      arrow: null,
      version: 0,
      // System holds Titan and the craft where the approach starts; Orbit the captured orbit.
      stops: [2000 * k, 0.4 * R * k, 1.6 * ra * k, (R + this.lvl.start!.altitudeKm * 1000) * 1.4 * k, (R + this.lvl.start!.altitudeKm * 1000) * 4 * k],
      startStop: 3,
    }
  }

  card(type: SimEventType, _ev: SimEvent, _n: number): KeplerCard | null {
    const g = this.goal
    if (type === 'entry-interface') {
      const c = this.corridor!
      return {
        type,
        title: 'Into Titan’s air',
        text: `${fmtDv(len3(this.sim.state.v))} at ${AIR.top / 1000} km, the heat shield first. The periapsis is aimed at ${this.aimKm.toFixed(2)} km. ${c.burnKm < c.skipKm ? `Inside the corridor, ${c.burnKm.toFixed(2)}–${c.skipKm.toFixed(2)} km, the air takes enough speed to capture and the shield stays under its ${g.fluxWcm2} W/cm².` : `At this mass there is no corridor: by the time the air has taken enough speed, the flux is past the shield's ${g.fluxWcm2} W/cm².`}`,
        equation: 'ln(v_in / v_out) ≈ ∫ρ ds / (2β),  β = m / (C_d A)',
        more: 'Shallower: too little air, and the craft leaves still hyperbolic. Deeper: more air, more heat, and the shield burns through.',
      }
    }
    if (type === 'peak-heating') {
      return {
        type,
        title: 'Peak heating',
        text: `${(this.peakFlux / 1e4).toFixed(0)} W/cm² on the nose, ${this.sim.state.lander?.g.toFixed(1) ?? '0'} g. The shield is rated for ${g.fluxWcm2} W/cm²; heat load so far ${(this.heatLoad / MJ).toFixed(0)} MJ/m².`,
        equation: `q̇ = k √(ρ / r_n) v³ · k = ${SG} (N₂), r_n = ${SHELL.noseRadius} m`,
        more: 'The flux peaks just before the deepest point, while the craft is still fast; the load is the flux added up over the pass.',
      }
    }
    if (type === 'shield-sep') {
      return {
        type,
        title: 'Captured',
        text: `Out of the air on an orbit of ${Math.round(this.exitPeriKm ?? 0).toLocaleString('en-US')} × ${Math.round(this.exitApoKm ?? 0).toLocaleString('en-US')} km: the pass took the hyperbolic excess off. At apoapsis the shell drops and the Kite's engine raises the periapsis out of the air.`,
        equation: 'Δv = √(μ / r_a) − v_a',
        more: 'Without the raise the next periapsis would be in the air again, and each pass would take more speed until the orbit decays.',
      }
    }
    if (type === 'insertion') {
      const f = this.final
      return {
        type,
        title: this.shell ? 'In the science orbit' : 'Burn over',
        text: f ? `Orbit ${Math.round(f.periKm).toLocaleString('en-US')} × ${Math.round(f.apoKm).toLocaleString('en-US')} km after ${fmtDv(this.burnDv)}.` : `After ${fmtDv(this.burnDv)} the orbit is still open.`,
        equation: 'v_c = √(μ / r)',
        more: 'Aerocapture swaps kilometres per second of propellant for a heat shield and a corridor a few kilometres wide.',
      }
    }
    return null
  }
}

