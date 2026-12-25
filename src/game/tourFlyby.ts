/**
 * Act XIII · 13.4 Grand Tour. The stack falls toward Jupiter on a
 * hyperbola, v∞ 5.6 km/s, 80 Jupiter radii out. The Design view picks the
 * plan:
 *
 * - Tour: a Callisto flyby and then a Ganymede flyby on the way in, each
 *   behind the moon (on its trailing side), so the moon's pull takes
 *   Jupiter-centric energy away; then Jupiter orbit insertion (JOI) at
 *   perijove, a smaller burn for what the flybys took. Patched conics
 *   (sim/patched.ts): the turn and the v∞ of each flyby come from the
 *   sim's own coast through the moon's sphere of influence.
 * - Direct: the same approach timed so the moons are elsewhere, and the
 *   whole capture on the engine.
 *
 * The approach is a few m/s off the tour (the navigation after the
 * cruise): correction burns (TCMs) aim each flyby, Newton on the same
 * coast (tourFlybyPlan.ts). A tug relights for them; a solid kick motor
 * fires only once, all of it, so on the tour it cannot correct and misses
 * the flybys.
 */
import { BODIES, bodyState } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { conicOf, timeFromPeriapsis, turnAngle } from '@/sim/conics'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { add3, cross3, dot3, len3, normalize3, scale3, sub3, vec3, type Vec3 } from '@/sim/vec3'
import type { VehicleConfig } from '@/sim/vehicle'
import { deliveryOf } from './buildSpec'
import type { FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { DAY, fmtDv, fmtKm, fmtTime, knobValue, ringIn, Trail, validKnob, VgoBurn, type TourKnob } from './tourCommon'
import { aimTcm, approachState, energyJ, followTour, joiDv, moonPlane, TOUR_BODIES, type Moon, type TcmTargets, type TourTrack } from './tourFlybyPlan'

/** 13.4 goal: captured about Jupiter, each planned flyby within its tolerance, in time. */
export interface TourFlybyGoal {
  type: 'tour'
  /** A flyby counts if its closest approach is within this of the plan, km. */
  flybyTolKm: number
  /** Mission time limit, days. */
  withinD: number
}

export interface TourFlybySpec {
  kind: 'tour'
  /** Excess speed on the approach, km/s; the approach hyperbola's own perijove, Jupiter radii. */
  vInfKmS: number
  perijoveRj: number
  /** Planned closest approaches, km above each moon. */
  flybys: { callistoAltKm: number; ganymedeAltKm: number }
  /** The tour's design (tourFlybyPlan.designTour): the epoch of the start, s past J2000, and the perijove direction in the moons' plane. */
  design: { epoch: number; alphaDeg: number }
  /** The direct plan: the same approach this many days later (the moons elsewhere). */
  directShiftD: number
  /** The approach's navigation error at the start: across the velocity, in the moons' plane, m/s. */
  navErrorMs: number
  /** Correction burns: the first this long after the start, days; the second this long after leaving Callisto, h. */
  tcm1D: number
  tcm2H: number
  /** JOI aims for this apojove, Jupiter radii. */
  targetApoRj: number
  /** 1: the tour; 0: direct. */
  choice: TourKnob
}

const J = BODIES.jupiter
const RJ = J.radius
const UNIT = 1e7
/** Captured: an orbit whose apojove stays well inside Jupiter's sphere of influence. */
const CAPTURE_SOI = 0.5
const MOONS: Moon[] = ['callisto', 'ganymede']

export function validateFlyby(l: LevelMeta, s: TourFlybySpec, fail: (why: string) => never): void {
  const g = l.goal as TourFlybyGoal
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  if (g.type !== 'tour' || !(g.flybyTolKm > 0) || !(g.withinD > 0)) fail('tour goal')
  if (!l.start || !(l.start.altitudeKm * 1000 > 30 * RJ)) fail('a tour level starts on approach (start: the height, km, beyond Callisto)')
  if (![s.vInfKmS, s.perijoveRj, s.design?.epoch, s.design?.alphaDeg, s.directShiftD, s.navErrorMs, s.tcm1D, s.tcm2H, s.targetApoRj].every(num)) fail('tour numbers')
  if (!(s.flybys?.callistoAltKm > 0) || !(s.flybys.ganymedeAltKm > 0)) fail('tour flybys')
  if (!validKnob(s.choice) || s.choice.min !== 0 || s.choice.max !== 1) fail('tour choice (0 direct, 1 tour)')
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

function goalOf(l: LevelMeta): TourFlybyGoal {
  return l.goal as TourFlybyGoal
}

const onTour = (spec: TourFlybySpec, plan: FlightPlanChoice) => knobValue(spec.choice, plan.tour) === 1

/** The planned closest approaches, m, signed as `followTour` signs them (behind each moon: +). */
function targetsOf(spec: TourFlybySpec): Record<Moon, number> {
  return { callisto: BODIES.callisto.radius + spec.flybys.callistoAltKm * 1000, ganymede: BODIES.ganymede.radius + spec.flybys.ganymedeAltKm * 1000 }
}

/** The start: the planned approach (tour or direct epoch), with or without the navigation error. */
function startOf(l: LevelMeta, spec: TourFlybySpec, tour: boolean, withError = true): { r: Vec3; v: Vec3; epoch: number } {
  const st = approachState(spec.vInfKmS * 1000, spec.perijoveRj * RJ, spec.design.alphaDeg * DEG, RJ + l.start!.altitudeKm * 1000)
  const pl = moonPlane()
  const across = normalize3(cross3(pl.n, st.v))
  const v = withError ? add3(st.v, scale3(across, spec.navErrorMs)) : st.v
  return { r: st.r, v, epoch: spec.design.epoch + (tour ? 0 : spec.directShiftD * DAY) }
}

/** The plan as designed (no navigation error): the flybys, the perijove, the JOI. */
export function planTrack(l: LevelMeta, spec: TourFlybySpec, tour: boolean): TourTrack {
  const s = startOf(l, spec, tour, false)
  return followTour(s.r, s.v, s.epoch, s.epoch + goalOf(l).withinD * DAY, tour ? 2 : 0)
}

function joiFor(spec: TourFlybySpec, tr: TourTrack): number {
  return tr.perijove ? joiDv(energyJ(tr.r, tr.v), tr.perijove.r, spec.targetApoRj * RJ) : NaN
}

export function flybySetup(level: LevelMeta, spec: TourFlybySpec, plan: FlightPlanChoice): FieldSetup {
  const tour = onTour(spec, plan)
  const st = startOf(level, spec, tour)
  return {
    sim: { body: 'jupiter', patched: { epoch: st.epoch, bodies: TOUR_BODIES } },
    r: st.r,
    v: st.v,
    keep: 'kick',
    create: (sim) => new FlybyFlight(level, spec, sim, tour),
  }
}

export function flybyNeed(level: LevelMeta, spec: TourFlybySpec, plan: FlightPlanChoice): Need {
  const tour = onTour(spec, plan)
  const joi = joiFor(spec, planTrack(level, spec, tour))
  const tcm = tour ? 2 * Math.abs(spec.navErrorMs) : 0
  const loss = level.lossAllowanceKmS * 1000
  return { kind: 'voyage', ideal: joi + tcm, losses: loss, spin: 0, total: joi + tcm + loss, burns: tour ? [tcm, joi] : [joi] }
}

export function flybyPreview(level: LevelMeta, spec: TourFlybySpec, plan: FlightPlanChoice, flown?: VehicleConfig): FieldPreview {
  const tour = onTour(spec, plan)
  const tr = planTrack(level, spec, tour)
  const direct = planTrack(level, spec, false)
  const joi = joiFor(spec, tr)
  const joiDirect = joiFor(spec, direct)
  const need = flybyNeed(level, spec, plan)
  const solid = !!flown && deliveryOf(flown) === 'kick'
  const budget = level.precision.max
  const rows: FieldRow[] = [{ label: 'Approach', value: `v∞ ${spec.vInfKmS.toFixed(1)} km/s · ${Math.round((RJ + level.start!.altitudeKm * 1000) / RJ)} R_J out`, ok: null }]
  for (const e of tr.encounters) {
    const b = BODIES[e.body]
    rows.push({ label: `${b.name} flyby`, value: `${fmtKm(Math.abs(e.rp) - b.radius)} up · v∞ ${fmtDv(e.vInf)} · turn ${(e.turn / DEG).toFixed(2)}°`, ok: null })
  }
  if (tr.perijove) rows.push({ label: 'Perijove', value: `${(tr.perijove.r / RJ).toFixed(2)} R_J`, ok: null })
  rows.push({ label: 'JOI', value: `${fmtDv(joi)}${tour ? ` (direct: ${fmtDv(joiDirect)})` : ''}`, ok: null })
  if (tour) rows.push({ label: 'Corrections', value: `≈ ${fmtDv(2 * Math.abs(spec.navErrorMs))} (TCM-1, TCM-2)`, ok: !solid })
  rows.push({ label: 'Total', value: `${fmtDv(need.ideal)} · ★★★ under ${fmtDv(budget)}`, ok: need.ideal < budget })
  return {
    title: tour ? 'Tour: Callisto, Ganymede, then JOI' : 'Direct: JOI on the engine alone',
    rows,
    ok: !(tour && solid),
    needMs: need.total,
    note: tour
      ? solid
        ? 'A solid kick motor fires once, all of it: it cannot fly the small correction burns that aim each flyby, so the tour is lost.'
        : `Behind each moon its pull turns the craft's path and takes ${fmtDv(joiDirect - joi)} off the capture. Each flyby is aimed by a correction burn a few days or hours before.`
      : 'The moons are elsewhere at arrival: the engine takes the whole excess off at perijove.',
    plot: previewPlot(level, spec, tour),
  }
}

function previewPlot(level: LevelMeta, spec: TourFlybySpec, tour: boolean): FieldPreview['plot'] {
  const pl = moonPlane()
  const s = startOf(level, spec, tour, false)
  const xy: number[] = []
  // The planned path: the approach conic, stepped through each sphere as the coast meets them.
  const r: Vec3 = [...s.r], v: Vec3 = [...s.v]
  let t = s.epoch
  for (let i = 0; i < 160; i++) {
    xy.push(dot3(r, pl.p) / RJ, dot3(r, pl.q) / RJ)
    const tr = followTour(r, v, t, t + 0.06 * DAY, 2)
    if (tr.lost) break
    r[0] = tr.r[0]; r[1] = tr.r[1]; r[2] = tr.r[2]
    v[0] = tr.v[0]; v[1] = tr.v[1]; v[2] = tr.v[2]
    t = tr.t
    if (len3(r) < 3 * RJ) break
  }
  const points = MOONS.map((m) => {
    const p = bodyState(m, 'jupiter', s.epoch).r
    return { name: BODIES[m].name, x: dot3(p, pl.p) / RJ, y: dot3(p, pl.q) / RJ }
  })
  return {
    extent: 1.1 * ((RJ + level.start!.altitudeKm * 1000) / RJ),
    cx: 0,
    bodies: [{ name: 'Jupiter', x: 0, y: 0, r: 1, color: J.color }],
    points,
    path: Float32Array.from(xy),
    zvc: null,
    rings: MOONS.map((m) => ({ r: BODIES[m].orbit!.a / RJ, color: BODIES[m].color, dash: true })),
  }
}

// ---------------------------------------------------------------------------
// The flight
// ---------------------------------------------------------------------------

type Phase = 'cruise' | 'tcm' | 'joi' | 'over'

interface FlownFlyby {
  body: Moon
  /** Closest approach radius, m; v∞ about the moon, m/s; turn, rad; Jupiter-centric energy change, J/kg. */
  rp: number
  vInf: number
  turn: number
  dEnergy: number
  t: number
}

export class FlybyFlight implements FieldFlight {
  readonly level = 'XIII' as const
  readonly solid: boolean
  phase: Phase = 'cruise'
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  readonly targets: Record<Moon, number>
  readonly flybys: FlownFlyby[] = []
  /** TCMs flown (or that the stage could not fly): their Δv, m/s, and when. */
  readonly tcms: { name: string; dv: number; t: number; flown: boolean }[] = []
  burn: VgoBurn | null = null
  private burnName = ''
  joiDv = 0
  joiT: number | null = null
  final: { periRj: number; apoRj: number } | null = null
  private tcm2At: number | null = null
  private tcm1Done = false
  private tcm2Done = false
  /** In a moon's sphere: its id, the Jupiter-centric energy on entry, the closest approach so far. */
  private inMoon: { id: Moon; e0: number; rMin: number; tMin: number } | null = null
  private readonly visited = new Set<Moon>()
  private readonly trail = new Trail(1_800, 1_500)
  private readonly guides: FieldScene['guides']
  private joiA = NaN
  private solidLit = false

  constructor(readonly lvl: LevelMeta, readonly spec: TourFlybySpec, readonly sim: Simulation, readonly tour: boolean) {
    this.solid = !!sim.spec.kick?.engine.solid
    this.targets = targetsOf(spec)
    sim.setThrottle(0)
    const pl = moonPlane()
    this.guides = MOONS.map((m) => ({ name: `${BODIES[m].name}'s orbit`, color: BODIES[m].color, points: ringIn(BODIES[m].orbit!.a / UNIT, pl.p, pl.q), closed: true }))
  }

  get goal(): TourFlybyGoal {
    return this.lvl.goal as TourFlybyGoal
  }

  /** Absolute time, s past J2000. */
  private get T(): number {
    return this.sim.epoch + this.sim.state.t
  }

  /** The state about Jupiter (the sim's is about the moon inside a moon's sphere). */
  jupiterState(): { r: Vec3; v: Vec3 } {
    const s = this.sim.state
    if (s.body === 'jupiter') return { r: [...s.r], v: [...s.v] }
    const m = bodyState(s.body, 'jupiter', this.T)
    return { r: add3(s.r, m.r), v: add3(s.v, m.v) }
  }

  beforeStep(dt: number, _input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (this.result || s.crashed) return
    if (this.phase === 'tcm' || this.phase === 'joi') {
      if (this.solid && this.phase === 'joi') {
        s.guided = true
        sim.setTargetDirection(normalize3(scale3(s.v, -1)))
        if (!this.solidLit && dot3(sim.axis(), normalize3(scale3(s.v, -1))) > Math.cos(2 * DEG)) {
          this.solidLit = sim.ignite()
          this.burnName = 'JOI'
        }
        if (this.solidLit && !sim.isBurning('kick')) this.endJoi(this.solidDv())
        return
      }
      s.guided = true
      if (this.burn && this.burn.step(sim, dt, (d) => sim.setTargetDirection(d))) {
        if (this.phase === 'joi') this.endJoi(this.burn.dv)
        else {
          this.tcms.push({ name: this.burnName, dv: this.burn.dv, t: s.t, flown: true })
          this.burn = null
          this.phase = 'cruise'
        }
      }
      return
    }
    // Cruise: point retrograde for the JOI ahead, start each burn when due.
    s.guided = true
    if (s.body === 'jupiter') sim.setTargetDirection(normalize3(scale3(s.v, -1)))
    if (this.tour && !this.tcm1Done && s.t >= this.spec.tcm1D * DAY) {
      this.tcm1Done = true
      this.startTcm('TCM-1', { callisto: this.targets.callisto, ganymede: this.targets.ganymede })
      return
    }
    if (this.tour && !this.tcm2Done && this.tcm2At !== null && s.t >= this.tcm2At && s.body === 'jupiter') {
      this.tcm2Done = true
      this.startTcm('TCM-2', { ganymede: this.targets.ganymede })
      return
    }
    if (s.body === 'jupiter' && this.joiT === null && this.timeToJoi() <= 0) this.startJoi()
  }

  private solidDv(): number {
    return this.sim.state.dvSpent - this.tcms.reduce((a, b) => a + (b.flown ? b.dv : 0), 0)
  }

  /** Seconds until the JOI should light (centred on perijove), Infinity when none is due. */
  private timeToJoi(): number {
    const s = this.sim.state
    if (s.body !== 'jupiter' || this.joiT !== null) return Infinity
    // Moons still ahead on the tour: no JOI before them.
    if (this.tour && this.visited.size < MOONS.length && !this.result) return Infinity
    const c = conicOf(s.r, s.v, J.mu)
    if (c.rv >= 0) return Infinity
    const toPe = -timeFromPeriapsis(c.nu, c.a, c.e, J.mu)
    const rp = c.a * (1 - c.e)
    const dv = joiDv(c.energy, rp, this.spec.targetApoRj * RJ)
    const half = this.solid ? 0.5 * this.solidBurnS() : 0.5 * VgoBurn.duration(this.sim, 'kick', dv)
    return toPe - half
  }

  private solidBurnS(): number {
    const spec = this.sim.stageSpec('kick')
    return spec && spec.mdot > 0 ? this.sim.state.stages.kick.fuel / spec.mdot : 0
  }

  private startTcm(name: string, targets: TcmTargets) {
    const sim = this.sim
    const { r, v } = this.jupiterState()
    const dv = aimTcm(r, v, this.T, targets)
    if (!dv) return
    if (this.solid) {
      // A solid motor fires all it has: a small correction is beyond it.
      this.tcms.push({ name, dv: len3(dv), t: sim.state.t, flown: false })
      return
    }
    this.burnName = name
    this.burn = new VgoBurn(add3(sim.state.v, dv), 'kick', 0.005)
    this.phase = 'tcm'
  }

  private startJoi() {
    const sim = this.sim
    const s = sim.state
    this.joiT = s.t
    const c = conicOf(s.r, s.v, J.mu)
    const rp = c.a * (1 - c.e)
    this.joiA = (rp + this.spec.targetApoRj * RJ) / 2
    this.phase = 'joi'
    if (this.solid) return
    this.burnName = 'JOI'
    // Retrograde, down to the speed of the target ellipse where the craft is.
    this.burn = new VgoBurn(vec3(), 'kick', 0.05, () => {
      const st = this.sim.state
      return scale3(normalize3(st.v), Math.sqrt(J.mu * (2 / len3(st.r) - 1 / this.joiA)))
    })
  }

  private endJoi(dv: number) {
    const sim = this.sim
    this.joiDv = dv
    this.burn = null
    this.phase = 'over'
    sim.setThrottle(0)
    const el = sim.elements()
    this.final = el.e < 1 ? { periRj: el.rp / RJ, apoRj: el.ra / RJ } : null
    sim.mark('insertion', { stage: 'kick' })
    if (el.e < 1 && el.ra < CAPTURE_SOI * J.soi!) this.result = { outcome: 'success', reason: null }
    else this.result = { outcome: 'fail', reason: VgoBurn.dry(sim, 'kick') ? 'fuel' : 'no-capture' }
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
    const js = this.jupiterState()
    this.trail.add(s.t, js.r, UNIT)
    if (this.result) return
    if (s.t > this.goal.withinD * DAY) {
      this.result = { outcome: 'fail', reason: 'too-late' }
      return
    }
    // In and out of the moons' spheres: the flyby's numbers from the sim's own coast.
    const moon = s.body === 'callisto' || s.body === 'ganymede' ? s.body : null
    if (moon && !this.inMoon) this.inMoon = { id: moon, e0: this.enteredEnergy(moon), rMin: len3(s.r), tMin: s.t }
    if (moon && this.inMoon) {
      const rr = len3(s.r)
      if (rr < this.inMoon.rMin) {
        this.inMoon.rMin = rr
        this.inMoon.tMin = s.t
      }
    }
    if (!moon && this.inMoon) this.leftMoon(js)
    // A planned moon passed by without meeting its sphere: the flyby is missed.
    if (this.tour) {
      const rJ = len3(js.r)
      for (const m of MOONS) {
        if (this.visited.has(m) || s.body === m) continue
        if (rJ < BODIES[m].orbit!.a - BODIES[m].soi!) {
          this.result = { outcome: 'fail', reason: 'missed-flyby' }
          return
        }
      }
    }
  }

  /** Jupiter-centric energy at the edge of the moon's sphere (state just inside, shifted to Jupiter). */
  private enteredEnergy(moon: Moon): number {
    const m = bodyState(moon, 'jupiter', this.T)
    const s = this.sim.state
    return energyJ(add3(s.r, m.r), add3(s.v, m.v))
  }

  private leftMoon(js: { r: Vec3; v: Vec3 }) {
    const f = this.inMoon!
    this.inMoon = null
    this.visited.add(f.id)
    const mu = BODIES[f.id].mu
    // v∞ from the sim's state at the edge (energy about the moon is kept on its conic).
    const m = bodyState(f.id, 'jupiter', this.T)
    const rel = { r: sub3(js.r, m.r), v: sub3(js.v, m.v) }
    const vInf = Math.sqrt(Math.max(0, dot3(rel.v, rel.v) - (2 * mu) / len3(rel.r)))
    const fb: FlownFlyby = { body: f.id, rp: f.rMin, vInf, turn: turnAngle(f.rMin, vInf, mu), dEnergy: energyJ(js.r, js.v) - f.e0, t: f.tMin }
    this.flybys.push(fb)
    if (f.id === 'callisto') this.tcm2At = this.sim.state.t + this.spec.tcm2H * 3_600
    if (this.tour && Math.abs(fb.rp - this.targets[f.id]) > this.goal.flybyTolKm * 1000) this.result = { outcome: 'fail', reason: 'missed-flyby' }
  }

  nextEvent(): number {
    const s = this.sim.state
    if (this.result) return Infinity
    let at = Infinity
    if (this.tour && !this.tcm1Done) at = Math.min(at, this.spec.tcm1D * DAY)
    if (this.tour && !this.tcm2Done && this.tcm2At !== null) at = Math.min(at, this.tcm2At)
    const j = this.timeToJoi()
    if (Number.isFinite(j)) at = Math.min(at, s.t + Math.max(0, j))
    if (this.phase !== 'cruise') at = s.t
    return at
  }

  maxWarp(w: number): number {
    if (this.phase !== 'cruise') return Math.min(w, 10)
    // Through a moon's sphere at a watchable pace.
    if (this.sim.state.body !== 'jupiter') return Math.min(w, 1_000)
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
    const { r, v } = this.jupiterState()
    const c = conicOf(r, v, J.mu)
    const rp = c.a * (1 - c.e)
    return joiDv(c.energy, rp, this.spec.targetApoRj * RJ)
  }

  precision(): Partial<Record<FieldMetric, number>> {
    return this.result?.outcome === 'success' ? { tourDvMs: this.sim.state.dvSpent } : {}
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const rows: FieldRow[] = []
    rows.push({ label: 'Plan', value: this.tour ? 'Callisto, Ganymede, JOI' : 'Direct JOI', ok: null })
    rows.push({ label: 'Delivery', value: this.solid ? 'Kick motor · fires once' : 'Tug · relights', ok: !(this.solid && this.tour) })
    for (const c of this.tcms) rows.push({ label: c.name, value: c.flown ? fmtDv(c.dv) : `${fmtDv(c.dv)} needed · not flown (solid)`, ok: c.flown })
    for (const f of this.flybys) rows.push(this.flybyRow(f))
    if (this.joiT !== null) rows.push({ label: 'JOI', value: fmtDv(this.joiDv), ok: null })
    if (this.final) rows.push({ label: 'Jupiter orbit', value: `${this.final.periRj.toFixed(2)} × ${this.final.apoRj.toFixed(0)} R_J`, ok: this.final.apoRj * RJ < CAPTURE_SOI * J.soi! })
    rows.push({ label: 'Δv spent', value: `${fmtDv(s.dvSpent)} (★★★ under ${fmtDv(this.lvl.precision.max)})`, ok: s.dvSpent < this.lvl.precision.max })
    rows.push({ label: 'Mission time', value: fmtTime(s.t), ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  private flybyRow(f: FlownFlyby): FieldRow {
    const b = BODIES[f.body]
    const miss = Math.abs(f.rp - this.targets[f.body]) / 1000
    return { label: `${b.name} flyby`, value: `${fmtKm(f.rp - b.radius)} up (plan ${fmtKm(this.targets[f.body] - b.radius)}) · v∞ ${fmtDv(f.vInf)} · turn ${(f.turn / DEG).toFixed(2)}° · ΔE ${(f.dEnergy / 1e6).toFixed(2)} MJ/kg`, ok: !this.tour || miss <= this.goal.flybyTolKm }
  }

  hud(): FieldHud {
    const sim = this.sim
    const s = sim.state
    const rows: FieldRow[] = []
    const js = this.jupiterState()
    rows.push({ label: 'From Jupiter', value: `${(len3(js.r) / RJ).toFixed(2)} R_J · ${fmtDv(len3(js.v))}`, ok: null })
    if (s.body !== 'jupiter') {
      const b = BODIES[s.body]
      rows.push({ label: `From ${b.name}`, value: `${fmtKm(len3(s.r) - b.radius)} up · v∞ ${fmtDv(Math.sqrt(Math.max(0, dot3(s.v, s.v) - (2 * b.mu) / len3(s.r))))}`, ok: null })
    }
    // One line a row, six rows at most: the corrections together, each flyby short (the debrief has the rest).
    if (this.tcms.length) {
      const all = this.tcms.every((c) => c.flown)
      rows.push({ label: this.tcms.length > 1 ? 'TCMs' : this.tcms[0]!.name, value: this.tcms.map((c) => fmtDv(c.dv)).join(' + ').replace(/ m\/s \+ /g, ' + ') + (all ? '' : ' · not flown'), ok: all })
    }
    for (const f of this.flybys) {
      const b = BODIES[f.body]
      const row = this.flybyRow(f)
      rows.push({ label: row.label, value: `${fmtKm(f.rp - b.radius)} up · turn ${(f.turn / DEG).toFixed(2)}°`, ok: row.ok })
    }
    rows.push({ label: 'Δv spent', value: `${fmtDv(s.dvSpent)} of ${fmtDv(this.lvl.precision.max)} (★★★)`, ok: s.dvSpent < this.lvl.precision.max })
    if (this.joiT === null) rows.push({ label: 'JOI needed now', value: fmtDv(this.dvToGoal()), ok: null })
    const next = this.tour && !this.visited.has('callisto') ? 'Callisto' : this.tour && !this.visited.has('ganymede') ? 'Ganymede' : 'perijove'
    const status = this.result
      ? this.result.outcome === 'success' ? 'In Jupiter orbit' : 'Goal lost'
      : this.phase === 'tcm' ? `${this.burnName}: correction burn`
      : this.phase === 'joi' ? 'Jupiter orbit insertion'
      : s.body !== 'jupiter' ? `${BODIES[s.body].name} flyby`
      : `Cruise to ${next}`
    return { level: 'XIII', kind: 'tour', status, rows, progress: null, distance: { label: 'Above Jupiter', m: len3(js.r) - RJ }, fiction: false }
  }

  scene(): FieldScene {
    const k = 1 / UNIT
    const js = this.jupiterState()
    const bodies: FieldScene['bodies'] = [{ name: 'Jupiter', p: vec3(), radius: RJ * k, color: J.color, look: 'body' }]
    for (const m of MOONS) bodies.push({ name: BODIES[m].name, p: scale3(bodyState(m, 'jupiter', this.T).r, k), radius: BODIES[m].radius * k, color: BODIES[m].color, look: 'body' })
    const r0 = RJ + this.lvl.start!.altitudeKm * 1000
    return {
      unitM: UNIT,
      frame: 'inertial',
      bodies,
      points: [],
      craft: scale3(js.r, k),
      trail: this.trail.array(),
      zvc: null,
      guides: this.guides,
      arrow: null,
      version: 0,
      stops: [20e3 * k, 120e6 * k, 1.5 * BODIES.callisto.orbit!.a * k, 1.25 * r0 * k, 3 * r0 * k],
      startStop: 3,
    }
  }

  card(type: SimEventType, ev: SimEvent, _n: number): KeplerCard | null {
    const s = this.sim.state
    if (type === 'periapsis' && (ev.body === 'callisto' || ev.body === 'ganymede')) {
      const b = BODIES[ev.body]
      const vInf = Math.sqrt(Math.max(0, dot3(s.v, s.v) - (2 * b.mu) / len3(s.r)))
      const rp = len3(s.r)
      const turn = turnAngle(rp, vInf, b.mu)
      return {
        type,
        title: `${b.name} flyby`,
        text: `Closest approach ${fmtKm(rp - b.radius)} above ${b.name}, at v∞ ${fmtDv(vInf)} relative to it. Its pull turns that v∞ by ${(turn / DEG).toFixed(2)}° without changing its size; seen from Jupiter, passing behind the moon takes speed away.`,
        equation: `δ = 2 asin(1 / (1 + r_p v∞² / μ)) = ${(turn / DEG).toFixed(2)}° · |Δv| = 2 v∞ sin(δ/2) = ${fmtDv(2 * vInf * Math.sin(turn / 2))}`,
        more: 'The moon gains what the craft loses: momentum is shared, and a moon is so heavy its orbit does not notice.',
      }
    }
    if (type === 'departure-cutoff') {
      // The tug's cut-offs: a correction burn's end gets its card (the JOI's comes with 'insertion').
      if (this.phase === 'cruise') {
        const c = this.tcms[this.tcms.length - 1]
        return c
          ? {
              type,
              title: `${c.name} done`,
              text: `${fmtDv(c.dv)} to put the next flyby${c.name === 'TCM-1' ? 's' : ''} where the plan has ${c.name === 'TCM-1' ? 'them' : 'it'}: a few m/s days ahead moves the closest approach by thousands of kilometres.`,
              equation: 'Newton on the coast: Δv = −J⁻¹ · (r_p − r_p,plan)',
              more: 'Correction burns are small, so the engine that flies them must relight and throttle: a solid motor burns all of itself at once.',
            }
          : null
      }
      return null
    }
    if (type === 'insertion') {
      return {
        type,
        title: this.result?.outcome === 'success' ? 'In Jupiter orbit' : 'JOI over',
        text: this.final ? `${fmtDv(this.joiDv)} at perijove: the orbit is ${this.final.periRj.toFixed(2)} × ${this.final.apoRj.toFixed(0)} Jupiter radii. Δv spent on the whole arrival: ${fmtDv(s.dvSpent)}.` : `${fmtDv(this.joiDv)} at perijove was not enough to close the orbit.`,
        equation: 'Δv_JOI = √(v∞² + 2μ/r_p) − √(2μ (1/r_p − 1/(r_p + r_a)))',
        more: this.tour ? 'The flybys took the difference: the same capture direct costs more on the engine.' : 'With the moons placed for a tour, flybys behind them would have taken some of this.',
      }
    }
    return null
  }
}
