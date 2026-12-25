import { describe, expect, it } from 'vitest'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { ACT_ORDER, ACTS, getLevel, levelConfig, type FlightPlanChoice, type LevelMeta } from './levels'
import { parseProgress, totalStars } from './progress'
import { parseBuild } from './save'
import { FlightSession } from './session'
import type { DeliveryFlight } from './tourDelivery'
import type { FetchFlight } from './tourFetch'
import { corridorFor, passFor, stackMass, type AeroFlight, type AeroGoal, type AeroSpec } from './tourAero'
import { knobValue } from './tourCommon'
import { planTrack, type FlybyFlight, type TourFlybySpec } from './tourFlyby'
import { BODIES } from '@/sim/bodies'
import { len3 } from '@/sim/vec3'
import { PAYLOADS } from '@/sim/parts'

const FRAME = 1 / 60
const DAY = 86_400

/**
 * Fly at the highest warp the session allows, pressing Continue at each card.
 * `act` runs every frame first (the player's keys: J and the like).
 */
function fly(s: FlightSession, maxDays: number, act: (s: FlightSession) => void = () => {}) {
  const cards: string[] = []
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxDays * DAY; frames++) {
    if (frames > 600_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    act(s)
    s.setWarp(1_000_000)
    s.tick(FRAME)
  }
  return { r: s.result, cards }
}

const build = (over: Partial<VehicleConfig>): VehicleConfig => ({ ...DEFAULT_VEHICLE, ...over })
const session = (l: LevelMeta, config: VehicleConfig, plan: FlightPlanChoice = {}) => new FlightSession(config, l, { plan })

describe('Act XIII · Grand Tour', () => {
  it('loads after Act X, every level mid-mission (a start, a build with a delivery step, the full fluid model)', () => {
    expect(ACT_ORDER.at(-1)).toBe('XIII')
    const act = ACTS.find((a) => a.id === 'XIII')!
    expect(act.title).toBe('Grand Tour')
    for (const l of act.levels) {
      expect(l.start, l.id).toBeDefined()
      expect(l.build, l.id).toBeDefined()
      expect(l.fluid, l.id).toBe('full')
      expect(l.tour, l.id).toBeDefined()
    }
  })

  it('an old save still loads: progress and a build from before Act XIII, flown on 13.1 with its own parts (Review Focus 1)', () => {
    const p = parseProgress({ v: 1, levels: { '10.3': { stars: 3, completed: true, attempts: 2, bestMargin: 0.2 } } })
    expect(p).not.toBeNull()
    expect(totalStars(p!)).toBe(3)
    const old = parseBuild({ payloadId: 'relay1', s2: { engineId: 'hydrolox', fuelFraction: 0.8 }, s1: { engineId: 'kerolox', fuelFraction: 1 }, boosterCount: 4 })
    expect(old).not.toBeNull()
    const cfg = levelConfig(old!, getLevel('13.1'))
    expect(cfg.payloadId).toBe('smallsat')
    expect(cfg.dispenser).toEqual({ count: 3 })
    const s = new FlightSession(old!, getLevel('13.1'))
    expect(s.field?.hud().level).toBe('XIII')
  })
})

describe('Act XIII · 13.1 Delivery Run', () => {
  const l = getLevel('13.1')
  const flight = (s: FlightSession) => s.field as unknown as DeliveryFlight
  /** The player: J whenever the HUD says a slot is reached. */
  const releaseInSlot = (s: FlightSession) => {
    const f = flight(s)
    if (f.phase === 'release' && !s.result) s.deployPayload()
  }

  it('loads mid-mission: Stage 2 with its residual and a dispenser, on the full fluid model', () => {
    expect(l.act).toBe('XIII')
    const cfg = levelConfig(build({ dispenser: { count: 4 }, payloadId: 'smallsat' }), l)
    expect(cfg.dispenser).toEqual({ count: 4 })
    const s = session(l, cfg)
    expect(s.sim.state.stages.s2.attached).toBe(true)
    expect(s.sim.state.stages.s1.attached).toBe(false)
    expect(s.sim.fluidMode).toBe('full')
    expect(s.sim.altitude / 1000).toBeCloseTo(550, 0)
    expect(flight(s).n).toBe(4)
  })

  for (const [n, k] of [[2, 6], [3, 6], [4, 8]] as const) {
    it(`${n} smallsats, ${k} revolutions per slot: every slot within 0.5° (★★★)`, () => {
      const s = session(l, levelConfig(build({ dispenser: { count: n }, payloadId: 'smallsat' }), l), { tour: k })
      const { r } = fly(s, 6, releaseInSlot)
      const f = flight(s)
      expect(r?.outcome).toBe('success')
      expect(f.sats.length).toBe(n)
      expect(r?.stars.stars).toBe(3)
      expect(f.precision().slotErrorDeg!).toBeLessThan(0.5)
      // Every burn a Stage 2 relight on the full fluid model: no NaN, and no starving while it coasts
      // (a nearly dry tank may starve for a moment under thrust: that is the fluid model).
      const lit = (t: number) => f.burns.some((b) => t >= b.t0 - 1 && t <= b.t1 + 1)
      expect(s.sim.state.events.filter((e) => e.type === 'starve' && !lit(e.t))).toEqual([])
      expect(Number.isFinite(s.sim.feedCoverage('s2'))).toBe(true)
      console.log(`13.1 n=${n} k=${k}: worst ${f.precision().slotErrorDeg!.toFixed(3)}°, Δv ${s.sim.state.dvSpent.toFixed(1)} m/s, ${(s.sim.state.t / 3600).toFixed(1)} h, burns ${f.burns.map((b) => b.dv.toFixed(1)).join(' ')}`)
    })
  }

  it('warp on the full fluid model: a day on rails, engines off, coverage finite and never starving (Review Focus 4)', () => {
    const s = session(l, levelConfig(build({ dispenser: { count: 3 }, payloadId: 'smallsat' }), l))
    const cov: number[] = []
    for (let i = 0; i < 20_000 && s.sim.state.t < DAY; i++) {
      s.setWarp(1_000_000)
      s.tick(FRAME)
      cov.push(s.sim.feedCoverage('s2'))
    }
    expect(s.sim.state.t).toBeGreaterThan(DAY * 0.99)
    expect(cov.every(Number.isFinite)).toBe(true)
    expect(s.sim.state.events.filter((e) => e.type === 'starve')).toEqual([])
    expect(s.sim.state.stages.s2.fuel).toBeCloseTo(0.05 * 28_400, 6)
  })

  it('a smallsat released before Stage 2 has phased fails: slot', () => {
    const s = session(l, levelConfig(build({ dispenser: { count: 3 }, payloadId: 'smallsat' }), l))
    let presses = 0
    const { r } = fly(s, 2, (x) => {
      // Smallsat 1, then smallsat 2 a minute later, still in slot 1.
      if (presses === 0 || (presses === 1 && x.sim.state.t > 60)) if (x.deployPayload()) presses++
    })
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('slot')
  })

  it('four smallsats on two revolutions per slot: Stage 2 runs dry (fuel)', () => {
    const s = session(l, levelConfig(build({ dispenser: { count: 4 }, payloadId: 'smallsat' }), l), { tour: 2 })
    const { r } = fly(s, 6, releaseInSlot)
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('fuel')
  })
})

describe('Act XIII · 13.2 Fetch', () => {
  const l = getLevel('13.2')
  const flight = (s: FlightSession) => s.field as unknown as FetchFlight
  const heron = () => levelConfig(build({ lander: { kind: 'heron', descentFill: 1, ascentFill: 1 } }), l)
  const tug = () => levelConfig(build({ tug: { fuelFraction: 1 } }), l)

  it('loads mid-mission in lunar orbit: the rover on the Heron, the cabin counted; a saved lander build round-trips', () => {
    const cfg = heron()
    expect(cfg.payloadId).toBe('rover')
    expect(cfg.lander?.kind).toBe('heron')
    expect(cfg.tug).toBeUndefined()
    const s = session(l, cfg)
    expect(s.sim.state.body).toBe('moon')
    expect(s.sim.fluidMode).toBe('full')
    expect(s.sim.spec.payloadMass).toBe(PAYLOADS.rover.mass + PAYLOADS.heron.mass)
    expect(flight(s).heron).toBe(true)
    expect(parseBuild(JSON.parse(JSON.stringify(cfg)))?.lander).toEqual({ kind: 'heron', descentFill: 1, ascentFill: 1 })
    const t = tug()
    expect(t.lander).toBeUndefined()
    expect(flight(session(l, t)).heron).toBe(false)
  })

  it('the Heron lands the rover, its ascent stage lifts off in the window and docks soft (★★★)', () => {
    const s = session(l, heron())
    const { r, cards } = fly(s, 1)
    const f = flight(s)
    expect(r?.outcome).toBe('success')
    expect(r?.stars.stars).toBe(3)
    expect(f.precision().dockMs!).toBeLessThan(0.2)
    expect(f.missM!).toBeLessThan(1_000)
    expect(cards).toEqual(expect.arrayContaining(['touchdown', 'insertion', 'contact']))
    expect(s.sim.state.events.filter((e) => e.type === 'starve' && e.stage === 'sat' && s.sim.state.stages.sat.fuel > 50)).toEqual([])
    console.log(`13.2 Heron: miss ${f.missM!.toFixed(0)} m, touchdown ${f.touchdownT!.toFixed(0)} s, liftoff ${f.liftoffT!.toFixed(0)} s, docked ${f.dockT!.toFixed(0)} s at ${f.precision().dockMs!.toFixed(3)} m/s, ascent left ${s.sim.state.stages.sat.fuel.toFixed(0)} kg`)
  })

  it('a tug lowers the rover as a sky crane but nothing can lift the sample: no-ascent', () => {
    const s = session(l, tug())
    const { r } = fly(s, 1)
    const f = flight(s)
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('no-ascent')
    expect(f.roverDownT).not.toBeNull()
    expect(s.sim.state.crashed).toBe(false)
    expect(Math.abs(s.sim.altitude - 20)).toBeLessThan(2)
    console.log(`13.2 tug: rover down at ${f.roverDownT!.toFixed(0)} s, ${s.sim.state.stages.kick.fuel.toFixed(0)} kg left in the tug`)
  })
})

describe('Act XIII · 13.3 Aerocapture', () => {
  const l = getLevel('13.3')
  const spec = l.tour as AeroSpec
  const goal = l.goal as AeroGoal
  const flight = (s: FlightSession) => s.field as unknown as AeroFlight
  const shell = (payloadId: 'smallsat' | 'probe' = 'smallsat') => levelConfig(build({ payloadId, lander: { kind: 'kite', descentFill: 1, ascentFill: 1 } }), l)
  const tug = () => levelConfig(build({ payloadId: 'smallsat', tug: { fuelFraction: 1 } }), l)
  /** The knob setting nearest the aim that leaves the target apoapsis. */
  const best = (mass: number) => knobValue(spec.choice, corridorFor(spec, 0, goal, mass).targetKm)

  it('loads mid-mission on approach to Titan: the Kite in its shell (lander mode), the corridor from the same force model', () => {
    const cfg = shell()
    expect(cfg.lander?.kind).toBe('kite')
    const s = session(l, cfg)
    expect(s.sim.state.body).toBe('titan')
    expect(s.sim.fluidMode).toBe('full')
    expect(s.sim.state.lander?.shield).toBe(true)
    expect(s.sim.altitude / 1000).toBeCloseTo(20_000, -1)
    expect(s.sim.mass()).toBeCloseTo(stackMass(cfg), 6)
    const c = flight(s).corridor!
    expect(c.burnKm).toBeLessThan(c.targetKm)
    expect(c.targetKm).toBeLessThan(c.skipKm)
    console.log(`13.3 corridor (smallsat, ${s.sim.mass().toFixed(0)} kg): ${c.burnKm.toFixed(2)}–${c.skipKm.toFixed(2)} km, ${goal.targetApoKm} km apoapsis at ${c.targetKm.toFixed(3)} km`)
  })

  it('the aim for 1,700 km: one pass, the shield under its rating, the periapsis raised out of the air (★★★)', () => {
    const cfg = shell()
    const aim = best(stackMass(cfg))
    const want = passFor(spec, 0, aim, stackMass(cfg), 0.02)
    const s = session(l, cfg, { tour: aim })
    const { r, cards } = fly(s, 1)
    const f = flight(s)
    expect(r?.outcome).toBe('success')
    expect(r?.stars.stars).toBe(3)
    expect(f.precision().apoErrorPct!).toBeLessThan(5)
    // The planner's pass and the flown one agree.
    expect(Math.abs(f.exitApoKm! - want.apoKm) / want.apoKm).toBeLessThan(0.01)
    expect(f.peakFlux).toBeLessThan(goal.fluxWcm2 * 1e4)
    expect(f.final!.periKm * 1000).toBeGreaterThan(600_000)
    expect(cards).toEqual(['entry-interface', 'peak-heating', 'shield-sep', 'insertion'])
    console.log(`13.3 aim ${aim.toFixed(2)} km: apoapsis ${f.exitApoKm!.toFixed(0)} km (planned ${want.apoKm.toFixed(0)}), ${(f.peakFlux / 1e4).toFixed(1)} W/cm², ${(f.heatLoad / 1e6).toFixed(1)} MJ/m², ${f.peakG.toFixed(1)} g, raise ${f.burnDv.toFixed(0)} m/s, final ${f.final!.periKm.toFixed(0)} × ${f.final!.apoKm.toFixed(0)} km`)
  })

  it('too shallow skips out; too deep burns up', () => {
    const c = corridorFor(spec, 0, goal, stackMass(shell()))
    const high = session(l, shell(), { tour: knobValue(spec.choice, c.skipKm + 0.5) })
    expect(fly(high, 1).r?.reason).toBe('skip-out')
    const low = session(l, shell(), { tour: knobValue(spec.choice, c.burnKm - 0.3) })
    expect(fly(low, 1).r?.reason).toBe('burn-up')
  })

  it('the probe raises β: at the smallsat aim it burns up, and it has no corridor at all', () => {
    const aim = best(stackMass(shell()))
    const cfg = shell('probe')
    const c = corridorFor(spec, 0, goal, stackMass(cfg))
    expect(c.burnKm).toBeGreaterThan(c.skipKm)
    const { r } = fly(session(l, cfg, { tour: aim }), 1)
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('burn-up')
  })

  it('a tug has no shield: braking on its engine falls short of capture (no-capture)', () => {
    const s = session(l, tug())
    const { r } = fly(s, 1)
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('no-capture')
    expect(s.sim.state.stages.kick.fuel).toBeLessThan(1)
    expect(s.sim.elements().e).toBeGreaterThan(1)
    console.log(`13.3 tug: ${flight(s).burnDv.toFixed(0)} m/s burned, e ${s.sim.elements().e.toFixed(3)} after`)
  })
})

describe('Act XIII · 13.4 Grand Tour', () => {
  const l = getLevel('13.4')
  const spec = l.tour as TourFlybySpec
  const flight = (s: FlightSession) => s.field as unknown as FlybyFlight
  const tug = () => levelConfig(build({ payloadId: 'probe', tug: { fuelFraction: 1 } }), l)
  const kick = () => levelConfig(build({ payloadId: 'probe', kick: { fuelFraction: 1 } }), l)
  const RJ = BODIES.jupiter.radius

  it('loads mid-mission on approach to Jupiter, patched conics with Callisto and Ganymede; the design passes each at its planned height', () => {
    const s = session(l, tug(), { tour: 1 })
    expect(s.sim.state.body).toBe('jupiter')
    expect(s.sim.patched?.bodies).toEqual(['jupiter', 'callisto', 'ganymede'])
    expect(s.sim.fluidMode).toBe('full')
    expect(len3(s.sim.state.r) / RJ).toBeCloseTo(80, 3)
    const tr = planTrack(l, spec, true)
    expect(tr.encounters.map((e) => e.body)).toEqual(['callisto', 'ganymede'])
    expect(Math.abs(tr.encounters[0]!.rp - (BODIES.callisto.radius + 400e3))).toBeLessThan(1_000)
    expect(Math.abs(tr.encounters[1]!.rp - (BODIES.ganymede.radius + 400e3))).toBeLessThan(1_000)
    expect(planTrack(l, spec, false).encounters).toEqual([])
  })

  it('the tour with the tug: two TCMs, flybys behind Callisto and Ganymede, JOI under the budget (★★★)', () => {
    const s = session(l, tug(), { tour: 1 })
    const { r, cards } = fly(s, 12)
    const f = flight(s)
    expect(r?.outcome).toBe('success')
    expect(r?.stars.stars).toBe(3)
    expect(f.precision().tourDvMs!).toBeLessThan(l.precision.max)
    expect(f.tcms.map((c) => c.name)).toEqual(['TCM-1', 'TCM-2'])
    expect(f.flybys.map((x) => x.body)).toEqual(['callisto', 'ganymede'])
    const plan = planTrack(l, spec, true)
    f.flybys.forEach((x, i) => {
      // The turn and the v∞ are the sim's own; both flybys take Jupiter-centric energy away.
      expect(x.turn).toBeGreaterThan(1 * (Math.PI / 180))
      expect(Math.abs(x.vInf - plan.encounters[i]!.vInf) / plan.encounters[i]!.vInf).toBeLessThan(0.02)
      expect(x.dEnergy).toBeLessThan(0)
      expect(Math.abs(x.rp - f.targets[x.body])).toBeLessThan(100e3)
    })
    expect(f.final!.apoRj).toBeGreaterThan(150)
    expect(cards).toEqual(['departure-cutoff', 'periapsis', 'departure-cutoff', 'periapsis', 'insertion'])
    console.log(`13.4 tour: TCMs ${f.tcms.map((c) => c.dv.toFixed(1)).join(' + ')} m/s, ${f.flybys.map((x) => `${x.body} ${((x.rp - BODIES[x.body].radius) / 1e3).toFixed(0)} km v∞ ${x.vInf.toFixed(0)} turn ${((x.turn * 180) / Math.PI).toFixed(2)}° ΔE ${(x.dEnergy / 1e6).toFixed(2)} MJ/kg`).join(', ')}, JOI ${f.joiDv.toFixed(0)} m/s, total ${s.sim.state.dvSpent.toFixed(0)} m/s, orbit ${f.final!.periRj.toFixed(2)} × ${f.final!.apoRj.toFixed(0)} R_J`)
  })

  it('direct: captured, but the engine alone cannot meet the budget (★★ at most)', () => {
    const s = session(l, tug(), { tour: 0 })
    const { r } = fly(s, 12)
    const f = flight(s)
    expect(r?.outcome).toBe('success')
    expect(r?.stars.stars).toBe(2)
    expect(f.flybys).toEqual([])
    expect(s.sim.state.dvSpent).toBeGreaterThan(l.precision.max)
    console.log(`13.4 direct: JOI ${f.joiDv.toFixed(0)} m/s, orbit ${f.final!.periRj.toFixed(2)} × ${f.final!.apoRj.toFixed(0)} R_J`)
  })

  it('the tour on a solid kick motor: no correction burns, the flybys missed (missed-flyby)', () => {
    const s = session(l, kick(), { tour: 1 })
    const { r } = fly(s, 12)
    const f = flight(s)
    expect(f.solid).toBe(true)
    expect(r?.outcome).toBe('fail')
    expect(r?.reason).toBe('missed-flyby')
    expect(f.tcms.every((c) => !c.flown)).toBe(true)
    expect(s.sim.state.stages.kick.fuel).toBe(s.sim.spec.kick!.fuelMass)
  })
})
