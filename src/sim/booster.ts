/**
 * Stage 1 coming home (Act IV · 4.4): the booster's return hardware and a
 * point-mass predictor of where it comes down.
 *
 * Once it is on its own the booster flies tail first: four grid fins near
 * the top keep its engines into the airflow, so the air acts as drag along
 * the relative velocity (and the fins can tilt that into a little lift).
 * The flight computer turns it at a limited rate with cold-gas thrusters,
 * the engine gimbal and the fins; the sim holds the commanded attitude to
 * that rate rather than resolving the rigid-body dynamics.
 *
 * Three of the nine engines relight for each burn. They throttle down only
 * to 40%: near empty, three engines at that floor still push about 1.4 g, so
 * the booster cannot hover. The landing burn has to bring the speed to zero
 * at the ground, no sooner: a hoverslam.
 */
import { density, ispAt, pressureRatio } from './atmosphere'
import { ATMOSPHERE_TOP, DEG, G0, R_EARTH } from './constants'
import { LAYOUT } from './layout'
import type { Vec3 } from './vec3'

export type BoosterBurn = 'boostback' | 'entry' | 'landing'

export const BOOSTER = {
  /** Landing legs and grid fins, kg (on Stage 1's dry mass when fitted). */
  legsMass: 2_000,
  /** Drag coefficient flying tail first (legs folded, fins out), on the core's cross-section. */
  cd: 1.0,
  /** The grid fins tilt the drag into lift of at most this fraction of it. */
  finLD: 0.15,
  /** Lowest throttle a lit engine runs at. */
  minThrottle: 0.4,
  /** Turn rate of the flight computer's attitude control, rad/s. */
  slewRate: 10 * DEG,
  /** Engines lit for each burn (of nine). */
  engines: { boostback: 9, entry: 3, landing: 3 } as Record<BoosterBurn, number>,
  /** The legs take a touchdown up to these: vertical and sideways speed, m/s, and tilt from vertical, rad. */
  touchdown: { vertical: 6, horizontal: 2, tilt: 10 * DEG },
  /** The entry burn lights below this altitude on the way down and slows the booster to entrySpeed (air-relative), m and m/s. */
  entryAlt: 55_000,
  entrySpeed: 900,
} as const

/** Drag area Cd·A tail first, m². */
export const BOOSTER_CDA = BOOSTER.cd * Math.PI * LAYOUT.core.r ** 2

/** What the predictor needs to know about the vehicle and the world. */
export interface DescentModel {
  mu: number
  /** Planet rotation rate about +z, rad/s (the air turns with it). */
  w: number
  atmosphere: boolean
  /** The entry burn still to come: per-engine-set vacuum thrust (N), Isp (s) and mass flow (kg/s); null when done or not planned. */
  entry: { thrustVac: number; ispSl: number; ispVac: number; mdot: number } | null
  /** Integration step, s. */
  dt?: number
  /** Give up after this long, s. */
  maxTime?: number
}

export interface DescentPrediction {
  /** Where and when it reaches the ground: inertial position, sim time. */
  r: Vec3
  t: number
  /** The same point fixed to the Earth (inertial at t = 0). */
  fixed: Vec3
  /** Propellant the entry burn uses, kg, and its Δv, m/s. */
  entryFuel: number
  entryDv: number
  /** Highest point on the way, m (above the ground). */
  apex: number
}

/**
 * Fly a point mass from (r, v) at sim time t down to the ground: gravity,
 * drag tail first in the turning air, and the entry burn (along −v_air from
 * entryAlt down to entrySpeed) if it is still to come. RK4, fixed step.
 */
export function predictDescent(r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, mass0: number, fuel0: number, model: DescentModel): DescentPrediction {
  const dt = model.dt ?? 0.5
  const maxTime = model.maxTime ?? 1_200
  const { mu, w } = model
  let x = r0[0], y = r0[1], z = r0[2], vx = v0[0], vy = v0[1], vz = v0[2], m = mass0
  let fuel = fuel0
  let burning = false
  let entryDone = model.entry === null
  let entryFuel = 0, entryDv = 0
  let apex = Math.hypot(x, y, z) - R_EARTH
  const e = model.entry
  const k = [0, 0, 0, 0, 0, 0]
  const acc = (px: number, py: number, pz: number, qx: number, qy: number, qz: number, mm: number, out: number[]) => {
    const r2 = px * px + py * py + pz * pz
    const r = Math.sqrt(r2)
    const g = mu / (r2 * r)
    let ax = -g * px, ay = -g * py, az = -g * pz
    const alt = r - R_EARTH
    const rx = qx + w * py, ry = qy - w * px, rz = qz
    const vr = Math.hypot(rx, ry, rz)
    if (model.atmosphere && alt < ATMOSPHERE_TOP && vr > 1e-6) {
      const kd = (0.5 * density(alt) * BOOSTER_CDA * vr) / mm
      ax -= kd * rx
      ay -= kd * ry
      az -= kd * rz
    }
    if (burning && e && vr > 1e-6) {
      const T = e.mdot * G0 * ispAt(e.ispSl, e.ispVac, model.atmosphere ? pressureRatio(alt) : 0)
      const kt = T / (mm * vr)
      ax -= kt * rx
      ay -= kt * ry
      az -= kt * rz
    }
    out[0] = qx; out[1] = qy; out[2] = qz; out[3] = ax; out[4] = ay; out[5] = az
  }
  const k1 = [0, 0, 0, 0, 0, 0], k2 = [0, 0, 0, 0, 0, 0], k3 = [0, 0, 0, 0, 0, 0], k4 = [0, 0, 0, 0, 0, 0]
  let t = t0
  let px = x, py = y, pz = z
  while (t - t0 < maxTime) {
    const alt = Math.hypot(x, y, z) - R_EARTH
    const rx = vx + w * y, ry = vy - w * x, rz = vz
    const vAir = Math.hypot(rx, ry, rz)
    const falling = x * vx + y * vy + z * vz < 0
    if (!entryDone && !burning && e && falling && alt < BOOSTER.entryAlt && vAir > BOOSTER.entrySpeed && fuel > 0) burning = true
    if (burning && (vAir <= BOOSTER.entrySpeed || fuel <= 0)) {
      burning = false
      entryDone = true
    }
    const h = dt
    acc(x, y, z, vx, vy, vz, m, k1)
    acc(x + (h / 2) * k1[0]!, y + (h / 2) * k1[1]!, z + (h / 2) * k1[2]!, vx + (h / 2) * k1[3]!, vy + (h / 2) * k1[4]!, vz + (h / 2) * k1[5]!, m, k2)
    acc(x + (h / 2) * k2[0]!, y + (h / 2) * k2[1]!, z + (h / 2) * k2[2]!, vx + (h / 2) * k2[3]!, vy + (h / 2) * k2[4]!, vz + (h / 2) * k2[5]!, m, k3)
    acc(x + h * k3[0]!, y + h * k3[1]!, z + h * k3[2]!, vx + h * k3[3]!, vy + h * k3[4]!, vz + h * k3[5]!, m, k4)
    for (let i = 0; i < 6; i++) k[i] = (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!) / 6
    px = x; py = y; pz = z
    x += h * k[0]!; y += h * k[1]!; z += h * k[2]!
    vx += h * k[3]!; vy += h * k[4]!; vz += h * k[5]!
    if (burning && e) {
      const used = Math.min(fuel, e.mdot * h)
      entryDv += ispAt(e.ispSl, e.ispVac, model.atmosphere ? pressureRatio(alt) : 0) * G0 * Math.log(m / (m - used))
      fuel -= used
      entryFuel += used
      m -= used
    }
    t += h
    const r = Math.hypot(x, y, z)
    if (r - R_EARTH > apex) apex = r - R_EARTH
    if (r <= R_EARTH) {
      // Back to the crossing of the surface along the last step.
      const rp = Math.hypot(px, py, pz)
      const f = (rp - R_EARTH) / Math.max(1e-9, rp - r)
      const hx = px + f * (x - px), hy = py + f * (y - py), hz = pz + f * (z - pz)
      const th = t - h + f * h
      const a = -w * th
      const c = Math.cos(a), s = Math.sin(a)
      return { r: [hx, hy, hz], t: th, fixed: [c * hx - s * hy, s * hx + c * hy, hz], entryFuel, entryDv, apex }
    }
  }
  const a = -w * t
  const c = Math.cos(a), s = Math.sin(a)
  return { r: [x, y, z], t, fixed: [c * x - s * y, s * x + c * y, z], entryFuel, entryDv, apex }
}
