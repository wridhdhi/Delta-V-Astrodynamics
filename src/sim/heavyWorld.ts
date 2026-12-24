/**
 * Act X · 10.1 Heavy World: a 2.5 g planet as a body data object, the heavy
 * strap-on booster, and a planar point-mass ascent that flies a Kestrel stack
 * (built with vehicle.ts, read-only) to decide whether it reaches orbit.
 *
 * The planet's size follows from its gravity and composition through the
 * rocky-planet mass–radius relation of Zeng, Sasselov & Jacobsen (2016, ApJ
 * 819:127, eq. 23): R/R⊕ = (1.07 − 0.21·CMF)·(M/M⊕)^(1/3.7), CMF the core
 * (iron) mass fraction, fitted for 1–8 M⊕ and CMF 0–0.4 (we also evaluate an
 * iron-rich CMF beyond the fit, flagged). With g/g⊕ = (M/M⊕)/(R/R⊕)²:
 *   M/M⊕ = (g/g⊕ · (1.07 − 0.21 CMF)²)^(1/(1 − 2/3.7)).
 */
import { G0, R_EARTH } from './constants'
import { ENGINES, type EngineSpec } from './parts'
import { buildVehicle, deltaVBudget, stackFromSpec, type Stack, type VehicleConfig, type VehicleSpec } from './vehicle'

/** Earth mass, kg (IAU 2015 nominal GM⊕ / G), and G (CODATA 2018). */
export const M_EARTH = 5.9722e24
export const G_NEWTON = 6.6743e-11

/**
 * Celestial-body data in the shape the body abstraction needs (μ, radius,
 * rotation, atmosphere, J₂). SI units.
 */
export interface WorldBody {
  id: string
  name: string
  /** GM, m³/s². */
  mu: number
  /** Mean radius, m. */
  radius: number
  /** Sidereal rotation rate about +z, rad/s. */
  rotationRate: number
  /** Surface gravity μ/R², m/s². */
  surfaceGravity: number
  /** Isothermal exponential air: sea-level density, scale height, top (no air above). */
  atmosphere: { rho0: number; scaleHeight: number; top: number } | null
  j2: number
  /** Composition and bulk numbers, for the HUD and the doc. */
  massEarths: number
  radiusEarths: number
  densityKgM3: number
  coreMassFraction: number
  /** Inside the mass–radius fit's calibrated range? */
  inFitRange: boolean
}

/** Zeng et al. (2016) rocky mass–radius relation: radius in Earth radii. */
export function zengRadius(massEarths: number, cmf: number): number {
  return (1.07 - 0.21 * cmf) * Math.pow(massEarths, 1 / 3.7)
}

/**
 * A rocky world of surface gravity gEarths·g₀ and core mass fraction cmf. Its
 * air copies Earth's surface density and temperature, so the scale height
 * shrinks as 1/g (H = kT/(m̄g)): 7.2 km / 2.5 = 2.88 km, and the sim's 140 km
 * cut-off becomes 56 km. Rotation: a 24 h day unless given.
 */
export function rockyWorld(gEarths: number, cmf: number, opts: { id?: string; name?: string; dayHours?: number } = {}): WorldBody {
  const k = 1.07 - 0.21 * cmf
  const massEarths = Math.pow(gEarths * k * k, 1 / (1 - 2 / 3.7))
  const radiusEarths = zengRadius(massEarths, cmf)
  const radius = radiusEarths * R_EARTH
  const surfaceGravity = gEarths * G0
  const mu = surfaceGravity * radius * radius
  const mass = mu / G_NEWTON
  return {
    id: opts.id ?? 'heavy',
    name: opts.name ?? 'Heavy world',
    mu,
    radius,
    rotationRate: (2 * Math.PI) / ((opts.dayHours ?? 24) * 3_600),
    surfaceGravity,
    atmosphere: { rho0: 1.225, scaleHeight: 7_200 / gEarths, top: 140_000 / gEarths },
    j2: 0,
    massEarths: mass / M_EARTH,
    radiusEarths,
    densityKgM3: mass / ((4 / 3) * Math.PI * radius ** 3),
    coreMassFraction: cmf,
    inFitRange: cmf >= 0 && cmf <= 0.4 && massEarths >= 1 && massEarths <= 8,
  }
}

/**
 * The campaign plan's 2.5 g world with Earth's composition (CMF 0.325, Zeng
 * 2016's Earth): 7.4 M⊕, 1.72 R⊕, circular speed 16.3 km/s at 100 km. No stage
 * of the Kestrel core can climb out of it (heavyWorld.test.ts): it is kept as
 * the cautionary case (Hippke 2018, "Spaceflight from super-Earths is
 * difficult", arXiv:1804.04727).
 */
export const GRAVIS_25: WorldBody = rockyWorld(2.5, 0.325, { id: 'gravis-25', name: 'Gravis 2.5 g' })

/** The same at CMF 0.7 (Mercury-like, beyond the fit's CMF range): 5.2 M⊕, 1.44 R⊕, still 14.9 km/s. */
export const GRAVIS_25_IRON: WorldBody = rockyWorld(2.5, 0.7, { id: 'gravis-25-fe', name: 'Gravis 2.5 g (iron-rich)' })

/**
 * The 10.1 world as recommended: 1.4 g, Earth-like composition: 2.10 M⊕,
 * 1.224 R⊕ (7,807 km), circular speed 10.29 km/s at 100 km. The standard
 * stack cannot lift off (TWR 0.99), four standard boosters lift off and fall
 * short, six heavy boosters with a hydrolox Stage 2 reach orbit.
 */
export const HEAVY_WORLD: WorldBody = rockyWorld(1.4, 0.325, { id: 'gravis', name: 'Gravis' })

/** Circular orbital speed at altitude h, m/s. */
export const circularSpeedAt = (b: WorldBody, h: number) => Math.sqrt(b.mu / (b.radius + h))

// ---------------------------------------------------------------------------
// Heavy boosters
// ---------------------------------------------------------------------------

/**
 * Heavy strap-on solid (Act X hardware). Twice the standard booster's grain
 * (2 × 23.1 t) in a casing scaled with it, and a fast-burning grain with four
 * times the thrust (2.59 MN vacuum, 47 s burn): the point is liftoff
 * thrust-to-weight at 2.5 g. Same propellant as the standard solid (Isp 250 / 270 s).
 */
export const HEAVY_BOOSTER = {
  fuel: 46_200,
  casingDry: 8_200,
  thrustVac: 2_592_000,
  engine: ENGINES.solid,
  diameter: 2.6,
} as const

/** A stack for the ascent model: stages bottom to top with sea-level and vacuum Isp. */
export interface AscentStage {
  id: 'boosters' | 's1' | 's2'
  fuel: number
  dryMass: number
  mdot: number
  ispSl: number
  ispVac: number
}

export interface AscentVehicle {
  boosters: AscentStage | null
  s1: AscentStage
  s2: AscentStage
  /** Payload + fairing (the fairing is kept: no fairing separation in this model). */
  topMass: number
  /** Drag area C_d·A of the whole stack, m². */
  cdA: number
}

const stage = (id: AscentStage['id'], fuel: number, dry: number, thrustVac: number, e: EngineSpec, n: number): AscentStage => ({
  id, fuel, dryMass: dry, mdot: (thrustVac * n) / (e.ispVac * G0), ispSl: e.ispSl, ispVac: e.ispVac,
})

/** The ascent model of a vehicle.ts stack, optionally with `heavy` heavy boosters in place of its own. */
export function ascentVehicle(spec: VehicleSpec, heavy = 0): AscentVehicle {
  const boosters = heavy > 0
    ? stage('boosters', HEAVY_BOOSTER.fuel * heavy, HEAVY_BOOSTER.casingDry * heavy, HEAVY_BOOSTER.thrustVac, HEAVY_BOOSTER.engine, heavy)
    : spec.boosters ? stage('boosters', spec.boosters.fuelMass, spec.boosters.dryMass, spec.boosters.engine.thrustVac, spec.boosters.engine, spec.boosters.engineCount) : null
  const boosterCdA = heavy > 0 ? heavy * 0.5 * Math.PI * (HEAVY_BOOSTER.diameter / 2) ** 2 : spec.boosters?.cdA ?? 0
  return {
    boosters,
    s1: stage('s1', spec.s1.fuelMass, spec.s1.dryMass, spec.s1.engine.thrustVac, spec.s1.engine, spec.s1.engineCount),
    s2: stage('s2', spec.s2.fuelMass, spec.s2.dryMass, spec.s2.engine.thrustVac, spec.s2.engine, spec.s2.engineCount),
    topMass: spec.payloadMass + spec.fairingMass,
    cdA: spec.coreCdA + boosterCdA,
  }
}

/** vehicle.ts Stack with heavy boosters (for the existing deltaVBudget, which takes any Stack). */
export function heavyStack(config: VehicleConfig, heavy: number): Stack {
  const spec = buildVehicle({ ...config, boosterCount: 0 })
  const st = stackFromSpec(spec)
  if (heavy <= 0) return st
  const thrust = HEAVY_BOOSTER.thrustVac * heavy
  return {
    ...st,
    boosters: { id: 'boosters', fuel: HEAVY_BOOSTER.fuel * heavy, dryMass: HEAVY_BOOSTER.casingDry * heavy, thrustVac: thrust, mdot: thrust / (HEAVY_BOOSTER.engine.ispVac * G0) },
  }
}

export const ascentMass = (v: AscentVehicle) =>
  v.topMass + v.s1.fuel + v.s1.dryMass + v.s2.fuel + v.s2.dryMass + (v.boosters ? v.boosters.fuel + v.boosters.dryMass : 0)

/** Liftoff thrust-to-weight on a body (sea-level thrust of boosters + Stage 1). */
export function liftoffTwrOn(v: AscentVehicle, b: WorldBody): number {
  const sl = (s: AscentStage | null) => (s && s.fuel > 0 ? s.mdot * s.ispSl * G0 : 0)
  const weight = ascentMass(v) * (b.surfaceGravity - b.rotationRate ** 2 * b.radius)
  return (sl(v.boosters) + sl(v.s1)) / weight
}

// ---------------------------------------------------------------------------
// Planar ascent
// ---------------------------------------------------------------------------

export interface AscentOptions {
  /** Pitch kick from vertical, rad, flown from 60 m/s; then a gravity turn on the air-relative velocity. */
  kick: number
  /** Stop burning once the periapsis is this high, m (default: the atmosphere top + 20 km). */
  targetPeriapsis?: number
  /** RK4 step, s (default 0.1). */
  dt?: number
  /** Time constant of Stage 2's vertical-speed hold, s (default 40). */
  holdTau?: number
  /** Most Stage 2 may pitch above the horizon, as sin p (default 1). A weak upper stage does better falling while it gains speed. */
  maxPitchSin?: number
}

export interface AscentResult {
  outcome: 'orbit' | 'no-liftoff' | 'crash' | 'out-of-fuel'
  /** Final periapsis and apoapsis altitudes, m (−R…∞). */
  periapsisAlt: number
  apoapsisAlt: number
  /** Peak altitude, m; time, s. */
  maxAlt: number
  t: number
  /** Mass at the end and propellant left in Stage 2, kg. */
  mass: number
  s2Fuel: number
  /** Ideal Δv spent and the gravity, drag and steering losses, m/s. */
  dvSpent: number
  gravityLoss: number
  dragLoss: number
  /** Inertial speed at the end and the circular speed there, m/s. */
  speed: number
  circular: number
}

/**
 * Fly a stack from the equator, launching east, in the plane of the equator:
 * vertical to 60 m/s, a pitch kick, a gravity turn along the air-relative
 * velocity through boosters and Stage 1, then Stage 2 holds the vertical speed
 * toward zero (pitch from the radial balance a_T sin p = μ/r² − v_t²/r − v_r/τ)
 * and cuts off when the periapsis clears the target. Point mass, RK4 in an
 * inertial frame; drag ½ρ v_rel² C_d A on the air turning with the planet.
 */
export function flyAscent(b: WorldBody, v: AscentVehicle, opts: AscentOptions): AscentResult {
  const dt = opts.dt ?? 0.1
  const tau = opts.holdTau ?? 40
  const maxSin = opts.maxPitchSin ?? 1
  const atm = b.atmosphere
  const top = atm ? atm.top : 0
  const targetPe = opts.targetPeriapsis ?? top + 20_000
  const R = b.radius, mu = b.mu, w = b.rotationRate
  const st = { boosters: v.boosters ? { ...v.boosters } : null, s1: { ...v.s1 }, s2: { ...v.s2 } }
  let x = R, y = 0, vx = 0, vy = w * R
  let t = 0, maxAlt = 0, dvSpent = 0, gravityLoss = 0, dragLoss = 0
  let kicked = false
  const result = (outcome: AscentResult['outcome']): AscentResult => {
    const r = Math.hypot(x, y), v2 = vx * vx + vy * vy
    const energy = v2 / 2 - mu / r
    const h = x * vy - y * vx
    const a = -mu / (2 * energy)
    const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)))
    const rp = a * (1 - e), ra = energy < 0 ? a * (1 + e) : Infinity
    return {
      outcome, periapsisAlt: rp - R, apoapsisAlt: ra - R, maxAlt, t, mass: mass(), s2Fuel: st.s2.fuel,
      dvSpent, gravityLoss, dragLoss, speed: Math.sqrt(v2), circular: Math.sqrt(mu / r),
    }
  }
  const mass = () => v.topMass + st.s2.fuel + st.s2.dryMass + (st.s1 ? st.s1.fuel + st.s1.dryMass : 0) + (st.boosters ? st.boosters.fuel + st.boosters.dryMass : 0)
  let s1On = true
  let boostersOn = !!st.boosters
  if (liftoffTwrOn(v, b) <= 1) return result('no-liftoff')

  // Derivative for RK4 given the current burning set (held over a step).
  const deriv = (px: number, py: number, pvx: number, pvy: number, thrustDir: (r: number, ux: number, uy: number, vr: number, vt: number, aT: number) => [number, number], m: number, thrustSl: number, thrustVac: number) => {
    const r = Math.hypot(px, py)
    const ux = px / r, uy = py / r
    const alt = r - R
    const pr = atm && alt < top ? Math.exp(-alt / atm.scaleHeight) : 0
    const thrust = thrustVac + (thrustSl - thrustVac) * pr
    const g = mu / (r * r)
    // Air-relative velocity.
    const ax0 = pvx + w * py, ay0 = pvy - w * px
    const vrel = Math.hypot(ax0, ay0)
    const rho = atm && alt < top ? atm.rho0 * pr : 0
    const D = 0.5 * rho * vrel * vrel * v.cdA
    const vr = pvx * ux + pvy * uy, vt = -pvx * uy + pvy * ux
    const [tx, ty] = thrustDir(r, ux, uy, vr, vt, thrust / m)
    const dax = (thrust * tx - (vrel > 0 ? (D * ax0) / vrel : 0)) / m - g * ux
    const day = (thrust * ty - (vrel > 0 ? (D * ay0) / vrel : 0)) / m - g * uy
    return { dax, day, thrust, D, g, tx, ty, ux, uy }
  }

  for (let n = 0; n < 200_000; n++) {
    // Staging.
    if (boostersOn && st.boosters!.fuel <= 0) { boostersOn = false; st.boosters = null }
    if (s1On && st.s1.fuel <= 0 && !boostersOn) { s1On = false; st.s1 = { ...st.s1, fuel: 0, dryMass: 0 } }
    const s2On = !s1On && !boostersOn && st.s2.fuel > 0
    if (!boostersOn && !s1On && st.s2.fuel <= 0) return result('out-of-fuel')

    const m = mass()
    let thrustSl = 0, thrustVac = 0
    const burn = (s: AscentStage) => { thrustSl += s.mdot * s.ispSl * G0; thrustVac += s.mdot * s.ispVac * G0 }
    if (boostersOn) burn(st.boosters!)
    if (s1On && st.s1.fuel > 0) burn(st.s1)
    if (s2On) burn(st.s2)

    const speedRel = Math.hypot(vx + w * y, vy - w * x)
    const steer = (r: number, ux: number, uy: number, vr: number, vt: number, aT: number): [number, number] => {
      if (s2On) {
        const need = mu / (r * r) - (vt * vt) / r - vr / tau
        const s = Math.max(-0.5, Math.min(maxSin, need / aT))
        const c = Math.sqrt(1 - s * s)
        return [s * ux - c * uy, s * uy + c * ux] // pitch p above the local horizontal, eastward
      }
      if (speedRel < 60 && !kicked) return [ux, uy]
      // Kick, then follow the air-relative velocity (but never below the kick from vertical until it is reached).
      const ax0 = vx + w * y, ay0 = vy - w * x
      const vrl = Math.hypot(ax0, ay0)
      const fromVertical = Math.acos(Math.max(-1, Math.min(1, (ax0 * ux + ay0 * uy) / vrl)))
      if (!kicked && fromVertical < opts.kick) {
        const s = Math.cos(opts.kick), c = Math.sin(opts.kick)
        return [s * ux - c * uy, s * uy + c * ux]
      }
      kicked = true
      return [ax0 / vrl, ay0 / vrl]
    }

    // RK4 on (x, y, vx, vy); mass held over the step (dt ≪ burn time).
    const k1 = deriv(x, y, vx, vy, steer, m, thrustSl, thrustVac)
    const k2 = deriv(x + 0.5 * dt * vx, y + 0.5 * dt * vy, vx + 0.5 * dt * k1.dax, vy + 0.5 * dt * k1.day, steer, m, thrustSl, thrustVac)
    const v2x = vx + 0.5 * dt * k1.dax, v2y = vy + 0.5 * dt * k1.day
    const k3 = deriv(x + 0.5 * dt * v2x, y + 0.5 * dt * v2y, vx + 0.5 * dt * k2.dax, vy + 0.5 * dt * k2.day, steer, m, thrustSl, thrustVac)
    const v3x = vx + 0.5 * dt * k2.dax, v3y = vy + 0.5 * dt * k2.day
    const k4 = deriv(x + dt * v3x, y + dt * v3y, vx + dt * k3.dax, vy + dt * k3.day, steer, m, thrustSl, thrustVac)
    const v4x = vx + dt * k3.dax, v4y = vy + dt * k3.day
    x += (dt / 6) * (vx + 2 * v2x + 2 * v3x + v4x)
    y += (dt / 6) * (vy + 2 * v2y + 2 * v3y + v4y)
    vx += (dt / 6) * (k1.dax + 2 * k2.dax + 2 * k3.dax + k4.dax)
    vy += (dt / 6) * (k1.day + 2 * k2.day + 2 * k3.day + k4.day)
    t += dt

    // Bookkeeping: Δv spent, losses (gravity along the velocity, drag).
    const vmag = Math.hypot(vx, vy)
    dvSpent += (k1.thrust / m) * dt
    if (vmag > 0) gravityLoss += (k1.g * (vx * k1.ux + vy * k1.uy) / vmag) * dt
    dragLoss += (k1.D / m) * dt
    if (boostersOn) st.boosters!.fuel -= st.boosters!.mdot * dt
    if (s1On && st.s1.fuel > 0) st.s1.fuel = Math.max(0, st.s1.fuel - st.s1.mdot * dt)
    if (s2On) st.s2.fuel = Math.max(0, st.s2.fuel - st.s2.mdot * dt)
    if (boostersOn && st.boosters!.fuel < 0) st.boosters!.fuel = 0

    const alt = Math.hypot(x, y) - R
    maxAlt = Math.max(maxAlt, alt)
    if (alt < 0 && t > 5) return result('crash')
    if (s2On || (!boostersOn && !s1On)) {
      const res = result('orbit')
      if (res.periapsisAlt >= targetPe) return res
    }
  }
  return result('out-of-fuel')
}

/** Best pitch kick on a grid (most Stage 2 propellant left in orbit), or the least-bad failure. */
export function bestAscent(
  b: WorldBody, v: AscentVehicle,
  kicksDeg: number[] = [0.1, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 4, 6, 8, 10, 12, 14, 17, 20],
  pitchSins: number[] = [0.2, 0.4, 0.6, 0.8, 1],
  opts: Partial<AscentOptions> = {},
): AscentResult & { kickDeg: number; maxPitchSin: number } {
  let best: (AscentResult & { kickDeg: number; maxPitchSin: number }) | null = null
  // Orbit with the most Stage 2 propellant left wins; among failures, the highest speed fraction.
  const score = (r: AscentResult) => (r.outcome === 'orbit' ? 1e9 + r.s2Fuel : r.speed / r.circular)
  for (const k of kicksDeg) {
    for (const ps of pitchSins) {
      const r = flyAscent(b, v, { ...opts, kick: (k * Math.PI) / 180, maxPitchSin: ps })
      if (!best || score(r) > score(best)) best = { ...r, kickDeg: k, maxPitchSin: ps }
    }
  }
  return best!
}

/** The ideal (vacuum) Δv of a heavy-booster stack through vehicle.ts's own budget. */
export function heavyStackDeltaV(config: VehicleConfig, heavy: number) {
  return deltaVBudget(heavyStack(config, heavy))
}
