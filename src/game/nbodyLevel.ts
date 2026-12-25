/**
 * Act X · Other Stars: flights under full n-body gravity (Kepler-16).
 *
 * The massive bodies (the two stars of Kepler-16, and planet b on 10.3) fly
 * an NBody integration about their barycentre (sim/threeBodyCoast.ts
 * NBodyField). The sim works about the barycentre with the monopole
 * μ_total/r² as its central term and the hook "field minus monopole", so
 * the acceleration it integrates is exactly the n-body field; coasts carry
 * the craft as a test particle of the same n-body system. Plans are solved
 * on the monopole (a conic about the barycentre, Lambert); corrections shoot
 * on the full field, so what the binary does to the arc shows up as a
 * measured correction.
 *
 * The departure stage carries a fusion drive (Isp 20,000 s). It is fiction,
 * and the UI says so. The gravity is not.
 *
 * Kinds:
 * - 'binary' (10.2 Two Suns): Pathfinder arrives on a hyperbola, v∞ 10 km/s,
 *   periapsis at the radius the player picks; a capture burn there makes
 *   the orbit circular. The flight then flies 15 binary periods: an orbit
 *   inside the critical radius gains eccentricity until it is lost. The
 *   critical radius comes from a 300-period scan of the same field (the
 *   Holman & Wiegert experiment), stored with the level and checked by
 *   act10.test.ts.
 * - 'galaxy' (10.3 Open Galaxy): from a circular orbit about the pair, a
 *   transfer of the player's radius and time of flight (Lambert on the
 *   monopole, the transfer angle that costs least), corrections on the full
 *   field with planet b, and a circularization at arrival; the orbit must
 *   hold for some binary periods.
 */
import { G0 } from '@/sim/constants'
import { solveLambert } from '@/sim/lambert'
import { binaryState, holmanWiegertP, toBarycentre, totalEnergy, type Binary } from '@/sim/nbody'
import { propagateConic } from '@/sim/conics'
import { elementsFromState } from '@/sim/orbit'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { NBodyField } from '@/sim/threeBodyCoast'
import { angle3, dot3, len3, normalize3, type Vec3 } from '@/sim/vec3'
import type { CircumbinaryGoal, FieldChoice, FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export interface NBodySpec {
  kind: 'binary' | 'galaxy'
  departure?: { engineId: 'fusion'; fill: number }
  /** The system: star masses (M☉) and radii (R☉), the binary's a (AU) and e; planet b (M_J, R_J, a in AU, its longitude at t = 0). */
  system: {
    name: string
    massesSun: [number, number]
    radiiSun: [number, number]
    aAu: number
    e: number
    planet?: { name: string; massJup: number; radiusJup: number; aAu: number; phaseDeg: number }
  }
  /**
   * The 300-period circumbinary stability scan of this binary (circumbinaryStability:
   * 8 starting longitudes per radius): [radius in a_b, fraction kept]. Stored so no
   * frame waits ~8 s for it; act10.test.ts reproduces rows of it.
   */
  stability: { periods: number; phases: number; rows: [number, number][] }
  /** 10.2: the capture radius the player picks (a_b), the arrival's v∞ (km/s), and how long before periapsis the flight starts (days). */
  capture?: { minAb: number; maxAb: number; stepAb: number; defaultAb: number; vInfKms: number; leadDays: number; periapsisDeg: number }
  /** 10.3: the start orbit (a_b) and the target radius (a_b) and time of flight (days) the player picks. */
  transfer?: { startAb: number; minAb: number; maxAb: number; stepAb: number; defaultAb: number; minDays: number; maxDays: number; defaultDays: number }
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

export function validateNBody(l: LevelMeta, fail: (why: string) => never): void {
  const s = l.nbody
  if (!s) return
  if (s.kind !== 'binary' && s.kind !== 'galaxy') fail('nbody.kind')
  const y = s.system
  if (!y || !y.massesSun?.every(num) || !y.radiiSun?.every(num) || !num(y.aAu) || !num(y.e) || !(y.e >= 0 && y.e < 1)) fail('nbody.system')
  if (y.planet && ![y.planet.massJup, y.planet.radiusJup, y.planet.aAu, y.planet.phaseDeg].every(num)) fail('nbody.system.planet')
  const st = s.stability
  if (!st || !num(st.periods) || !num(st.phases) || !Array.isArray(st.rows) || st.rows.length < 2 || !st.rows.every((r) => r.length === 2 && r.every(num))) fail('nbody.stability')
  if (s.departure && !(s.departure.engineId === 'fusion' && num(s.departure.fill) && s.departure.fill > 0 && s.departure.fill <= 1)) fail('nbody.departure')
  if (s.kind === 'binary') {
    const c = s.capture
    if (!c || ![c.minAb, c.maxAb, c.stepAb, c.defaultAb, c.vInfKms, c.leadDays, c.periapsisDeg].every(num) || !(c.minAb < c.maxAb)) fail('nbody.capture')
    if (l.goal.type !== 'circumbinary') fail('a binary level needs a circumbinary goal')
  } else {
    const t = s.transfer
    if (!t || ![t.startAb, t.minAb, t.maxAb, t.stepAb, t.defaultAb, t.minDays, t.maxDays, t.defaultDays].every(num) || !(t.minAb < t.maxAb && t.minDays < t.maxDays)) fail('nbody.transfer')
    if (l.goal.type !== 'galaxy-orbit') fail('a galaxy level needs a galaxy-orbit goal')
  }
}

// ---------------------------------------------------------------------------
// The system
// ---------------------------------------------------------------------------

const GM_SUN = 1.32712440018e20
const GM_JUP = 1.26686534e17
const R_SUN = 6.957e8
const R_JUP = 7.1492e7
const AU = 1.495978707e11
const DAY = 86_400
const MAX_AB = 20

export interface NBodyWorld {
  name: string
  /** μ of each body, m³/s²; their state at t = 0 about the barycentre; radii, m; names and colours. */
  mu: Float64Array
  y0: Float64Array
  radii: Float64Array
  names: string[]
  colors: string[]
  muTotal: number
  binary: Binary
  /** Binary semi-major axis, m, and period, s. */
  ab: number
  periodS: number
  /** Critical radius from the stored scan, a_b (the smallest from which every larger radius kept every phase), and Holman–Wiegert's fit. */
  critical: number
  hw: number
}

const worldCache = new Map<NBodySpec, NBodyWorld>()

export function worldOf(spec: NBodySpec): NBodyWorld {
  const hit = worldCache.get(spec)
  if (hit) return hit
  const y = spec.system
  const muA = y.massesSun[0] * GM_SUN, muB = y.massesSun[1] * GM_SUN
  const ab = y.aAu * AU
  const binary: Binary = { muTotal: muA + muB, a: ab, e: y.e, q: muB / (muA + muB) }
  const stars = binaryState(binary)
  const mu = [muA, muB]
  const radii = [y.radiiSun[0] * R_SUN, y.radiiSun[1] * R_SUN]
  const names = [`${y.name} A`, 'B']
  const colors = ['#F59E0B', '#EF4444']
  let y0 = Float64Array.from(stars)
  const p = y.planet
  if (p) {
    const muP = p.massJup * GM_JUP
    const R = p.aAu * AU
    const th = (p.phaseDeg * Math.PI) / 180
    const v = circularSpeedAbout(binary, R)
    y0 = Float64Array.from([...stars, R * Math.cos(th), R * Math.sin(th), 0, -v * Math.sin(th), v * Math.cos(th), 0])
    mu.push(muP)
    radii.push(p.radiusJup * R_JUP)
    names.push(p.name)
    colors.push('#64748B')
    toBarycentre({ mu: Float64Array.from(mu), particles: 0 }, y0)
  }
  const muTotal = mu.reduce((a, b) => a + b, 0)
  const w: NBodyWorld = {
    name: y.name,
    mu: Float64Array.from(mu),
    y0,
    radii: Float64Array.from(radii),
    names,
    colors,
    muTotal,
    binary,
    ab,
    periodS: 2 * Math.PI * Math.sqrt(ab ** 3 / binary.muTotal),
    critical: criticalOf(spec.stability.rows),
    hw: holmanWiegertP(binary.q, binary.e),
  }
  worldCache.set(spec, w)
  return w
}

/** The scan's critical radius: the smallest tested radius from which every larger one kept every phase (NaN: none). */
export function criticalOf(rows: readonly [number, number][]): number {
  const sorted = [...rows].sort((a, b) => a[0] - b[0])
  let c = NaN
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i]![1] < 1) break
    c = sorted[i]![0]
  }
  return c
}

/** The scan row at or below a radius (the radius it speaks for). */
export function scanAt(spec: NBodySpec, ab: number): [number, number] | null {
  let best: [number, number] | null = null
  for (const r of spec.stability.rows) if (r[0] <= ab + 1e-9 && (!best || r[0] > best[0])) best = r
  return best
}

/**
 * Circular speed about a binary's barycentre at radius r, m/s: the monopole
 * plus the binary's orbit-averaged quadrupole, v² = μ/r · [1 + ¾ q(1−q)(1 + 3e²/2)(a/r)²].
 */
export function circularSpeedAbout(b: Binary, r: number): number {
  const k = 0.75 * b.q * (1 - b.q) * (1 + 1.5 * b.e * b.e) * (b.a / r) ** 2
  return Math.sqrt((b.muTotal / r) * (1 + k))
}

/** Circular velocity about the barycentre at r, prograde about +z (in the plane), m/s. */
function circularVelocity(w: NBodyWorld, r: Readonly<Vec3>): Vec3 {
  const R = Math.hypot(r[0], r[1])
  const v = circularSpeedAbout(w.binary, R)
  return [(-r[1] / R) * v, (r[0] / R) * v, 0]
}

// ---------------------------------------------------------------------------
// Plans (on the monopole: a conic about the barycentre)
// ---------------------------------------------------------------------------

const clamp = (x: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, x !== undefined && Number.isFinite(x) ? x : d))
const snap = (x: number, step: number) => Math.round(x / step) * step

export function captureAbOf(spec: NBodySpec, c: FieldChoice = {}): number {
  const k = spec.capture!
  return +snap(clamp(c.captureAb, k.minAb, k.maxAb, k.defaultAb), k.stepAb).toFixed(4)
}

export function targetAbOf(spec: NBodySpec, c: FieldChoice = {}): number {
  const t = spec.transfer!
  return +snap(clamp(c.targetAb, t.minAb, t.maxAb, t.defaultAb), t.stepAb).toFixed(4)
}

export function tofDaysOf(spec: NBodySpec, c: FieldChoice = {}): number {
  const t = spec.transfer!
  return Math.round(clamp(c.tofDays, t.minDays, t.maxDays, t.defaultDays))
}

export interface CapturePlan {
  ab: number
  /** Periapsis radius, m; time of the periapsis, mission s; the state there (planned), and the capture Δv, m/s. */
  rp: number
  tp: number
  rPe: Vec3
  vPe: Vec3
  vCirc: number
  dvCapture: number
  /** The start state (mission time 0). */
  r0: Vec3
  v0: Vec3
}

export function capturePlan(spec: NBodySpec, choice: FieldChoice = {}): CapturePlan {
  const w = worldOf(spec)
  const c = spec.capture!
  const ab = captureAbOf(spec, choice)
  const rp = ab * w.ab
  const vInf = c.vInfKms * 1000
  const vp = Math.sqrt(vInf * vInf + (2 * w.muTotal) / rp)
  const th = (c.periapsisDeg * Math.PI) / 180
  const rPe: Vec3 = [rp * Math.cos(th), rp * Math.sin(th), 0]
  const vPe: Vec3 = [-vp * Math.sin(th), vp * Math.cos(th), 0]
  const tp = c.leadDays * DAY
  const r0: Vec3 = [0, 0, 0], v0: Vec3 = [0, 0, 0]
  propagateConic(rPe, vPe, -tp, w.muTotal, r0, v0)
  const vCirc = circularSpeedAbout(w.binary, rp)
  return { ab, rp, tp, rPe, vPe, vCirc, dvCapture: vp - vCirc, r0, v0 }
}

export interface TransferPlan {
  targetAb: number
  tofDays: number
  /** Departure (centre of the burn), mission s; its state on the start circle and the velocity after it. */
  tDep: number
  rDep: Vec3
  vDep: Vec3
  v1: Vec3
  /** Arrival, mission s; the point, the velocity on the arc, the circular velocity there. */
  tArr: number
  rArr: Vec3
  v2: Vec3
  vCircArr: Vec3
  dv1: number
  dv2: number
  /** Transfer angle, deg. */
  thetaDeg: number
  /** Mission time 0: the start state on the circle. */
  r0: Vec3
  v0: Vec3
  ok: boolean
}

/** 10.3 departs this long after the start (the nose turns first). */
export const DEPART_AT = 3_600

const transferCache = new Map<string, TransferPlan>()

/** 10.3: the least-Δv Lambert transfer (on the monopole) from the start circle to the target radius in the time of flight. */
export function transferPlan(spec: NBodySpec, choice: FieldChoice = {}): TransferPlan {
  const w = worldOf(spec)
  const t = spec.transfer!
  const targetAb = targetAbOf(spec, choice)
  const tofDays = tofDaysOf(spec, choice)
  const key = `${t.startAb}|${targetAb}|${tofDays}`
  const hit = transferCache.get(key)
  if (hit) return hit
  const R0 = t.startAb * w.ab
  const vc0 = circularSpeedAbout(w.binary, R0)
  // On the circle at angle 0 at the departure; the start is that point an hour earlier.
  const rDep: Vec3 = [R0, 0, 0]
  const vDep: Vec3 = [0, vc0, 0]
  const back = (-vc0 / R0) * DEPART_AT
  const r0: Vec3 = [R0 * Math.cos(back), R0 * Math.sin(back), 0]
  const v0: Vec3 = [-vc0 * Math.sin(back), vc0 * Math.cos(back), 0]
  const R1 = targetAb * w.ab
  const tof = tofDays * DAY
  let best: TransferPlan | null = null
  for (let deg = 10; deg <= 350; deg += 1) {
    const th = (deg * Math.PI) / 180
    const rArr: Vec3 = [R1 * Math.cos(th), R1 * Math.sin(th), 0]
    const s = solveLambert(rDep, rArr, tof, w.muTotal)
    if (!s) continue
    const vCircArr = circularVelocity(w, rArr)
    const dv1 = len3(sub(s.v1, vDep))
    const dv2 = len3(sub(vCircArr, s.v2))
    if (!best || dv1 + dv2 < best.dv1 + best.dv2) {
      best = { targetAb, tofDays, tDep: DEPART_AT, rDep, vDep, v1: s.v1, tArr: DEPART_AT + tof, rArr, v2: s.v2, vCircArr, dv1, dv2, thetaDeg: deg, r0, v0, ok: true }
    }
  }
  const out = best ?? { targetAb, tofDays, tDep: DEPART_AT, rDep, vDep, v1: vDep, tArr: DEPART_AT + tof, rArr: rDep, v2: vDep, vCircArr: vDep, dv1: NaN, dv2: NaN, thetaDeg: NaN, r0, v0, ok: false }
  transferCache.set(key, out)
  return out
}

export function nbodyNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  const spec = level.nbody
  if (!spec) return null
  const loss = level.lossAllowanceKmS * 1000
  if (spec.kind === 'binary') {
    const p = capturePlan(spec, plan)
    return { kind: 'voyage', ideal: p.dvCapture, losses: loss, spin: 0, total: p.dvCapture + loss, burns: [p.dvCapture] }
  }
  const p = transferPlan(spec, plan)
  const ideal = p.dv1 + p.dv2
  return { kind: 'voyage', ideal, losses: loss, spin: 0, total: ideal + loss, burns: [p.dv1, p.dv2] }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export interface NBodySetup {
  spec: NBodySpec
  world: NBodyWorld
  choice: FieldChoice
  capture?: CapturePlan
  transfer?: TransferPlan
}

export function nbodySetup(level: LevelMeta, plan: FlightPlanChoice = {}): FieldSetup | null {
  const spec = level.nbody
  if (!spec) return null
  const world = worldOf(spec)
  const setup: NBodySetup = { spec, world, choice: { ...plan } }
  let r0: Vec3, v0: Vec3
  if (spec.kind === 'binary') {
    const p = capturePlan(spec, plan)
    setup.capture = p
    r0 = p.r0
    v0 = p.v0
  } else {
    const p = transferPlan(spec, plan)
    setup.transfer = p
    r0 = p.r0
    v0 = p.v0
  }
  return {
    // About the barycentre: the sim's central term is the monopole μ_total; the hook adds the rest of the field.
    sim: { body: 'sun', env: { mu: world.muTotal, rotationRate: 0, atmosphere: false } },
    r: r0,
    v: v0,
    keep: 'kick',
    create: (sim) => new NBodyFlight(level, sim, setup),
  }
}

// ---------------------------------------------------------------------------
// Shooting on the full field
// ---------------------------------------------------------------------------

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: Readonly<Vec3>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const unit = (a: Readonly<Vec3>): Vec3 => normalize3(a, [0, 0, 0])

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

/** The craft from (r, v) at t0 to t1 on the full n-body field (a copy of the bodies' state at t0). */
export function propagateField(field: NBodyField, r: Readonly<Vec3>, v: Readonly<Vec3>, t0: number, t1: number): { r: Vec3; v: Vec3 } {
  field.syncTo(t0)
  const f = new NBodyField(field.sys.mu, field.y, field.radii, { budget: 10_000_000 })
  f.tb = t0
  const rr: Vec3 = [r[0], r[1], r[2]], vv: Vec3 = [v[0], v[1], v[2]]
  if (t1 > t0) f.advance(t0, rr, vv, t1 - t0)
  return { r: rr, v: vv }
}

/**
 * A correction by shooting on the full field: the Δv now that puts the craft at
 * rTarget at tTarget (Newton on finite differences, damped), one propagation per
 * yield so the flight spreads it over frames. Null if it fails or costs over maxDv.
 */
export function* shootFieldSteps(field: NBodyField, r: Readonly<Vec3>, v: Readonly<Vec3>, t0: number, rTarget: Readonly<Vec3>, tTarget: number, maxDv: number, tolM: number): Generator<void, Vec3 | null, void> {
  const r0: Vec3 = [r[0], r[1], r[2]], v0: Vec3 = [v[0], v[1], v[2]]
  // The bodies' state at t0, kept: the live field moves on while the solve runs.
  field.syncTo(t0)
  const frozen = new NBodyField(field.sys.mu, field.y, field.radii)
  frozen.tb = t0
  const miss = (d: Readonly<Vec3>) => sub(propagateField(frozen, r0, add(v0, d), t0, tTarget).r, rTarget)
  let dv: Vec3 = [0, 0, 0]
  let f = miss(dv)
  yield
  for (let it = 0; it < 12; it++) {
    if (len3(f) < tolM) return dv
    const h = 0.01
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
// The flight
// ---------------------------------------------------------------------------

type BurnKind = 'depart' | 'tcm' | 'capture' | 'arrive'

interface NbBurn {
  kind: BurnKind
  /** Centre of the burn (impulsive point), mission s; the planned Δv, m/s. */
  at: number
  planned: number
  /** A fixed inertial target velocity (departure, corrections). */
  target?: Vec3
  /** Corrections: where and when they aim. */
  aim?: { r: Vec3; t: number }
  done?: boolean
  skipped?: boolean
  dv?: number
  /** Mission time the burn lit and ended. */
  t0?: number
  t1?: number
}

const POINT_LEAD = 120
const VGO_DONE = 0.05
const TCM_MIN = 0.5
const TRAIL_DT = 0.25 * DAY
const TRAIL_MAX = 6_000

export class NBodyFlight implements FieldFlight {
  readonly level = 'X' as const
  readonly lvl: LevelMeta
  readonly spec: NBodySpec
  readonly sim: Simulation
  readonly setup: NBodySetup
  readonly world: NBodyWorld
  readonly field: NBodyField
  readonly burns: NbBurn[] = []
  burnIndex = 0
  burning = false
  private lastVgo = Infinity
  private burnDir: Vec3 | null = null
  private burnStartDv = 0
  private solver: Generator<void, Vec3 | null, void> | null = null
  /** The circular orbit reached (after the capture or the arrival burn): its radius (m), a and e about the barycentre, and when. */
  orbit: { rM: number; a: number; e: number; t: number } | null = null
  /** The most eccentricity seen since then, and the closest pass of each body (m from its centre). */
  eMaxSeen = 0
  readonly closest: Float64Array
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  private orbitJudged = false
  private readonly trail: number[] = []
  private nextTrailT = -Infinity
  private readonly e0: number
  private readonly tmp: Vec3 = [0, 0, 0]
  /** Guides: the orbit aimed at (solid), the critical radius (dashed), the planned arc (dashed); a_b. */
  private readonly guides: FieldScene['guides']

  constructor(level: LevelMeta, sim: Simulation, setup: NBodySetup) {
    this.lvl = level
    this.spec = setup.spec
    this.sim = sim
    this.setup = setup
    const w = setup.world
    this.world = w
    this.field = new NBodyField(w.mu, w.y0, w.radii, { onStep: (t, y) => this.sample(t, y[0]!, y[1]!, y[2]!) })
    this.closest = new Float64Array(w.mu.length).fill(Infinity)
    this.e0 = totalEnergy(this.field.sys, this.field.y)
    sim.perturbations = [this.field.perturbation('nbody')]
    sim.coaster = this.field
    sim.setThrottle(0)
    const arc = setup.capture ? conicPath(setup.capture.r0, setup.capture.v0, setup.capture.tp, w.muTotal, w.ab) : conicPath(setup.transfer!.rDep, setup.transfer!.v1, setup.transfer!.tArr - setup.transfer!.tDep, w.muTotal, w.ab)
    this.guides = [
      { name: 'Chosen orbit', color: '#38BDF8', points: ring(this.targetR() / w.ab), closed: true },
      { name: 'Critical radius', color: '#94A3B8', points: ring(w.critical), closed: true },
      { name: 'Planned arc', color: '#94A3B8', points: xy3(arc), closed: false },
    ]
    if (this.spec.kind === 'binary' && setup.capture) {
      const p = setup.capture
      const aim = { r: p.rPe, t: p.tp }
      this.burns.push({ kind: 'tcm', at: DAY, planned: 0, aim }, { kind: 'tcm', at: p.tp - 5 * DAY, planned: 0, aim }, { kind: 'capture', at: p.tp, planned: p.dvCapture })
    } else if (setup.transfer) {
      const p = setup.transfer
      const aim = { r: p.rArr, t: p.tArr }
      const tof = p.tArr - p.tDep
      this.burns.push({ kind: 'depart', at: p.tDep, planned: p.dv1, target: p.v1 })
      if (tof > 6 * DAY) this.burns.push({ kind: 'tcm', at: p.tDep + DAY, planned: 0, aim })
      this.burns.push({ kind: 'tcm', at: p.tArr - Math.max(1.5 * DAY, 0.25 * tof), planned: 0, aim }, { kind: 'arrive', at: p.tArr, planned: p.dv2 })
    }
  }

  // -------------------------------------------------------------------------
  // Read-outs of the field
  // -------------------------------------------------------------------------

  /** Osculating elements about the barycentre (μ_total). */
  elements() {
    const s = this.sim.state
    return elementsFromState(s.r, s.v, this.world.muTotal, 0)
  }

  /** Relative energy drift of the massive bodies' integration since t = 0. */
  energyDrift(): number {
    return Math.abs((totalEnergy(this.field.sys, this.field.y) - this.e0) / this.e0)
  }

  /** The goal's hold span after the orbit is reached, s. */
  holdS(): number {
    const g = this.lvl.goal
    return (g.type === 'circumbinary' ? g.periods : g.type === 'galaxy-orbit' ? g.holdPeriods : 0) * this.world.periodS
  }

  /** The radius aimed at, m. */
  targetR(): number {
    return this.setup.capture ? this.setup.capture.rp : this.setup.transfer!.targetAb * this.world.ab
  }

  // -------------------------------------------------------------------------
  // Burns
  // -------------------------------------------------------------------------

  private get current(): NbBurn | undefined {
    return this.burns[this.burnIndex]
  }

  private engineAccel(): number {
    const spec = this.sim.stageSpec('kick')
    return spec ? spec.thrustVac / this.sim.mass() : 0
  }

  private lightAt(b: NbBurn): number {
    if (b.kind === 'tcm') return b.at
    const spec = this.sim.stageSpec('kick')
    if (!spec) return b.at
    const ve = spec.engine.ispVac * G0
    const dur = (this.sim.mass() / spec.mdot) * (1 - Math.exp(-b.planned / ve))
    return b.at - dur / 2
  }

  private vgo(b: NbBurn): Vec3 | null {
    const s = this.sim.state
    if (b.target) return sub(b.target, s.v)
    // Capture and arrival: circular about the barycentre where the craft is now.
    if (b.kind === 'capture' || b.kind === 'arrive') return sub(circularVelocity(this.world, s.r), s.v)
    return null
  }

  private startBurn(b: NbBurn) {
    const sim = this.sim
    this.burning = true
    this.lastVgo = Infinity
    const v0 = this.vgo(b)
    this.burnDir = v0 && len3(v0) > 0 ? unit(v0) : null
    this.burnStartDv = sim.state.dvSpent
    b.t0 = sim.state.t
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
      b.t1 = sim.state.t
      sim.setThrottle(0)
      if (b.kind === 'capture' || b.kind === 'arrive') {
        const el = this.elements()
        this.orbit = { rM: len3(sim.state.r), a: el.a, e: el.e, t: sim.state.t }
        this.eMaxSeen = el.e
      }
    }
    this.burnIndex++
  }

  private skip(b: NbBurn) {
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
      const at = this.lightAt(b)
      if (s.t < at - POINT_LEAD) return
      if (b.kind === 'tcm' && !b.target) {
        if (s.t < at) return
        if (!this.solver) this.solver = shootFieldSteps(this.field, s.r, s.v, s.t, b.aim!.r, b.aim!.t, 3_000, 2e-6 * len3(b.aim!.r))
        const x = this.solver.next()
        if (!x.done) return
        this.solver = null
        const dv = x.value
        if (!dv || len3(dv) < TCM_MIN) return this.skip(b)
        b.target = add(s.v, dv)
        b.planned = len3(dv)
      }
      const v = this.vgo(b)
      if (!v) return this.skip(b)
      if (len3(v) > 1e-6) sim.setTargetDirection(unit(v))
      s.guided = true
      if (s.t < at || angle3(sim.axis(), unit(v)) > 1 * (Math.PI / 180)) return
      if (s.stages.kick.fuel <= 0 || !s.stages.kick.attached) return this.skip(b)
      this.startBurn(b)
    }
    const v = this.vgo(b)
    if (!v) return this.endBurn()
    const L = len3(v)
    s.guided = true
    const aT = this.engineAccel()
    const through = this.burnDir !== null && dot3(v, this.burnDir) <= 0
    if (L < VGO_DONE || through || L > this.lastVgo + aT * dt + 0.05 || s.stages.kick.fuel <= 0) return this.endBurn()
    this.lastVgo = L
    sim.setTargetDirection(unit(v))
    const tail = aT * 2
    sim.setThrottle(Math.min(1, Math.max(0.02, Math.min(L / tail, L / Math.max(1e-9, aT * dt)))))
  }

  nextEvent(): number {
    const b = this.current
    if (!b || this.result) return Infinity
    if (this.burning || this.solver) return this.sim.state.t
    return this.lightAt(b) - POINT_LEAD
  }

  maxWarp(w: number): number {
    if (this.solver) return 1
    if (!this.burning) return w
    return Math.min(w, this.lastVgo < 2 * this.engineAccel() ? 1 : 20)
  }

  afterStep() {
    this.watch()
  }

  afterCoast() {
    this.watch()
  }

  /** The trail, inertial, in binary semi-major axes: a point every TRAIL_DT (from the frames and the coast's own steps). */
  private sample(t: number, x: number, y: number, z: number) {
    if (t < this.nextTrailT) return
    this.nextTrailT = t + TRAIL_DT
    const k = 1 / this.world.ab
    this.trail.push(x * k, y * k, z * k)
    if (this.trail.length > TRAIL_MAX * 3) {
      const half = Math.floor(this.trail.length / 6) * 3
      const old = this.trail.splice(0, half)
      const thin: number[] = []
      for (let i = 0; i < old.length; i += 6) thin.push(old[i]!, old[i + 1]!, old[i + 2]!)
      this.trail.unshift(...thin)
    }
  }

  private watch() {
    const s = this.sim.state
    this.sample(s.t, s.r[0], s.r[1], s.r[2])
    for (let i = 0; i < this.closest.length; i++) {
      const d = len3(sub(s.r, this.field.positionAt(i, s.t, this.tmp)))
      if (d < this.closest[i]!) this.closest[i] = d
    }
    if (this.orbit && !this.burning) {
      const e = this.elements().e
      if (e > this.eMaxSeen) this.eMaxSeen = e
    }
    this.judge()
  }

  private judge() {
    if (this.result) return
    const s = this.sim.state
    const g = this.lvl.goal
    for (let i = 0; i < this.closest.length; i++) {
      if (this.closest[i]! < this.world.radii[i]!) {
        this.result = { outcome: 'fail', reason: 'star-impact' }
        return
      }
    }
    if (len3(s.r) > MAX_AB * this.world.ab && (this.orbit || s.t > (this.setup.capture?.tp ?? 0))) {
      this.result = { outcome: 'fail', reason: 'ejected' }
      return
    }
    if (g.type !== 'circumbinary' && g.type !== 'galaxy-orbit') return
    const fuelOut = s.stages.kick.fuel <= 0
    const last = this.burns[this.burns.length - 1]!
    if (!this.orbit) {
      if (last.skipped) this.result = { outcome: 'fail', reason: fuelOut ? 'fuel' : 'off-orbit' }
      else if (!this.burning && s.t > last.at + (g.type === 'galaxy-orbit' ? g.slackDays : 1) * DAY) this.result = { outcome: 'fail', reason: g.type === 'galaxy-orbit' ? 'too-late' : 'off-orbit' }
      return
    }
    if (this.burning) return
    const o = this.orbit
    // The orbit reached: circular where it was aimed (fuel ran out mid-burn: it is not).
    if (!this.orbitJudged) {
      this.orbitJudged = true
      const off = Math.abs(o.rM / this.targetR() - 1) > (g.type === 'galaxy-orbit' ? g.radiusTol : 0.05) || o.e > g.eMax
      if (off) {
        this.result = { outcome: 'fail', reason: fuelOut ? 'fuel' : 'off-orbit' }
        return
      }
    }
    if (this.eMaxSeen > g.eMax) {
      this.result = { outcome: 'fail', reason: 'unstable' }
      return
    }
    if (s.t >= o.t + this.holdS()) this.result = { outcome: 'success', reason: null }
  }

  // -------------------------------------------------------------------------
  // Session hooks
  // -------------------------------------------------------------------------

  checkGoal(): GoalCheck {
    const g = this.lvl.goal
    const s = this.sim.state
    const o = this.orbit
    if (!o || (g.type !== 'circumbinary' && g.type !== 'galaxy-orbit')) return { captured: false, met: false }
    const held = s.t >= o.t + this.holdS()
    const circular = this.eMaxSeen <= g.eMax
    return { captured: true, e: circular, met: circular && held }
  }

  verdict() {
    return this.result
  }

  dvToGoal(): number {
    let sum = 0
    for (let i = this.burnIndex; i < this.burns.length; i++) sum += this.burns[i]!.planned
    return sum
  }

  precision(): Partial<Record<FieldMetric, number>> {
    const out: Partial<Record<FieldMetric, number>> = {}
    if (this.spec.kind === 'binary') {
      if (this.orbit) {
        const r = this.orbit.rM / this.world.ab
        const c = this.world.critical
        out.insideCriticalPct = ((c - r) / c) * 100
        out.radiusOverCriticalPct = ((r - c) / c) * 100
      }
      return out
    }
    const dep = this.burns.find((b) => b.kind === 'depart')
    const arr = this.burns.find((b) => b.kind === 'arrive')
    if (dep?.t0 !== undefined && arr?.t1 !== undefined) out.transferDays = (arr.t1 - dep.t0) / DAY
    return out
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const rows: FieldRow[] = []
    for (const b of this.burns) {
      if (!b.done) continue
      rows.push({ label: burnName(b.kind), value: fmtDv(b.dv!), ok: null })
    }
    const ab = this.world.ab
    if (this.orbit) {
      rows.push({ label: 'Orbit reached', value: `${(this.orbit.rM / ab).toFixed(3)} a_b · e ${this.orbit.e.toFixed(3)}`, ok: null })
      rows.push({ label: 'Largest e since', value: this.eMaxSeen.toFixed(3), ok: null })
      rows.push({ label: 'Binary periods flown', value: ((s.t - this.orbit.t) / this.world.periodS).toFixed(1), ok: null })
    }
    rows.push({ label: 'Critical radius (scan)', value: `${this.world.critical.toFixed(2)} a_b`, ok: null })
    const tp = this.precision().transferDays
    if (tp !== undefined) rows.push({ label: 'Transfer', value: `${tp.toFixed(1)} d`, ok: null })
    rows.push({ label: 'Star energy drift', value: this.energyDrift().toExponential(1), ok: null })
    rows.push({ label: 'Δv spent', value: fmtDv(s.dvSpent), ok: null })
    rows.push({ label: 'Mission time', value: `${(s.t / DAY).toFixed(1)} days`, ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const s = this.sim.state
    const w = this.world
    const g = this.lvl.goal
    const R = len3(s.r)
    const el = this.elements()
    const next = this.current
    const rows: FieldRow[] = []
    rows.push({ label: 'From the barycentre', value: `${(R / w.ab).toFixed(2)} a_b · ${(R / AU).toFixed(3)} AU`, ok: null })
    if (this.spec.kind === 'binary') {
      rows.push({ label: 'Critical radius · HW fit', value: `${w.critical.toFixed(2)} · ${w.hw.toFixed(2)} a_b`, ok: this.orbit ? this.orbit.rM / w.ab >= w.critical : null })
    } else {
      rows.push({ label: 'Target · critical', value: `${this.setup.transfer!.targetAb.toFixed(1)} · ${w.critical.toFixed(2)} a_b`, ok: null })
    }
    const eMax = g.type === 'circumbinary' || g.type === 'galaxy-orbit' ? g.eMax : 1
    rows.push({ label: 'e now · most since orbit', value: `${el.e < 10 ? el.e.toFixed(3) : el.e.toFixed(0)} · ${this.orbit ? this.eMaxSeen.toFixed(3) : '—'}`, ok: this.orbit ? this.eMaxSeen <= eMax : null })
    const held = this.orbit ? (s.t - this.orbit.t) / w.periodS : 0
    const need = this.holdS() / w.periodS
    rows.push({ label: 'Binary periods held', value: `${held.toFixed(1)} of ${need.toFixed(0)} (${(w.periodS / DAY).toFixed(1)} d each)`, ok: null })
    rows.push({ label: 'Star energy drift', value: `${this.energyDrift().toExponential(1)} (n-body)`, ok: null })
    let progress: number | null = null
    if (this.orbit) progress = Math.min(1, held / need)
    const status = this.result
      ? this.result.outcome === 'success' ? 'Goal met' : 'Goal lost'
      : this.burning && next ? `${burnName(next.kind)} burning`
      : this.solver ? 'Solving a correction on the full field'
      : next ? `${burnName(next.kind)} in ${fmtTime(Math.max(0, this.lightAt(next) - s.t))}`
      : this.orbit ? 'Holding the orbit' : 'No burns left'
    return { level: 'X', kind: this.spec.kind, status, rows, progress, distance: { label: 'From the barycentre', m: R }, fiction: this.spec.departure?.engineId === 'fusion' }
  }

  scene(): FieldScene {
    const w = this.world
    const k = 1 / w.ab
    const t = this.sim.state.t
    const s = this.sim.state
    const bodies = Array.from(w.mu, (_m, i) => {
      const p = this.field.positionAt(i, t, [0, 0, 0])
      return { name: w.names[i]!, p: [p[0] * k, p[1] * k, p[2] * k] as Vec3, radius: w.radii[i]! * k, color: w.colors[i]! }
    })
    return {
      unitM: w.ab,
      frame: 'inertial',
      bodies,
      points: [],
      craft: [s.r[0] * k, s.r[1] * k, s.r[2] * k],
      trail: Float32Array.from(this.trail),
      zvc: null,
      guides: this.guides,
      arrow: null,
      version: 0,
    }
  }

  card(type: SimEventType, ev: SimEvent, n: number): KeplerCard | null {
    return nbodyCard(this, type, ev, n)
  }
}

const burnName = (k: BurnKind) => (k === 'depart' ? 'Departure burn' : k === 'tcm' ? 'Correction' : k === 'capture' ? 'Capture burn' : 'Arrival burn')

export function fmtDv(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} km/s`
  if (ms >= 100) return `${Math.round(ms)} m/s`
  return `${ms.toFixed(2)} m/s`
}

function fmtTime(s: number): string {
  if (s >= 2 * DAY) return `${(s / DAY).toFixed(1)} d`
  if (s >= 3_600) return `${(s / 3_600).toFixed(1)} h`
  if (s >= 60) return `${Math.round(s / 60)} min`
  return `${Math.round(s)} s`
}

// ---------------------------------------------------------------------------
// Design-view planner
// ---------------------------------------------------------------------------

/** A conic about the barycentre sampled as x y pairs (a_b) from t0 over dt. */
function conicPath(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number, ab: number, n = 160): Float32Array {
  const out = new Float32Array(2 * (n + 1))
  const rr: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
  for (let i = 0; i <= n; i++) {
    if (i === 0) {
      rr[0] = r[0]; rr[1] = r[1]
    } else propagateConic(r, v, (dt * i) / n, mu, rr, vv)
    out[2 * i] = rr[0] / ab
    out[2 * i + 1] = rr[1] / ab
  }
  return out
}

function plotBodies(w: NBodyWorld) {
  return Array.from(w.mu, (_m, i) => ({ name: w.names[i]!, x: w.y0[6 * i]! / w.ab, y: w.y0[6 * i + 1]! / w.ab, r: w.radii[i]! / w.ab, color: w.colors[i]! }))
}

const kmsText = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)} km/s` : '—')

export function nbodyPreview(level: LevelMeta, plan: FlightPlanChoice = {}): FieldPreview | null {
  const spec = level.nbody
  if (!spec) return null
  const w = worldOf(spec)
  const crit = w.critical
  if (spec.kind === 'binary') {
    const p = capturePlan(spec, plan)
    const row = scanAt(spec, p.ab)
    const kept = row ? Math.round(row[1] * spec.stability.phases) : NaN
    const outside = p.ab >= crit
    const g = level.goal as CircumbinaryGoal
    return {
      title: `${w.name} · a circular orbit about two suns`,
      rows: [
        { label: 'Capture radius', value: `${p.ab.toFixed(1)} a_b · ${(p.rp / AU).toFixed(3)} AU`, ok: outside },
        { label: 'Critical radius · HW fit', value: `${crit.toFixed(2)} · ${w.hw.toFixed(2)} a_b`, ok: null },
        { label: `Scan, ${spec.stability.periods} periods`, value: row ? `${kept} of ${spec.stability.phases} phases kept at ${row[0].toFixed(2)} a_b` : '—', ok: row ? row[1] >= 1 : null },
        { label: 'Capture burn', value: `${kmsText(p.dvCapture)} (v∞ ${spec.capture!.vInfKms} km/s)`, ok: null },
        { label: 'Then flown', value: `${g.periods} binary periods · ${((g.periods * w.periodS) / DAY).toFixed(0)} d`, ok: null },
      ],
      ok: outside,
      note: outside
        ? 'The fusion stage is invented; the gravity is not. Outside the critical radius every phase of the scan kept its orbit for 300 binary periods.'
        : `The fusion stage is invented; the gravity is not. Inside the critical radius the scan lost ${spec.stability.phases - kept} of ${spec.stability.phases} phases: each pass of the stars pumps the eccentricity up.`,
      plot: {
        extent: 4.5,
        cx: 0,
        bodies: plotBodies(w),
        points: [],
        path: conicPath(p.r0, p.v0, p.tp, w.muTotal, w.ab),
        zvc: null,
        rings: [
          { r: crit, color: '#EF4444', dash: true },
          { r: p.ab, color: '#38BDF8', dash: false },
        ],
      },
    }
  }
  const p = transferPlan(spec, plan)
  const outside = p.targetAb >= crit
  return {
    title: `${w.name} · open galaxy: a transfer of your own`,
    rows: [
      { label: 'Target orbit', value: `${p.targetAb.toFixed(1)} a_b · ${((p.targetAb * w.ab) / AU).toFixed(3)} AU`, ok: outside },
      { label: 'Time of flight · transfer angle', value: `${p.tofDays} d · ${Number.isFinite(p.thetaDeg) ? p.thetaDeg.toFixed(0) : '—'}°`, ok: p.ok },
      { label: 'Departure · arrival burn', value: `${kmsText(p.dv1)} · ${kmsText(p.dv2)}`, ok: null },
      { label: 'Critical radius (scan)', value: `${crit.toFixed(2)} a_b`, ok: null },
      { label: 'Start orbit', value: `${spec.transfer!.startAb.toFixed(1)} a_b`, ok: null },
    ],
    ok: outside && p.ok,
    note: !p.ok
      ? 'No transfer in this time.'
      : outside
        ? 'The fusion stage is invented; the gravity is not. Lambert on the monopole picks the cheapest angle; corrections on the way fly the full field.'
        : 'The fusion stage is invented; the gravity is not. This orbit is inside the critical radius: the binary will pump it up and throw it out.',
    plot: {
      extent: Math.max(spec.transfer!.startAb, p.targetAb) + 0.6,
      cx: 0,
      bodies: plotBodies(w),
      points: [],
      path: conicPath(p.rDep, p.v1, p.tArr - p.tDep, w.muTotal, w.ab),
      zvc: null,
      rings: [
        { r: crit, color: '#EF4444', dash: true },
        { r: p.targetAb, color: '#38BDF8', dash: false },
        { r: spec.transfer!.startAb, color: '#94A3B8', dash: false },
      ],
    },
  }
}

// ---------------------------------------------------------------------------
// KEPLER cards
// ---------------------------------------------------------------------------

function nbodyCard(f: NBodyFlight, type: SimEventType, ev: SimEvent, _n: number): KeplerCard | null {
  if (type !== 'departure-cutoff') return null
  const sim = f.sim
  const dv = (() => {
    const spec = ev.stage ? sim.stageSpec(ev.stage) : null
    return spec && ev.m0 && ev.mf ? spec.engine.ispVac * G0 * Math.log(ev.m0 / ev.mf) : NaN
  })()
  const w = f.world
  const last = f.burns.filter((b) => b.done).at(-1)
  if (!last) return null
  if (last.kind === 'tcm') {
    return {
      type,
      title: 'Correction on the full field',
      text: `The plan was a conic about the barycentre, as if the two stars were one. They are not: the pair turns every ${(w.periodS / DAY).toFixed(1)} days and its pull wobbles. The guidance shot the full n-body field forward and solved for the Δv that puts the craft back on the aim point.`,
      equation: `Δv = ${fmtDv(dv)} on day ${(sim.state.t / DAY).toFixed(1)}`,
      more: 'Newton on finite differences: propagate, measure the miss, nudge each velocity component, solve the 3×3 system, repeat.',
    }
  }
  if (last.kind === 'depart') {
    const p = f.setup.transfer!
    return {
      type,
      title: 'Departure · fusion drive (fiction)',
      text: `Lambert's problem on the monopole: the arc that joins the start to a point ${p.targetAb.toFixed(1)} a_b out in ${p.tofDays} days. Of all arrival points, the one at ${p.thetaDeg.toFixed(0)}° costs least.`,
      equation: `Δv = ${fmtDv(dv)} · planned ${fmtDv(p.dv1)} + arrival ${fmtDv(p.dv2)}`,
      more: 'No drive of 20,000 s Isp exists; the rocket equation with it does: Δv = Isp g₀ ln(m₀/m_f).',
    }
  }
  const r = len3(sim.state.r) / w.ab
  const inside = r < w.critical
  return {
    type,
    title: last.kind === 'capture' ? 'Captured about two suns' : 'Arrived on the chosen orbit',
    text: inside
      ? `At ${r.toFixed(2)} a_b the orbit is inside the critical radius (${w.critical.toFixed(2)} a_b from the scan). Each time the stars swing past, they kick it a little, and the kicks add up.`
      : `At ${r.toFixed(2)} a_b the orbit is outside the critical radius (${w.critical.toFixed(2)} a_b from the scan): the stars' kicks average out, and the orbit only wobbles.`,
    equation: `v = √(μ/r · [1 + ¾q(1−q)(1 + 3e²/2)(a_b/r)²]) · Δv = ${fmtDv(dv)}`,
    more: `Holman & Wiegert (1999) fit the critical radius of a binary: a_c = 1.60 + 5.10e − 2.22e² + 4.12μ − 4.27eμ − 5.09μ² + 4.61e²μ² = ${w.hw.toFixed(2)} a_b for ${w.name}. Kepler-16b orbits at 3.14 a_b, just outside.`,
  }
}

/** A circle about the barycentre, xyz triples. */
function ring(r: number, n = 256): Float32Array {
  const a = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    a[3 * i] = r * Math.cos((2 * Math.PI * i) / n)
    a[3 * i + 1] = r * Math.sin((2 * Math.PI * i) / n)
  }
  return a
}

/** x y pairs to xyz triples (z = 0). */
function xy3(p: Float32Array): Float32Array {
  const n = p.length / 2
  const a = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    a[3 * i] = p[2 * i]!
    a[3 * i + 1] = p[2 * i + 1]!
  }
  return a
}
