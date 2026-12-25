/**
 * Act VI · Leaving Home: flights between bodies on patched conics.
 *
 * A voyage level is data (levels/act6.json, `voyage` and a voyage goal) plus
 * the planners here: where the flight starts (a parking orbit timed for the
 * departure, or a probe already on its way), the burns the 'plan' autopilot
 * flies (departure, corrections, capture), the numbers the Design view and
 * the KEPLER cards quote, and the goal check. Every planner aims on the same
 * patched-conic model the flight flies (sim/patched.ts); the burns
 * themselves are flown finite and closed-loop, so what they miss shows up
 * as a measured correction, never as a fudge.
 *
 * Kinds:
 * - 'lunar' (6.1): TLI from a parking orbit in the Moon's orbit plane, a
 *   correction at the Moon's SOI that sets the perilune, LOI there.
 * - 'mars' (6.2): a porkchop (departure day × time of flight, C3 from
 *   Lambert); the departure burn to that C3 along the asymptote; the ion
 *   engine re-aims on a Lambert arc once out of Earth's SOI, and trims the
 *   periapsis inside Mars's.
 * - 'flyby' (6.3): a probe on its way to Venus; the ion engine aims the
 *   B-plane offset for the chosen periapsis; the turn δ lowers perihelion.
 * - 'capture' (6.4): a probe falling into Jupiter's SOI on a hyperbola
 *   aimed at the chosen periapsis; one capture burn there (Oberth).
 * - 'hop' (Act XII, 43–44): 'mars' between two planets of another star,
 *   from `from` (not the Earth), on the builder's tug: it burns the
 *   departure and flies the corrections too (otherSuns.ts).
 */
import type { PlannedBurn } from '@/sim/autopilot'
import { G0 } from '@/sim/constants'
import { buildVehicle, deltaVBudget, stackFromSpec, type VehicleConfig } from '@/sim/vehicle'
import type { BuildStats } from './autosize'
import { BODIES, bodyState, ECLIPTIC_NORMAL, epochSeconds, heliocentricState, type BodyId } from '@/sim/bodies'
import { captureDv, departureDv, impactParameter, periapsisSpeed, propagateConic, turnAngle } from '@/sim/conics'
import { lambertUV } from '@/sim/lambert'
import { elementsFromState } from '@/sim/orbit'
import { coastToTransition, type PatchedOptions } from '@/sim/patched'
import type { Simulation } from '@/sim/simulation'
import { cross3, dot3, len3, normalize3, rotateAxis3, type Vec3 } from '@/sim/vec3'

/** Astronomical unit, m (IAU 2012). */
export const AU = 149_597_870_700
export const DAY_S = 86_400

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export type VoyageKind = 'lunar' | 'mars' | 'flyby' | 'capture' | 'hop'

/** A porkchop grid: departure days from the voyage epoch × times of flight. */
export interface PorkchopSpec {
  departDays: number
  departStepDays: number
  tofMinDays: number
  tofMaxDays: number
  tofStepDays: number
  defaultDepartDay: number
  defaultTofDays: number
}

export interface VoyageSpec {
  kind: VoyageKind
  /** Sim time 0 (or the porkchop's first departure day), ISO date-time, UTC. */
  epoch: string
  /** The body the flight goes to. */
  target: BodyId
  /** Hop: the planet the flight leaves (absent: the Earth). */
  from?: BodyId
  /** Spheres of influence the flight may cross. */
  bodies: BodyId[]
  /** Parking orbit altitude, km (lunar, mars). */
  parkingKm?: number
  /** The departure stage the level flies: engine and load (absent: none, the probe alone). */
  departure?: { engineId: 'hydrolox' | 'nuclear'; fill: number }
  /** Periapsis altitude the corrections aim for at the target, km (lunar, mars). */
  periapsisKm?: number
  /** Lunar: the TLI Δv the player picks, m/s. */
  tli?: { minMs: number; maxMs: number; defaultMs: number }
  /** Mars: the porkchop. */
  porkchop?: PorkchopSpec
  /** Flyby: the Earth → Venus arc (departure date, days), how long before arrival the level starts, the periapsis choice, km. */
  flyby?: { launch: string; tofDays: number; daysOut: number; minKm: number; maxKm: number; defaultKm: number }
  /** Capture: start distance (Gm), periapsis choice in body radii, the capture orbit's apoapsis (radii). */
  capture?: { startGm: number; minRadii: number; maxRadii: number; defaultRadii: number; apoapsisRadii: number }
}

/** Capture: a closed orbit about the body, periapsis and apoapsis altitudes inside the limits. */
export interface CaptureGoal {
  type: 'capture'
  body: BodyId
  periapsisMinKm: number
  periapsisMaxKm: number
  apoapsisMaxKm: number
}

/** Encounter: into the body's SOI and past its periapsis with the altitude inside the band. */
export interface EncounterGoal {
  type: 'encounter'
  body: BodyId
  periapsisMinKm: number
  periapsisMaxKm: number
}

/** Flyby: past the body no lower than the floor, and out of its SOI on a heliocentric orbit with perihelion at most this. */
export interface FlybyGoal {
  type: 'flyby'
  body: BodyId
  periapsisMinKm: number
  perihelionMaxAu: number
}

export type VoyageGoal = CaptureGoal | EncounterGoal | FlybyGoal

export function isVoyageGoal(g: { type: string }): g is VoyageGoal {
  return g.type === 'capture' || g.type === 'encounter' || g.type === 'flyby'
}

/** Player choices of a voyage level (Design view). */
export interface VoyageChoice {
  tliDv?: number
  departDay?: number
  tofDays?: number
  flybyKm?: number
  captureRadii?: number
}

const KINDS: VoyageKind[] = ['lunar', 'mars', 'flyby', 'capture', 'hop']
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Check a level's voyage data; calls fail (which throws) on the first problem. */
export function validateVoyage(v: VoyageSpec | undefined, goal: { type: string }, fail: (why: string) => never): void {
  if (!isVoyageGoal(goal)) {
    if (v) fail('a voyage needs a capture, encounter or flyby goal')
    return
  }
  if (!v) return fail('a voyage goal needs voyage data')
  if (!KINDS.includes(v.kind)) fail('voyage.kind')
  if (!(v.target in BODIES) || !Array.isArray(v.bodies) || v.bodies.some((b) => !(b in BODIES))) fail('voyage bodies')
  if (!Number.isFinite(epochSeconds(v.epoch))) fail('voyage.epoch')
  if (goal.body !== v.target) fail('the goal body is the voyage target')
  if (v.departure && !(['hydrolox', 'nuclear'].includes(v.departure.engineId) && num(v.departure.fill) && v.departure.fill > 0 && v.departure.fill <= 1)) fail('voyage.departure')
  const range = (lo: number, d: number, hi: number) => num(lo) && num(d) && num(hi) && lo <= d && d <= hi
  if (v.kind === 'lunar' && !(v.tli && range(v.tli.minMs, v.tli.defaultMs, v.tli.maxMs) && num(v.parkingKm) && num(v.periapsisKm))) fail('lunar voyage: tli, parkingKm, periapsisKm')
  if (v.kind === 'mars' || v.kind === 'hop') {
    const p = v.porkchop
    if (!(p && num(v.parkingKm) && num(v.periapsisKm) && range(0, p.defaultDepartDay, p.departDays) && range(p.tofMinDays, p.defaultTofDays, p.tofMaxDays) && p.departStepDays > 0 && p.tofStepDays > 0)) fail(`${v.kind} voyage: porkchop, parkingKm, periapsisKm`)
  }
  // A hop leaves a planet of another star on the tug the player builds.
  if (v.kind === 'hop') {
    const star = v.from ? BODIES[v.from]?.parent : null
    if (!(v.from && star && BODIES[v.target].parent === star && v.bodies.includes(v.from) && v.bodies.includes(star))) fail('hop voyage: from and target orbit one star, all listed')
    if (v.departure) fail('a hop flies the tug the player builds, not a level departure stage')
  }
  if (v.kind === 'flyby') {
    const f = v.flyby
    if (!(f && Number.isFinite(epochSeconds(f.launch)) && num(f.tofDays) && num(f.daysOut) && f.daysOut < f.tofDays && range(f.minKm, f.defaultKm, f.maxKm))) fail('flyby voyage data')
  }
  if (v.kind === 'capture') {
    const c = v.capture
    if (!(c && num(c.startGm) && range(c.minRadii, c.defaultRadii, c.maxRadii) && c.apoapsisRadii > c.maxRadii)) fail('capture voyage data')
  }
  if (v.kind !== 'flyby' && v.kind !== 'capture' && v.kind !== 'hop' && !v.departure) fail('a departure from a parking orbit needs a departure stage')
}

// ---------------------------------------------------------------------------
// Small vector helpers
// ---------------------------------------------------------------------------

const unit = (a: Readonly<Vec3>): Vec3 => normalize3(a, [0, 0, 0])
const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: Readonly<Vec3>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const rot = (v: Readonly<Vec3>, axis: Readonly<Vec3>, th: number): Vec3 => rotateAxis3(v, axis, th, [0, 0, 0])

/** Circular orbit state of radius r in the plane with normal n, at unit direction p (⟂ n). */
function circular(r: number, n: Readonly<Vec3>, p: Readonly<Vec3>, mu: number): { r: Vec3; v: Vec3 } {
  return { r: mul(p, r), v: mul(unit(cross3(n, p)), Math.sqrt(mu / r)) }
}

/**
 * Periapsis direction of a hyperbola in the plane with normal n whose
 * outgoing asymptote points along s (sign +1) or whose incoming velocity
 * points along s (sign −1): the asymptote sits ν∞ = acos(−1/e) from
 * periapsis, so the periapsis is s turned back by ν∞ (out) or by the
 * supplement (in).
 */
function periapsisDirection(s: Readonly<Vec3>, n: Readonly<Vec3>, e: number, sign: 1 | -1): Vec3 {
  const nuInf = Math.acos(-1 / e)
  return sign > 0 ? rot(s, n, -nuInf) : rot(s, n, -(Math.PI - nuInf))
}

/** Heliocentric perihelion and aphelion of a state about the Sun, AU (aphelion Infinity when unbound). */
export function heliocentricApsides(r: Readonly<Vec3>, v: Readonly<Vec3>): { perihelionAu: number; aphelionAu: number } {
  const el = elementsFromState(r, v, BODIES.sun.mu, 0)
  return { perihelionAu: el.rp / AU, aphelionAu: el.e < 1 ? el.ra / AU : Infinity }
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export interface VoyageBurn {
  label: string
  /** Impulsive Δv of the burn as planned, m/s (corrections: the planner's estimate, often 0). */
  dv: number
}

/** What a voyage planner quotes (Design view, KEPLER cards, Need). All SI. */
export interface VoyageNumbers {
  burns: VoyageBurn[]
  /** Sum of the planned burns, m/s. */
  ideal: number
  /** Mission time of the arrival at the target's SOI and of the periapsis there, s (null: never on the plan). */
  soiMet: number | null
  periapsisMet: number | null
  /** Excess speed at the target, m/s. */
  vInf: number | null
  /** Periapsis radius aimed at the target, m. */
  rp: number | null
  /** Departure: C3 (m²/s²) and the porkchop's least C3 over the grid. */
  c3: number | null
  c3Min: number | null
  /** Flyby: turn angle δ (rad) and the perihelion after it, AU. */
  turn: number | null
  perihelionAu: number | null
  /** Capture: the capture orbit's apoapsis radius, m. */
  ra: number | null
}

export interface VoyageSetup {
  /** Sim time 0, s past J2000. */
  epoch: number
  patched: PatchedOptions
  /** Central body at the start and the start state about it (game frame, SI). */
  body: BodyId
  r: Vec3
  v: Vec3
  /** What is left under the probe: the departure stage, or nothing. */
  keep: 'kick' | 'none'
  plan: PlannedBurn[]
  numbers: VoyageNumbers
}

const blank = (): VoyageNumbers => ({ burns: [], ideal: 0, soiMet: null, periapsisMet: null, vInf: null, rp: null, c3: null, c3Min: null, turn: null, perihelionAu: null, ra: null })

const setups = new Map<string, VoyageSetup>()

/** The voyage of a level for the player's choices (cached: the planners solve on the flight's own model). */
export function voyageSetup(levelId: string, v: VoyageSpec, choice: VoyageChoice = {}): VoyageSetup {
  const key = `${levelId}|${JSON.stringify(choiceOf(v, choice))}`
  const hit = setups.get(key)
  if (hit) return hit
  const out = v.kind === 'lunar' ? lunarSetup(v, choice) : v.kind === 'mars' || v.kind === 'hop' ? marsSetup(v, choice) : v.kind === 'flyby' ? flybySetup(v, choice) : captureSetup(v, choice)
  setups.set(key, out)
  return out
}

const clamp = (x: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, x !== undefined && Number.isFinite(x) ? x : d))

/** The player's choices kept inside the level's ranges (defaults filled in). */
export function choiceOf(v: VoyageSpec, c: VoyageChoice = {}): VoyageChoice {
  if (v.kind === 'lunar' && v.tli) return { tliDv: clamp(c.tliDv, v.tli.minMs, v.tli.maxMs, v.tli.defaultMs) }
  if ((v.kind === 'mars' || v.kind === 'hop') && v.porkchop) {
    const p = v.porkchop
    return { departDay: clamp(c.departDay, 0, p.departDays, p.defaultDepartDay), tofDays: clamp(c.tofDays, p.tofMinDays, p.tofMaxDays, p.defaultTofDays) }
  }
  if (v.kind === 'flyby' && v.flyby) return { flybyKm: clamp(c.flybyKm, v.flyby.minKm, v.flyby.maxKm, v.flyby.defaultKm) }
  if (v.kind === 'capture' && v.capture) return { captureRadii: clamp(c.captureRadii, v.capture.minRadii, v.capture.maxRadii, v.capture.defaultRadii) }
  return {}
}

// --- 6.1 lunar -------------------------------------------------------------

/** TLI burns no earlier than this into the flight (s): time to look around first. */
export const TLI_EARLIEST = 600

/**
 * 6.1: a circular parking orbit in the Moon's orbit plane; TLI along the
 * velocity at the time that puts the arrival at the Moon's SOI on the
 * impact parameter of the wanted perilune (prograde about the Moon). The
 * time is found by bisection on the patched-conic prediction of an
 * impulsive TLI; the finite burn's small miss is the correction's job.
 */
function lunarSetup(v: VoyageSpec, choice: VoyageChoice): VoyageSetup {
  const epoch = epochSeconds(v.epoch)
  const earth = BODIES.earth, moon = BODIES.moon
  const dv = choiceOf(v, choice).tliDv!
  const m0 = bodyState('moon', 'earth', epoch)
  const n = unit(cross3(m0.r, m0.v))
  const r0 = earth.radius + v.parkingKm! * 1000
  const start = circular(r0, n, unit(m0.r), earth.mu)
  const rp = moon.radius + v.periapsisKm! * 1000
  const period = 2 * Math.PI * Math.sqrt(r0 ** 3 / earth.mu)
  const bodies: BodyId[] = v.bodies
  /** Signed impact parameter at the Moon's SOI for TLI centred at tb (+: prograde about the Moon), and the arrival. */
  const arrive = (tb: number) => {
    const r: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
    propagateConic(start.r, start.v, tb, earth.mu, r, vv)
    const v1 = add(vv, mul(unit(vv), dv))
    const leg = coastToTransition('earth', r, v1, epoch + tb, epoch + tb + 12 * DAY_S, bodies)
    if (!leg || leg.to !== 'moon') return null
    const h = cross3(leg.r, leg.v)
    const vInf = Math.sqrt(Math.max(1e-6, dot3(leg.v, leg.v) - (2 * moon.mu) / len3(leg.r)))
    return { b: (Math.sign(dot3(h, n)) * len3(h)) / vInf, vInf, leg }
  }
  const bT = impactParameter(rp, 1000, moon.mu)
  let best: { tb: number; vInf: number; leg: NonNullable<ReturnType<typeof arrive>>['leg'] } | null = null
  const step = 20
  let prev = arrive(TLI_EARLIEST)
  for (let tb = TLI_EARLIEST + step; tb <= TLI_EARLIEST + period + step && !best; tb += step) {
    const cur = arrive(tb)
    if (prev && cur) {
      const f0 = prev.b - impactParameter(rp, prev.vInf, moon.mu), f1 = cur.b - impactParameter(rp, cur.vInf, moon.mu)
      // A crossing between neighbouring arrivals (not the jump from one side of the Moon's orbit to the other).
      if (f0 * f1 <= 0 && Math.abs(prev.b - cur.b) < 20 * bT) {
        let lo = tb - step, hi = tb, flo = f0
        for (let i = 0; i < 40; i++) {
          const mid = 0.5 * (lo + hi)
          const a = arrive(mid)
          if (!a) break
          const f = a.b - impactParameter(rp, a.vInf, moon.mu)
          if (f * flo <= 0) hi = mid
          else {
            lo = mid
            flo = f
          }
        }
        const a = arrive(0.5 * (lo + hi))
        if (a) best = { tb: 0.5 * (lo + hi), vInf: a.vInf, leg: a.leg }
      }
    }
    prev = cur
  }
  const numbers = blank()
  const vc = Math.sqrt(earth.mu / r0)
  const ra = 1 / (2 / r0 - (vc + dv) ** 2 / earth.mu)
  const apAlt = 2 * ra - r0 - earth.radius
  numbers.burns = [{ label: 'TLI', dv }, { label: 'Correction', dv: 0 }]
  numbers.rp = rp
  let tb = TLI_EARLIEST + period / 2
  if (best) {
    tb = best.tb
    const loi = periapsisSpeed(rp, best.vInf, moon.mu) - Math.sqrt(moon.mu / rp)
    numbers.burns.push({ label: 'LOI', dv: loi })
    numbers.vInf = best.vInf
    numbers.soiMet = best.leg.t - epoch
    // From the SOI edge in to perilune on the hyperbola.
    const el = elementsFromState(best.leg.r, best.leg.v, moon.mu, moon.radius)
    numbers.periapsisMet = numbers.soiMet + el.timeToPe
  }
  numbers.ideal = numbers.burns.reduce((s, b) => s + b.dv, 0)
  const plan: PlannedBurn[] = [
    // Along the velocity, centred on the solved time, cut on the apogee an impulsive TLI of this Δv gives.
    { at: { kind: 'time', t: tb }, cut: ra > 0 ? { kind: 'apAlt', value: apAlt } : { kind: 'c3', value: (vc + dv) ** 2 - (2 * earth.mu) / r0 } },
    { at: { kind: 'soi', body: 'moon' }, cut: { kind: 'aim', value: v.periapsisKm! * 1000 } },
    { at: { kind: 'periapsis' }, cut: { kind: 'circular', value: 0 } },
  ]
  return { epoch, patched: { epoch, bodies }, body: 'earth', r: start.r, v: start.v, keep: 'kick', plan, numbers }
}

/** The TLI time a lunar plan burns at (mission s), for the HUD and tests. */
export function tliTime(setup: VoyageSetup): number {
  const b = setup.plan[0]
  return b && b.at.kind === 'time' ? b.at.t : NaN
}

// --- 6.2 Mars --------------------------------------------------------------

/** One cell of the porkchop: departure day (from the voyage epoch), time of flight (days), C3 (m²/s²), arrival v∞ (m/s). */
export interface PorkchopCell {
  departDay: number
  tofDays: number
  c3: number
  vInfArrive: number
}

export interface Porkchop {
  cells: PorkchopCell[]
  departDays: number[]
  tofDays: number[]
  min: PorkchopCell
}

const porkchops = new Map<string, Porkchop>()

/** The star a voyage's start planet orbits: the Sun, or another star for a hop. */
export function starOf(v: VoyageSpec): BodyId {
  return BODIES[v.from ?? 'earth'].parent ?? 'sun'
}

/** The Earth (a hop: its start) → target transfer of one departure day and time of flight: Lambert on the star, ecliptic prograde. */
export function transferArc(v: VoyageSpec, departDay: number, tofDays: number) {
  const t1 = epochSeconds(v.epoch) + departDay * DAY_S
  const tof = tofDays * DAY_S
  const rE: Vec3 = [0, 0, 0], vE: Vec3 = [0, 0, 0], rT: Vec3 = [0, 0, 0], vT: Vec3 = [0, 0, 0]
  heliocentricState(v.from ?? 'earth', t1, rE, vE)
  heliocentricState(v.target, t1 + tof, rT, vT)
  const sol = lambertUV(rE, rT, tof, BODIES[starOf(v)].mu, ECLIPTIC_NORMAL)
  if (!sol) return null
  const vInfOut = sub(sol.v1, vE)
  const vInfIn = sub(sol.v2, vT)
  return { t1, tof, rE, vE, rT, vT, v1: sol.v1, v2: sol.v2, vInfOut, vInfIn, c3: dot3(vInfOut, vInfOut) }
}

/** The porkchop grid of a Mars voyage (cached): C3 at departure and v∞ at arrival for each cell. */
export function porkchop(v: VoyageSpec): Porkchop {
  const p = v.porkchop!
  const key = `${v.epoch}|${v.from ?? 'earth'}|${v.target}|${JSON.stringify(p)}`
  const hit = porkchops.get(key)
  if (hit) return hit
  const departDays: number[] = [], tofDays: number[] = []
  for (let d = 0; d <= p.departDays + 1e-9; d += p.departStepDays) departDays.push(d)
  for (let t = p.tofMinDays; t <= p.tofMaxDays + 1e-9; t += p.tofStepDays) tofDays.push(t)
  const cells: PorkchopCell[] = []
  let min: PorkchopCell = { departDay: 0, tofDays: p.tofMinDays, c3: Infinity, vInfArrive: Infinity }
  for (const t of tofDays) {
    for (const d of departDays) {
      const arc = transferArc(v, d, t)
      const cell = { departDay: d, tofDays: t, c3: arc ? arc.c3 : Infinity, vInfArrive: arc ? len3(arc.vInfIn) : Infinity }
      cells.push(cell)
      if (cell.c3 < min.c3) min = cell
    }
  }
  const out = { cells, departDays, tofDays, min }
  porkchops.set(key, out)
  return out
}

/** The departure burn is centred this long into the flight (s). */
export const DEPARTURE_AT = 1_800

/**
 * The aim offset at the target for periapsis rp: the impact parameter b
 * across the arrival v∞, in the ecliptic (side +1: ecliptic north × v∞).
 */
function aimOffset(vInfIn: Readonly<Vec3>, rp: number, mu: number, side: 1 | -1 = 1): Vec3 {
  const b = impactParameter(rp, len3(vInfIn), mu)
  return mul(unit(cross3(ECLIPTIC_NORMAL, vInfIn)), side * b)
}

/**
 * 6.2: the Lambert arc of the chosen cell sets v∞ out of Earth. The parking
 * orbit's plane holds the outgoing asymptote; the vehicle starts so that it
 * passes the departure hyperbola's periapsis DEPARTURE_AT into the flight,
 * where the burn (centred there) runs to the arc's C3. Out of Earth's SOI
 * the ion engine re-aims on a Lambert arc to the aim point beside Mars;
 * inside Mars's SOI it trims the periapsis.
 */
function marsSetup(v: VoyageSpec, choice: VoyageChoice): VoyageSetup {
  const c = choiceOf(v, choice)
  const home = v.from ?? 'earth'
  const earth = BODIES[home], target = BODIES[v.target]
  // 6.2 corrects on the probe's ion engine; a hop on the tug that burned the departure.
  const hop = v.kind === 'hop'
  const fix = hop ? {} : { stage: 'sat' as const }
  const arc = transferArc(v, c.departDay!, c.tofDays!)
  const numbers = blank()
  numbers.c3Min = porkchop(v).min.c3
  const r0 = earth.radius + v.parkingKm! * 1000
  const epoch = epochSeconds(v.epoch) + c.departDay! * DAY_S - DEPARTURE_AT
  const bodies = v.bodies
  if (!arc) {
    const s = circular(r0, [0, 0, 1], [1, 0, 0], earth.mu)
    return { epoch, patched: { epoch, bodies }, body: home, r: s.r, v: s.v, keep: 'kick', plan: [], numbers }
  }
  const vInf = len3(arc.vInfOut)
  const sHat = unit(arc.vInfOut)
  // The parking plane holds the asymptote; of those planes, the one nearest the equator.
  // A hop's start planet is tidally locked, its equator in its orbit plane (the frame keeps
  // every spin axis on z): park in the ecliptic, so the hyperbola leaves the sphere of
  // influence in the transfer plane. Out of it, near a 180° arc (where the Lambert plane is
  // ill-defined), the re-aim would turn into a plane change of 1–1.7 km/s.
  const z: Vec3 = hop ? [...ECLIPTIC_NORMAL] : [0, 0, 1]
  const n = unit(sub(z, mul(sHat, dot3(z, sHat))))
  const e = 1 + (r0 * vInf * vInf) / earth.mu
  const pHat = periapsisDirection(sHat, n, e, 1)
  const nPark = Math.sqrt(earth.mu / r0 ** 3)
  const start = circular(r0, n, rot(pHat, n, -nPark * DEPARTURE_AT), earth.mu)
  const rp = target.radius + v.periapsisKm! * 1000
  const arriveMet = DEPARTURE_AT + arc.tof
  const offset = aimOffset(arc.vInfIn, rp, target.mu)
  const dep = departureDv(r0, vInf, earth.mu)
  numbers.burns = [{ label: 'Departure', dv: dep }, { label: hop ? 'Tug re-aim' : 'Ion re-aim', dv: 0 }, { label: hop ? 'Tug trim' : 'Ion trim', dv: 0 }]
  numbers.ideal = dep
  numbers.c3 = arc.c3
  numbers.vInf = len3(arc.vInfIn)
  numbers.rp = rp
  numbers.periapsisMet = arriveMet
  const plan: PlannedBurn[] = [
    { at: { kind: 'time', t: DEPARTURE_AT }, cut: { kind: 'c3', value: arc.c3 } },
    { at: { kind: 'soi', body: starOf(v) }, cut: { kind: 'lambert', value: arriveMet }, ...fix, target: { body: v.target, offset } },
    { at: { kind: 'soi', body: v.target }, cut: { kind: 'aim', value: v.periapsisKm! * 1000 }, ...fix },
  ]
  return { epoch, patched: { epoch, bodies }, body: home, r: start.r, v: start.v, keep: 'kick', plan, numbers }
}

/**
 * Low thrust from a circular orbit to escape (Edelbaum's limit for a slow
 * spiral): Δv ≈ v_c, the circular speed itself, against √(v∞² + 2μ/r) − v_c
 * for one impulsive burn; the time at thrust F on mass m is about m·Δv / F.
 */
export function ionSpiral(r: number, mu: number, thrust: number, mass: number): { dv: number; time: number } {
  const dv = Math.sqrt(mu / r)
  return { dv, time: (mass * dv) / thrust }
}

// --- 6.3 flyby -------------------------------------------------------------

/** The flyby's correction lights this long into the flight (s). */
export const FLYBY_AIM_AT = 600

/**
 * 6.3: a probe on the Earth → Venus arc (aimed at the planet's centre),
 * daysOut before arrival. Its ion engine aims the B-plane offset for the
 * chosen periapsis, on the side that turns v∞ to slow the probe most: the
 * turn δ = 2 asin(1 / (1 + rₚv∞²/μ)) then lowers the perihelion.
 */
function flybySetup(v: VoyageSpec, choice: VoyageChoice): VoyageSetup {
  const f = v.flyby!
  const c = choiceOf(v, choice)
  const sun = BODIES.sun, target = BODIES[v.target]
  const t1 = epochSeconds(f.launch)
  const tof = f.tofDays * DAY_S
  const rE: Vec3 = [0, 0, 0], vE: Vec3 = [0, 0, 0], rT: Vec3 = [0, 0, 0], vT: Vec3 = [0, 0, 0]
  heliocentricState('earth', t1, rE, vE)
  heliocentricState(v.target, t1 + tof, rT, vT)
  const sol = lambertUV(rE, rT, tof, sun.mu, ECLIPTIC_NORMAL)
  const numbers = blank()
  const epoch = t1 + tof - f.daysOut * DAY_S
  const bodies = v.bodies
  if (!sol) return { epoch, patched: { epoch, bodies }, body: 'sun', r: rE, v: vE, keep: 'none', plan: [], numbers }
  const r: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
  propagateConic(rE, sol.v1, tof - f.daysOut * DAY_S, sun.mu, r, vv)
  const vInfIn = sub(sol.v2, vT)
  const vInf = len3(vInfIn)
  const rp = target.radius + c.flybyKm! * 1000
  const delta = turnAngle(rp, vInf, target.mu)
  // Both sides of the planet: v∞ turns toward −B̂ by δ; keep the side that leaves the lower perihelion.
  const after = (side: 1 | -1) => {
    const bHat = mul(unit(cross3(ECLIPTIC_NORMAL, vInfIn)), side)
    const out = add(mul(unit(vInfIn), Math.cos(delta) * vInf), mul(bHat, -Math.sin(delta) * vInf))
    return heliocentricApsides(rT, add(vT, out)).perihelionAu
  }
  const side: 1 | -1 = after(1) <= after(-1) ? 1 : -1
  const offset = aimOffset(vInfIn, rp, target.mu, side)
  // The aim, impulsive, from the start: the Lambert arc to the aim point less the velocity now.
  const aim = lambertUV(r, add(rT, offset), f.daysOut * DAY_S, sun.mu, ECLIPTIC_NORMAL)
  numbers.burns = [{ label: 'Ion aim', dv: aim ? len3(sub(aim.v1, vv)) : 0 }]
  numbers.ideal = numbers.burns[0]!.dv
  numbers.vInf = vInf
  numbers.rp = rp
  numbers.turn = delta
  numbers.perihelionAu = after(side)
  numbers.periapsisMet = f.daysOut * DAY_S
  const plan: PlannedBurn[] = [
    { at: { kind: 'time', t: FLYBY_AIM_AT }, cut: { kind: 'lambert', value: f.daysOut * DAY_S }, stage: 'sat', target: { body: v.target, offset } },
    // Inside the SOI: the last trim of the periapsis (the Lambert aim is a straight-line asymptote).
    { at: { kind: 'soi', body: v.target }, cut: { kind: 'aim', value: c.flybyKm! * 1000 }, stage: 'sat' },
  ]
  return { epoch, patched: { epoch, bodies }, body: 'sun', r, v: vv, keep: 'none', plan, numbers }
}

/** Perihelion of the arc as it stands before the flyby (no turn), AU. */
export function perihelionBefore(setup: VoyageSetup): number {
  return heliocentricApsides(setup.r, setup.v).perihelionAu
}

// --- 6.4 capture -----------------------------------------------------------

/**
 * Excess speed of a Hohmann arrival at `id` from Earth's orbit (circular,
 * coplanar): √(μ☉/r₂) · (1 − √(2r₁ / (r₁ + r₂))), m/s.
 */
export function hohmannArrivalVInf(id: BodyId): number {
  const r1 = BODIES.earth.orbit!.a, r2 = BODIES[id].orbit!.a
  return Math.sqrt(BODIES.sun.mu / r2) * (1 - Math.sqrt((2 * r1) / (r1 + r2)))
}

/**
 * 6.4: the probe falls in on a Hohmann arrival (v∞ from the transfer, from
 * behind the planet, in its orbit plane), its approach already aimed at the
 * chosen periapsis, startGm from the planet. One burn at periapsis, against
 * the velocity, cut when the apoapsis comes down to apoapsisRadii.
 */
function captureSetup(v: VoyageSpec, choice: VoyageChoice): VoyageSetup {
  const k = v.capture!
  const c = choiceOf(v, choice)
  const body = BODIES[v.target]
  const epoch = epochSeconds(v.epoch)
  const vInf = hohmannArrivalVInf(v.target)
  const rH: Vec3 = [0, 0, 0], vH: Vec3 = [0, 0, 0]
  heliocentricState(v.target, epoch, rH, vH)
  // The planet catches the slower probe up: relative to it the probe comes in along −v_planet.
  const d = unit(mul(vH, -1))
  const n = unit(cross3(rH, vH))
  const rp = c.captureRadii! * body.radius
  const e = 1 + (rp * vInf * vInf) / body.mu
  const a = -body.mu / (vInf * vInf)
  const pHat = periapsisDirection(d, n, e, -1)
  const qHat = unit(cross3(n, pHat))
  const p = a * (1 - e * e)
  const r0 = k.startGm * 1e9
  const nu = -Math.acos(Math.max(-1, Math.min(1, (p / r0 - 1) / e)))
  const vp = Math.sqrt(body.mu / p)
  const r = add(mul(pHat, r0 * Math.cos(nu)), mul(qHat, r0 * Math.sin(nu)))
  const vv = add(mul(pHat, -vp * Math.sin(nu)), mul(qHat, vp * (e + Math.cos(nu))))
  const ra = k.apoapsisRadii * body.radius
  const numbers = blank()
  const dv = captureDv(rp, vInf, ra, body.mu)
  numbers.burns = [{ label: 'Capture', dv }]
  numbers.ideal = dv
  numbers.vInf = vInf
  numbers.rp = rp
  numbers.ra = ra
  numbers.periapsisMet = elementsFromState(r, vv, body.mu, body.radius).timeToPe
  const plan: PlannedBurn[] = [{ at: { kind: 'periapsis' }, cut: { kind: 'apAlt', value: ra - body.radius } }]
  return { epoch, patched: { epoch, bodies: v.bodies }, body: v.target, r, v: vv, keep: 'kick', plan, numbers }
}

/** Capture Δv at periapsis radius rp (in body radii) for a capture level, m/s: the Oberth curve the Design view draws. */
export function captureDvAt(v: VoyageSpec, radii: number): number {
  const body = BODIES[v.target]
  return captureDv(radii * body.radius, hohmannArrivalVInf(v.target), v.capture!.apoapsisRadii * body.radius, body.mu)
}

// ---------------------------------------------------------------------------
// Watching the flight, and the goal
// ---------------------------------------------------------------------------

/** What the flight has done so far, kept by the session (each step or rails frame). */
export interface VoyageWatch {
  /** Mission time the vehicle entered the target's SOI (null: not yet). */
  soiMet: number | null
  /** Excess speed on entering, m/s. */
  vInfIn: number | null
  /** Lowest altitude seen above the target, m, and when (mission s). */
  periapsisAlt: number | null
  periapsisMet: number | null
  /** Past the target's periapsis and climbing away. */
  passed: boolean
  /** Out of the target's SOI again (mission s), and the heliocentric apsides then. */
  exitMet: number | null
  after: { perihelionAu: number; aphelionAu: number } | null
  /** C3 when the departure burn ended, m²/s². */
  departureC3: number | null
  /** Out of the start body's SOI (mission s). */
  escapedMet: number | null
}

export function createVoyageWatch(): VoyageWatch {
  return { soiMet: null, vInfIn: null, periapsisAlt: null, periapsisMet: null, passed: false, exitMet: null, after: null, departureC3: null, escapedMet: null }
}

/** Update the watch from the sim (call after each step and each rails frame). */
export function watchVoyage(w: VoyageWatch, sim: Simulation, target: BodyId, startBody: BodyId): void {
  const s = sim.state
  const mu = sim.env.mu
  if (s.body === target) {
    if (w.soiMet === null) {
      w.soiMet = sim.met
      const v2 = dot3(s.v, s.v) - (2 * mu) / len3(s.r)
      w.vInfIn = v2 > 0 ? Math.sqrt(v2) : 0
    }
    const alt = sim.altitude
    if (w.periapsisAlt === null || alt < w.periapsisAlt) {
      w.periapsisAlt = alt
      w.periapsisMet = sim.met
    }
    if (!w.passed && dot3(s.r, s.v) > 0) w.passed = true
  } else if (w.soiMet !== null && w.exitMet === null) {
    w.exitMet = sim.met
    if (s.body === 'sun') w.after = heliocentricApsides(s.r, s.v)
  }
  if (s.body !== startBody && w.escapedMet === null) w.escapedMet = sim.met
  // The departure from a planet (the Earth, or a hop's start): C3 holds along the conic once the burn is over.
  if (BODIES[startBody].parent !== null && s.body === startBody && BODIES[target].parent !== startBody && s.stages.kick.ignited && !sim.isBurning('kick')) {
    w.departureC3 = dot3(s.v, s.v) - (2 * mu) / len3(s.r)
  }
}

/** Goal criteria now (undefined: not part of this goal). */
export interface VoyageCheck {
  soi: boolean
  periapsis?: boolean
  captured?: boolean
  apoapsis?: boolean
  perihelion?: boolean
  met: boolean
}

export function checkVoyageGoal(goal: VoyageGoal, sim: Simulation, w: VoyageWatch, burning: boolean): VoyageCheck {
  const soi = w.soiMet !== null
  if (goal.type === 'capture') {
    const here = sim.state.body === goal.body
    const el = sim.elements()
    const captured = here && el.e < 1
    const periapsis = captured && el.peAlt >= goal.periapsisMinKm * 1000 && el.peAlt <= goal.periapsisMaxKm * 1000
    const apoapsis = captured && el.apAlt <= goal.apoapsisMaxKm * 1000
    return { soi, captured, periapsis, apoapsis, met: captured && periapsis && apoapsis && !burning }
  }
  const pa = w.periapsisAlt
  const periapsis = w.passed && pa !== null && pa >= goal.periapsisMinKm * 1000 && (goal.type !== 'encounter' || pa <= goal.periapsisMaxKm * 1000)
  if (goal.type === 'encounter') return { soi, periapsis, met: soi && periapsis }
  const perihelion = w.after !== null && w.after.perihelionAu <= goal.perihelionMaxAu
  return { soi, periapsis, perihelion, met: soi && periapsis && perihelion }
}

export type VoyageFail = 'missed-soi' | 'no-capture' | 'wrong-orbit' | 'too-low' | 'wide-pass' | 'weak-flyby' | 'fuel'

/**
 * The verdict once it is decided (null: still flying). Crashes and aborts
 * are the session's; here: the goal met, or a way it can no longer be.
 */
export function voyageVerdict(goal: VoyageGoal, sim: Simulation, w: VoyageWatch, x: { burning: boolean; planDone: boolean; deadlineMet: number | null; plannedC3?: number | null }): { success: boolean; reason: VoyageFail | null } | null {
  const check = checkVoyageGoal(goal, sim, w, x.burning)
  if (x.burning) return null
  const s = sim.state
  // The departure stage ran dry short of the planned C3: the arc it left on goes nowhere near the target.
  const k = s.stages.kick
  if (x.plannedC3 != null && sim.departure && k.ignited && k.fuel <= 0 && w.soiMet === null && w.departureC3 !== null && w.departureC3 < x.plannedC3 - 0.02 * Math.abs(x.plannedC3)) return { success: false, reason: 'fuel' }
  if (goal.type === 'capture') {
    if (check.met) return { success: true, reason: null }
    if (s.body === goal.body) {
      const el = sim.elements()
      // Past periapsis still on a hyperbola, the engine quiet: it leaves for good.
      if (w.passed && el.e >= 1 && (x.planDone || sim.remainingDeltaV().total < 1)) return { success: false, reason: sim.remainingDeltaV().total < 1 ? 'fuel' : 'no-capture' }
      // Bound, but reaching past the sphere of influence: the Sun takes it away at apoapsis.
      if (el.e < 1 && x.planDone) return { success: false, reason: el.ra >= BODIES[goal.body].soi ? 'no-capture' : 'wrong-orbit' }
      return null
    }
    if (w.soiMet !== null) return { success: false, reason: 'no-capture' }
  } else {
    // Below the floor on the way past: into the air (or too close for the instruments).
    if (w.periapsisAlt !== null && w.passed && w.periapsisAlt < goal.periapsisMinKm * 1000) return { success: false, reason: 'too-low' }
    if (goal.type === 'encounter' && w.passed) return check.met ? { success: true, reason: null } : { success: false, reason: 'wide-pass' }
    if (goal.type === 'flyby' && w.after) return check.met ? { success: true, reason: null } : { success: false, reason: 'weak-flyby' }
  }
  if (w.soiMet === null && x.deadlineMet !== null && sim.met > x.deadlineMet) return { success: false, reason: 'missed-soi' }
  // The lunar case: past apogee on the way back down without the Moon.
  if (w.soiMet === null && s.body === 'earth' && w.escapedMet === null && x.planDone === false && sim.met > 3600) {
    const el = sim.elements()
    if (el.e < 1 && dot3(s.r, s.v) < 0 && el.apAlt > 100_000_000) return { success: false, reason: 'missed-soi' }
  }
  return null
}

// ---------------------------------------------------------------------------
// Design view: the probe and what is under it
// ---------------------------------------------------------------------------

/**
 * Δv budget of a voyage build: only the departure stage (kick slot) and the
 * probe's own engine fly; the launcher that put them in orbit is gone. The
 * thrust-to-weight is the first engine's (vacuum, against g₀).
 */
export function voyageBuild(config: VehicleConfig, need: number): BuildStats {
  const spec = buildVehicle(config)
  const full = stackFromSpec(spec)
  const budget = deltaVBudget({ ...full, boosters: null, s1: null, s2: null, fairingMass: 0 })
  const thrust = spec.kick && spec.kick.fuelMass > 0 ? spec.kick.thrustVac : (spec.sat?.thrustVac ?? 0)
  return { budget, twr: thrust / (budget.mass * G0), margin: need > 0 ? budget.total / need - 1 : 0 }
}
