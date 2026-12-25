/**
 * Flight read-outs derived from sim state. Pure functions, no React or Three.
 */
import { ATMOSPHERE_TOP, G0, MU, R_EARTH } from '@/sim/constants'
import { ispAt, pressureRatio } from '@/sim/atmosphere'
import { circularSpeed, combinedBurn, positionAt, visViva, type OrbitElements } from '@/sim/orbit'
import type { Simulation } from '@/sim/simulation'
import { dot3, len3, normalize3, vec3, type Vec3 } from '@/sim/vec3'

/**
 * Ideal two-burn Δv from an elliptic orbit to a circular orbit of radius rt:
 * set the far apsis to rt with a burn at one apsis, then circularize at rt.
 * Burning at periapsis is only allowed when periapsis is above the air.
 * A plane change of di (rad) rides on the circularising burn, at rt
 * (law of cosines). NaN for escape trajectories.
 */
export function transferToCircularDv(el: OrbitElements, rt: number, mu = MU, di = 0): number {
  if (!(el.e < 1) || !Number.isFinite(el.ra)) return NaN
  const viaApsis = (r: number) => {
    const at = (r + rt) / 2
    return Math.abs(visViva(r, at, mu) - visViva(r, el.a, mu)) + combinedBurn(visViva(rt, at, mu), circularSpeed(rt, mu), di)
  }
  let best = viaApsis(el.ra)
  if (el.rp > R_EARTH + ATMOSPHERE_TOP) best = Math.min(best, viaApsis(el.rp))
  return best
}

/**
 * Ideal two-burn Δv from an elliptic orbit to the ellipse (rpT, raT): at
 * periapsis, set the far apsis to raT; there, set the periapsis to rpT.
 * NaN for escape trajectories. m/s.
 */
export function transferToEllipseDv(el: OrbitElements, rpT: number, raT: number, mu = MU): number {
  if (!(el.e < 1) || !Number.isFinite(el.ra)) return NaN
  const a1 = (el.rp + raT) / 2
  const dv1 = Math.abs(visViva(el.rp, a1, mu) - visViva(el.rp, el.a, mu))
  const dv2 = Math.abs(visViva(raT, (rpT + raT) / 2, mu) - visViva(raT, a1, mu))
  return dv1 + dv2
}

/** Δv-to-goal estimate: plan-based below this altitude, orbital above ATMOSPHERE_TOP, blended between. */
export const DV_BLEND_FROM = 60_000

/**
 * Δv still needed to reach the goal orbit, m/s.
 * - Low in the air (and on the pad): the level Need minus the Δv the engines
 *   have delivered so far ("plan"). At the pad this equals the Design Need.
 * - Above the air: the ideal two-burn transfer from the current orbit (with
 *   goalInclination, rad, turning the plane on the second burn).
 * - In between (60–140 km) a smooth blend, so the read-out never jumps: the
 *   plan still carries the loss allowance, which fades as the air thins.
 */
export function deltaVToGoal(sim: Simulation, targetAltitude: number, needTotal: number, goalInclination: number | null = null): number {
  const plan = Math.max(0, needTotal - sim.state.dvSpent)
  const alt = sim.altitude
  if (sim.state.landed || alt <= DV_BLEND_FROM) return plan
  const el = sim.elements()
  const di = goalInclination === null ? 0 : Math.abs(el.inc - goalInclination)
  const orbital = transferToCircularDv(el, R_EARTH + targetAltitude, sim.env.mu, di)
  if (!Number.isFinite(orbital)) return alt >= ATMOSPHERE_TOP ? NaN : plan
  const f = Math.min(1, (alt - DV_BLEND_FROM) / (ATMOSPHERE_TOP - DV_BLEND_FROM))
  const w = f * f * (3 - 2 * f)
  return plan + (orbital - plan) * w
}

/**
 * Ideal radial burn that lifts apoapsis to radius rt from position radius r
 * with radial speed vr and horizontal speed vh (angular momentum r·vh kept):
 *   vr'² = 2μ (1/r − 1/rt) + vh² (r²/rt² − 1),   Δv = vr' − vr.
 * 0 when the coast already gets there. m/s.
 */
export function radialBurnToApoapsis(r: number, vr: number, vh: number, rt: number, mu = MU): number {
  if (rt <= r) return 0
  const need2 = 2 * mu * (1 / r - 1 / rt) + vh * vh * ((r * r) / (rt * rt) - 1)
  return Math.max(0, Math.sqrt(Math.max(0, need2)) - vr)
}

/**
 * Δv still needed for a hop to targetAltitude, m/s: none once the coast
 * reaches it; otherwise the plan (Need − Δv delivered) low in the air, the
 * ideal radial burn above it, blended like deltaVToGoal.
 */
export function hopDeltaVToGoal(sim: Simulation, targetAltitude: number, needTotal: number): number {
  const s = sim.state
  if (!s.landed && sim.elements().apAlt >= targetAltitude) return 0
  const plan = Math.max(0, needTotal - s.dvSpent)
  const alt = sim.altitude
  if (s.landed || alt <= DV_BLEND_FROM) return plan
  const r = len3(s.r)
  const up = normalize3(s.r)
  const vr = dot3(s.v, up)
  const vh = Math.sqrt(Math.max(0, dot3(s.v, s.v) - vr * vr))
  const ideal = radialBurnToApoapsis(r, vr, vh, R_EARTH + targetAltitude, sim.env.mu)
  const f = Math.min(1, (alt - DV_BLEND_FROM) / (ATMOSPHERE_TOP - DV_BLEND_FROM))
  const w = f * f * (3 - 2 * f)
  return plan + (ideal - plan) * w
}

/** Thrust the next burn would give at full throttle and the current air pressure, N. */
export function availableThrust(sim: Simulation): number {
  const s = sim.state
  if (s.crashed || s.aborted) return 0
  const pr = sim.env.atmosphere ? pressureRatio(sim.altitude) : 0
  const ids = s.stages.s1.attached
    ? (['boosters', 's1'] as const)
    : s.stages.s2.attached
      ? (['s2'] as const)
      : s.stages.kick.attached
        ? (['kick'] as const)
        : (['sat'] as const)
  let T = 0
  for (const id of ids) {
    const spec = sim.stageSpec(id)
    const st = s.stages[id]
    if (!spec || !st.attached || st.fuel <= sim.residual(id)) continue
    T += spec.mdot * G0 * ispAt(spec.engine.ispSl, spec.engine.ispVac, pr)
  }
  return T
}

/** Thrust-to-weight against local gravity: current thrust while burning, else what the next burn would give. */
export function thrustToWeight(sim: Simulation, standardGravity = false): number {
  // Altitude is measured from the central body (the Earth, or another world's surface on 10.1 and Act XI).
  const r = sim.radius + sim.altitude
  // In orbit local weight means little (it falls toward zero far out): against g₀ the number reads as acceleration in g.
  const g = standardGravity ? G0 : sim.env.mu / (r * r)
  const T = sim.thrust() > 0 ? sim.thrust() : availableThrust(sim)
  return T / (sim.mass() * g)
}

/**
 * Carry a point fixed to the turning Earth (or its air) from time t0 to now:
 * rotate it about the spin axis (z) by ω·(now − t0). Used for the flown path
 * and smoke, which belong to the ground and the air, not to inertial space.
 */
export function withEarthRotation(p: Readonly<Vec3>, omega: number, dt: number, out: Vec3): Vec3 {
  const a = omega * dt
  const c = Math.cos(a), s = Math.sin(a)
  const x = p[0], y = p[1]
  out[0] = x * c - y * s
  out[1] = x * s + y * c
  out[2] = p[2]
  return out
}

// ---------------------------------------------------------------------------
// Display mapping: the "Altitude ×k" exaggeration (display only)
// ---------------------------------------------------------------------------

/** Display radius of a point at radius r: altitudes drawn k times taller. */
export function displayRadius(r: number, k: number): number {
  const h = r - R_EARTH
  return h > 0 ? R_EARTH + k * h : r
}

/** Inertial position → display position (same frame, altitude stretched ×k). */
export function toDisplay(p: Readonly<Vec3>, k: number, out: Vec3): Vec3 {
  const r = Math.hypot(p[0], p[1], p[2])
  const f = r > 0 ? displayRadius(r, k) / r : 1
  out[0] = p[0] * f
  out[1] = p[1] * f
  out[2] = p[2] * f
  return out
}

/**
 * An inertial direction at position p, carried through the display mapping
 * (its Jacobian): the radial part is stretched k times more than the
 * horizontal part. Returns a unit vector.
 */
export function directionToDisplay(p: Readonly<Vec3>, d: Readonly<Vec3>, k: number, out: Vec3): Vec3 {
  const r = Math.hypot(p[0], p[1], p[2]) || 1
  const ux = p[0] / r, uy = p[1] / r, uz = p[2] / r
  const radial = d[0] * ux + d[1] * uy + d[2] * uz
  const kr = r > R_EARTH ? k : 1
  const kt = displayRadius(r, k) / r
  const ox = (d[0] - radial * ux) * kt + radial * ux * kr
  const oy = (d[1] - radial * uy) * kt + radial * uy * kr
  const oz = (d[2] - radial * uz) * kt + radial * uz * kr
  const len = Math.hypot(ox, oy, oz) || 1
  out[0] = ox / len
  out[1] = oy / len
  out[2] = oz / len
  return out
}

/**
 * Sample the Keplerian path ahead of the vehicle (inertial).
 * Elliptic: one full revolution, or up to the surface when it hits the ground.
 * Hyperbolic: out to `maxRadius`. Writes x, y, z triples into `out`; returns the count.
 */
export function predictedPath(
  el: OrbitElements,
  out: Float64Array,
  maxPoints = out.length / 3,
  maxRadius = 20 * R_EARTH,
): number {
  const n = Math.min(maxPoints, Math.floor(out.length / 3))
  if (n < 2 || !Number.isFinite(el.e) || el.h === 0) return 0
  const p = (el.h * el.h) / MU

  let span = 2 * Math.PI
  if (el.e >= 1) {
    const limit = Math.acos(-1 / el.e) - 1e-3
    const rLimit = Math.acos(Math.min(1, Math.max(-1, (p / maxRadius - 1) / el.e)))
    span = Math.max(0, Math.min(limit, rLimit) - el.nu)
  }

  // Stop at the surface if the path comes down (sub-orbital).
  if (el.rp < R_EARTH && el.e > 0) {
    const cosImpact = (p / R_EARTH - 1) / el.e
    if (Math.abs(cosImpact) <= 1) {
      const nuImpact = 2 * Math.PI - Math.acos(cosImpact) // descending crossing
      const ahead = (((nuImpact - el.nu) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
      span = Math.min(span, ahead)
    }
  }

  const q = vec3()
  for (let i = 0; i < n; i++) {
    positionAt(el, el.nu + (span * i) / (n - 1), q)
    out[3 * i] = q[0]
    out[3 * i + 1] = q[1]
    out[3 * i + 2] = q[2]
  }
  return n
}

/**
 * Normal of the orbit plane at inclination `inc` that passes through position r,
 * on its northbound (ascending) or southbound pass. When the latitude is higher
 * than the inclination allows, the due-east plane (the lowest reachable).
 */
export function planeNormalThrough(r: Readonly<Vec3>, inc: number, northbound: boolean, out: Vec3): Vec3 {
  const rl = Math.hypot(r[0], r[1], r[2]) || 1
  const ux = r[0] / rl, uy = r[1] / rl, uz = r[2] / rl
  // East = ẑ × r̂, north = r̂ × east.
  let ex = -uy, ey = ux
  const el = Math.hypot(ex, ey)
  if (el < 1e-9) {
    ex = 0
    ey = 1
  } else {
    ex /= el
    ey /= el
  }
  const nx = -uz * ey, ny = uz * ex, nz = ux * ey - uy * ex
  const cosLat = Math.hypot(ux, uy)
  const s = cosLat > 1e-9 ? Math.cos(inc) / cosLat : 2
  const b = Math.abs(s) <= 1 ? (northbound ? Math.asin(s) : Math.PI - Math.asin(s)) : Math.PI / 2
  // Plane normal = r̂ × d, d = cos β·north + sin β·east  ⇒  n = −cos β·east + sin β·north.
  const cb = Math.cos(b), sb = Math.sin(b)
  out[0] = -cb * ex + sb * nx
  out[1] = -cb * ey + sb * ny
  out[2] = sb * nz
  return out
}

/** Inertial position of periapsis or apoapsis. */
export function apsisPosition(el: OrbitElements, which: 'pe' | 'ap', out: Vec3): Vec3 {
  return positionAt(el, which === 'pe' ? 0 : Math.PI, out)
}
