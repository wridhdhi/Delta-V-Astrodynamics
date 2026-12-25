/**
 * Act XII · 46 Binary Hop: planet to planet about one star of a binary, on
 * Act X's n-body field.
 *
 * Tandem (sim/otherSunsBodies.ts) is a K dwarf, A, with an M dwarf, B, 10 AU
 * out on an orbit of e = 0.2. Orbits about A alone (S-type) keep their shape
 * only inside a critical radius: Holman & Wiegert's fit gives 0.254 a_b for
 * this pair; the scan stored with the level (sim/sTypeStability.ts, 300
 * binary periods, 8 phases) keeps every phase out to 0.24 a_b and none past
 * 0.30. act12.test.ts reproduces rows of it.
 *
 * The flight works about A. The sim's central term is μ_A; the hook adds B's
 * direct pull and the indirect term (A itself falls toward B), so relative to
 * A the craft feels exactly the n-body field:
 *   a = −μ_A ρ/ρ³ + μ_B [(ρ_B − ρ)/|ρ_B − ρ|³ − ρ_B/ρ_B³].
 * Coasts run on Act X's NBodyField (barycentric) through HostCoast, which
 * adds A's state before and takes it away after. The two stars fly the
 * n-body integration; the planets fly it as test bodies (μ = 0). The craft
 * starts and ends 20° along a planet's orbit from it, where an Earth-class
 * planet pulls at under 10⁻⁴ of A's pull, so leaving their mass out of the
 * field changes nothing the HUD shows.
 *
 * Plans are Lambert arcs on μ_A alone (A as if single): from the station
 * behind Tandem b to the station behind the target at the time of flight the
 * player picks. Corrections shoot on the full field, so B's pull on the arc
 * shows up as a measured correction. An arrival burn matches the station's
 * velocity; the orbit must then hold for a binary period with its
 * eccentricity about A under the goal's limit. The default target, the
 * catalogue's planet d, sits at 0.32 a_b, outside the critical radius:
 * the stars pump that orbit up within a period, and the candidate was never
 * confirmed for the same reason.
 *
 * The tug (builder delivery, biprop Isp 320 s) is real; nothing here is fiction.
 */
import { G0 } from '@/sim/constants'
import { propagateConic } from '@/sim/conics'
import { solveLambert } from '@/sim/lambert'
import { holmanWiegertS, totalEnergy, type Binary } from '@/sim/nbody'
import { elementsFromState, solveKepler } from '@/sim/orbit'
import { TANDEM_A, TANDEM_B } from '@/sim/otherSunsBodies'
import type { Perturbation } from '@/sim/perturbations'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { NBodyField, type CoastModel } from '@/sim/threeBodyCoast'
import { angle3, dot3, len3, normalize3, type Vec3 } from '@/sim/vec3'
import type { FieldChoice, FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { fmtDv, shootFieldSteps } from './nbodyLevel'

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export interface HopPlanet {
  id: string
  name: string
  /** Orbit radius about A, binary semi-major axes; longitude at t = 0, deg; mass, Earth masses (shown, not flown: see above). */
  ab: number
  phaseDeg: number
  massEarth: number
  /** Listed by a survey, never confirmed: no body flies there (the target point follows the catalogue's circle). */
  candidate?: boolean
}

export interface BinaryHopSpec {
  system: {
    name: string
    /** Binary semi-major axis, AU; eccentricity; mean anomaly at t = 0, deg (180: apastron). */
    aAu: number
    e: number
    meanAnomalyDeg: number
  }
  planets: HopPlanet[]
  /** The craft's start: this many degrees behind a planet on its orbit. Targets are reached the same way. */
  start: { planet: string; trailDeg: number }
  /** The targets the player may pick (planet ids); the first is the default. */
  targets: string[]
  tof: { minDays: number; maxDays: number; stepDays: number; defaultDays: number }
  /** The S-type scan of this binary (sTypeStability): [radius in a_b, fraction of phases kept]. */
  stability: { periods: number; phases: number; rows: [number, number][] }
}

/** 12.4: an orbit about one star of a binary (S-type), reached in time and held for some binary periods. */
export interface STypeGoal {
  type: 'stype-orbit'
  /** Arrival within this fraction of the station's radius; e about the star under eMax from then on. */
  radiusTol: number
  eMax: number
  /** Days of slack after the planned arrival. */
  slackDays: number
  /** Binary periods the orbit must then hold. */
  holdPeriods: number
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

export function validateBinaryHop(l: LevelMeta, fail: (why: string) => never): void {
  const s = l.binaryHop
  if (!s) return
  const y = s.system
  if (!y || ![y.aAu, y.e, y.meanAnomalyDeg].every(num) || !(y.e >= 0 && y.e < 1)) fail('binaryHop.system')
  if (!Array.isArray(s.planets) || !s.planets.length || !s.planets.every((p) => typeof p.id === 'string' && [p.ab, p.phaseDeg, p.massEarth].every(num) && p.ab > 0 && p.ab < 0.5)) fail('binaryHop.planets')
  const ids = s.planets.map((p) => p.id)
  if (!s.start || !ids.includes(s.start.planet) || !num(s.start.trailDeg)) fail('binaryHop.start')
  if (s.planets.find((p) => p.id === s.start.planet)!.candidate) fail('binaryHop.start: a candidate planet')
  if (!Array.isArray(s.targets) || !s.targets.length || !s.targets.every((t) => ids.includes(t) && t !== s.start.planet)) fail('binaryHop.targets')
  const t = s.tof
  if (!t || ![t.minDays, t.maxDays, t.stepDays, t.defaultDays].every(num) || !(t.minDays < t.maxDays && t.stepDays > 0)) fail('binaryHop.tof')
  const st = s.stability
  if (!st || !num(st.periods) || !num(st.phases) || !Array.isArray(st.rows) || st.rows.length < 2 || !st.rows.every((r) => r.length === 2 && r.every(num))) fail('binaryHop.stability')
  if (l.goal.type !== 'stype-orbit') fail('a binary hop needs an stype-orbit goal')
}

// ---------------------------------------------------------------------------
// The system
// ---------------------------------------------------------------------------

const AU = 1.495978707e11
const DAY = 86_400
const YEAR = 365.25 * DAY
const DEG = Math.PI / 180
/** The departure burn is centred this long after the start (the nose turns first). */
export const HOP_DEPART_AT = 3_600
const PLANET_RADIUS_M = 6.4e6

export interface HopWorld {
  name: string
  muA: number
  muB: number
  binary: Binary
  /** Binary semi-major axis, m, and period, s. */
  ab: number
  periodS: number
  /** Field bodies: A, B, then the confirmed planets (μ = 0). State at t = 0 about the barycentre. */
  mu: Float64Array
  y0: Float64Array
  radii: Float64Array
  names: string[]
  colors: string[]
  /** Planet id → field index (−1: a candidate, not flown). */
  index: Record<string, number>
  /** Critical radius from the stored scan (the largest radius out to which every phase held), and Holman–Wiegert's fit; a_b. */
  critical: number
  hw: number
}

const worldCache = new Map<BinaryHopSpec, HopWorld>()

/** The S-type critical radius of a scan: the largest radius out to which every phase was kept (NaN: none). */
export function sCriticalOf(rows: readonly [number, number][]): number {
  const sorted = [...rows].sort((a, b) => a[0] - b[0])
  let c = NaN
  for (const r of sorted) {
    if (r[1] < 1) break
    c = r[0]
  }
  return c
}

/** The scan row at or below a radius (the radius it speaks for). */
export function hopScanAt(spec: BinaryHopSpec, ab: number): [number, number] | null {
  let best: [number, number] | null = null
  for (const r of spec.stability.rows) if (r[0] <= ab + 1e-9 && (!best || r[0] > best[0])) best = r
  return best
}

/** B relative to A at mean anomaly M (periapsis along +x): position, m, and velocity, m/s. */
function binaryRelative(b: Binary, M: number): { r: Vec3; v: Vec3 } {
  const E = solveKepler(M, b.e)
  const s = Math.sqrt(1 - b.e * b.e)
  const n = Math.sqrt(b.muTotal / b.a ** 3)
  const d = 1 - b.e * Math.cos(E)
  return {
    r: [b.a * (Math.cos(E) - b.e), b.a * s * Math.sin(E), 0],
    v: [(-n * b.a * Math.sin(E)) / d, (n * b.a * s * Math.cos(E)) / d, 0],
  }
}

export function hopWorldOf(spec: BinaryHopSpec): HopWorld {
  const hit = worldCache.get(spec)
  if (hit) return hit
  const y = spec.system
  const muA = TANDEM_A.mu, muB = TANDEM_B.mu
  const ab = y.aAu * AU
  const binary: Binary = { muTotal: muA + muB, a: ab, e: y.e, q: muB / (muA + muB) }
  const rel = binaryRelative(binary, y.meanAnomalyDeg * DEG)
  const q = binary.q
  const A: Vec3 = [-q * rel.r[0], -q * rel.r[1], 0], vA: Vec3 = [-q * rel.v[0], -q * rel.v[1], 0]
  const B: Vec3 = [(1 - q) * rel.r[0], (1 - q) * rel.r[1], 0], vB: Vec3 = [(1 - q) * rel.v[0], (1 - q) * rel.v[1], 0]
  const state = [...A, ...vA, ...B, ...vB]
  const mu = [muA, muB]
  const radii = [TANDEM_A.radius, TANDEM_B.radius]
  const names = [TANDEM_A.name, TANDEM_B.name]
  const colors = ['#F5A524', '#EF4444']
  const index: Record<string, number> = {}
  const PLANET_COLORS = ['#64748B', '#0EA5E9', '#8B5CF6']
  for (const p of spec.planets) {
    if (p.candidate) {
      index[p.id] = -1
      continue
    }
    // Circular about A (the field gives it its forced eccentricity from there).
    const R = p.ab * ab
    const th = p.phaseDeg * DEG
    const v = Math.sqrt(muA / R)
    state.push(A[0] + R * Math.cos(th), A[1] + R * Math.sin(th), 0, vA[0] - v * Math.sin(th), vA[1] + v * Math.cos(th), 0)
    index[p.id] = mu.length
    mu.push(0)
    radii.push(PLANET_RADIUS_M)
    names.push(p.name)
    colors.push(PLANET_COLORS[(mu.length - 3) % PLANET_COLORS.length]!)
  }
  const w: HopWorld = {
    name: y.name,
    muA,
    muB,
    binary,
    ab,
    periodS: 2 * Math.PI * Math.sqrt(ab ** 3 / binary.muTotal),
    mu: Float64Array.from(mu),
    y0: Float64Array.from(state),
    radii: Float64Array.from(radii),
    names,
    colors,
    index,
    critical: sCriticalOf(spec.stability.rows),
    hw: holmanWiegertS(q, y.e),
  }
  worldCache.set(spec, w)
  return w
}

const planetOf = (spec: BinaryHopSpec, id: string): HopPlanet => spec.planets.find((p) => p.id === id)!

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const unit = (a: Readonly<Vec3>): Vec3 => normalize3(a, [0, 0, 0])
/** Turn about +z by th, rad. */
const rotZ = (a: Readonly<Vec3>, th: number): Vec3 => [a[0] * Math.cos(th) - a[1] * Math.sin(th), a[0] * Math.sin(th) + a[1] * Math.cos(th), a[2]]

/** The field's bodies, for the planner's ephemeris (one per world; it moves either way in time). */
const ephemCache = new Map<HopWorld, NBodyField>()
function ephemerisOf(w: HopWorld): NBodyField {
  let f = ephemCache.get(w)
  if (!f) {
    f = new NBodyField(w.mu, w.y0, w.radii)
    ephemCache.set(w, f)
  }
  return f
}

/**
 * A planet's station at time t: the point trailDeg behind it on its orbit, relative to A (position, m;
 * velocity, m/s). Confirmed planets from the n-body field; a candidate from the catalogue's circle.
 */
export function stationAt(spec: BinaryHopSpec, id: string, t: number, field?: NBodyField): { r: Vec3; v: Vec3 } {
  const w = hopWorldOf(spec)
  const back = -spec.start.trailDeg * DEG
  const i = w.index[id]!
  if (i < 0) {
    const p = planetOf(spec, id)
    const R = p.ab * w.ab
    const n = Math.sqrt(w.muA / R ** 3)
    const th = p.phaseDeg * DEG + n * t + back
    const v = n * R
    return { r: [R * Math.cos(th), R * Math.sin(th), 0], v: [-v * Math.sin(th), v * Math.cos(th), 0] }
  }
  const f = field ?? ephemerisOf(w)
  const pA = f.positionAt(0, t, [0, 0, 0]), vA = f.velocityAt(0, t, [0, 0, 0])
  const p = f.positionAt(i, t, [0, 0, 0]), v = f.velocityAt(i, t, [0, 0, 0])
  return { r: rotZ(sub(p, pA), back), v: rotZ(sub(v, vA), back) }
}

/** A's place about the barycentre at time t (planner's ephemeris). */
function hostAt(w: HopWorld, t: number): { r: Vec3; v: Vec3 } {
  const f = ephemerisOf(w)
  return { r: f.positionAt(0, t, [0, 0, 0]), v: f.velocityAt(0, t, [0, 0, 0]) }
}

// ---------------------------------------------------------------------------
// Plans (Lambert on μ_A)
// ---------------------------------------------------------------------------

const clamp = (x: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, x !== undefined && Number.isFinite(x) ? x : d))

export function hopTargetOf(spec: BinaryHopSpec, c: FieldChoice = {}): string {
  return c.hopTarget && spec.targets.includes(c.hopTarget) ? c.hopTarget : spec.targets[0]!
}

export function hopTofOf(spec: BinaryHopSpec, c: FieldChoice = {}): number {
  const t = spec.tof
  const x = clamp(c.tofDays, t.minDays, t.maxDays, t.defaultDays)
  return Math.min(t.maxDays, t.minDays + Math.round((x - t.minDays) / t.stepDays) * t.stepDays)
}

export interface HopPlan {
  target: string
  tofDays: number
  /** Mission time 0: the start (behind the start planet), about A. */
  r0: Vec3
  v0: Vec3
  /** Departure (centre of the burn), mission s: state there and the velocity after. */
  tDep: number
  rDep: Vec3
  vDep: Vec3
  v1: Vec3
  /** Arrival, mission s: the station (about A, and about the barycentre for the corrections), the arc's velocity there. */
  tArr: number
  rArr: Vec3
  vStation: Vec3
  aimBary: Vec3
  v2: Vec3
  dv1: number
  dv2: number
  /** Transfer angle, deg. */
  thetaDeg: number
  ok: boolean
}

const planCache = new Map<string, HopPlan>()
const keyOf = (spec: BinaryHopSpec) => `${spec.system.name}|${spec.system.aAu}|${spec.system.meanAnomalyDeg}|${JSON.stringify(spec.planets)}|${spec.start.planet}|${spec.start.trailDeg}`

function startState(spec: BinaryHopSpec): { r0: Vec3; v0: Vec3; rDep: Vec3; vDep: Vec3 } {
  const w = hopWorldOf(spec)
  const s = stationAt(spec, spec.start.planet, 0)
  const rDep: Vec3 = [0, 0, 0], vDep: Vec3 = [0, 0, 0]
  // Where the start coasts to by the burn, on the plan's model (A alone).
  propagateConic(s.r, s.v, HOP_DEPART_AT, w.muA, rDep, vDep)
  return { r0: s.r, v0: s.v, rDep, vDep }
}

/** The Lambert arc (on μ_A) from the start station to the target's station in the time of flight. */
export function hopPlan(spec: BinaryHopSpec, choice: FieldChoice = {}): HopPlan {
  const target = hopTargetOf(spec, choice)
  const tofDays = hopTofOf(spec, choice)
  const key = `${keyOf(spec)}|${target}|${tofDays}`
  const hit = planCache.get(key)
  if (hit) return hit
  const w = hopWorldOf(spec)
  const { r0, v0, rDep, vDep } = startState(spec)
  const tArr = HOP_DEPART_AT + tofDays * DAY
  const st = stationAt(spec, target, tArr)
  const aimBary = add(st.r, hostAt(w, tArr).r)
  const s = solveLambert(rDep, st.r, tofDays * DAY, w.muA)
  const cosTh = dot3(rDep, st.r) / (len3(rDep) * len3(st.r))
  const z = rDep[0] * st.r[1] - rDep[1] * st.r[0]
  const th = Math.acos(Math.max(-1, Math.min(1, cosTh)))
  const thetaDeg = (z >= 0 ? th : 2 * Math.PI - th) / DEG
  const plan: HopPlan = s
    ? { target, tofDays, r0, v0, tDep: HOP_DEPART_AT, rDep, vDep, v1: s.v1, tArr, rArr: st.r, vStation: st.v, aimBary, v2: s.v2, dv1: len3(sub(s.v1, vDep)), dv2: len3(sub(st.v, s.v2)), thetaDeg, ok: true }
    : { target, tofDays, r0, v0, tDep: HOP_DEPART_AT, rDep, vDep, v1: vDep, tArr, rArr: st.r, vStation: st.v, aimBary, v2: vDep, dv1: NaN, dv2: NaN, thetaDeg, ok: false }
  planCache.set(key, plan)
  return plan
}

const bestCache = new Map<string, { tofDays: number; dv: number }>()

/** The planner's best for a target: the time of flight on the slider's grid that costs least. */
export function hopBest(spec: BinaryHopSpec, target: string): { tofDays: number; dv: number } {
  const key = `${keyOf(spec)}|${target}|${JSON.stringify(spec.tof)}`
  const hit = bestCache.get(key)
  if (hit) return hit
  const t = spec.tof
  let best = { tofDays: t.defaultDays, dv: Infinity }
  for (let d = t.minDays; d <= t.maxDays + 1e-9; d += t.stepDays) {
    const p = hopPlan(spec, { hopTarget: target, tofDays: d })
    const dv = p.dv1 + p.dv2
    if (p.ok && dv < best.dv) best = { tofDays: p.tofDays, dv }
  }
  bestCache.set(key, best)
  return best
}

export function binaryHopNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  const spec = level.binaryHop
  if (!spec) return null
  const loss = level.lossAllowanceKmS * 1000
  const p = hopPlan(spec, plan)
  const ideal = p.dv1 + p.dv2
  return { kind: 'voyage', ideal, losses: loss, spin: 0, total: ideal + loss, burns: [p.dv1, p.dv2] }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export function binaryHopSetup(level: LevelMeta, plan: FlightPlanChoice = {}): FieldSetup | null {
  const spec = level.binaryHop
  if (!spec) return null
  const world = hopWorldOf(spec)
  const p = hopPlan(spec, plan)
  return {
    // About star A: the sim's central term is μ_A; the hook adds B (direct and indirect).
    sim: { body: 'tandem', env: { mu: world.muA, rotationRate: 0, atmosphere: false } },
    r: p.r0,
    v: p.v0,
    keep: 'kick',
    create: (sim) => new BinaryHopFlight(level, sim, spec, p),
  }
}

/** The hook: every massive body but A, direct pull minus the pull on A (the frame falls with A). */
export function hostPerturbation(field: NBodyField, id = 'nbody'): Perturbation {
  const pA: Vec3 = [0, 0, 0], pj: Vec3 = [0, 0, 0]
  return {
    id,
    accel: (r, _v, t, out) => {
      field.positionAt(0, t, pA)
      for (let j = 1; j < field.count; j++) {
        const mu = field.sys.mu[j]!
        if (mu === 0) continue
        field.positionAt(j, t, pj)
        const bx = pj[0] - pA[0], by = pj[1] - pA[1], bz = pj[2] - pA[2]
        const dx = bx - r[0], dy = by - r[1], dz = bz - r[2]
        const d2 = dx * dx + dy * dy + dz * dz
        const b2 = bx * bx + by * by + bz * bz
        const k = mu / (d2 * Math.sqrt(d2)), kb = mu / (b2 * Math.sqrt(b2))
        out[0] += k * dx - kb * bx
        out[1] += k * dy - kb * by
        out[2] += k * dz - kb * bz
      }
    },
  }
}

/** Coasts about A on the barycentric field: A's state added before the step and taken away after. */
export class HostCoast implements CoastModel {
  private readonly rb: Vec3 = [0, 0, 0]
  private readonly vb: Vec3 = [0, 0, 0]
  private readonly pA: Vec3 = [0, 0, 0]
  private readonly vA: Vec3 = [0, 0, 0]
  constructor(readonly field: NBodyField) {}

  get lastSteps(): number {
    return this.field.lastSteps
  }

  advance(t: number, r: Vec3, v: Vec3, dt: number): number {
    const f = this.field
    f.positionAt(0, t, this.pA)
    f.velocityAt(0, t, this.vA)
    for (let k = 0; k < 3; k++) {
      this.rb[k] = r[k]! + this.pA[k]!
      this.vb[k] = v[k]! + this.vA[k]!
    }
    const done = f.advance(t, this.rb, this.vb, dt)
    // The bodies now stand where the coast left them (A first).
    for (let k = 0; k < 3; k++) {
      r[k] = this.rb[k]! - f.y[k]!
      v[k] = this.vb[k]! - f.y[3 + k]!
    }
    return done
  }

  reset(): void {
    this.field.reset()
  }
}

// ---------------------------------------------------------------------------
// The flight
// ---------------------------------------------------------------------------

type BurnKind = 'depart' | 'tcm' | 'arrive'

interface HopBurn {
  kind: BurnKind
  /** Centre of the burn (impulsive point), mission s; the planned Δv, m/s. */
  at: number
  planned: number
  /** A fixed target velocity about A (departure, corrections). */
  target?: Vec3
  /** Corrections aim at the station's place about the barycentre at the arrival. */
  aim?: { r: Vec3; t: number }
  done?: boolean
  skipped?: boolean
  dv?: number
  t0?: number
  t1?: number
}

const POINT_LEAD = 120
const VGO_DONE = 0.05
const TCM_MIN = 0.5
const TRAIL_DT = 2 * DAY
const TRAIL_MAX = 6_000
/** The arrival burn must leave the craft within this of the station's velocity, m/s (a burn cut short by an empty tank does not). */
const ARRIVE_TOL_MS = 5

export class BinaryHopFlight implements FieldFlight {
  readonly level = 'XII' as const
  readonly lvl: LevelMeta
  readonly spec: BinaryHopSpec
  readonly sim: Simulation
  readonly plan: HopPlan
  readonly world: HopWorld
  readonly field: NBodyField
  readonly burns: HopBurn[] = []
  burnIndex = 0
  burning = false
  private lastVgo = Infinity
  private burnDir: Vec3 | null = null
  private burnStartDv = 0
  private solver: Generator<void, Vec3 | null, void> | null = null
  /** The orbit reached (after the arrival burn): radius about A (m), a and e about A, and when. */
  orbit: { rM: number; a: number; e: number; t: number } | null = null
  /** The most eccentricity about A seen since, and the closest passes of A and B (m from their centres). */
  eMaxSeen = 0
  closestA = Infinity
  closestB = Infinity
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  private orbitJudged = false
  private readonly trail: number[] = []
  private nextTrailT = -Infinity
  private coastView: Float64Array | null = null
  private readonly e0: number
  private readonly tmp: Vec3 = [0, 0, 0]
  private readonly tmpA: Vec3 = [0, 0, 0]
  private readonly guides: FieldScene['guides']

  constructor(level: LevelMeta, sim: Simulation, spec: BinaryHopSpec, plan: HopPlan) {
    this.lvl = level
    this.spec = spec
    this.sim = sim
    this.plan = plan
    const w = hopWorldOf(spec)
    this.world = w
    this.field = new NBodyField(w.mu, w.y0, w.radii, { onStep: (t, y) => this.sampleBary(t, y) })
    this.e0 = totalEnergy(this.field.sys, this.field.y)
    sim.perturbations = [hostPerturbation(this.field)]
    sim.coaster = new HostCoast(this.field)
    sim.setThrottle(0)
    const k = 1 / w.ab
    this.guides = [
      { name: 'Target orbit', color: '#38BDF8', points: ring(len3(plan.rArr) * k), closed: true },
      { name: 'Critical radius', color: '#94A3B8', points: ring(w.critical), closed: true },
      { name: 'Planned arc', color: '#94A3B8', points: xy3(conicPath(plan.rDep, plan.v1, plan.tArr - plan.tDep, w.muA, w.ab)), closed: false },
    ]
    const tof = plan.tArr - plan.tDep
    const aim = { r: plan.aimBary, t: plan.tArr }
    this.burns.push(
      { kind: 'depart', at: plan.tDep, planned: plan.dv1, target: plan.v1 },
      { kind: 'tcm', at: plan.tDep + 2 * DAY, planned: 0, aim },
      { kind: 'tcm', at: plan.tArr - Math.max(10 * DAY, 0.3 * tof), planned: 0, aim },
      { kind: 'tcm', at: plan.tArr - 3 * DAY, planned: 0, aim },
      { kind: 'arrive', at: plan.tArr, planned: plan.dv2 },
    )
  }

  // -------------------------------------------------------------------------
  // Read-outs
  // -------------------------------------------------------------------------

  /** Osculating elements about A. */
  elements() {
    const s = this.sim.state
    return elementsFromState(s.r, s.v, this.world.muA, this.world.radii[0]!)
  }

  /** Specific orbital energy about A, J/kg (≥ 0: no longer bound to A). */
  energyAboutA(): number {
    const s = this.sim.state
    return 0.5 * dot3(s.v, s.v) - this.world.muA / len3(s.r)
  }

  /** Relative energy drift of the stars' integration since t = 0. */
  energyDrift(): number {
    return Math.abs((totalEnergy(this.field.sys, this.field.y) - this.e0) / this.e0)
  }

  holdS(): number {
    const g = this.lvl.goal
    return (g.type === 'stype-orbit' ? g.holdPeriods : 0) * this.world.periodS
  }

  /** B about A now, m. */
  companion(out: Vec3): Vec3 {
    const t = this.sim.state.t
    this.field.positionAt(0, t, this.tmpA)
    this.field.positionAt(1, t, out)
    out[0] -= this.tmpA[0]
    out[1] -= this.tmpA[1]
    out[2] -= this.tmpA[2]
    return out
  }

  targetPlanet(): HopPlanet {
    return planetOf(this.spec, this.plan.target)
  }

  // -------------------------------------------------------------------------
  // Burns
  // -------------------------------------------------------------------------

  private get current(): HopBurn | undefined {
    return this.burns[this.burnIndex]
  }

  private engineAccel(): number {
    const spec = this.sim.stageSpec('kick')
    return spec ? spec.thrustVac / this.sim.mass() : 0
  }

  private lightAt(b: HopBurn): number {
    if (b.kind === 'tcm') return b.at
    const spec = this.sim.stageSpec('kick')
    if (!spec) return b.at
    const ve = spec.engine.ispVac * G0
    const dur = (this.sim.mass() / spec.mdot) * (1 - Math.exp(-b.planned / ve))
    return b.at - dur / 2
  }

  private vgo(b: HopBurn): Vec3 | null {
    const s = this.sim.state
    if (b.target) return sub(b.target, s.v)
    if (b.kind === 'arrive') return sub(stationAt(this.spec, this.plan.target, s.t, this.field).v, s.v)
    return null
  }

  private startBurn(b: HopBurn) {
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
      if (b.kind === 'arrive') {
        const el = this.elements()
        this.orbit = { rM: len3(sim.state.r), a: el.a, e: el.e, t: sim.state.t }
        this.eMaxSeen = el.e
      }
    }
    this.burnIndex++
  }

  private skip(b: HopBurn) {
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
        if (!this.solver) {
          // The shot flies the barycentric field: the craft's state about the barycentre now.
          const pA = this.field.positionAt(0, s.t, [0, 0, 0]), vA = this.field.velocityAt(0, s.t, [0, 0, 0])
          this.solver = shootFieldSteps(this.field, add(s.r, pA), add(s.v, vA), s.t, b.aim!.r, b.aim!.t, 3_000, 2e-6 * len3(b.aim!.r))
        }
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
      if (s.t < at || angle3(sim.axis(), unit(v)) > 1 * DEG) return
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

  /** Each accepted coast step: the craft about the barycentre, A at the head of the same state. */
  private sampleBary(t: number, y: Float64Array) {
    if (t < this.nextTrailT) return
    if (this.coastView?.buffer !== y.buffer) this.coastView = new Float64Array(y.buffer, 0, y.byteOffset / 8)
    const all = this.coastView
    this.sample(t, y[0]! - all[0]!, y[1]! - all[1]!, y[2]! - all[2]!)
  }

  /** The trail about A, in binary semi-major axes: a point every TRAIL_DT. */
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
    const rA = len3(s.r)
    if (rA < this.closestA) this.closestA = rA
    const dB = len3(sub(s.r, this.companion(this.tmp)))
    if (dB < this.closestB) this.closestB = dB
    if (this.orbit && !this.burning) {
      const e = this.energyAboutA() >= 0 ? Infinity : this.elements().e
      if (e > this.eMaxSeen) this.eMaxSeen = e
    }
    this.judge()
  }

  private judge() {
    if (this.result) return
    const s = this.sim.state
    const g = this.lvl.goal
    if (this.closestA < this.world.radii[0]! || this.closestB < this.world.radii[1]!) {
      this.result = { outcome: 'fail', reason: 'star-impact' }
      return
    }
    if (g.type !== 'stype-orbit') return
    const fuelOut = s.stages.kick.fuel <= 0
    const last = this.burns[this.burns.length - 1]!
    if (!this.orbit) {
      if (last.skipped) this.result = { outcome: 'fail', reason: fuelOut ? 'fuel' : 'off-orbit' }
      else if (!this.burning && s.t > last.at + g.slackDays * DAY) this.result = { outcome: 'fail', reason: fuelOut ? 'fuel' : 'too-late' }
      return
    }
    if (this.burning) return
    const o = this.orbit
    // The station reached: where it was aimed, matched in speed (fuel ran out mid-burn: it is not).
    if (!this.orbitJudged) {
      this.orbitJudged = true
      const st = stationAt(this.spec, this.plan.target, o.t, this.field)
      const short = len3(sub(st.v, s.v)) > ARRIVE_TOL_MS
      const off = short || Math.abs(o.rM / len3(st.r) - 1) > g.radiusTol || o.e > g.eMax
      if (off) {
        this.result = { outcome: 'fail', reason: fuelOut ? 'fuel' : 'off-orbit' }
        return
      }
    }
    if (this.eMaxSeen > g.eMax) {
      this.result = { outcome: 'fail', reason: 'stype-unstable' }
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
    if (!o || g.type !== 'stype-orbit') return { captured: false, met: false }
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
    if (!this.orbit) return {}
    const best = hopBest(this.spec, this.plan.target).dv
    return { dvOverBestPct: ((this.sim.state.dvSpent - best) / best) * 100 }
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const w = this.world
    const rows: FieldRow[] = []
    for (const b of this.burns) {
      if (!b.done) continue
      rows.push({ label: burnName(b.kind), value: fmtDv(b.dv!), ok: null })
    }
    const p = this.targetPlanet()
    if (this.orbit) {
      rows.push({ label: `Station behind ${p.name}`, value: `${(this.orbit.rM / w.ab).toFixed(3)} a_b · e ${this.orbit.e.toFixed(3)}`, ok: null })
      rows.push({ label: 'Largest e about A since', value: Number.isFinite(this.eMaxSeen) ? this.eMaxSeen.toFixed(3) : 'unbound', ok: null })
      rows.push({ label: 'Binary periods flown', value: ((s.t - this.orbit.t) / w.periodS).toFixed(2), ok: null })
    }
    rows.push({ label: 'Critical radius (scan) · HW fit', value: `${w.critical.toFixed(2)} · ${w.hw.toFixed(3)} a_b`, ok: null })
    const best = hopBest(this.spec, this.plan.target)
    rows.push({ label: "Planner's best", value: `${fmtDv(best.dv)} in ${best.tofDays} d`, ok: null })
    rows.push({ label: 'Star energy drift', value: this.energyDrift().toExponential(1), ok: null })
    rows.push({ label: 'Δv spent', value: fmtDv(s.dvSpent), ok: null })
    rows.push({ label: 'Mission time', value: `${(s.t / YEAR).toFixed(2)} years`, ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const s = this.sim.state
    const w = this.world
    const g = this.lvl.goal
    const R = len3(s.r)
    const el = this.elements()
    const next = this.current
    const p = this.targetPlanet()
    const rows: FieldRow[] = []
    rows.push({ label: `From ${w.names[0]}`, value: `${(R / w.ab).toFixed(3)} a_b · ${(R / AU).toFixed(2)} AU`, ok: null })
    rows.push({ label: `${p.name} · critical`, value: `${p.ab.toFixed(2)} · ${w.critical.toFixed(2)} a_b`, ok: p.ab <= w.critical })
    const eMax = g.type === 'stype-orbit' ? g.eMax : 1
    const eNow = this.energyAboutA() >= 0 ? 'unbound' : el.e.toFixed(3)
    rows.push({ label: 'e about A now · most since', value: `${eNow} · ${this.orbit ? (Number.isFinite(this.eMaxSeen) ? this.eMaxSeen.toFixed(3) : 'unbound') : '—'}`, ok: this.orbit ? this.eMaxSeen <= eMax : null })
    const held = this.orbit ? (s.t - this.orbit.t) / w.periodS : 0
    const need = this.holdS() / w.periodS
    rows.push({ label: 'Binary periods held', value: `${held.toFixed(2)} of ${need.toFixed(0)} (${(w.periodS / YEAR).toFixed(1)} yr each)`, ok: null })
    if (!p.candidate) {
      const i = w.index[p.id]!
      const pA = this.field.positionAt(0, s.t, [0, 0, 0])
      const pp = this.field.positionAt(i, s.t, [0, 0, 0])
      rows.push({ label: `To ${p.name}`, value: `${(len3(sub(s.r, sub(pp, pA))) / AU).toFixed(3)} AU`, ok: null })
    } else rows.push({ label: `${w.names[1]} from A`, value: `${(len3(this.companion(this.tmp)) / AU).toFixed(2)} AU`, ok: null })
    let progress: number | null = null
    if (this.orbit) progress = Math.min(1, held / need)
    const status = this.result
      ? this.result.outcome === 'success' ? 'Goal met' : 'Goal lost'
      : this.burning && next ? `${burnName(next.kind)} burning`
      : this.solver ? 'Solving a correction on the full field'
      : next ? `${burnName(next.kind)} in ${fmtTime(Math.max(0, this.lightAt(next) - s.t))}`
      : this.orbit ? `Holding the station behind ${p.name}` : 'No burns left'
    return { level: 'XII', kind: 'binary-hop', status, rows, progress, distance: { label: 'From the main star', m: R }, fiction: false }
  }

  scene(): FieldScene {
    const w = this.world
    const k = 1 / w.ab
    const t = this.sim.state.t
    const s = this.sim.state
    const pA = this.field.positionAt(0, t, [0, 0, 0])
    const bodies = Array.from(w.mu, (_m, i) => {
      const p = this.field.positionAt(i, t, [0, 0, 0])
      return { name: w.names[i]!, p: [(p[0] - pA[0]) * k, (p[1] - pA[1]) * k, (p[2] - pA[2]) * k] as Vec3, radius: w.radii[i]! * k, color: w.colors[i]! }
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
    return hopCard(this, type, ev, n)
  }
}

const burnName = (k: BurnKind) => (k === 'depart' ? 'Departure burn' : k === 'tcm' ? 'Correction' : 'Arrival burn')

function fmtTime(s: number): string {
  if (s >= 2 * YEAR) return `${(s / YEAR).toFixed(1)} yr`
  if (s >= 2 * DAY) return `${(s / DAY).toFixed(0)} d`
  if (s >= 3_600) return `${(s / 3_600).toFixed(1)} h`
  if (s >= 60) return `${Math.round(s / 60)} min`
  return `${Math.round(s)} s`
}

// ---------------------------------------------------------------------------
// Design-view planner
// ---------------------------------------------------------------------------

/** A conic about A sampled as x y pairs (a_b) from the start over dt. */
function conicPath(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number, ab: number, n = 160): Float32Array {
  const out = new Float32Array(2 * (n + 1))
  const rr: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
  for (let i = 0; i <= n; i++) {
    if (i === 0) {
      rr[0] = r[0]
      rr[1] = r[1]
    } else propagateConic(r, v, (dt * i) / n, mu, rr, vv)
    out[2 * i] = rr[0] / ab
    out[2 * i + 1] = rr[1] / ab
  }
  return out
}

const kmsText = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)} km/s` : '—')

export function binaryHopPreview(level: LevelMeta, plan: FlightPlanChoice = {}): FieldPreview | null {
  const spec = level.binaryHop
  if (!spec) return null
  const w = hopWorldOf(spec)
  const p = hopPlan(spec, plan)
  const target = planetOf(spec, p.target)
  const best = hopBest(spec, p.target)
  const row = hopScanAt(spec, target.ab)
  const kept = row ? Math.round(row[1] * spec.stability.phases) : NaN
  const stable = target.ab <= w.critical
  const dv = p.dv1 + p.dv2
  const over = ((dv - best.dv) / best.dv) * 100
  const start = planetOf(spec, spec.start.planet)
  const k = 1 / w.ab
  const bodies = Array.from(w.mu, (_m, i) => ({ name: w.names[i]!, x: (w.y0[6 * i]! - w.y0[0]!) * k, y: (w.y0[6 * i + 1]! - w.y0[1]!) * k, r: w.radii[i]! * k, color: w.colors[i]! }))
  return {
    title: `${w.name} · ${start.name} to ${target.name}`,
    rows: [
      { label: 'Target', value: `${target.name}${target.candidate ? ' (unconfirmed)' : ''} · ${target.ab.toFixed(2)} a_b · ${((target.ab * w.ab) / AU).toFixed(1)} AU`, ok: stable },
      { label: 'Critical radius · HW fit', value: `${w.critical.toFixed(2)} · ${w.hw.toFixed(3)} a_b`, ok: null },
      { label: `Scan, ${spec.stability.periods} periods`, value: row ? `${kept} of ${spec.stability.phases} phases kept at ${row[0].toFixed(2)} a_b` : '—', ok: row ? row[1] >= 1 : null },
      { label: 'Time of flight · angle', value: `${p.tofDays} d · ${Number.isFinite(p.thetaDeg) ? p.thetaDeg.toFixed(0) : '—'}°`, ok: p.ok },
      { label: 'Departure · arrival burn', value: `${kmsText(p.dv1)} · ${kmsText(p.dv2)}`, ok: null },
      { label: "Planner's best for it", value: `${kmsText(best.dv)} in ${best.tofDays} d (${Number.isFinite(over) ? `+${over.toFixed(0)}%` : '—'})`, ok: over <= 10 },
    ],
    ok: stable && p.ok,
    note: !p.ok
      ? 'No transfer in this time.'
      : stable
        ? `Inside the critical radius every phase of the scan kept its orbit for ${spec.stability.periods} binary periods. The arc is Lambert on A alone; corrections on the way fly B's pull too.`
        : `${target.name} would orbit outside the critical radius: the scan lost ${spec.stability.phases - kept} of ${spec.stability.phases} phases there. Each pass of ${w.names[1]} pumps the orbit up.`,
    plot: {
      extent: Math.max(start.ab, target.ab) + 0.08,
      cx: 0,
      bodies,
      points: [],
      path: conicPath(p.rDep, p.v1, p.tArr - p.tDep, w.muA, w.ab),
      zvc: null,
      rings: [
        { r: w.critical, color: '#EF4444', dash: true },
        { r: target.ab, color: '#38BDF8', dash: false },
        { r: start.ab, color: '#94A3B8', dash: false },
      ],
    },
  }
}

// ---------------------------------------------------------------------------
// KEPLER cards
// ---------------------------------------------------------------------------

function hopCard(f: BinaryHopFlight, type: SimEventType, ev: SimEvent, _n: number): KeplerCard | null {
  if (type !== 'departure-cutoff') return null
  const sim = f.sim
  const dv = (() => {
    const spec = ev.stage ? sim.stageSpec(ev.stage) : null
    return spec && ev.m0 && ev.mf ? spec.engine.ispVac * G0 * Math.log(ev.m0 / ev.mf) : NaN
  })()
  const w = f.world
  const last = f.burns.filter((b) => b.done).at(-1)
  if (!last) return null
  const p = f.targetPlanet()
  const best = hopBest(f.spec, p.id)
  if (last.kind === 'depart') {
    return {
      type,
      title: `Departure · ${f.plan.tofDays} days to ${p.name}`,
      text: `Lambert's problem about ${w.names[0]} alone: the arc from the station behind ${planetOf(f.spec, f.spec.start.planet).name} to the point ${f.spec.start.trailDeg}° behind ${p.name} where it will be in ${f.plan.tofDays} days, ${f.plan.thetaDeg.toFixed(0)}° round. The planets move, so the cost depends on the time of flight: the planner's best is ${fmtDv(best.dv)} in ${best.tofDays} days.`,
      equation: `Δv = ${fmtDv(dv)} · planned ${fmtDv(f.plan.dv1)} + arrival ${fmtDv(f.plan.dv2)}`,
      more: `Waiting for the phase is the transfer window of Acts VI and XII: here the planets take ${(2 * Math.PI * Math.sqrt((planetOf(f.spec, f.spec.start.planet).ab * w.ab) ** 3 / w.muA) / YEAR).toFixed(1)} and ${(2 * Math.PI * Math.sqrt((p.ab * w.ab) ** 3 / w.muA) / YEAR).toFixed(1)} years round ${w.names[0]}.`,
    }
  }
  if (last.kind === 'tcm') {
    return {
      type,
      title: `Correction · ${w.names[1]} pulls too`,
      text: `The plan treated ${w.names[0]} as single. ${w.names[1]}, ${(len3(f.companion([0, 0, 0])) / AU).toFixed(1)} AU away, pulls on the craft and on ${w.names[0]} a little differently, and the difference (the tide) bends the arc. The guidance flew the full n-body field forward and solved for the Δv that puts the craft back on the station.`,
      equation: `Δv = ${fmtDv(dv)} on day ${(sim.state.t / DAY).toFixed(0)}`,
      more: 'In the frame of A the companion\'s pull is μ_B[(ρ_B − ρ)/|ρ_B − ρ|³ − ρ_B/ρ_B³]: the second term is A falling toward B. Newton on finite differences: propagate, measure the miss, nudge each velocity component, solve the 3×3 system, repeat.',
    }
  }
  const r = len3(sim.state.r) / w.ab
  const inside = r < w.critical
  return {
    type,
    title: inside ? `On station behind ${p.name}` : `At ${p.name}'s catalogue orbit`,
    text: inside
      ? `At ${r.toFixed(3)} a_b the orbit about ${w.names[0]} is inside the critical radius (${w.critical.toFixed(2)} a_b from the scan). ${w.names[1]}'s passes force a small eccentricity and it stays small: an S-type orbit, as γ Cephei's planet keeps.`
      : `At ${r.toFixed(3)} a_b the orbit is outside the critical radius (${w.critical.toFixed(2)} a_b). ${p.candidate ? `Nothing is here: ${p.name} was a survey candidate, and no planet keeps an orbit this far out. ` : ''}Each pass of ${w.names[1]} kicks the orbit, and the kicks add up.`,
    equation: `Δv = ${fmtDv(dv)} · a_c ≈ (0.464 − 0.380μ − 0.631e + 0.586μe + 0.150e² − 0.198μe²) a_b = ${w.hw.toFixed(3)} a_b`,
    more: `Holman & Wiegert (1999) fit the S-type limit for a binary of mass ratio μ = ${w.binary.q.toFixed(3)} and eccentricity e = ${w.binary.e}: ${w.hw.toFixed(3)} a_b. The scan stored with this level kept every phase out to ${w.critical.toFixed(2)} a_b for ${f.spec.stability.periods} binary periods.`,
  }
}

/** A circle about A, xyz triples. */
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
