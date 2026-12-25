/**
 * Act IX · Three Bodies: the Earth–Moon circular restricted three-body
 * problem, flown in the sim's own Earth-centred inertial frame.
 *
 * The Moon (and, for 9.3, the Sun of the bicircular model) pulls through the
 * sim's perturbation hooks (sim/cr3bp.ts moonPerturbation, sunPerturbation),
 * so the stepped RK4 flight integrates the CR3BP exactly; coasts run on the
 * adaptive integrator (sim/threeBodyCoast.ts) in place of Kepler rails. The
 * rotating frame is display only. Planners solve in the nondimensional
 * rotating frame (haloOrbit, lowEnergyLunarTransfer, shots to L1) and hand
 * over with rotatingToInertial; corrections are solved by shooting on the
 * flight's own force model, so what a finite burn misses shows up as a
 * measured correction, never as a fudge.
 *
 * Kinds:
 * - 'l1' (9.1): TLI from a 200 km parking orbit in the Moon's plane, timed so
 *   the arc passes L1; a correction a day out; an arrival burn at L1 that
 *   stops the craft in the rotating frame.
 * - 'halo' (9.2): on the Az 9,000 km L2 halo with an insertion error; RCS
 *   trims every few days cancel the unstable mode (navigation error seeded).
 * - 'capture' (9.3): Hohmann or the low-energy (WSB) arc of the launch day,
 *   in the bicircular Sun–Earth–Moon model; corrections on the way; LOI at
 *   the lunar periapsis into a 100 km circular orbit.
 */
import {
  backToEarthPerigee,
  bicircularDerivs,
  cr3bpDerivs,
  cr3bpStmDerivs,
  EARTH_MOON,
  haloOrbit,
  hohmannLunarTransfer,
  inertialToRotating,
  jacobi,
  jacobiAtRest,
  lagrangePoints,
  lunarPeriapsisState,
  moonPerturbation,
  rotatingToInertial,
  sunModel,
  sunPerturbation,
  zeroVelocityCurves,
  type PeriodicOrbit,
} from '@/sim/cr3bp'
import { G0, MU } from '@/sim/constants'
import { Dopri5 } from '@/sim/dopri'
import { Rng } from '@/sim/kalman'
import { elementsFromState } from '@/sim/orbit'
import type { Perturbation } from '@/sim/perturbations'
import { RCS_AXIS_FORCE } from '@/sim/rcs'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { PerturbedCoast } from '@/sim/threeBodyCoast'
import { angle3, cross3, dot3, len3, normalize3, quatRotateInv, type Vec3 } from '@/sim/vec3'
import wsbArcs from './levels/wsbArcs.json'
import type { FieldChoice, FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup, LunarOrbitGoal, StationGoal } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'

const SYS = EARTH_MOON
const MUX = SYS.mu
/** Unit length (m), time (s), speed (m/s) of the Earth–Moon CR3BP. */
const LU = SYS.lengthKm * 1e3
const TU = SYS.timeS
const VU = SYS.speedKmS * 1e3
const DAY = 86_400
const LP = lagrangePoints(MUX)
const C_L1 = jacobiAtRest(LP.L1, MUX)
const C_L2 = jacobiAtRest(LP.L2, MUX)
const R_MOON = SYS.r2Km * 1e3
const MU_MOON = SYS.gm2 * 1e9

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export type ThreeBodyKind = 'l1' | 'halo' | 'capture'

export interface ThreeBodySpec {
  kind: ThreeBodyKind
  /** Parking orbit altitude, km (l1, capture). */
  parkingKm?: number
  /** Departure stage under the probe (l1, capture): its engine and load. */
  departure?: { engineId: 'hydrolox'; fill: number }
  /** 9.1: the TLI the player picks, m/s. */
  /** bestMs: the planner's best TLI (precomputed by l1Best; act9.test checks it), so a frame never waits ~1 s for the search. */
  tli?: { minMs: number; maxMs: number; defaultMs: number; bestMs?: number }
  /** 9.2: the halo (which point, Az km), insertion error (m/s), navigation σ (m/s) and its seed, the trim interval choice (days). */
  halo?: { which: 1 | 2; azKm: number; errorMs: number; sigmaMs: number; seed: number; minDays: number; maxDays: number; defaultDays: number }
  /** 9.3: the lunar orbit (km), the Sun's angle from the Earth–Moon line on day 0 (deg), the default route and arc. */
  capture?: { lloKm: number; epochSunDeg: number; defaultRoute: 'hohmann' | 'wsb'; defaultArc: number }
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

export function validateThreeBody(l: LevelMeta, fail: (why: string) => never): void {
  const v = l.threeBody
  const g = l.goal
  if (!v) return fail('threeBody data')
  if (!['l1', 'halo', 'capture'].includes(v.kind)) fail('threeBody.kind')
  const range = (lo: number, d: number, hi: number) => num(lo) && num(d) && num(hi) && lo <= d && d <= hi
  if (v.departure && !(v.departure.engineId === 'hydrolox' && num(v.departure.fill) && v.departure.fill > 0 && v.departure.fill <= 1)) fail('threeBody.departure')
  if (v.kind === 'l1') {
    if (g.type !== 'libration') fail('an L1 level has a libration goal')
    if (!(v.tli && range(v.tli.minMs, v.tli.defaultMs, v.tli.maxMs) && num(v.parkingKm) && v.departure)) fail('l1: tli, parkingKm, departure')
  }
  if (v.kind === 'halo') {
    const h = v.halo
    if (g.type !== 'station') fail('a halo level has a station goal')
    if (!(h && (h.which === 1 || h.which === 2) && num(h.azKm) && h.azKm > 0 && num(h.errorMs) && num(h.sigmaMs) && num(h.seed) && range(h.minDays, h.defaultDays, h.maxDays))) fail('halo data')
    if (!l.hardware?.includes('rcs') || !l.hardware.includes('sat')) fail('station keeping trims on the RCS quads (hardware "rcs", "sat")')
  }
  if (v.kind === 'capture') {
    const c = v.capture
    if (g.type !== 'lunar-orbit') fail('a capture level has a lunar-orbit goal')
    if (!(c && num(c.lloKm) && num(c.epochSunDeg) && (c.defaultRoute === 'hohmann' || c.defaultRoute === 'wsb') && Number.isInteger(c.defaultArc) && c.defaultArc >= 0 && c.defaultArc < WSB_ARCS.length)) fail('capture data')
    if (!(num(v.parkingKm) && v.departure)) fail('capture: parkingKm, departure')
  }
  if (g.type === 'libration' && !([g.rangeMaxKm, g.speedMaxMs, g.withinDays].every(num) && g.rangeMaxKm > 0 && g.speedMaxMs > 0)) fail('libration goal')
  if (g.type === 'station' && !([g.rangeMaxKm, g.days].every(num) && g.rangeMaxKm > 0 && g.days > 0)) fail('station goal')
  if (g.type === 'lunar-orbit' && !([g.altitudeKm, g.toleranceKm, g.eMax, g.withinDays].every(num) && g.toleranceKm > 0)) fail('lunar-orbit goal')
}

// ---------------------------------------------------------------------------
// Frames and small helpers
// ---------------------------------------------------------------------------

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: Readonly<Vec3>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const unit = (a: Readonly<Vec3>): Vec3 => normalize3(a, [0, 0, 0])

/** Rotating nondimensional state of an inertial SI state at frame angle τ (the Earth→Moon line at τ from +x). */
export function toRotating(r: Readonly<Vec3>, v: Readonly<Vec3>, tau: number): Float64Array {
  return inertialToRotating(SYS, [r[0], r[1], r[2], v[0], v[1], v[2]], tau, new Float64Array(6))
}

/** Inertial SI state (Earth-centred) of a rotating nondimensional state at frame angle τ. */
export function toInertial(s: ArrayLike<number>, tau: number): { r: Vec3; v: Vec3 } {
  const o = rotatingToInertial(SYS, s, tau, new Float64Array(6))
  return { r: [o[0]!, o[1]!, o[2]!], v: [o[3]!, o[4]!, o[5]!] }
}

/** The Moon's Earth-centred inertial position and velocity at frame angle τ, SI. */
export function moonAt(tau: number): { r: Vec3; v: Vec3 } {
  const c = Math.cos(tau), s = Math.sin(tau)
  return { r: [LU * c, LU * s, 0], v: [-VU * s, VU * c, 0] }
}

/** Earth-centred inertial velocity of a point fixed in the rotating frame at r (ω ẑ × r), m/s. */
function corotating(r: Readonly<Vec3>): Vec3 {
  return [-r[1] / TU, r[0] / TU, 0]
}

/** Propagate an Earth-centred SI state from t0 to t1 on the full model (Earth + hooks), adaptive. */
function propagate(r: Readonly<Vec3>, v: Readonly<Vec3>, t0: number, t1: number, hooks: readonly Perturbation[], rtol = 1e-11): { r: Vec3; v: Vec3 } {
  const coast = new PerturbedCoast(MU, () => hooks, { rtol, budget: 10_000_000 })
  const rr: Vec3 = [r[0], r[1], r[2]], vv: Vec3 = [v[0], v[1], v[2]]
  if (t1 > t0) coast.advance(t0, rr, vv, t1 - t0)
  return { r: rr, v: vv }
}

/** Earth-centred inertial derivatives with the perturbation hooks (the coast's equations, for event search). */
function inertialDerivs(hooks: readonly Perturbation[]) {
  const pR: Vec3 = [0, 0, 0], pV: Vec3 = [0, 0, 0], pA: Vec3 = [0, 0, 0]
  return (t: number, y: Float64Array, d: Float64Array) => {
    const x = y[0]!, yy = y[1]!, z = y[2]!
    const r2 = x * x + yy * yy + z * z
    const k = -MU / (r2 * Math.sqrt(r2))
    d[0] = y[3]!; d[1] = y[4]!; d[2] = y[5]!
    d[3] = k * x; d[4] = k * yy; d[5] = k * z
    pR[0] = x; pR[1] = yy; pR[2] = z
    pV[0] = y[3]!; pV[1] = y[4]!; pV[2] = y[5]!
    for (const p of hooks) {
      pA[0] = pA[1] = pA[2] = 0
      p.accel(pR, pV, t, pA)
      d[3] += pA[0]; d[4] += pA[1]; d[5] += pA[2]
    }
  }
}

/** Solve a 3×3 system A x = b (Cramer). */
function solve3(A: number[][], b: number[]): Vec3 | null {
  const det = (m: number[][]) =>
    m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) - m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) + m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!)
  const d = det(A)
  if (!Number.isFinite(d) || Math.abs(d) < 1e-300) return null
  const x: Vec3 = [0, 0, 0]
  for (let k = 0; k < 3; k++) {
    const M = A.map((row, i) => row.map((a, j) => (j === k ? b[i]! : a)))
    x[k] = det(M) / d
  }
  return x
}

/**
 * A trajectory correction by shooting on the full model: the Δv now (SI) that
 * puts the craft at rTarget at time tTarget (Newton on finite differences,
 * damped). Null when it does not converge or would cost more than maxDv.
 */
export function shootCorrection(r: Readonly<Vec3>, v: Readonly<Vec3>, t0: number, rTarget: Readonly<Vec3>, tTarget: number, hooks: readonly Perturbation[], maxDv = 30, tolM = 500): Vec3 | null {
  return finish(shootCorrectionSteps(r, v, t0, rTarget, tTarget, hooks, maxDv, tolM))
}

/** Run a step-wise solver to its end in one go (tests, tools). */
export function finish<T>(g: Generator<void, T, void>): T {
  for (;;) {
    const x = g.next()
    if (x.done) return x.value
  }
}

/** shootCorrection one propagation at a time: it yields after each, so the flight spreads the solve over frames. */
export function* shootCorrectionSteps(r: Readonly<Vec3>, v: Readonly<Vec3>, t0: number, rTarget: Readonly<Vec3>, tTarget: number, hooks: readonly Perturbation[], maxDv = 30, tolM = 500): Generator<void, Vec3 | null, void> {
  const r0: Vec3 = [r[0], r[1], r[2]], v0: Vec3 = [v[0], v[1], v[2]]
  let dv: Vec3 = [0, 0, 0]
  const miss = (d: Readonly<Vec3>) => sub(propagate(r0, add(v0, d), t0, tTarget, hooks).r, rTarget)
  let f = miss(dv)
  yield
  for (let it = 0; it < 12; it++) {
    if (len3(f) < tolM) return dv
    const h = 1e-3
    const J: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
    for (let k = 0; k < 3; k++) {
      const d: Vec3 = [dv[0], dv[1], dv[2]]
      d[k] = d[k]! + h
      const fk = miss(d)
      yield
      for (let i = 0; i < 3; i++) J[i]![k] = (fk[i]! - f[i]!) / h
    }
    const step = solve3(J, [-f[0], -f[1], -f[2]])
    if (!step) return null
    // Damped: halve the step until the miss shrinks.
    let k = 1
    let next = dv, fn = f
    for (let tries = 0; tries < 8; tries++, k /= 2) {
      next = add(dv, mul(step, k))
      fn = miss(next)
      yield
      if (len3(fn) < len3(f)) break
    }
    if (!(len3(fn) < len3(f))) return null
    dv = next
    f = fn
    if (len3(dv) > maxDv) return null
  }
  return len3(f) < tolM ? dv : null
}

// ---------------------------------------------------------------------------
// 9.1 · L1: shots from the parking orbit
// ---------------------------------------------------------------------------

export interface L1Shot {
  /** TLI, m/s; rotating-frame angle of the TLI point from the Earth–Moon line, rad. */
  tliMs: number
  phi: number
  /** Jacobi constant after the TLI (impulsive). */
  C: number
  /** Closest approach to L1, km, when (days after TLI), and the rotating speed there, m/s. */
  missKm: number
  tDays: number
  speedMs: number
}

/** Rotating state just after a tangential prograde TLI at angle φ from a circular parking orbit. */
function tliState(tliMs: number, phi: number, parkingKm: number): Float64Array {
  const r0 = (SYS.r1Km + parkingKm) / SYS.lengthKm
  const vc = Math.sqrt(SYS.gm1 / (r0 * SYS.lengthKm)) / SYS.speedKmS
  const vRot = vc + tliMs / 1000 / SYS.speedKmS - r0
  return new Float64Array([-MUX + r0 * Math.cos(phi), r0 * Math.sin(phi), 0, -vRot * Math.sin(phi), vRot * Math.cos(phi), 0])
}

/** One TLI shot in the CR3BP: the closest pass of L1 within 17 days. */
export function l1Shot(tliMs: number, phi: number, parkingKm = 200): L1Shot {
  const y = tliState(tliMs, phi, parkingKm)
  const C = jacobi(y, MUX)
  const f = cr3bpDerivs(MUX)
  const ode = new Dopri5(6, { rtol: 1e-10, atol: 1e-12 })
  const xL = LP.L1[0]
  const g = (_t: number, s: Float64Array) => (s[0]! - xL) * s[3]! + s[1]! * s[4]! + s[2]! * s[5]!
  const rE = SYS.r1Km / SYS.lengthKm
  const stop = (_t: number, s: Float64Array) => Math.hypot(s[0]! + MUX, s[1]!, s[2]!) < rE || Math.hypot(s[0]! - 1 + MUX, s[1]!, s[2]!) < SYS.r2Km / SYS.lengthKm || Math.hypot(s[0]!, s[1]!) > 3
  let best = { d: Infinity, t: 0, v: 0 }
  let t = 0
  const tMax = 4
  for (let k = 0; k < 40 && t < tMax; k++) {
    const te = ode.integrateToEvent(f, t, y, tMax, g, 1, 1e-9, stop)
    if (te === null) break
    t = te
    const d = Math.hypot(y[0]! - xL, y[1]!, y[2]!)
    if (d < best.d) best = { d, t, v: Math.hypot(y[3]!, y[4]!, y[5]!) }
  }
  return { tliMs, phi, C, missKm: best.d * SYS.lengthKm, tDays: (best.t * TU) / DAY, speedMs: best.v * VU }
}

const l1Cache = new Map<string, L1Shot>()

/** The best-timed TLI for this Δv: the angle φ whose arc passes closest to L1. */
export function l1Plan(tliMs: number, parkingKm = 200): L1Shot {
  const key = `${tliMs.toFixed(3)}|${parkingKm}`
  const hit = l1Cache.get(key)
  if (hit) return hit
  let best = l1Shot(tliMs, 0, parkingKm)
  const n = 90
  for (let i = 1; i < n; i++) {
    const s = l1Shot(tliMs, (2 * Math.PI * i) / n, parkingKm)
    if (s.missKm < best.missKm) best = s
  }
  // Golden-section refinement of φ about the best coarse angle.
  let a = best.phi - (2 * Math.PI) / n, b = best.phi + (2 * Math.PI) / n
  const gr = (Math.sqrt(5) - 1) / 2
  let c = b - gr * (b - a), d = a + gr * (b - a)
  let fc = l1Shot(tliMs, c, parkingKm), fd = l1Shot(tliMs, d, parkingKm)
  for (let i = 0; i < 30; i++) {
    if (fc.missKm < fd.missKm) {
      b = d; d = c; fd = fc; c = b - gr * (b - a); fc = l1Shot(tliMs, c, parkingKm)
    } else {
      a = c; c = d; fc = fd; d = a + gr * (b - a); fd = l1Shot(tliMs, d, parkingKm)
    }
  }
  for (const s of [fc, fd]) if (s.missKm < best.missKm) best = s
  best = { ...best, phi: ((best.phi % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) }
  l1Cache.set(key, best)
  return best
}

/** The TLI (impulsive) that opens the L1 gate: C after the burn equals C(L1). Bisection on the Jacobi constant. */
export function l1GateTli(parkingKm = 200): number {
  let lo = 3_000, hi = 3_200
  for (let i = 0; i < 50; i++) {
    const mid = 0.5 * (lo + hi)
    if (jacobi(tliState(mid, Math.PI, parkingKm), MUX) > C_L1) lo = mid
    else hi = mid
  }
  return 0.5 * (lo + hi)
}

export interface L1Best {
  /** Least TLI whose arc passes L1 within 1,000 km, m/s, and its shot. */
  tliMs: number
  shot: L1Shot
  /** TLI + arrival burn, m/s. */
  total: number
}

let l1BestCache: L1Best | null = null

/**
 * The planner's best arrival: the least TLI that reaches L1 (bisection), with the arrival burn its rotating speed.
 * With bestMs (the level's precomputed answer) only that one plan is solved.
 */
export function l1Best(parkingKm = 200, bestMs?: number): L1Best {
  if (bestMs !== undefined) {
    const shot = l1Plan(bestMs, parkingKm)
    return { tliMs: bestMs, shot, total: bestMs + shot.speedMs }
  }
  if (l1BestCache) return l1BestCache
  let lo = l1GateTli(parkingKm), hi = 3_160
  for (let i = 0; i < 9; i++) {
    const mid = 0.5 * (lo + hi)
    if (l1Plan(mid, parkingKm).missKm < 1_000) hi = mid
    else lo = mid
  }
  const shot = l1Plan(hi, parkingKm)
  l1BestCache = { tliMs: hi, shot, total: hi + shot.speedMs }
  return l1BestCache
}

// ---------------------------------------------------------------------------
// 9.2 · Halo: the reference orbit, its phases and the unstable mode
// ---------------------------------------------------------------------------

const HALO_SAMPLES = 512

export interface HaloReference {
  orbit: PeriodicOrbit
  /** Period, s; e-folding time of the unstable mode T/ln λ, s. */
  periodS: number
  eFoldS: number
  /** Rotating states at HALO_SAMPLES + 1 phases over one period. */
  samples: Float64Array[]
  /** Left unstable eigenvector of the monodromy carried to each phase (wᵀΦ(t,0)⁻¹), and the stable one. */
  wUnstable: Float64Array[]
  wStable: Float64Array[]
}

function invert6(m: ArrayLike<number>): Float64Array {
  const n = 6
  const a = Float64Array.from(m)
  const inv = new Float64Array(36)
  for (let i = 0; i < n; i++) inv[i * 7] = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]!) > Math.abs(a[p * n + c]!)) p = r
    for (let k = 0; k < n; k++) {
      let t = a[c * n + k]!; a[c * n + k] = a[p * n + k]!; a[p * n + k] = t
      t = inv[c * n + k]!; inv[c * n + k] = inv[p * n + k]!; inv[p * n + k] = t
    }
    const d = a[c * n + c]!
    for (let k = 0; k < n; k++) { a[c * n + k] = a[c * n + k]! / d; inv[c * n + k] = inv[c * n + k]! / d }
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = a[r * n + c]!
      for (let k = 0; k < n; k++) { a[r * n + k] = a[r * n + k]! - f * a[c * n + k]!; inv[r * n + k] = inv[r * n + k]! - f * inv[c * n + k]! }
    }
  }
  return inv
}

/** Dominant eigenvector of Mᵀ (left eigenvector of M) by power iteration; for the smallest eigenvalue, of (M⁻¹)ᵀ. */
function leftEigen(M: ArrayLike<number>): Float64Array {
  let w = new Float64Array([1, 0.5, 0.25, 0.125, 0.0625, 0.03])
  for (let it = 0; it < 300; it++) {
    const nw = new Float64Array(6)
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) nw[i] = nw[i]! + M[j * 6 + i]! * w[j]!
    const n = Math.hypot(...nw)
    w = nw.map((x) => x / n)
  }
  return w
}

const haloCache = new Map<string, HaloReference>()

/** The reference halo (haloOrbit) sampled over one period with its unstable (and stable) left eigenvectors. */
export function haloReference(which: 1 | 2, azKm: number): HaloReference {
  const key = `${which}|${azKm}`
  const hit = haloCache.get(key)
  if (hit) return hit
  const orbit = haloOrbit(SYS, which, azKm)
  const T = orbit.period
  const wu0 = leftEigen(orbit.monodromy)
  const ws0 = leftEigen(invert6(orbit.monodromy))
  const y = new Float64Array(42)
  y.set(orbit.state0)
  for (let i = 0; i < 6; i++) y[6 + i * 7] = 1
  const f = cr3bpStmDerivs(MUX)
  const ode = new Dopri5(42, { rtol: 1e-12, atol: 1e-14 })
  const samples: Float64Array[] = [], wUnstable: Float64Array[] = [], wStable: Float64Array[] = []
  let t = 0
  for (let k = 0; k <= HALO_SAMPLES; k++) {
    const tk = (k * T) / HALO_SAMPLES
    if (tk > t) {
      ode.integrate(f, t, y, tk)
      t = tk
    }
    samples.push(Float64Array.from(y.subarray(0, 6)))
    const Pinv = invert6(y.subarray(6, 42))
    const carry = (w0: Float64Array) => {
      const out = new Float64Array(6)
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) out[i] = out[i]! + Pinv[j * 6 + i]! * w0[j]!
      return out
    }
    wUnstable.push(carry(wu0))
    wStable.push(carry(ws0))
  }
  const periodS = T * TU
  const ref = { orbit, periodS, eFoldS: periodS / Math.log(orbit.lambdaMax), samples, wUnstable, wStable }
  haloCache.set(key, ref)
  return ref
}

/** The reference halo's rotating state at mission time t (s), exact: propagated from the nearest earlier sample. */
export function haloStateAt(ref: HaloReference, tS: number): { s: Float64Array; k: number } {
  const T = ref.orbit.period
  const ph = ((tS / TU) % T + T) % T
  const k = Math.min(HALO_SAMPLES - 1, Math.floor((ph / T) * HALO_SAMPLES))
  const s = Float64Array.from(ref.samples[k]!)
  const t0 = (k * T) / HALO_SAMPLES
  if (ph > t0) new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpDerivs(MUX), t0, s, ph)
  return { s, k }
}

/**
 * The station-keeping trim: the smallest velocity change (rotating,
 * nondimensional) that cancels the deviation's component along the unstable
 * mode, wᵀ(δ + [0, Δv]) = 0 → Δv = −(wᵀδ) w_v / |w_v|². With the stable
 * mode's w instead, it cancels a component that dies away by itself.
 */
export function haloTrim(dev: ArrayLike<number>, w: ArrayLike<number>): Vec3 {
  let c = 0
  for (let i = 0; i < 6; i++) c += w[i]! * dev[i]!
  const wv2 = w[3]! ** 2 + w[4]! ** 2 + w[5]! ** 2
  return [(-c * w[3]!) / wv2, (-c * w[4]!) / wv2, (-c * w[5]!) / wv2]
}

// ---------------------------------------------------------------------------
// 9.3 · Ballistic capture: the low-energy arcs and the Hohmann arc
// ---------------------------------------------------------------------------

/** A low-energy arc of the table (levels/wsbArcs.json, computed with lowEnergyLunarTransfer; act9.test.ts checks rows). */
export interface WsbRow {
  /** Sun angle from the Earth–Moon line at arrival, deg; lunar periapsis angle, rad (full precision). */
  sunDeg: number
  theta: number
  tli: number
  loi: number
  total: number
  tofDays: number
  maxKm: number
  e: number
}

export const WSB_ARCS: readonly WsbRow[] = wsbArcs as WsbRow[]
const SUN = sunModel(SYS)

export interface LunarArc {
  route: 'hohmann' | 'wsb'
  /** Rotating states at the Earth perigee (departure) and at the lunar periapsis (arrival, τ = 0). */
  departure: Float64Array
  arrival: Float64Array
  /** Nondimensional time of flight; Sun angle at arrival (rad). */
  tof: number
  sunPhase: number
  /** Impulsive budget, m/s; time of flight, days. */
  tliMs: number
  loiMs: number
  tofDays: number
  /** Launch day of the level (days after its day 0). */
  day: number
  /** Farthest from Earth, km. */
  maxKm: number
}

/** Periapsis speed at the Moon for a 100 km arrival (nondim), as a fraction of escape. */
function periapsisSpeed(lloKm: number, fraction: number) {
  const rp = (SYS.r2Km + lloKm) / SYS.lengthKm
  return { rp, vIn: fraction * (Math.sqrt((2 * SYS.gm2) / (rp * SYS.lengthKm)) / SYS.speedKmS) }
}

/** The launch day (days after day 0) of an arc leaving with the Sun at departure angle φ_d. */
function dayOf(sunDepart: number, epochSun: number): number {
  const synodic = (2 * Math.PI) / -SUN.rate
  // The Sun's angle falls by |rate| per unit time in the rotating frame.
  const dt = (((epochSun - sunDepart) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return ((dt / -SUN.rate) * TU) / DAY % ((synodic * TU) / DAY)
}

function finishArc(route: LunarArc['route'], arrival: Float64Array, sunPhase: number, lloKm: number, parkingKm: number, epochSun: number, tMax: number, tSkip: number, maxKm: number): LunarArc | null {
  const f = bicircularDerivs(MUX, SUN, sunPhase)
  const back = backToEarthPerigee(f, MUX, arrival, tMax, 0.06, tSkip)
  if (!back) return null
  const rPark = (SYS.r1Km + parkingKm) / SYS.lengthKm
  if (Math.abs(back.r - rPark) * SYS.lengthKm > 2) return null
  const dep = back.state
  const vDep = Math.hypot(dep[3]! - dep[1]!, dep[4]! + dep[0]! + MUX, dep[5]!) * SYS.speedKmS
  const tliMs = (vDep - Math.sqrt(SYS.gm1 / (back.r * SYS.lengthKm))) * 1000
  const rp = (SYS.r2Km + lloKm) / SYS.lengthKm
  const vIn = Math.hypot(arrival[3]! - arrival[1]!, arrival[4]! + arrival[0]! - 1 + MUX, arrival[5]!) * SYS.speedKmS
  const loiMs = (vIn - Math.sqrt(SYS.gm2 / (rp * SYS.lengthKm))) * 1000
  const tof = -back.t
  return {
    route, departure: dep, arrival, tof, sunPhase, tliMs, loiMs, tofDays: (tof * TU) / DAY,
    day: dayOf(sunPhase - SUN.rate * tof, epochSun), maxKm: maxKm || back.maxR1 * SYS.lengthKm,
  }
}

const arcCache = new Map<string, LunarArc | null>()

/** The low-energy arc of table row i: shot backward from its lunar periapsis on the bicircular model. */
export function wsbArc(i: number, lloKm = 100, parkingKm = 200, epochSunDeg = 0): LunarArc | null {
  const key = `w|${i}|${lloKm}|${parkingKm}|${epochSunDeg}`
  if (arcCache.has(key)) return arcCache.get(key)!
  const row = WSB_ARCS[i]
  let arc: LunarArc | null = null
  if (row) {
    const { rp, vIn } = periapsisSpeed(lloKm, 0.995)
    const sunPhase = (row.sunDeg * Math.PI) / 180
    arc = finishArc('wsb', lunarPeriapsisState(MUX, rp, row.theta, vIn), sunPhase, lloKm, parkingKm, (epochSunDeg * Math.PI) / 180, 35, 2, row.maxKm)
  }
  arcCache.set(key, arc)
  return arc
}

/**
 * The Hohmann-like arc in the same model: arriving at the lunar periapsis
 * with the patched-conic excess speed, shot backward to a 200 km perigee
 * (a scan of the periapsis angle, bisection on the perigee radius), the
 * Sun where it is on the launch day of arc i.
 */
export function hohmannArc(i: number, lloKm = 100, parkingKm = 200, epochSunDeg = 0): LunarArc | null {
  const key = `h|${i}|${lloKm}|${parkingKm}|${epochSunDeg}`
  if (arcCache.has(key)) return arcCache.get(key)!
  const w = wsbArc(i, lloKm, parkingKm, epochSunDeg)
  const h = hohmannLunarTransfer(parkingKm, lloKm, SYS)
  const vArr = h.loi + Math.sqrt(SYS.gm2 / (SYS.r2Km + lloKm))
  const vEsc = Math.sqrt((2 * SYS.gm2) / (SYS.r2Km + lloKm))
  const { rp, vIn } = periapsisSpeed(lloKm, vArr / vEsc)
  // The Sun at arrival: the launch day's Sun angle moved on by the ~5 days of flight.
  const tof0 = (h.tofDays * DAY) / TU
  const sunDepart = w ? w.sunPhase - SUN.rate * w.tof : 0
  const sunPhase = sunDepart + SUN.rate * tof0
  const f = bicircularDerivs(MUX, SUN, sunPhase)
  const rPark = (SYS.r1Km + parkingKm) / SYS.lengthKm
  const perigee = (theta: number) => backToEarthPerigee(f, MUX, lunarPeriapsisState(MUX, rp, theta, vIn), 2.5, 0.06, 0.3)
  let arc: LunarArc | null = null
  let prev: { th: number; r: number } | null = null
  const n = 72
  for (let k = 0; k <= n && !arc; k++) {
    const th = (2 * Math.PI * k) / n
    const p = perigee(th)
    const cur = p ? { th, r: p.r } : null
    if (prev && cur && (prev.r - rPark) * (cur.r - rPark) < 0) {
      let lo = prev.th, hi = cur.th, flo = prev.r - rPark
      for (let it = 0; it < 60; it++) {
        const mid = 0.5 * (lo + hi)
        const q = perigee(mid)
        if (!q) break
        const fm = q.r - rPark
        if (Math.abs(fm) * SYS.lengthKm < 0.01) { lo = hi = mid; break }
        if (fm * flo < 0) hi = mid
        else { lo = mid; flo = fm }
      }
      const cand = finishArc('hohmann', lunarPeriapsisState(MUX, rp, 0.5 * (lo + hi), vIn), sunPhase, lloKm, parkingKm, (epochSunDeg * Math.PI) / 180, 2.5, 0.3, 0)
      // Prograde about the Earth (the parking orbit's sense).
      if (cand) {
        const d = cand.departure
        const hz = (d[0]! + MUX) * (d[4]! + d[0]! + MUX) - d[1]! * (d[3]! - d[1]!)
        if (hz > 0) arc = cand
      }
    }
    prev = cur
  }
  arcCache.set(key, arc)
  return arc
}

/** The arc the player chose (route and launch day). */
export function captureArc(spec: ThreeBodySpec, choice: FieldChoice = {}): LunarArc | null {
  const c = spec.capture!
  const route = choice.route ?? c.defaultRoute
  const i = Math.min(WSB_ARCS.length - 1, Math.max(0, Math.round(choice.arc ?? c.defaultArc)))
  return route === 'hohmann' ? hohmannArc(i, c.lloKm, spec.parkingKm, c.epochSunDeg) : wsbArc(i, c.lloKm, spec.parkingKm, c.epochSunDeg)
}

/** The planner's least low-energy budget over the table, m/s (the table's own totals; act9.test checks the arcs reproduce them). */
export function wsbBest(_spec: ThreeBodySpec): number {
  return Math.min(...WSB_ARCS.map((r) => r.total)) * 1000
}

// ---------------------------------------------------------------------------
// Choices and the Need budget
// ---------------------------------------------------------------------------

const clamp = (x: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, x !== undefined && Number.isFinite(x) ? x : d))

export function tliOf(spec: ThreeBodySpec, c: FieldChoice = {}): number {
  const t = spec.tli!
  return clamp(c.tliMs, t.minMs, t.maxMs, t.defaultMs)
}

export function trimDaysOf(spec: ThreeBodySpec, c: FieldChoice = {}): number {
  const h = spec.halo!
  if (c.trimDays === 0) return 0
  return clamp(c.trimDays, h.minDays, h.maxDays, h.defaultDays)
}

export function threeBodyNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  const spec = level.threeBody
  if (!spec) return null
  const loss = level.lossAllowanceKmS * 1000
  if (spec.kind === 'l1') {
    const shot = l1Plan(tliOf(spec, plan), spec.parkingKm)
    const ideal = shot.tliMs + shot.speedMs
    return { kind: 'voyage', ideal, losses: loss, spin: 0, total: ideal + loss, burns: [shot.tliMs, shot.speedMs] }
  }
  if (spec.kind === 'capture') {
    const a = captureArc(spec, plan)
    const ideal = a ? a.tliMs + a.loiMs : NaN
    return { kind: 'voyage', ideal, losses: loss, spin: 0, total: ideal + loss, burns: a ? [a.tliMs, a.loiMs] : [] }
  }
  // Station keeping: what the trims will cost is measured, not foreseen.
  return { kind: 'voyage', ideal: 0, losses: loss, spin: 0, total: loss }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/** Mission time of the TLI (centre of the burn): the flight starts in the parking orbit half an hour before. */
export const TLI_AT = 1_800

/** A circular parking orbit through (r, along v̂) moved back by dt (two-body: the Moon's pull over half an hour is trimmed by the correction). */
function parkingStart(r: Readonly<Vec3>, vDir: Readonly<Vec3>, dt: number): { r: Vec3; v: Vec3 } {
  const R = len3(r)
  const vc = Math.sqrt(MU / R)
  const n = vc / R
  const h = unit(cross3(r, vDir))
  // Rotate back about h by n·dt.
  const th = -n * dt
  const u = unit(r), w = unit(cross3(h, u))
  const p = add(mul(u, Math.cos(th)), mul(w, Math.sin(th)))
  const vv = add(mul(u, -Math.sin(th)), mul(w, Math.cos(th)))
  return { r: mul(p, R), v: mul(vv, vc) }
}

export interface ThreeBodySetup {
  spec: ThreeBodySpec
  /** Frame angle at mission time 0 (τ₀), and the Sun's angle there (9.3). */
  tau0: number
  sunPhase0: number | null
  l1?: L1Shot
  halo?: HaloReference
  arc?: LunarArc | null
  choice: FieldChoice
}

export function threeBodySetup(level: LevelMeta, plan: FlightPlanChoice = {}): FieldSetup | null {
  const spec = level.threeBody
  if (!spec) return null
  const parkingKm = spec.parkingKm ?? 200
  let tau0 = 0
  let sunPhase0: number | null = null
  let start: { r: Vec3; v: Vec3 }
  let keep: FieldSetup['keep'] = 'kick'
  const setup: ThreeBodySetup = { spec, tau0, sunPhase0, choice: { ...plan } }
  if (spec.kind === 'l1') {
    const shot = l1Plan(tliOf(spec, plan), parkingKm)
    setup.l1 = shot
    // τ at the TLI is 0: the TLI point sits at angle φ in the frame then.
    tau0 = -TLI_AT / TU
    const s = toInertial(tliState(shot.tliMs, shot.phi, parkingKm), 0)
    start = parkingStart(s.r, s.v, TLI_AT)
  } else if (spec.kind === 'halo') {
    const h = spec.halo!
    const ref = haloReference(h.which, h.azKm)
    setup.halo = ref
    const s0 = Float64Array.from(ref.orbit.state0)
    // The insertion error: along the rotating ẏ (the halo's speed at the x–z crossing).
    s0[4] = s0[4]! + h.errorMs / VU
    start = toInertial(s0, 0)
    keep = 'none'
  } else {
    const arc = captureArc(spec, plan)
    setup.arc = arc
    if (!arc) return null
    // τ = 0 at the lunar periapsis; the TLI is at τ = −tof.
    tau0 = -arc.tof - TLI_AT / TU
    sunPhase0 = arc.sunPhase + SUN.rate * tau0
    const s = toInertial(arc.departure, -arc.tof)
    start = parkingStart(s.r, s.v, TLI_AT)
  }
  setup.tau0 = tau0
  setup.sunPhase0 = sunPhase0
  return {
    sim: {},
    r: start.r,
    v: start.v,
    keep,
    create: (sim) => new ThreeBodyFlight(level, sim, setup),
  }
}

// ---------------------------------------------------------------------------
// The flight
// ---------------------------------------------------------------------------

type BurnKind = 'tli' | 'tcm' | 'arrive' | 'loi' | 'trim'

interface TbBurn {
  kind: BurnKind
  /** Centre (impulsive point) of the burn, mission s; the planned Δv (m/s) sets when it lights. */
  at: number
  planned: number
  /** Fixed target velocity (corrections and trims, set when they start), inertial m/s. */
  target?: Vec3
  done?: boolean
  dv?: number
  skipped?: boolean
  /** LOI: its time re-predicted from the flight's own state two hours out. */
  refined?: boolean
}

/** 9.3: the LOI time is re-predicted this long before the periapsis (a short shot on the full model). */
const LOI_REFINE = 7_200

/** Light this long before a burn to point the nose, s. */
const POINT_LEAD = 45
const VGO_DONE = 0.02
const RCS_DONE = 2e-3
const TRAIL_DT_TAU = 0.004
const TRAIL_MAX = 6_000
/** A correction worth flying, m/s. */
const TCM_MIN = 0.05

export class ThreeBodyFlight implements FieldFlight {
  readonly level = 'IX' as const
  readonly lvl: LevelMeta
  readonly spec: ThreeBodySpec
  readonly sim: Simulation
  readonly setup: ThreeBodySetup
  readonly hooks: Perturbation[]
  readonly burns: TbBurn[] = []
  burnIndex = 0
  burning = false
  private lastVgo = Infinity
  /** A correction being solved, one propagation per frame. */
  private solver: Generator<void, Vec3 | null, void> | null = null
  private burnDir: Vec3 | null = null
  private burnStartDv = 0
  private burnStartMass = 0
  /** 9.2: trims flown, their Δv (m/s), the largest deviation (m), the last trim (mission s). */
  trims = 0
  trimDv = 0
  maxDevM = 0
  lastTrimT: number | null = null
  /** 9.2: 'unstable' cancels the growing mode; 'stable' the decaying one (it does nothing: a test of the lesson). */
  trimMode: 'unstable' | 'stable' = 'unstable'
  private readonly rng: Rng | null = null
  /** 9.1/9.3: arrival read-outs; 9.3 the Moon-centred periapsis seen. */
  arrived: { rangeM: number; speedMs: number } | null = null
  lunar: { peAlt: number; apAlt: number; e: number } | null = null
  minMoonAlt = Infinity
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  private readonly trail: number[] = []
  private nextTrailTau = -Infinity
  private zvcCache: { C: number; seg: Float32Array } | null = null
  private sceneVersion = 0
  private readonly haloLine: Float32Array | null = null
  private readonly best: number

  constructor(level: LevelMeta, sim: Simulation, setup: ThreeBodySetup) {
    this.lvl = level
    this.spec = setup.spec
    this.sim = sim
    this.setup = setup
    const tau0 = setup.tau0
    this.hooks = [{ id: 'moon', accel: moonPerturbation(SYS, tau0) }]
    if (setup.sunPhase0 !== null) this.hooks.push({ id: 'sun', accel: sunPerturbation(SYS, setup.sunPhase0, tau0) })
    sim.perturbations = this.hooks
    sim.coaster = new PerturbedCoast(sim.env.mu, () => sim.perturbations, { onStep: (t, y) => this.sample(t, [y[0]!, y[1]!, y[2]!], [y[3]!, y[4]!, y[5]!]) })
    sim.setThrottle(0)
    this.best = this.spec.kind === 'l1' ? l1Best(this.spec.parkingKm, this.spec.tli?.bestMs).total : this.spec.kind === 'capture' ? wsbBest(this.spec) : 0
    const s = sim.state
    if (this.spec.kind === 'l1' && setup.l1) {
      const shot = setup.l1
      const arr = TLI_AT + shot.tDays * DAY
      this.burns.push({ kind: 'tli', at: TLI_AT, planned: shot.tliMs }, { kind: 'tcm', at: TLI_AT + DAY, planned: 0 }, { kind: 'tcm', at: arr - 2 * DAY, planned: 0 }, { kind: 'arrive', at: arr, planned: shot.speedMs })
    } else if (this.spec.kind === 'capture' && setup.arc) {
      const a = setup.arc
      const arr = TLI_AT + a.tof * TU
      this.burns.push({ kind: 'tli', at: TLI_AT, planned: a.tliMs })
      if (a.route === 'wsb') this.burns.push({ kind: 'tcm', at: TLI_AT + 2 * DAY, planned: 0 }, { kind: 'tcm', at: TLI_AT + 30 * DAY, planned: 0 }, { kind: 'tcm', at: arr - 4 * DAY, planned: 0 })
      else this.burns.push({ kind: 'tcm', at: TLI_AT + 0.5 * DAY, planned: 0 }, { kind: 'tcm', at: arr - 0.6 * DAY, planned: 0 })
      this.burns.push({ kind: 'loi', at: arr, planned: a.loiMs })
    } else if (this.spec.kind === 'halo' && setup.halo) {
      const h = this.spec.halo!
      this.rng = new Rng(h.seed)
      const days = trimDaysOf(this.spec, setup.choice)
      const goal = this.lvl.goal as StationGoal
      if (days > 0) for (let t = days * DAY; t < goal.days * DAY - 1; t += days * DAY) this.burns.push({ kind: 'trim', at: t, planned: 0 })
      // Station keeping holds one attitude: the RCS quads push along any axis.
      sim.setPitchTarget(0)
      sim.setYawTarget(0)
      s.attitude.rollTarget = 0
      s.guided = true
      sim.targetQuat(s.q)
      sim.setThrottle(1)
      this.haloLine = this.buildHaloLine(setup.halo)
    }
  }

  // -------------------------------------------------------------------------
  // Frames
  // -------------------------------------------------------------------------

  /** Frame angle τ at mission time t. */
  tau(t = this.sim.state.t): number {
    return this.setup.tau0 + t / TU
  }

  rot(): Float64Array {
    const s = this.sim.state
    return toRotating(s.r, s.v, this.tau())
  }

  jacobi(): number {
    return jacobi(this.rot(), MUX)
  }

  l1Inertial(): Vec3 {
    return toInertial([LP.L1[0], 0, 0, 0, 0, 0], this.tau()).r
  }

  moon(t = this.sim.state.t) {
    return moonAt(this.tau(t))
  }

  /** Moon-centred state and its osculating elements. */
  moonRelative() {
    const s = this.sim.state
    const m = this.moon()
    const r = sub(s.r, m.r), v = sub(s.v, m.v)
    const el = elementsFromState(r, v, MU_MOON, 0)
    return { r, v, el, alt: len3(r) - R_MOON }
  }

  /** 9.2: the deviation from the reference halo now: rotating nondim δ and its size (m, m/s). */
  haloDeviation(): { dev: Float64Array; k: number; rM: number; vMs: number } {
    const ref = this.setup.halo!
    const x = this.rot()
    const { s, k } = haloStateAt(ref, this.sim.state.t)
    const dev = new Float64Array(6)
    for (let i = 0; i < 6; i++) dev[i] = x[i]! - s[i]!
    return { dev, k, rM: Math.hypot(dev[0]!, dev[1]!, dev[2]!) * LU, vMs: Math.hypot(dev[3]!, dev[4]!, dev[5]!) * VU }
  }

  // -------------------------------------------------------------------------
  // Burns
  // -------------------------------------------------------------------------

  private get current(): TbBurn | undefined {
    return this.burns[this.burnIndex]
  }

  /** Acceleration of the departure stage at full thrust now, m/s². */
  private engineAccel(): number {
    const spec = this.sim.stageSpec('kick')
    return spec ? spec.thrustVac / this.sim.mass() : 0
  }

  /** When a burn lights: half its planned duration before its centre (corrections and trims: at it). */
  private lightAt(b: TbBurn): number {
    if (b.kind === 'trim' || b.kind === 'tcm') return b.at
    const spec = this.sim.stageSpec('kick')
    if (!spec) return b.at
    const ve = spec.engine.ispVac * G0
    const dur = (this.sim.mass() / spec.mdot) * (1 - Math.exp(-b.planned / ve))
    return b.at - dur / 2
  }

  /** Velocity still to gain for a burn now, inertial m/s (null: nothing to fly). */
  private vgo(b: TbBurn): Vec3 | null {
    const s = this.sim.state
    if (b.target) return sub(b.target, s.v)
    if (b.kind === 'tli') {
      // Along the velocity until the two-body energy about Earth reaches the planned arc's.
      const eps = this.tliEnergy()
      const r = len3(s.r)
      const vReq = Math.sqrt(Math.max(0, 2 * (eps + MU / r)))
      const d = vReq - len3(s.v)
      return d > 0 ? mul(unit(s.v), d) : [0, 0, 0]
    }
    if (b.kind === 'arrive') return sub(corotating(s.r), s.v)
    if (b.kind === 'loi') {
      const m = this.moon()
      const r = sub(s.r, m.r), v = sub(s.v, m.v)
      const h = unit(cross3(r, v))
      const vc = Math.sqrt(MU_MOON / len3(r))
      return sub(add(m.v, mul(unit(cross3(h, r)), vc)), s.v)
    }
    return null
  }

  /** Two-body specific energy about Earth of the planned post-TLI state, J/kg. */
  private tliEnergy(): number {
    const sp = this.spec
    const st = sp.kind === 'l1' ? toInertial(tliState(this.setup.l1!.tliMs, this.setup.l1!.phi, sp.parkingKm ?? 200), 0) : toInertial(this.setup.arc!.departure, -this.setup.arc!.tof)
    return dot3(st.v, st.v) / 2 - MU / len3(st.r)
  }

  /**
   * The correction now, step-wise (one propagation per frame, see beforeStep):
   * 9.1 a shot to L1 at the planned arrival time; 9.3 to the planned lunar periapsis.
   */
  private correctionSteps(): Generator<void, Vec3 | null, void> {
    const s = this.sim.state
    if (this.spec.kind === 'l1') {
      const arr = this.burns.find((x) => x.kind === 'arrive')!
      const aim = toInertial([LP.L1[0], 0, 0, 0, 0, 0], this.tau(arr.at)).r
      return shootCorrectionSteps(s.r, s.v, s.t, aim, arr.at, this.hooks, 20, 2_000)
    }
    // To the Moon: aim the lunar periapsis, not a point at a fixed time (the arrival time is free).
    return this.periapsisSteps()
  }

  /**
   * 9.3: the closest pass of the Moon on the full model from (r, v) at t: its
   * time and the signed periapsis distance s = (r × v)_z / |v| (Moon-centred,
   * m; the sign is the sense of the pass), searched within ±4 days of tGuess.
   */
  private closestPass(r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, tGuess: number): { t: number; s: number } {
    const f = inertialDerivs(this.hooks)
    const ode = new Dopri5(6, { rtol: 1e-11, atol: 1e-6, maxSteps: 1e7 })
    const y = new Float64Array([r0[0], r0[1], r0[2], v0[0], v0[1], v0[2]])
    let t = t0
    const tStart = Math.max(t0, tGuess - 4 * DAY)
    if (tStart > t) t = ode.integrate(f, t, y, tStart)
    const rel = (tt: number, yy: Float64Array) => {
      const m = this.moon(tt)
      return { r: [yy[0]! - m.r[0], yy[1]! - m.r[1], yy[2]! - m.r[2]] as Vec3, v: [yy[3]! - m.v[0], yy[4]! - m.v[1], yy[5]! - m.v[2]] as Vec3 }
    }
    const signed = (tt: number, yy: Float64Array) => {
      const q = rel(tt, yy)
      return cross3(q.r, q.v)[2] / len3(q.v)
    }
    // The first Moon-centred periapsis (r·v rising through zero) in the window; else the nearest point seen.
    let best = { t, s: signed(t, y), d: len3(rel(t, y).r) }
    const te = ode.integrateToEvent(f, t, y, tGuess + 4 * DAY, (tt, yy) => {
      const q = rel(tt, yy)
      const d = len3(q.r)
      if (d < best.d) best = { t: tt, s: signed(tt, yy), d }
      return dot3(q.r, q.v)
    }, 1, 1e-3)
    if (te !== null) return { t: te, s: signed(te, y) }
    return { t: best.t, s: best.s }
  }

  /**
   * 9.3 correction: the least Δv now that puts the lunar periapsis at the
   * planned radius on the planned side (Newton on the signed periapsis
   * distance, minimum norm over the three components, damped). The LOI is
   * moved to the predicted periapsis time.
   */
  private *periapsisSteps(): Generator<void, Vec3 | null, void> {
    const s = this.sim.state
    const loi = this.burns.find((x) => x.kind === 'loi')!
    const arr = this.setup.arc!.arrival
    // The planned pass: its sense from the rotating-frame arrival state (Moon-centred angular momentum).
    const hz = (arr[0]! - 1 + MUX) * (arr[4]! + arr[0]! - 1 + MUX) - arr[1]! * (arr[3]! - arr[1]!)
    const target = Math.sign(hz) * (R_MOON + this.spec.capture!.lloKm * 1000)
    const r0: Vec3 = [s.r[0], s.r[1], s.r[2]], v0: Vec3 = [s.v[0], s.v[1], s.v[2]], t0 = s.t, tGuess = loi.at
    const at = (dv: Readonly<Vec3>) => this.closestPass(r0, add(v0, dv), t0, tGuess)
    let dv: Vec3 = [0, 0, 0]
    let p = at(dv)
    yield
    let g = p.s - target
    const tol = 2_000
    for (let it = 0; it < 10 && Math.abs(g) > tol; it++) {
      const h = 1e-3
      const J: Vec3 = [0, 0, 0]
      for (let k = 0; k < 3; k++) {
        const d: Vec3 = [dv[0], dv[1], dv[2]]
        d[k] = d[k]! + h
        J[k] = (at(d).s - p.s) / h
        yield
      }
      const jj = dot3(J, J)
      if (!(jj > 0)) return null
      const step = mul(J, -g / jj)
      let k = 1, next = dv, pn = p
      for (let tries = 0; tries < 8; tries++, k /= 2) {
        next = add(dv, mul(step, k))
        pn = at(next)
        yield
        if (Math.abs(pn.s - target) < Math.abs(g)) break
      }
      if (!(Math.abs(pn.s - target) < Math.abs(g))) return null
      dv = next
      p = pn
      g = p.s - target
      if (len3(dv) > 60) return null
    }
    if (Math.abs(g) > tol) return null
    loi.at = p.t
    return dv
  }

  private trimTarget(): Vec3 {
    const s = this.sim.state
    const h = this.spec.halo!
    const { dev, k } = this.haloDeviation()
    // The navigation knows the velocity to σ per axis (seeded): the trim is aimed on the estimate.
    const sig = h.sigmaMs / VU
    for (let i = 3; i < 6; i++) dev[i] = dev[i]! + sig * this.rng!.gauss()
    const w = (this.trimMode === 'stable' ? this.setup.halo!.wStable : this.setup.halo!.wUnstable)[k]!
    const u = haloTrim(dev, w)
    // Rotating Δv (nondim) → inertial SI: the same vector turned by the frame angle.
    const th = this.tau()
    const c = Math.cos(th), sn = Math.sin(th)
    const dvI: Vec3 = [VU * (c * u[0] - sn * u[1]), VU * (sn * u[0] + c * u[1]), VU * u[2]]
    return add(s.v, dvI)
  }

  private startBurn(b: TbBurn) {
    const sim = this.sim
    this.burning = true
    this.lastVgo = Infinity
    const v0 = this.vgo(b)
    this.burnDir = v0 && len3(v0) > 0 ? unit(v0) : null
    this.burnStartDv = sim.state.dvSpent
    this.burnStartMass = sim.mass()
    if (b.kind === 'trim') {
      sim.mark('rcs-on', { stage: 'sat', m0: this.burnStartMass })
      return
    }
    if (!sim.state.stages.kick.ignited) sim.ignite()
    sim.setThrottle(1)
  }

  private endBurn() {
    const sim = this.sim
    const b = this.current
    this.burning = false
    if (b) {
      b.done = true
      b.dv = sim.state.dvSpent - this.burnStartDv
      if (b.kind === 'trim') {
        sim.setTranslation([0, 0, 0])
        sim.mark('rcs-off', { stage: 'sat', m0: this.burnStartMass, mf: sim.mass() })
        this.trims++
        this.trimDv += b.dv
        this.lastTrimT = sim.state.t
      } else sim.setThrottle(0)
      if (b.kind === 'arrive' || b.kind === 'loi') this.onArrival(b)
    }
    this.burnIndex++
  }

  private skip(b: TbBurn) {
    b.skipped = true
    this.burnIndex++
  }

  beforeStep(dt: number, _input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (this.result || s.crashed || s.aborted) {
      if (this.burning) this.endBurn()
      return
    }
    const b = this.current
    if (!b) return
    if (!this.burning) {
      if (b.kind === 'loi' && !b.refined && s.t >= b.at - LOI_REFINE) {
        // The periapsis from where the craft really is: the corrections' small execution errors move it by seconds.
        b.refined = true
        b.at = this.closestPass(s.r, s.v, s.t, b.at).t
      }
      const at = this.lightAt(b)
      if (s.t < at - POINT_LEAD) return
      if (b.kind === 'trim') {
        if (s.t < at) return
        b.target = this.trimTarget()
        if (len3(sub(b.target, s.v)) < RCS_DONE) return this.skip(b)
        this.startBurn(b)
      } else {
        if (b.kind === 'tcm' && !b.target && s.t >= at) {
          // One propagation of the solve per frame (warp held at 1× meanwhile): no frame waits for the whole shot.
          if (!this.solver) this.solver = this.correctionSteps()
          const x = this.solver.next()
          if (!x.done) return
          this.solver = null
          const dv = x.value
          if (!dv || len3(dv) < TCM_MIN) return this.skip(b)
          b.target = add(s.v, dv)
        }
        // Nowhere near L1 when the arrival is due: nothing to stop at, keep the propellant.
        if (b.kind === 'arrive' && s.t >= at && this.lvl.goal.type === 'libration' && len3(sub(s.r, this.l1Inertial())) > 4 * this.lvl.goal.rangeMaxKm * 1000) return this.skip(b)
        const v = this.vgo(b)
        if (b.kind === 'tcm' && !b.target) return
        if (!v) return this.skip(b)
        // Point the nose along the burn; light when on it and due.
        if (len3(v) > 1e-6) sim.setTargetDirection(unit(v))
        s.guided = true
        if (s.t < at || angle3(sim.axis(), unit(v)) > 1 * (Math.PI / 180)) return
        if (s.stages.kick.fuel <= 0 || !s.stages.kick.attached) return this.skip(b)
        this.startBurn(b)
      }
    }
    const v = this.vgo(b)
    if (!v) return this.endBurn()
    const L = len3(v)
    if (b.kind === 'trim') {
      if (L < RCS_DONE || s.stages.sat.fuel <= 0) return this.endBurn()
      this.rcsCommand(v, dt)
      return
    }
    s.guided = true
    const aT = this.engineAccel()
    // Done: gained to within VGO_DONE, or through it (what is left points back along the burn).
    const through = this.burnDir !== null && dot3(v, this.burnDir) <= 0
    if (L < VGO_DONE || through || L > this.lastVgo + aT * dt + 0.01 || s.stages.kick.fuel <= 0) return this.endBurn()
    this.lastVgo = L
    sim.setTargetDirection(unit(v))
    // The tail: never more than this frame's step can take, so the cut-off lands on the Δv.
    const tail = aT * 2
    sim.setThrottle(Math.min(1, Math.max(0.02, Math.min(L / tail, L / Math.max(1e-9, aT * dt)))))
  }

  /** RCS: an inertial acceleration that gains v in one step, clipped to what the quads give. */
  private rcsCommand(v: Readonly<Vec3>, dt: number) {
    const s = this.sim.state
    const m = this.sim.mass()
    const a = mul(v, 1 / dt)
    const b = quatRotateInv(s.q, a)
    const u: Vec3 = [(b[0] * m) / RCS_AXIS_FORCE[0], (b[1] * m) / RCS_AXIS_FORCE[1], (b[2] * m) / RCS_AXIS_FORCE[2]]
    const k = Math.max(Math.abs(u[0]), Math.abs(u[1]), Math.abs(u[2]))
    if (k > 1) for (let i = 0; i < 3; i++) u[i] = u[i]! / k
    this.sim.setTranslation(u)
  }

  private onArrival(b: TbBurn) {
    const s = this.sim.state
    if (b.kind === 'arrive') {
      const rangeM = len3(sub(s.r, this.l1Inertial()))
      const speedMs = len3(sub(s.v, corotating(s.r)))
      this.arrived = { rangeM, speedMs }
    } else {
      const m = this.moonRelative()
      this.lunar = { peAlt: m.el.rp - R_MOON, apAlt: m.el.e < 1 ? m.el.ra - R_MOON : Infinity, e: m.el.e }
    }
  }

  nextEvent(): number {
    const b = this.current
    if (!b || this.result) return Infinity
    if (this.burning || this.solver) return this.sim.state.t
    if (b.kind === 'loi' && !b.refined) return Math.min(this.lightAt(b) - POINT_LEAD, b.at - LOI_REFINE)
    return this.lightAt(b) - POINT_LEAD
  }

  maxWarp(w: number): number {
    if (this.solver) return 1
    // A burn at 20×; its last two seconds of thrust (and every small correction) at 1×, so the cut-off lands on the Δv.
    if (!this.burning) return w
    return Math.min(w, this.current?.kind !== 'trim' && this.lastVgo < 2 * this.engineAccel() ? 1 : 20)
  }

  afterStep() {
    this.watch()
  }

  afterCoast() {
    this.watch()
  }

  /** The trail in the rotating frame: a point every TRAIL_DT_TAU (from each frame and from the coast's own steps). */
  private sample(t: number, r: Readonly<Vec3>, v: Readonly<Vec3>) {
    const tau = this.tau(t)
    if (tau >= this.nextTrailTau) {
      this.nextTrailTau = tau + TRAIL_DT_TAU
      const x = toRotating(r, v, tau)
      this.trail.push(x[0]!, x[1]!, x[2]!)
      if (this.trail.length > TRAIL_MAX * 3) {
        // Keep every other point of the older half: the path stays, thinned.
        const half = Math.floor(this.trail.length / 6) * 3
        const old = this.trail.splice(0, half)
        const thin: number[] = []
        for (let i = 0; i < old.length; i += 6) thin.push(old[i]!, old[i + 1]!, old[i + 2]!)
        this.trail.unshift(...thin)
      }
    }
  }

  private watch() {
    const s = this.sim.state
    this.sample(s.t, s.r, s.v)
    if (this.spec.kind === 'halo' && this.setup.halo) {
      const d = this.haloDeviation()
      if (d.rM > this.maxDevM) this.maxDevM = d.rM
    }
    if (this.spec.kind === 'capture') {
      const alt = len3(sub(s.r, this.moon().r)) - R_MOON
      if (alt < this.minMoonAlt) this.minMoonAlt = alt
    }
    this.judge()
  }

  private judge() {
    if (this.result) return
    const s = this.sim.state
    const g = this.lvl.goal
    const days = s.t / DAY
    if (g.type === 'libration') {
      if (this.arrived) {
        const ok = this.arrived.rangeM <= g.rangeMaxKm * 1000 && this.arrived.speedMs <= g.speedMaxMs
        this.result = ok ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'missed-l1' }
        return
      }
      const arr = this.burns.find((b) => b.kind === 'arrive')
      // The arrival burn is due and the craft is nowhere near L1: the gate (C) or the arc kept it out.
      if (arr && !this.burning && s.t > arr.at && this.burnIndex >= this.burns.indexOf(arr)) {
        const far = len3(sub(s.r, this.l1Inertial())) > g.rangeMaxKm * 1000
        if (far) this.result = { outcome: 'fail', reason: this.jacobi() > C_L1 ? 'gate-shut' : 'short-of-l1' }
      }
      if (days > g.withinDays) this.result = { outcome: 'fail', reason: this.jacobi() > C_L1 ? 'gate-shut' : 'short-of-l1' }
      return
    }
    if (g.type === 'station') {
      if (this.maxDevM > g.rangeMaxKm * 1000) {
        this.result = { outcome: 'fail', reason: 'left-halo' }
        return
      }
      if (days >= g.days && !this.burning) this.result = { outcome: 'success', reason: null }
      return
    }
    if (g.type === 'lunar-orbit') {
      if (this.minMoonAlt < 0) {
        this.result = { outcome: 'fail', reason: 'moon-impact' }
        return
      }
      if (this.lunar) {
        const L = this.lunar
        const ok = L.e < g.eMax && Math.abs(L.peAlt / 1000 - g.altitudeKm) <= g.toleranceKm && Math.abs(L.apAlt / 1000 - g.altitudeKm) <= g.toleranceKm
        this.result = ok ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: s.stages.kick.fuel <= 0 ? 'fuel' : 'no-lunar-orbit' }
        return
      }
      const loi = this.burns.find((b) => b.kind === 'loi')
      if (loi?.skipped) {
        this.result = { outcome: 'fail', reason: s.stages.kick.fuel <= 0 ? 'fuel' : 'missed-moon' }
        return
      }
      if (loi && s.t > loi.at + DAY && !this.burning) this.result = { outcome: 'fail', reason: 'missed-moon' }
      if (days > g.withinDays) this.result = { outcome: 'fail', reason: 'too-late' }
    }
  }

  // -------------------------------------------------------------------------
  // Read-outs
  // -------------------------------------------------------------------------

  checkGoal(): GoalCheck {
    const g = this.lvl.goal
    const s = this.sim.state
    if (g.type === 'libration') {
      const range = len3(sub(s.r, this.l1Inertial()))
      const speed = len3(sub(s.v, corotating(s.r)))
      const r = range <= g.rangeMaxKm * 1000, v = speed <= g.speedMaxMs
      return { range: r, relSpeed: v, met: r && v }
    }
    if (g.type === 'station') {
      const ok = this.maxDevM <= g.rangeMaxKm * 1000
      return { range: ok, met: ok && s.t >= g.days * DAY }
    }
    const m = this.moonRelative()
    const pe = Math.abs((m.el.rp - R_MOON) / 1000 - (g as LunarOrbitGoal).altitudeKm) <= (g as LunarOrbitGoal).toleranceKm
    const ap = m.el.e < 1 && Math.abs((m.el.ra - R_MOON) / 1000 - (g as LunarOrbitGoal).altitudeKm) <= (g as LunarOrbitGoal).toleranceKm
    const captured = m.el.e < 1
    return { captured, periapsis: pe, apoapsis: ap, met: captured && pe && ap && m.el.e < (g as LunarOrbitGoal).eMax }
  }

  verdict() {
    return this.result
  }

  dvToGoal(): number {
    let sum = 0
    for (let i = this.burnIndex; i < this.burns.length; i++) sum += this.burns[i]!.planned
    return sum
  }

  /** The planner's best Δv for the ★ tests, m/s (solved once, when the flight is set up). */
  bestDv(): number {
    return this.best
  }

  precision(): Partial<Record<FieldMetric, number>> {
    const dv = this.sim.state.dvSpent
    if (this.spec.kind === 'halo') return { trimDvMs: this.trimDv }
    const best = this.bestDv()
    const out: Partial<Record<FieldMetric, number>> = { dvOverBestPct: ((dv - best) / best) * 100 }
    if (this.spec.kind === 'capture') out.lowEnergy = this.setup.arc?.route === 'wsb' ? 0 : 1
    return out
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const rows: FieldRow[] = []
    const ms = (x: number) => (x < 100 ? `${x.toFixed(2)} m/s` : `${Math.round(x).toLocaleString('en-US')} m/s`)
    for (const b of this.burns) {
      if (!b.done) continue
      const name = b.kind === 'tli' ? 'TLI' : b.kind === 'tcm' ? 'Correction' : b.kind === 'arrive' ? 'Arrival at L1' : b.kind === 'loi' ? 'LOI' : null
      if (name) rows.push({ label: name, value: b.dv! < 10 ? `${b.dv!.toFixed(2)} m/s` : ms(b.dv!), ok: null })
    }
    if (this.spec.kind === 'l1' && this.arrived) {
      rows.push({ label: 'From L1', value: `${fmtKm(this.arrived.rangeM)}`, ok: null }, { label: 'Rotating speed', value: `${this.arrived.speedMs.toFixed(1)} m/s`, ok: null })
    }
    if (this.spec.kind === 'halo') {
      rows.push({ label: 'Trims', value: `${this.trims}`, ok: null }, { label: 'Trim Δv', value: `${this.trimDv.toFixed(3)} m/s`, ok: null }, { label: 'Largest deviation', value: fmtKm(this.maxDevM), ok: null })
    }
    if (this.spec.kind === 'capture' && this.lunar) {
      rows.push({ label: 'Lunar orbit', value: `${Math.round(this.lunar.peAlt / 1000)} × ${Math.round(this.lunar.apAlt / 1000)} km, e ${this.lunar.e.toFixed(4)}`, ok: null })
    }
    rows.push({ label: 'Δv spent', value: ms(s.dvSpent), ok: null })
    if (this.spec.kind !== 'halo') rows.push({ label: 'Planner’s best', value: ms(this.bestDv()), ok: null })
    rows.push({ label: 'Mission time', value: `${(s.t / DAY).toFixed(1)} days`, ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const s = this.sim.state
    const C = this.jacobi()
    const rows: FieldRow[] = []
    const next = this.current
    const nextLabel = next ? `${burnName(next.kind)} in ${fmtTime(Math.max(0, this.lightAt(next) - s.t))}` : 'No burns left'
    let distance = { label: 'From Earth', m: len3(s.r) }
    let progress: number | null = null
    const g = this.lvl.goal
    if (this.spec.kind === 'l1') {
      const d = len3(sub(s.r, this.l1Inertial()))
      const vr = len3(sub(s.v, corotating(s.r)))
      rows.push(
        { label: 'Jacobi C · C(L1)', value: `${C.toFixed(4)} · ${C_L1.toFixed(4)}`, ok: null },
        { label: 'L1 gate', value: C < C_L1 ? 'open (C < C(L1))' : 'shut (C > C(L1))', ok: C < C_L1 },
        { label: 'C(L2)', value: C_L2.toFixed(4), ok: null },
        { label: 'To L1', value: fmtKm(d), ok: g.type === 'libration' ? d <= g.rangeMaxKm * 1000 : null },
        { label: 'Rotating speed', value: `${vr.toFixed(1)} m/s`, ok: g.type === 'libration' ? vr <= g.speedMaxMs : null },
      )
      distance = { label: 'To L1', m: d }
    } else if (this.spec.kind === 'halo') {
      const d = this.haloDeviation()
      const ref = this.setup.halo!
      rows.push(
        { label: 'Off the halo', value: `${fmtKm(d.rM)} · ${d.vMs < 1 ? `${(d.vMs * 100).toFixed(1)} cm/s` : `${d.vMs.toFixed(1)} m/s`}`, ok: g.type === 'station' ? d.rM <= g.rangeMaxKm * 1000 : null },
        { label: 'Largest so far', value: fmtKm(this.maxDevM), ok: null },
        { label: 'Since last trim', value: this.lastTrimT === null ? '—' : `${((s.t - this.lastTrimT) / DAY).toFixed(2)} d`, ok: null },
        { label: 'e-folding time', value: `${(ref.eFoldS / DAY).toFixed(2)} d`, ok: null },
        { label: 'Trims · Δv', value: `${this.trims} · ${this.trimDv.toFixed(3)} m/s`, ok: null },
      )
      distance = { label: 'Off the halo', m: d.rM }
      if (g.type === 'station') progress = Math.min(1, s.t / (g.days * DAY))
    } else {
      const m = this.moonRelative()
      const sunAngle = this.setup.sunPhase0 !== null ? ((((this.setup.sunPhase0 + SUN.rate * (s.t / TU)) * 180) / Math.PI) % 360 + 360) % 360 : 0
      rows.push(
        { label: 'From the Moon', value: fmtKm(len3(m.r)), ok: null },
        { label: 'Moon-centred e', value: m.el.e < 10 ? m.el.e.toFixed(3) : m.el.e.toFixed(0), ok: m.el.e < 1 },
        { label: 'Lunar periapsis', value: fmtKm(m.el.rp - R_MOON), ok: null },
        { label: 'Sun from Earth–Moon line', value: `${sunAngle.toFixed(0)}°`, ok: null },
        { label: 'Route', value: this.setup.arc?.route === 'wsb' ? `low-energy, ${this.setup.arc.tofDays.toFixed(0)} d` : `Hohmann, ${this.setup.arc?.tofDays.toFixed(1)} d`, ok: null },
      )
      distance = { label: 'From the Moon', m: len3(m.r) }
      if (g.type === 'lunar-orbit' && this.setup.arc) progress = Math.min(1, s.t / (TLI_AT + this.setup.arc.tof * TU))
    }
    return { level: 'IX', kind: this.spec.kind, status: this.result ? (this.result.outcome === 'success' ? 'Goal met' : 'Goal lost') : this.burning && next ? `${burnName(next.kind)} burning` : nextLabel, rows, progress, distance, fiction: false }
  }

  private buildHaloLine(ref: HaloReference): Float32Array {
    const out = new Float32Array(ref.samples.length * 3)
    ref.samples.forEach((s, i) => {
      out[3 * i] = s[0]!
      out[3 * i + 1] = s[1]!
      out[3 * i + 2] = s[2]!
    })
    return out
  }

  scene(): FieldScene {
    const x = this.rot()
    const C = jacobi(x, MUX)
    // Zero-velocity curves at the current C (rebuilt when C moves). Not with the Sun on (9.3): C is not kept there.
    const drawZvc = this.setup.sunPhase0 === null
    if (drawZvc && (!this.zvcCache || Math.abs(this.zvcCache.C - C) > 2e-4)) {
      const z = zeroVelocityCurves(MUX, C, { xMin: -1.5, xMax: 1.5, yMin: -1.5, yMax: 1.5, nx: 300, ny: 300 })
      this.zvcCache = { C, seg: Float32Array.from(z.segments) }
      this.sceneVersion++
    }
    const guides: FieldScene['guides'] = []
    if (this.haloLine) guides.push({ name: 'Reference halo', color: '#38bdf8', points: this.haloLine, closed: true })
    let arrow: Vec3 | null = null
    if (this.setup.sunPhase0 !== null) {
      const a = this.setup.sunPhase0 + SUN.rate * (this.sim.state.t / TU)
      arrow = [Math.cos(a), Math.sin(a), 0]
    }
    return {
      unitM: LU,
      frame: 'rotating',
      bodies: [
        { name: 'Earth', p: [-MUX, 0, 0], radius: SYS.r1Km / SYS.lengthKm, color: '#3B82F6' },
        { name: 'Moon', p: [1 - MUX, 0, 0], radius: SYS.r2Km / SYS.lengthKm, color: '#B8B8B8' },
      ],
      points: (['L1', 'L2', 'L3', 'L4', 'L5'] as const).map((n) => ({ name: n, p: LP[n] })),
      craft: [x[0]!, x[1]!, x[2]!],
      trail: Float32Array.from(this.trail),
      zvc: drawZvc && this.zvcCache ? this.zvcCache.seg : null,
      guides,
      arrow,
      version: this.sceneVersion,
    }
  }

  card(type: SimEventType, ev: SimEvent, n: number): KeplerCard | null {
    return threeBodyCard(this, type, ev, n)
  }
}

const burnName = (k: BurnKind) => (k === 'tli' ? 'TLI' : k === 'tcm' ? 'Correction' : k === 'arrive' ? 'Arrival burn' : k === 'loi' ? 'LOI' : 'Trim')

export function fmtKm(m: number): string {
  const km = m / 1000
  if (Math.abs(km) >= 1e6) return `${(km / 1e6).toFixed(2)} million km`
  if (Math.abs(km) >= 100) return `${Math.round(km).toLocaleString('en-US')} km`
  return `${km.toFixed(1)} km`
}

export function fmtTime(s: number): string {
  if (s >= 2 * DAY) return `${(s / DAY).toFixed(1)} d`
  if (s >= 3_600) return `${(s / 3_600).toFixed(1)} h`
  if (s >= 60) return `${Math.round(s / 60)} min`
  return `${Math.round(s)} s`
}

// ---------------------------------------------------------------------------
// Design-view planner: the choice, solved on the flight's own model
// ---------------------------------------------------------------------------

/** A planned path in the rotating frame (x y pairs), integrated from s0 over [t0, t1] (nondim). */
function rotatingPath(f: ReturnType<typeof cr3bpDerivs>, s0: ArrayLike<number>, t0: number, t1: number, n = 240): Float32Array {
  const ode = new Dopri5(6, { rtol: 1e-9, atol: 1e-11 })
  const y = Float64Array.from(s0)
  const out = new Float32Array(2 * (n + 1))
  out[0] = y[0]!
  out[1] = y[1]!
  let t = t0
  for (let i = 1; i <= n; i++) {
    const tn = t0 + ((t1 - t0) * i) / n
    t = ode.integrate(f, t, y, tn)
    out[2 * i] = y[0]!
    out[2 * i + 1] = y[1]!
  }
  return out
}

const ZVC_GRID = { xMin: -1.5, xMax: 1.5, yMin: -1.5, yMax: 1.5, nx: 150, ny: 150 }
const zvcAt = (C: number) => Float32Array.from(zeroVelocityCurves(MUX, C, ZVC_GRID).segments)
const BODIES_ROT = [
  { name: 'Earth', x: -MUX, y: 0, r: SYS.r1Km / SYS.lengthKm, color: '#3B82F6' },
  { name: 'Moon', x: 1 - MUX, y: 0, r: SYS.r2Km / SYS.lengthKm, color: '#9CA3AF' },
]
const POINTS_ROT = (['L1', 'L2', 'L3', 'L4', 'L5'] as const).map((n) => ({ name: n, x: LP[n][0], y: LP[n][1] }))
const msText = (x: number) => (Number.isFinite(x) ? `${Math.round(x).toLocaleString('en-US')} m/s` : '—')

export function threeBodyPreview(level: LevelMeta, plan: FlightPlanChoice = {}): FieldPreview | null {
  const spec = level.threeBody
  if (!spec) return null
  const parkingKm = spec.parkingKm ?? 200
  const g = level.goal
  if (spec.kind === 'l1') {
    const tli = tliOf(spec, plan)
    const shot = l1Plan(tli, parkingKm)
    const best = l1Best(parkingKm, spec.tli?.bestMs)
    const open = shot.C < C_L1
    const range = g.type === 'libration' ? g.rangeMaxKm : 5_000
    const reach = open && shot.missKm <= range
    const path = rotatingPath(cr3bpDerivs(MUX), tliState(tli, shot.phi, parkingKm), 0, (shot.tDays * DAY) / TU)
    return {
      title: 'TLI to L1 · the Jacobi gate',
      rows: [
        { label: 'C after the TLI', value: shot.C.toFixed(4), ok: open },
        { label: 'C(L1) · gate opens at', value: `${C_L1.toFixed(4)} · ${msText(l1GateTli(parkingKm))}`, ok: null },
        { label: 'Closest pass of L1', value: `${fmtKm(shot.missKm * 1000)} on day ${shot.tDays.toFixed(1)}`, ok: reach },
        { label: 'Arrival burn (rotating speed)', value: msText(shot.speedMs), ok: null },
        { label: 'TLI + arrival · planner’s best', value: `${msText(tli + shot.speedMs)} · ${msText(best.total)}`, ok: null },
      ],
      ok: reach,
      note: !open ? 'C above C(L1): the zero-velocity curves close the neck at L1. The craft cannot get there at all.' : !reach ? 'The gate is open, but this arc never comes near L1: C says where the craft may go, not where it goes.' : 'The arc reaches L1. Less TLI is cheaper and slower; the arrival burn stops the craft in the turning frame.',
      plot: { extent: 1.3, cx: 0.3, bodies: BODIES_ROT, points: POINTS_ROT, path, zvc: zvcAt(shot.C), rings: [] },
    }
  }
  if (spec.kind === 'halo') {
    const h = spec.halo!
    const ref = haloReference(h.which, h.azKm)
    const days = trimDaysOf(spec, plan)
    const growth = days > 0 ? Math.exp((days * DAY) / ref.eFoldS) : Infinity
    const path = new Float32Array(2 * ref.samples.length)
    ref.samples.forEach((s, i) => {
      path[2 * i] = s[0]!
      path[2 * i + 1] = s[1]!
    })
    return {
      title: `Halo orbit at L${h.which} · station keeping`,
      rows: [
        { label: 'Halo Az · period', value: `${h.azKm.toLocaleString('en-US')} km · ${(ref.periodS / DAY).toFixed(2)} d`, ok: null },
        { label: 'Unstable multiplier λ', value: `${Math.round(ref.orbit.lambdaMax).toLocaleString('en-US')} per revolution`, ok: null },
        { label: 'e-folding time τ', value: `${(ref.eFoldS / DAY).toFixed(2)} d`, ok: null },
        { label: 'Trim every', value: days > 0 ? `${days} d` : 'never', ok: days > 0 },
        { label: 'Error growth between trims', value: Number.isFinite(growth) ? `× ${growth.toFixed(1)}` : 'unbounded', ok: Number.isFinite(growth) },
        { label: 'Navigation σ · insertion error', value: `${(h.sigmaMs * 100).toFixed(0)} cm/s · ${(h.errorMs * 100).toFixed(0)} cm/s`, ok: null },
      ],
      ok: days > 0,
      note: days === 0 ? 'No trims: the insertion error grows ×' + Math.exp(DAY / ref.eFoldS).toFixed(2) + ' a day and the craft leaves the halo within weeks.' : 'Each trim cancels the growing part of the error, but pays the navigation error again. Trims cost is measured in flight.',
      plot: { extent: 0.22, cx: LP[`L${h.which}`][0], bodies: BODIES_ROT, points: POINTS_ROT.filter((p) => p.name === 'L1' || p.name === 'L2'), path, zvc: null, rings: [] },
    }
  }
  const arc = captureArc(spec, plan)
  const hoh = hohmannLunarTransfer(parkingKm, spec.capture!.lloKm, SYS)
  const best = wsbBest(spec)
  if (!arc) {
    return { title: 'Ballistic capture', rows: [], ok: false, note: 'No arc on this launch day.', plot: { extent: 4.5, cx: 0, bodies: BODIES_ROT, points: [], path: new Float32Array(0), zvc: null, rings: [] } }
  }
  const total = arc.tliMs + arc.loiMs
  const path = rotatingPath(bicircularDerivs(MUX, SUN, arc.sunPhase), arc.departure, -arc.tof, 0, arc.route === 'wsb' ? 400 : 160)
  return {
    title: arc.route === 'wsb' ? 'Ballistic capture · the low-energy arc' : 'Ballistic capture · Hohmann',
    rows: [
      { label: 'TLI · LOI', value: `${msText(arc.tliMs)} · ${msText(arc.loiMs)}`, ok: null },
      { label: 'Total', value: msText(total), ok: null },
      { label: 'Time of flight', value: `${arc.tofDays.toFixed(1)} d`, ok: g.type === 'lunar-orbit' ? arc.tofDays + TLI_AT / DAY <= g.withinDays : null },
      { label: 'Farthest from Earth', value: fmtKm(arc.maxKm * 1000), ok: null },
      { label: 'Hohmann (patched) · best low-energy', value: `${msText(hoh.total * 1000)} · ${msText(best)}`, ok: null },
    ],
    ok: true,
    note: arc.route === 'wsb' ? 'Out to four lunar distances, where the Sun raises the perigee; the Moon takes the probe almost captured.' : 'Fast and direct, but it arrives on a hyperbola about the Moon: the LOI is large.',
    plot: { extent: arc.route === 'wsb' ? 4.6 : 1.3, cx: arc.route === 'wsb' ? 0 : 0.3, bodies: BODIES_ROT, points: [], path, zvc: null, rings: [] },
  }
}

// ---------------------------------------------------------------------------
// KEPLER cards
// ---------------------------------------------------------------------------

function threeBodyCard(f: ThreeBodyFlight, type: SimEventType, ev: SimEvent, n: number): KeplerCard | null {
  const sim = f.sim
  const s = sim.state
  const C = f.jacobi()
  const dvOf = (e: SimEvent) => {
    const spec = e.stage ? sim.stageSpec(e.stage) : null
    return spec && e.m0 && e.mf ? spec.engine.ispVac * G0 * Math.log(e.m0 / e.mf) : NaN
  }
  if (f.spec.kind === 'l1' && type === 'departure-cutoff') {
    if (n === 1) {
      const open = C < C_L1
      return {
        type,
        title: open ? 'TLI · the gate is open' : 'TLI · the gate stays shut',
        text: `In the frame turning with the Moon, energy is not kept but the Jacobi constant is: C = 2U − v². Where 2U < C the craft can never go: the zero-velocity curves. They part at L1 when C < ${C_L1.toFixed(4)}.`,
        equation: `C = 2U − v² = ${C.toFixed(4)} ${open ? '<' : '>'} C(L1) = ${C_L1.toFixed(4)}`,
        more: `C sets where the craft may go, not that it goes there. A tangential burn from the parking orbit keeps the angular momentum it gives: the gate opens at ${Math.round(l1GateTli(f.spec.parkingKm))} m/s, but the arc reaches L1 only from about ${Math.round(l1Best(f.spec.parkingKm, f.spec.tli?.bestMs).tliMs)} m/s.`,
      }
    }
    const last = f.burns.filter((b) => b.done).at(-1)
    if (last?.kind === 'arrive' && f.arrived) {
      return {
        type,
        title: 'At L1 · stopped in the rotating frame',
        text: 'L1 turns with the Moon. To stay there the craft must move with it: its inertial velocity becomes ω × r, the rotating-frame velocity zero.',
        equation: `Δv = |ω × r − v| = ${dvOf(ev).toFixed(1)} m/s · now ${f.arrived.speedMs.toFixed(1)} m/s at ${fmtKm(f.arrived.rangeM)} from L1`,
        more: 'L1 is a saddle of the potential: unstable. Left alone the craft drifts off toward the Earth or the Moon within days. Real L1 missions fly halo orbits around it and trim every few weeks.',
      }
    }
    return {
      type,
      title: 'Correction',
      text: 'The finite TLI missed the impulsive plan a little. The guidance shot the full three-body model forward to the L1 arrival time and solved for the Δv that puts the craft on L1 then.',
      equation: `Δv = ${dvOf(ev).toFixed(2)} m/s`,
      more: 'A shot: propagate, measure the miss, change the three velocity components a little to see how the miss moves, solve the 3×3 system, repeat (Newton).',
    }
  }
  if (f.spec.kind === 'halo' && type === 'rcs-off') {
    const d = f.haloDeviation()
    const ref = f.setup.halo!
    return {
      type,
      title: `Trim ${n}`,
      text: `The halo is unstable: an error grows by λ = ${Math.round(ref.orbit.lambdaMax).toLocaleString('en-US')} each ${(ref.periodS / DAY).toFixed(2)}-day revolution, e-folding in ${(ref.eFoldS / DAY).toFixed(2)} days. The trim cancels only the growing part of the error.`,
      equation: `Δv = −(wᵀδ) w_v / |w_v|² = ${(dvOf(ev) * 100).toFixed(2)} cm/s · off the halo ${fmtKm(d.rM)}`,
      more: 'w is the left eigenvector of the monodromy matrix for λ_max, carried to the current phase. The stable and the oscillating parts of the error are left alone: they do not grow. Trim too often and the navigation error is paid every time; too rarely and the unstable part has grown by e^(Δt/τ).',
    }
  }
  if (f.spec.kind === 'capture' && type === 'departure-cutoff') {
    const last = f.burns.filter((b) => b.done).at(-1)
    const a = f.setup.arc!
    if (last?.kind === 'tli') {
      const h = hohmannLunarTransfer(f.spec.parkingKm ?? 200, f.spec.capture!.lloKm, SYS)
      return {
        type,
        title: a.route === 'wsb' ? 'TLI · the long way' : 'TLI · Hohmann',
        text: a.route === 'wsb'
          ? `The burn sends the probe out to about ${fmtKm(a.maxKm * 1000)}, four times the Moon's distance. Out there the Sun's tide raises the perigee to the Moon's orbit, for free.`
          : 'A transfer ellipse with its apogee at the Moon. It arrives fast, on a hyperbola about the Moon, and has to brake hard.',
        equation: `TLI = ${dvOf(ev).toFixed(0)} m/s · planned ${a.tliMs.toFixed(0)} + LOI ${a.loiMs.toFixed(0)} = ${(a.tliMs + a.loiMs).toFixed(0)} m/s (Hohmann by patched conics ${(h.total * 1000).toFixed(0)})`,
        more: 'The low-energy arc is the weak-stability-boundary transfer (Belbruno & Miller 1993): cheaper by about 90 m/s, slower by more than two months.',
      }
    }
    if (last?.kind === 'loi' && f.lunar) {
      return {
        type,
        title: 'LOI · in lunar orbit',
        text: a.route === 'wsb' ? 'The probe arrived almost captured: its Moon-centred eccentricity was already below 1. The LOI only rounds the orbit off.' : 'The probe arrived on a hyperbola about the Moon. The LOI took the excess away.',
        equation: `LOI = ${dvOf(ev).toFixed(0)} m/s → ${Math.round(f.lunar.peAlt / 1000)} × ${Math.round(f.lunar.apAlt / 1000)} km, e = ${f.lunar.e.toFixed(4)}`,
        more: `Planned ${a.loiMs.toFixed(0)} m/s. Arrival speed at 100 km: √(v∞² + 2μ/r) for a hyperbola; the low-energy arc comes in at 0.995 of escape speed.`,
      }
    }
    return {
      type,
      title: 'Correction',
      text: 'The Sun-perturbed arc is sensitive: centimetres per second at the start become thousands of kilometres at the Moon. The guidance shoots the full model to the planned lunar periapsis and fixes the miss.',
      equation: `Δv = ${dvOf(ev).toFixed(2)} m/s on day ${(s.t / DAY).toFixed(1)}`,
      more: 'Real low-energy missions (Hiten 1991, GRAIL 2011, CAPSTONE 2022) flew several such corrections.',
    }
  }
  return null
}
