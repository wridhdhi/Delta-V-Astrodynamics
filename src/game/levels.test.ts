import { describe, expect, it } from 'vitest'
import { DEG, MU, OMEGA_EARTH, PAD_LATITUDE_DEG, R_EARTH } from '@/sim/constants'
import { biElliptic, hohmann, hohmannPlaneChange } from '@/sim/orbit'
import { ENGINES } from '@/sim/parts'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { localSolarHour } from './groundTrack'
import { buildHud } from './hud'
import {
  ACT1_LEVELS,
  ACTS,
  flyableInclinationDeg,
  getLevel,
  getSite,
  groundTrackPlan,
  LEVELS,
  hopSpeed,
  levelConfig,
  levelNeed,
  nextLevel,
  resolveSite,
  siteReachesGoal,
  SITES,
  slotPhasing,
  validateLevel,
  deorbitDv,
} from './levels'
import { planEntry, planGuided, splashShiftPerSecond } from './entryPlan'
import { descentSnapshot, landingThrust, landingWindow, planLanding, stagingSnapshot } from './landingPlan'
import { geostationaryRadius } from './slot'
import { autoSize, evaluateBuild, kickDeltaV, kickFillFor } from './autosize'
import { FlightSession, HOHMANN_BURN_AT } from './session'
import { isEngineUnlocked } from './unlocks'

const FRAME = 1 / 60

/** Fly on autopilot with breakpoints on, pressing Continue at each card, until the result. */
function flyLevel(id: string, siteId?: string) {
  const s = new FlightSession(DEFAULT_VEHICLE, ACT1_LEVELS.find((l) => l.id === id)!, { siteId })
  const cards: string[] = []
  s.ignite()
  while (!s.result && s.sim.state.t < 3000) {
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(10)
    s.tick(FRAME)
  }
  return { s, r: s.result!, cards }
}

describe('Act I level data', () => {
  it('has 1.1–1.4 in order, each valid, and the site list includes Kestrel Point at the sim pad latitude', () => {
    expect(ACT1_LEVELS.map((l) => l.id)).toEqual(['1.1', '1.2', '1.3', '1.4'])
    expect(getSite('kestrel').latitudeDeg).toBe(PAD_LATITUDE_DEG)
    const ids = new Set(SITES.map((s) => s.id))
    for (const l of ACT1_LEVELS) expect(() => validateLevel(l, ids)).not.toThrow()
    expect(nextLevel('1.1')?.id).toBe('1.2')
    expect(nextLevel('1.4')?.id).toBe('2.1')
  })

  it('rejects bad level data with the level id in the message', () => {
    const ids = new Set(SITES.map((s) => s.id))
    const good = ACT1_LEVELS[3]!
    expect(() => validateLevel({ ...good, goal: { type: 'warp', altitudeKm: 1 } }, ids)).toThrow(/1\.4.*goal type/)
    expect(() => validateLevel({ ...good, sites: ['atlantis'] }, ids)).toThrow(/unknown site/)
    expect(() => validateLevel({ ...good, precision: { metric: 'luck', max: 1, label: 'x' } }, ids)).toThrow(/precision/)
    expect(() => validateLevel({ ...good, breakpoints: ['lunch'] }, ids)).toThrow(/breakpoint/)
  })

  it('Need: 1.1 is a hop, 1.4 is 9.30 km/s, 1.3 is the same from every pad that can reach 51.6°', () => {
    const [l1, l2, l3, l4] = ACT1_LEVELS
    expect(hopSpeed(100_000)).toBeGreaterThan(1_385)
    expect(hopSpeed(100_000)).toBeLessThan(1_395)
    expect(levelNeed(l1!)).toMatchObject({ kind: 'hop', spin: 0 })
    expect(levelNeed(l1!).total).toBeCloseTo(hopSpeed(100_000) + 1_000, 6)
    expect(levelNeed(l4!).total / 1000).toBeCloseTo(9.3, 2)
    // Due east from 28.5°: the spin gives 0.465·cos 28.5° (more than at 51.6°).
    expect(levelNeed(l2!).spin).toBeGreaterThan(levelNeed(l4!).spin)
    // cos i = cos φ · sin β: the in-plane spin speed is v_eq·cos i from any reachable latitude.
    const n = l3!.sites!.map((id) => levelNeed(l3!, getSite(id)).total)
    for (const x of n) expect(x).toBeCloseTo(n[0]!, 6)
  })

  it('a pad above the goal inclination cannot reach it and flies due east instead', () => {
    const l3 = ACT1_LEVELS[2]!
    expect(siteReachesGoal(l3, getSite('steppe'))).toBe(true)
    expect(siteReachesGoal(l3, getSite('tundra'))).toBe(false)
    expect(flyableInclinationDeg(l3, getSite('tundra'))).toBe(62.9)
    expect(resolveSite(l3, 'tundra').id).toBe('tundra')
    // A site a level does not offer falls back to its default.
    expect(resolveSite(ACT1_LEVELS[0]!, 'tundra').id).toBe('kestrel')
  })
})

describe('Act I flights on autopilot (same flight code, different data)', () => {
  it('1.1 First Light: vertical hop over 100 km, rail of four, ★★★', () => {
    const { s, r, cards } = flyLevel('1.1')
    expect(s.rail.map((b) => b.type)).toEqual(['liftoff', 'maxq', 'booster-sep', 'meco'])
    expect(r.outcome).toBe('success')
    expect(r.goal).toMatchObject({ alt: true, ap: true, met: true })
    expect(r.apAlt).toBeGreaterThan(100_000)
    expect(r.apAlt).toBeLessThan(105_000)
    expect(r.precision).toMatchObject({ metric: 'apAltKm', met: true })
    expect(cards).toContain('meco')
    expect(r.stars.stars).toBe(3)
    expect(buildHud(s).target.type).toBe('altitude')
  })

  it('1.2 Thin Air: any low orbit due east, losses under the 1.8 km/s limit', () => {
    const { s, r } = flyLevel('1.2')
    expect(r.outcome).toBe('success')
    expect(r.goal?.inc).toBeUndefined()
    expect(r.goal?.losses).toBe(true)
    expect(Math.abs(r.inclinationDeg - 28.5)).toBeLessThan(0.5)
    expect(r.losses.gravity + r.losses.drag + r.losses.steering).toBeLessThan(1_800)
    expect(buildHud(s).lossLimit).toBe(1_800)
  })

  it('1.3 East Is Free: 51.6° from the equatorial pad', () => {
    const { s, r } = flyLevel('1.3', 'meridian')
    expect(s.sim.padLatitude / DEG).toBeCloseTo(5.2, 9)
    expect(r.outcome).toBe('success')
    expect(Math.abs(r.inclinationDeg - 51.6)).toBeLessThan(0.1)
  })

  it('1.3 from Tundra Field (62.9° N): reaches orbit, but the plane is out of reach', () => {
    const { r } = flyLevel('1.3', 'tundra')
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('inclination')
    expect(r.inclinationDeg).toBeGreaterThan(62)
  })

  it('a loss limit fails the flight the moment it is passed', () => {
    const level = ACT1_LEVELS[1]!
    const strict = { ...level, goal: { ...level.goal, lossMaxKmS: 0.5 } }
    const s = new FlightSession(DEFAULT_VEHICLE, strict, { breakpoints: false })
    s.ignite()
    while (!s.result && s.sim.state.t < 600) {
      s.setWarp(10)
      s.tick(FRAME)
    }
    expect(s.result?.reason).toBe('losses')
    const l = s.result!.losses
    expect(l.gravity + l.drag + l.steering).toBeGreaterThan(500)
    expect(l.gravity + l.drag + l.steering).toBeLessThan(520)
  })
})

describe('breakpoint rail progress', () => {
  it('moves forward between stops, never past the next event before it happens', () => {
    for (const id of ['1.1', '1.4', '2.1']) {
      const s = new FlightSession(DEFAULT_VEHICLE, getLevel(id), { breakpoints: false })
      expect(buildHud(s).railProgress).toBe(0)
      s.ignite()
      let prev = 0
      let samples = 0
      while (!s.result && s.sim.state.t < 3000) {
        s.setWarp(10)
        s.tick(FRAME)
        const hud = buildHud(s)
        if (s.result) {
          // A finished flight stops at the last stop it reached.
          expect(hud.railProgress).toBe(hud.breakpoints.reduce((acc, b, i) => (b.met !== null ? i : acc), 0))
          break
        }
        const furthest = hud.breakpoints.reduce((acc, b, i) => (b.met !== null ? i : acc), -1)
        const p = hud.railProgress
        expect(p).toBeGreaterThanOrEqual(prev - 1e-9)
        expect(p).toBeGreaterThanOrEqual(Math.max(0, furthest) - 1e-9)
        if (furthest < hud.breakpoints.length - 1) {
          let next = furthest + 1
          while (next < hud.breakpoints.length - 1 && hud.breakpoints[next]!.na) next++
          expect(p).toBeLessThan(next)
        }
        prev = p
        samples++
      }
      expect(samples).toBeGreaterThan(50)
      expect(prev).toBeGreaterThan(0)
    }
  })
})

describe('Act II · 2.1 Vis-Viva (starts in a 200 km parking orbit)', () => {
  const l21 = () => getLevel('2.1')
  const r200 = R_EARTH + 200_000
  const r2000 = R_EARTH + 2_000_000

  it('is listed after Act I with the rest of Act II, and unlocks Hydrolox', () => {
    expect(ACTS.map((a) => a.id).slice(0, 3)).toEqual(['I', 'II', 'III'])
    expect(LEVELS.map((l) => l.id).slice(0, 9)).toEqual(['1.1', '1.2', '1.3', '1.4', '2.1', '2.2', '2.3', '2.4', '3.1'])
    // Campaign order: act by act, level by level.
    const key = (id: string) => id.split('.').map(Number) as [number, number]
    const ids = LEVELS.map((l) => l.id)
    for (let i = 1; i < ids.length; i++) {
      const [a0, b0] = key(ids[i - 1]!), [a1, b1] = key(ids[i]!)
      expect(a1 > a0 || (a1 === a0 && b1 > b0)).toBe(true)
    }
    expect(ACTS[1]!.planned).toEqual([])
    expect(isEngineUnlocked(ENGINES.hydrolox, 'I')).toBe(false)
    expect(isEngineUnlocked(ENGINES.hydrolox, l21().act)).toBe(true)
  })

  it('Need is the vis-viva Δv of the one burn: v(r, a) − v_circ at 200 km, ≈ 0.455 km/s', () => {
    const vCirc = Math.sqrt(MU / r200)
    const vBurn = Math.sqrt(MU * (2 / r200 - 2 / (r200 + r2000)))
    const need = levelNeed(l21())
    expect(need.kind).toBe('transfer')
    expect(need.spin).toBe(0)
    expect(need.ideal).toBeCloseTo(vBurn - vCirc, 6)
    expect(need.ideal / 1000).toBeCloseTo(0.455, 2)
    expect(need.total).toBeCloseTo(need.ideal + 20, 6)
  })

  it('flies on autopilot: one prograde burn, Ap within 5 km of 2,000 km, ★★★', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l21())
    // Starts coasting in the parking orbit with Stage 2 only.
    const el0 = s.sim.elements()
    expect(el0.apAlt / 1000).toBeCloseTo(200, 0)
    expect(el0.e).toBeLessThan(1e-6)
    expect(s.sim.state.stages.s1.attached).toBe(false)
    expect(s.sim.state.stages.s2.attached).toBe(true)
    expect(s.rail.map((b) => b.type)).toEqual(['ignition', 'seco'])
    expect(s.deltaVToGoal() / 1000).toBeCloseTo(0.455, 2)

    const cards: string[] = []
    s.ignite()
    // The cut-off card and the result come on the same step: read the card too.
    while ((!s.result || s.breakpoint) && s.sim.state.t < 3000) {
      if (s.breakpoint) {
        cards.push(s.breakpoint.type)
        s.continueBreakpoint()
      }
      s.setWarp(10)
      s.tick(FRAME)
    }
    const r = s.result!
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(1)
    expect(Math.abs(r.apAlt - 2_000_000)).toBeLessThan(5_000)
    expect(Math.abs(r.peAlt - 200_000)).toBeLessThan(20_000)
    expect(r.precision).toMatchObject({ metric: 'apErrorKm', met: true })
    expect(r.stars.stars).toBe(3)
    expect(cards).toEqual(['ignition', 'seco'])
    expect(buildHud(s).target).toMatchObject({ apoapsis: 2_000_000, periapsis: 200_000, maxBurns: 1 })
  })

  it('the one burn is all there is: cutting off short or long ends the flight', () => {
    const fly = (cutAtApKm: number) => {
      const s = new FlightSession(DEFAULT_VEHICLE, l21(), { breakpoints: false })
      s.ignite()
      s.takeControl()
      s.setSas(true)
      s.setThrottle(1)
      while (!s.result && s.sim.elements().apAlt < cutAtApKm * 1000 && s.sim.state.t < 3000) {
        s.setWarp(4)
        s.tick(FRAME)
      }
      s.setThrottle(0)
      for (let i = 0; i < 30 && !s.result; i++) s.tick(FRAME)
      return s.result!
    }
    for (const km of [1_000, 2_200]) {
      const r = fly(km)
      expect(r.outcome).toBe('fail')
      expect(r.reason).toBe('burns')
      expect(r.burns).toBe(1)
      expect(r.apAlt).toBeGreaterThan(km * 1000)
    }
  })
})

/** Fly a session to its result: breakpoints continued, warp as high as the session allows. */
function flyToResult(s: FlightSession, maxT: number, cards: string[] = [], warp = 1000) {
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxT; frames++) {
    if (frames > 200_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(warp)
    s.tick(FRAME)
  }
  return s.result!
}

describe('Act II · 2.2 Six Numbers (ω)', () => {
  const l22 = () => getLevel('2.2')

  it('Need is the two vis-viva burns 200 → 200×1,200 → 400×1,200 km', () => {
    const need = levelNeed(l22())
    expect(need.kind).toBe('transfer')
    const r0 = R_EARTH + 200e3, rp = R_EARTH + 400e3, ra = R_EARTH + 1_200e3
    const dv1 = Math.sqrt(MU * (2 / r0 - 2 / (r0 + ra))) - Math.sqrt(MU / r0)
    const dv2 = Math.sqrt(MU * (2 / ra - 2 / (rp + ra))) - Math.sqrt(MU * (2 / ra - 2 / (r0 + ra)))
    expect(need.ideal).toBeCloseTo(dv1 + dv2, 3)
    expect(need.ideal / 1000).toBeCloseTo(0.37, 1)
  })

  it('flies the plan: burn at u = 90°, then at Ap; ends 400 × 1,200 km with ω ≈ 90°, ★★★', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l22())
    expect(s.autopilot.plan.map((b) => b.at.kind)).toEqual(['argLat', 'apoapsis'])
    const cards: string[] = []
    const r = flyToResult(s, 20_000, cards)
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(2)
    expect(Math.abs(r.apAlt - 1_200e3)).toBeLessThan(20e3)
    expect(Math.abs(r.peAlt - 400e3)).toBeLessThan(20e3)
    expect(Math.abs(r.argpDeg - 90)).toBeLessThan(1)
    expect(Math.abs(r.inclinationDeg - 51.6)).toBeLessThan(0.05)
    expect(r.goal).toMatchObject({ ap: true, pe: true, argp: true, raan: true, inc: true, burns: true })
    expect(r.stars.stars).toBe(3)
    expect(cards).toEqual(['ignition', 'seco'])
  })

  it('coasts on rails at 1,000× (with input objects too); any RCS input drops it to stepped 20×', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l22(), { breakpoints: false, autopilot: { gravityTurn: false } })
    s.setWarp(1000)
    s.tick(FRAME, { pitch: 0, yaw: 0, roll: 0 })
    expect(s.warp).toBe(1000)
    expect(s.sim.state.t).toBeCloseTo(1000 * FRAME, 6)
    const t0 = s.sim.state.t
    s.tick(FRAME, { pitch: 0, yaw: 0, roll: 1 })
    expect(s.warp).toBe(20)
    expect(s.sim.state.t - t0).toBeLessThan(1)
  })

  it('burning at once (u = 0) puts periapsis in the wrong place: ω ≈ 0°, the burns run out', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l22(), { breakpoints: false })
    s.autopilot.plan = [
      { at: { kind: 'time', t: 1 }, cut: { kind: 'apAlt', value: 1_200e3 } },
      { at: { kind: 'apoapsis' }, cut: { kind: 'peAlt', value: 400e3 } },
    ]
    const r = flyToResult(s, 20_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('burns')
    expect(r.goal).toMatchObject({ ap: true, pe: true, argp: false })
  })
})

describe('Act II · 2.3 Ground Track', () => {
  const l23 = () => getLevel('2.3')

  it('the pass in the window misses by ~120 km east without a burn; the plan burns ~37 m/s prograde', () => {
    const plan = groundTrackPlan(l23())
    expect(plan.dv).toBeGreaterThan(30)
    expect(plan.dv).toBeLessThan(45)
    const need = levelNeed(l23())
    expect(need.kind).toBe('phasing')
    expect(need.total).toBeCloseTo(plan.dv + 15, 6)
    const s = new FlightSession(DEFAULT_VEHICLE, l23())
    const pass = s.predictedPass()!
    expect(pass.side).toBe(1)
    expect(pass.distance / 1000).toBeGreaterThan(100)
    expect(pass.distance / 1000).toBeLessThan(140)
    expect(s.deltaVToGoal()).toBeGreaterThan(30)
  })

  it('dawn: the window is 05:48–06:12 local time at Kestrel Point', () => {
    const g = l23().goal
    if (g.type !== 'groundtrack') throw new Error('not a ground-track level')
    const site = { latitudeDeg: 28.5, longitudeDeg: 0 }
    expect(localSolarHour(site, g.windowStartMin * 60, OMEGA_EARTH, g.sunRaDeg)).toBeCloseTo(5.8, 1)
    expect(localSolarHour(site, g.windowEndMin * 60, OMEGA_EARTH, g.sunRaDeg)).toBeCloseTo(6.2, 1)
  })

  it('flies the plan: one burn, then over Kestrel Point within 10 km at dawn, ★★★', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l23())
    const cards: string[] = []
    const r = flyToResult(s, 40_000, cards)
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(1)
    expect(r.passMiss! / 1000).toBeLessThan(10)
    expect(r.passT! / 60).toBeGreaterThan(453)
    expect(r.passT! / 60).toBeLessThan(477)
    expect(r.stars.stars).toBe(3)
    expect(cards).toEqual(['ignition', 'seco'])
  })

  it('without the burn the window closes on a miss', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l23(), { breakpoints: false, autopilot: { gravityTurn: false } })
    const r = flyToResult(s, 40_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('missed-pass')
    expect(r.passMiss! / 1000).toBeGreaterThan(100)
  })
})

describe('Act II · 2.4 Where Will It Be? (Kepler’s equation)', () => {
  const l24 = () => getLevel('2.4')
  const answer = () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l24())
    return s.debris!.crossingTime(s.crossRadius).t
  }

  it('the crossing is the inbound pass through 400 km, by Kepler’s equation (worked by hand)', () => {
    // a = (6,628.137 + 7,828.137)/2 km, e = 1,200 / 14,456.274; p = a(1 − e²).
    const rp = R_EARTH + 250e3, ra = R_EARTH + 1_450e3
    const a = (rp + ra) / 2, e = (ra - rp) / (ra + rp), p = a * (1 - e * e)
    const nuC = 2 * Math.PI - Math.acos((p / (R_EARTH + 400e3) - 1) / e)
    const E = (nu: number) => 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2))
    const M = (nu: number) => E(nu) - e * Math.sin(E(nu))
    const n = Math.sqrt(MU / a ** 3)
    const tHand = (M(nuC) - M(215 * DEG)) / n
    expect(answer()).toBeCloseTo(tHand, 3)
    expect(answer() / 60).toBeCloseTo(28.6, 1)
  })

  it('the clock waits for the answer; an exact answer gets ★★★, ±10 s ★★, ±40 s ★, ±90 s fails', () => {
    const fly = (offset: number, working = false) => {
      const s = new FlightSession(DEFAULT_VEHICLE, l24())
      expect(s.awaitingPrediction).toBe(true)
      s.tick(FRAME)
      expect(s.sim.state.t).toBe(0)
      if (working) s.showWorking()
      s.lockPrediction(answer() + offset)
      return flyToResult(s, 10_000)
    }
    const exact = fly(0.5)
    expect(exact.outcome).toBe('success')
    expect(exact.stars.stars).toBe(3)
    expect(exact.prediction!.error).toBeCloseTo(-0.5, 6)
    expect(fly(0.5, true).stars.stars).toBe(2)
    expect(fly(10).stars.stars).toBe(2)
    expect(fly(-40).stars.stars).toBe(1)
    const late = fly(90)
    expect(late.outcome).toBe('fail')
    expect(late.reason).toBe('prediction')
  })
})

describe('Act III · 3.1 Up to GEO (Hohmann, kick motor)', () => {
  const l31 = () => getLevel('3.1')
  const r1 = R_EARTH + 200e3
  const r2 = R_EARTH + 35_786e3
  const hydrolox = { ...DEFAULT_VEHICLE, s2: { engineId: 'hydrolox' as const, fuelFraction: 1 } }
  /** The build with the kick motor loaded for Δv₂ + extra, m/s. */
  const sized = (extra = 0) => {
    const base = levelConfig(hydrolox, l31())
    return { ...base, kick: { fuelFraction: kickFillFor(base, levelNeed(l31()).burns![1]! + extra) } }
  }

  it('Need is the Hohmann pair: 2,454.6 + 1,477.3 m/s, and the coast is 5.26 h', () => {
    const need = levelNeed(l31())
    const at = (r1 + r2) / 2
    const dv1 = Math.sqrt(MU * (2 / r1 - 1 / at)) - Math.sqrt(MU / r1)
    const dv2 = Math.sqrt(MU / r2) - Math.sqrt(MU * (2 / r2 - 1 / at))
    expect(need.kind).toBe('transfer')
    expect(need.burns![0]).toBeCloseTo(dv1, 6)
    expect(need.burns![1]).toBeCloseTo(dv2, 6)
    expect(need.burns![0]).toBeCloseTo(2_454.6, 0)
    expect(need.burns![1]).toBeCloseTo(1_477.3, 0)
    expect(Math.PI * Math.sqrt(at ** 3 / MU) / 3600).toBeCloseTo(5.26, 2)
    expect(isEngineUnlocked(ENGINES.akm, 'II')).toBe(false)
    expect(isEngineUnlocked(ENGINES.akm, l31().act)).toBe(true)
  })

  it('flies the Act II stack plus a kick motor, with Stage 2 at what the ascent left; earlier levels keep their vehicle', () => {
    const c = levelConfig({ ...hydrolox, kick: { fuelFraction: 0.4 } }, l31())
    expect(c.s2).toEqual({ engineId: 'hydrolox', fuelFraction: 0.28 })
    expect(c.kick).toEqual({ fuelFraction: 0.4 })
    expect(levelConfig(hydrolox, l31()).kick).toEqual({ fuelFraction: 1 })
    expect(levelConfig({ ...hydrolox, kick: { fuelFraction: 0.4 } }, getLevel('2.2')).kick).toBeUndefined()
    expect(levelConfig(hydrolox, getLevel('2.2')).s2.fuelFraction).toBe(1)
  })

  it('the split is real: Stage 2 covers burn 1 but not the transfer; kerolox vac falls short of burn 1', () => {
    const [dv1, dv2] = levelNeed(l31()).burns!
    const upper = (c: VehicleConfig) => evaluateBuild(c, 1, true).budget
    const kickFull = upper(levelConfig(hydrolox, l31()))
    expect(kickFull.byStage.s2.dv).toBeGreaterThan(dv1! + 150)
    const noKick = upper({ ...levelConfig(hydrolox, l31()), kick: undefined })
    expect(noKick.total).toBeLessThan(dv1! + dv2!)
    const kero = upper(levelConfig({ ...sized(), s2: { engineId: 'keroloxVac', fuelFraction: 1 } }, l31()))
    expect(kero.byStage.s2.dv).toBeLessThan(dv1!)
    // A full kick motor overshoots burn 2 by hundreds of m/s.
    expect(kickDeltaV(levelConfig(hydrolox, l31())) - dv2!).toBeGreaterThan(700)
  })

  it('the rocket equation sizes the kick motor: ≈ 1,317 kg for burn 2; autosize lands within one step', () => {
    const dv2 = levelNeed(l31()).burns![1]!
    const c = sized()
    expect(c.kick.fuelFraction * 2_400).toBeCloseTo(1_317, 0)
    expect(kickDeltaV(c)).toBeCloseTo(dv2, 6)
    const res = autoSize(levelConfig(hydrolox, l31()), levelNeed(l31()).total, { minTWR: 1, targetMargin: 0.1, upperOnly: true, kickBurn: dv2 })
    expect(res.ok).toBe(true)
    expect(Math.abs(kickDeltaV(res.config) - dv2)).toBeLessThan(2.5)
  })

  it('flies the plan: S2 burn, 5.3 h coast on rails with S2 drifting alongside, kick burn at Ap: GEO, ★★★', () => {
    const s = new FlightSession(sized(), l31())
    const cards: string[] = []
    const r = flyToResult(s, 30_000, cards)
    expect(cards).toEqual(['ignition', 'seco', 'kick-ignition', 'kick-burnout'])
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(2)
    expect(Math.abs(r.apAlt - 35_786e3)).toBeLessThan(100e3)
    expect(Math.abs(r.peAlt - 35_786e3)).toBeLessThan(100e3)
    expect(r.e).toBeLessThan(0.002)
    expect(r.inclinationDeg).toBeLessThan(0.01)
    expect(r.second?.met).toBe(true)
    expect(r.stars.stars).toBe(3)
    // Stage 2 was left on the transfer orbit, clear of the air: it never held the rails coast up.
    const s2 = s.sim.state.debris.find((d) => d.kind === 's2')!
    expect(s2.landed).toBe(false)
    expect(r.t).toBeGreaterThan(HOHMANN_BURN_AT + 5.2 * 3600)
    // Losses above the air are measured against inertial velocity: the prograde kick burn
    // costs only its finite-burn gravity loss, not 2 × Δv against the co-rotating frame.
    expect(r.losses.steering).toBeLessThan(20)
    expect(r.losses.gravity + r.losses.drag + r.losses.steering).toBeLessThan(60)
  })

  it('a kick motor loaded full burns everything and overshoots: kick-dv; a few m/s off still makes GEO, with fewer stars', () => {
    const full = flyToResult(new FlightSession(levelConfig(hydrolox, l31()), l31(), { breakpoints: false }), 30_000)
    expect(full.outcome).toBe('fail')
    expect(full.reason).toBe('kick-dv')
    expect(full.apAlt).toBeGreaterThan(50_000e3)
    const off = flyToResult(new FlightSession(sized(5), l31(), { breakpoints: false }), 30_000)
    expect(off.outcome).toBe('success')
    expect(off.e).toBeGreaterThan(0.002)
    expect(off.stars.stars).toBe(2)
  })
})

describe('Act III · 3.2 The Long Way (bi-elliptic)', () => {
  const l32 = () => getLevel('3.2')
  const r1 = R_EARTH + 200e3
  const r2 = 20 * r1
  const hydrolox = { ...DEFAULT_VEHICLE, s2: { engineId: 'hydrolox' as const, fuelFraction: 1 } }
  const s2Dv = () => evaluateBuild(levelConfig(hydrolox, l32()), 1, true).budget.byStage.s2.dv

  it('three burns beat two out at r₂ = 20 r₁: Hohmann 4,162.5 m/s, bi-elliptic via 60 r₁ 4,053.6 (the plan figures)', () => {
    expect(goalRadius(l32())).toBeCloseTo(r2, -1)
    const h = hohmann(r1, r2)
    expect(h.total).toBeCloseTo(4_162.5, 0)
    expect(biElliptic(r1, 60 * r1, r2).total).toBeCloseTo(4_053.6, 0)
    // r_b at the goal is the Hohmann itself; past it the cost first rises, then falls below.
    expect(biElliptic(r1, r2, r2).total).toBeCloseTo(h.total, 6)
    expect(biElliptic(r1, 25 * r1, r2).total).toBeLessThan(h.total)
    // Below r₂/r₁ = 11.94 the Hohmann always wins.
    expect(biElliptic(r1, 200 * r1, 11 * r1).total).toBeGreaterThan(hohmann(r1, 11 * r1).total)
    // The Need follows the player's r_b: three burns, and the default (r_b = r₂) is the Hohmann pair.
    const at = (k: number) => levelNeed(l32(), undefined, { turnRatio: k })
    expect(at(50).burns).toHaveLength(3)
    expect(at(50).ideal).toBeCloseTo(biElliptic(r1, 50 * r1, r2).total, 3)
    expect(levelNeed(l32()).burns).toHaveLength(2)
    expect(levelNeed(l32()).ideal).toBeCloseTo(h.total, 3)
    // Out of range choices are kept inside the level's range.
    expect(at(500).ideal).toBeCloseTo(at(58).ideal, 6)
  })

  it('Stage 2 (38.5% hydrolox, ≈ 4.11 km/s) cannot fly the Hohmann, but a far enough r_b fits', () => {
    const dv = s2Dv()
    expect(dv / 1000).toBeCloseTo(4.11, 2)
    expect(dv).toBeLessThan(levelNeed(l32()).total)
    expect(dv).toBeLessThan(levelNeed(l32(), undefined, { turnRatio: 30 }).total)
    expect(dv).toBeLessThan(levelNeed(l32(), undefined, { turnRatio: 40 }).total)
    expect(dv).toBeGreaterThan(levelNeed(l32(), undefined, { turnRatio: 43 }).total)
  })

  it('flies the plan at r_b = 50 r₁: out, lift periapsis, brake at periapsis: circular, Δv under the Hohmann, ★★★', () => {
    const s = new FlightSession(hydrolox, l32(), { plan: { turnRatio: 50 } })
    expect(s.autopilot.plan.map((b) => b.at.kind)).toEqual(['time', 'apoapsis', 'periapsis'])
    const cards: string[] = []
    const r = flyToResult(s, 3e6, cards, 10_000)
    expect(cards).toEqual(['ignition', 'seco', 'relight', 'seco', 'relight', 'seco'])
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(3)
    expect(Math.abs(r.apAlt - (r2 - R_EARTH))).toBeLessThan(50e3)
    expect(Math.abs(r.peAlt - (r2 - R_EARTH))).toBeLessThan(50e3)
    expect(r.e).toBeLessThan(0.001)
    expect(r.route!.rb / r1).toBeCloseTo(50, 0)
    expect(r.route!.dvSpent).toBeLessThan(hohmann(r1, r2).total)
    expect(r.precision.value).toBeLessThan(0.5)
    expect(r.stars.stars).toBe(3)
    // Days of coasting: two half-ellipses.
    expect(r.t / 86_400).toBeGreaterThan(10)
    // A retro burn above the air is a brake by choice, not a steering loss.
    expect(r.losses.steering).toBeLessThan(1)
  })

  it('the Hohmann (r_b = r₂) runs Stage 2 dry short of the goal: fuel', () => {
    const r = flyToResult(new FlightSession(hydrolox, l32(), { breakpoints: false }), 3e6, [], 10_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('fuel')
    expect(r.burns).toBe(2)
  })
})

describe('Act III · 3.3 Tilt at the Node (plane change)', () => {
  const l33 = () => getLevel('3.3')
  const r1 = R_EARTH + 200e3
  const r2 = R_EARTH + 35_786e3
  const di = 28.5 * DEG
  const hydrolox = { ...DEFAULT_VEHICLE, s2: { engineId: 'hydrolox' as const, fuelFraction: 1 } }
  const sized = (dv2: number) => {
    const base = levelConfig(hydrolox, l33())
    return { ...base, kick: { fuelFraction: kickFillFor(base, dv2) } }
  }

  it('turn the plane where v is small: 3,832 m/s in LEO, 359 m/s extra at GTO apoapsis (1,836.5 combined)', () => {
    const need = levelNeed(l33())
    expect(need.burns![0]).toBeCloseTo(2_454.6, 0)
    expect(need.burns![1]).toBeCloseTo(1_836.5, 0)
    expect(need.ideal).toBeCloseTo(4_291, 0)
    const vLeo = Math.sqrt(MU / r1)
    expect((2 * vLeo * Math.sin(di / 2)) / 1000).toBeCloseTo(3.832, 2)
    const h = hohmann(r1, r2)
    expect(hohmannPlaneChange(r1, r2, di).planeOnly).toBeCloseTo(359.2, 0)
    // Turning it separately once in GEO: 2·v_GEO·sin(Δi/2) on top of the Hohmann.
    const separate = h.total + 2 * Math.sqrt(MU / r2) * Math.sin(di / 2)
    expect(separate - need.ideal).toBeGreaterThan(1_100)
    // The kick motor can carry the combined burn.
    expect(kickFillFor(levelConfig(hydrolox, l33()), need.burns![1]!)).toBeLessThan(1)
  })

  it('flies the plan: S2 at the descending node, the kick motor along v_go at the ascending node (apoapsis): GEO on the equator, ★★★', () => {
    const s = new FlightSession(sized(levelNeed(l33()).burns![1]!), l33())
    expect(s.autopilot.plan.map((b) => (b.at.kind === 'argLat' ? b.at.u / DEG : b.at.kind))).toEqual([180, 0])
    const cards: string[] = []
    const r = flyToResult(s, 40_000, cards)
    expect(cards).toEqual(['ignition', 'seco', 'kick-ignition', 'kick-burnout'])
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(2)
    expect(Math.abs(r.apAlt - 35_786e3)).toBeLessThan(100e3)
    expect(Math.abs(r.peAlt - 35_786e3)).toBeLessThan(100e3)
    expect(r.inclinationDeg).toBeLessThan(0.01)
    expect(r.e).toBeLessThan(0.001)
    expect(r.stars.stars).toBe(3)
    expect(r.losses.steering).toBeLessThan(20)
  })

  it('a kick burn along the velocity only rounds the orbit off: GEO, still tilted 28.5°: inclination', () => {
    const s = new FlightSession(sized(levelNeed(l31()).burns![1]!), l33(), { breakpoints: false })
    s.autopilot.plan[1] = { at: { kind: 'argLat', u: 0 }, cut: { kind: 'peAlt', value: 35_786e3 }, stage: 'kick' }
    const r = flyToResult(s, 40_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('inclination')
    expect(Math.abs(r.peAlt - 35_786e3)).toBeLessThan(200e3)
    expect(r.inclinationDeg).toBeCloseTo(28.5, 0)
  })
  const l31 = () => getLevel('3.1')
})

describe('Act III · 3.4 Slot (GEO phasing, satellite thrusters)', () => {
  const l34 = () => getLevel('3.4')
  const T0 = (2 * Math.PI) / OMEGA_EARTH

  it('a shorter period drifts east: 15° in 1 day costs 2 × 44.6 m/s, in 5 days 2 × 8.6; the thrusters hold 173 m/s', () => {
    const rGeo = geostationaryRadius(MU, OMEGA_EARTH)
    expect((rGeo - R_EARTH) / 1000).toBeCloseTo(35_786.03, 1)
    const one = slotPhasing(l34(), { phasingDays: 1 })!
    expect(one.dLonDeg).toBe(15)
    expect(one.dv).toBeCloseTo(44.57, 1)
    expect(slotPhasing(l34(), { phasingDays: 5 })!.dv).toBeCloseTo(8.61, 1)
    // Drift per revolution: 360° · (T₀ − T₁) / T₀.
    expect((360 * (T0 - one.period)) / T0).toBeCloseTo(15, 6)
    // The Need follows the days picked (default 2), and out-of-range picks are kept inside.
    expect(levelNeed(l34()).burns).toEqual([slotPhasing(l34())!.dv, slotPhasing(l34())!.dv])
    expect(levelNeed(l34(), undefined, { phasingDays: 9 }).ideal).toBeCloseTo(levelNeed(l34(), undefined, { phasingDays: 5 }).ideal, 9)
    // Relay-1 alone: 1,800 kg dry, 150 kg of hydrazine at Isp 220 s.
    const s = new FlightSession(DEFAULT_VEHICLE, l34())
    expect(s.sim.mass()).toBeCloseTo(1_950, 6)
    expect(s.sim.state.stages.s2.attached).toBe(false)
    expect(s.sim.remainingDeltaV().total).toBeCloseTo(220 * 9.80665 * Math.log(1_950 / 1_800), 3)
    expect(s.slotNow()!.lonDeg).toBeCloseTo(60, 6)
    expect(Math.abs(s.slotNow()!.driftDegPerDay)).toBeLessThan(0.001)
  })

  it('flies the plan over 2 days: brake into the drift orbit, two revolutions, push back at apoapsis: 75° E, ★★★', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l34(), { plan: { phasingDays: 2 } })
    expect(s.autopilot.plan.map((b) => b.at.kind)).toEqual(['time', 'apoapsis'])
    const cards: string[] = []
    const r = flyToResult(s, 8 * 86_400, cards, 10_000)
    expect(cards).toEqual(['thrusters-on', 'thrusters-off', 'thrusters-on', 'thrusters-off'])
    expect(r.outcome).toBe('success')
    expect(r.burns).toBe(2)
    expect(Math.abs(r.slot!.lonErrorDeg)).toBeLessThan(0.01)
    expect(Math.abs(r.slot!.driftDegPerDay)).toBeLessThan(0.01)
    expect(r.e).toBeLessThan(1e-4)
    expect(r.slot!.dvSpent).toBeLessThan(r.slot!.ideal * 1.02)
    expect(r.met / 86_400).toBeGreaterThan(1.9)
    expect(r.met / 86_400).toBeLessThan(2.1)
    expect(r.stars.stars).toBe(3)
  })

  it('never stopping the drift runs out the clock: slot-time', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l34(), { breakpoints: false, plan: { phasingDays: 2 } })
    s.autopilot.plan = s.autopilot.plan.slice(0, 1)
    const r = flyToResult(s, 8 * 86_400, [], 10_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('slot-time')
    expect(r.met / 86_400).toBeGreaterThan(6)
  })
})

describe('Act IV · Coming Home (capsule entry)', () => {
  const l = (id: string) => getLevel(id)
  const withRetro = (fill: number): VehicleConfig => ({ ...DEFAULT_VEHICLE, retro: { fuelFraction: fill } })

  it('4.1–4.3 follow 3.4, are valid, and fly the capsule alone on its retro pack; the Need is the deorbit burn', () => {
    const ids = new Set(SITES.map((s) => s.id))
    for (const id of ['4.1', '4.2', '4.3']) expect(() => validateLevel(l(id), ids)).not.toThrow()
    expect(nextLevel('3.4')?.id).toBe('4.1')
    expect(isEngineUnlocked(ENGINES.retro, 'III')).toBe(false)
    expect(isEngineUnlocked(ENGINES.retro, 'IV')).toBe(true)
    // The capsule in Relay-1's place; the retro pack in the kick motor's (full until off-loaded, or as the level fixes it).
    const c41 = levelConfig(DEFAULT_VEHICLE, l('4.1'))
    expect(c41.payloadId).toBe('capsule')
    expect(c41.retro?.fuelFraction).toBe(1)
    expect(c41.kick).toBeUndefined()
    expect(levelConfig(withRetro(0.3), l('4.2')).retro?.fuelFraction).toBe(0.5)
    expect(levelConfig(withRetro(0.3), l('3.4')).payloadId).toBe('relay1')
    // Vis-viva at 300 km: the least burn that puts perigee at the surface.
    const need = levelNeed(l('4.1'))
    expect(need.kind).toBe('deorbit')
    expect(need.ideal).toBeCloseTo(deorbitDv(R_EARTH + 300_000, 0), 9)
    expect(need.ideal).toBeGreaterThan(85)
    expect(need.ideal).toBeLessThan(92)
    // In orbit: the capsule and its pack only, Stage 2 long gone.
    const s = new FlightSession(withRetro(0.5), l('4.1'))
    const k = s.spec.kick!
    expect(s.sim.capsuleMode()).toBe(true)
    expect(s.sim.state.stages.s2.attached).toBe(false)
    expect(k.engine.id).toBe('retro')
    expect(k.fuelMass).toBeCloseTo(250, 6)
    const m0 = 3_500 + k.dryMass + 250
    expect(s.sim.mass()).toBeCloseTo(m0, 6)
    expect(s.sim.remainingDeltaV().total).toBeCloseTo(230 * 9.80665 * Math.log(m0 / (m0 - 250)), 3)
    expect(evaluateBuild(levelConfig(withRetro(0.5), l('4.1')), need.total, true, false, true).budget.total).toBeCloseTo(s.sim.remainingDeltaV().total, 3)
  })

  it('4.1 flies the corridor at half a pack as the planner predicts: γ −2.2°, under 3 g and 80% of the shield, ★★★', () => {
    const p = planEntry(l('4.1'), withRetro(0.5))!
    const s = new FlightSession(withRetro(0.5), l('4.1'))
    const cards: string[] = []
    const r = flyToResult(s, 4 * 3600, cards)
    expect(cards).toEqual(['retro-fire', 'retro-burnout', 'entry-interface', 'peak-heating', 'drogue', 'mains', 'splashdown'])
    expect(r.outcome).toBe('success')
    const e = r.entry!
    expect(e.retroDv).toBeCloseTo(p.retroDv, 0)
    expect(e.entryGammaDeg!).toBeCloseTo(p.entryGammaDeg!, 1)
    expect(e.entryGammaDeg!).toBeLessThan(-2)
    expect(e.peakG).toBeCloseTo(p.peakG, 1)
    expect(e.peakG).toBeLessThan(3)
    expect(e.heatLoad / p.heatLoad).toBeGreaterThan(0.99)
    expect(e.heatLoad / p.heatLoad).toBeLessThan(1.01)
    expect(e.heatLoadPct).toBeLessThan(80)
    expect(Math.abs(e.canopyG - p.canopyG)).toBeLessThan(0.1)
    expect(e.splashMs!).toBeCloseTo(p.speed, 1)
    expect(e.torn).toEqual([])
    expect(r.stars.stars).toBe(3)
  })

  it('4.1 outside the corridor: the full pack dives too steep (g-load), a fifth of it skims too long (burn-through), a sliver never comes down', () => {
    const fly = (fill: number) => flyToResult(new FlightSession(withRetro(fill), l('4.1'), { breakpoints: false }), 5 * 3600)
    const steep = fly(1)
    expect(steep.outcome).toBe('fail')
    expect(steep.reason).toBe('g-load')
    expect(steep.entry!.peakG).toBeGreaterThan(4)
    const shallow = fly(0.2)
    expect(shallow.reason).toBe('burn-through')
    expect(shallow.entry!.heatLoad).toBeGreaterThan(100e6)
    const none = fly(0.05)
    expect(none.reason).toBe('no-entry')
    expect(none.peAlt).toBeGreaterThan(100_000)
  })

  it('4.2 canopies on the plan: drogues at 8 km, mains at 3 km, jolts under 4.3 g, splash under 7.5 m/s, ★★★', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l('4.2'))
    expect(s.autopilot.autoStage).toBe(false)
    // The player's Space presses, at the planned moments (the same rule the autopilot flies).
    s.setAutoStage(true)
    const cards: string[] = []
    const r = flyToResult(s, 4 * 3600, cards)
    expect(cards).toEqual(['retro-fire', 'entry-interface', 'drogue', 'mains', 'splashdown'])
    expect(r.outcome).toBe('success')
    expect(r.entry!.retroDv).toBeCloseTo(planEntry(l('4.2'), DEFAULT_VEHICLE)!.retroDv, 0)
    expect(r.entry!.canopyG).toBeLessThan(4.3)
    expect(r.entry!.splashMs!).toBeLessThan(7.5)
    expect(r.stars.stars).toBe(3)
  })

  it('4.2 mains opened at once behind the drogues tear (Mach and q over their window): hard landing', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, l('4.2'), { breakpoints: false })
    let opened = false
    for (let i = 0; !s.result && i < 400_000; i++) {
      const c = s.sim.state.capsule
      if (!opened && s.sim.altitude < 8_000 && c.mach < 1.2) {
        s.stage()
        s.stage()
        opened = true
      }
      s.setWarp(opened ? 20 : 1000)
      s.tick(FRAME)
    }
    const r = s.result!
    expect(opened).toBe(true)
    expect(r.entry!.torn).toContain('mains')
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('hard-landing')
    // On the drogues alone it hits the water at over 25 m/s: lost, no splash speed to speak of.
    expect(s.sim.state.crashed).toBe(true)
    expect(r.entry!.splashMs).toBeNull()
  })

  it('4.3 burn at T+25:00 lines the ship up; the guidance rolls the lift onto it: within 2 km, ★★★', () => {
    const plan = { retroAtS: 1500 }
    const guided = planGuided(l('4.3'), DEFAULT_VEHICLE, plan)!
    expect(guided.reach).toBe('ok')
    const s = new FlightSession(DEFAULT_VEHICLE, l('4.3'), { plan })
    expect(s.autopilot.plan[0]!.at).toEqual({ kind: 'time', t: 1500 })
    const cards: string[] = []
    const r = flyToResult(s, 5 * 3600, cards)
    expect(cards).toEqual(['retro-fire', 'entry-interface', 'peak-heating', 'mains', 'splashdown'])
    expect(r.outcome).toBe('success')
    expect(r.entry!.miss!).toBeLessThan(2_000)
    expect(r.entry!.peakG).toBeLessThan(8)
    expect(r.stars.stars).toBe(3)
  })

  it('4.3 the default burn time falls 1,500 km short: missed-target (the planner says burn about 300 s later)', () => {
    const p = planEntry(l('4.3'), DEFAULT_VEHICLE)!
    expect(p.downrange!).toBeLessThan(-1_500_000)
    expect(Math.round(-p.downrange! / splashShiftPerSecond(l('4.3')) / 10) * 10).toBe(290)
    expect(planGuided(l('4.3'), DEFAULT_VEHICLE)!.reach).toBe('short')
    const r = flyToResult(new FlightSession(DEFAULT_VEHICLE, l('4.3'), { breakpoints: false }), 5 * 3600)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('missed-target')
    expect(r.entry!.miss!).toBeGreaterThan(1_000_000)
  })
})
describe('Act IV · 4.4 Booster Back (Stage 1 lands)', () => {
  const l = getLevel('4.4')

  it('follows 4.3, is valid, flies the standard stack with legs on Stage 1, and starts at a staging flown from the pad', () => {
    expect(() => validateLevel(l, new Set(SITES.map((s) => s.id)))).not.toThrow()
    expect(nextLevel('4.3')?.id).toBe('4.4')
    // Whatever the player built, the ascent is the standard stack's; the legs ride on Stage 1 only here.
    const mine: VehicleConfig = { ...DEFAULT_VEHICLE, s1: { engineId: 'hydrolox', fuelFraction: 0.6 }, boosterCount: 4 }
    expect(levelConfig(mine, l)).toEqual({ ...DEFAULT_VEHICLE, legs: true })
    expect(levelConfig({ ...DEFAULT_VEHICLE, legs: true }, l3('4.3')).legs).toBeUndefined()
    expect(levelNeed(l).kind).toBe('landing')
    // The numbers the level text quotes come from the ascent as flown.
    const st = stagingSnapshot(l)
    expect(st.met).toBeGreaterThan(155)
    expect(st.met).toBeLessThan(160)
    expect(st.alt / 1000).toBeCloseTo(73, -0.5)
    expect(st.speed / 1000).toBeCloseTo(1.9, 1)
    expect(st.downrange / 1000).toBeCloseTo(80, -0.5)
    const s = new FlightSession(mine, l)
    expect(s.sim.boosterMode()).toBe(true)
    expect(s.sim.state.stages.s2.attached).toBe(false)
    expect(s.spec.s1.dryMass).toBe(9_770 + 9 * 470 + 2_000)
    expect(Math.abs(s.sim.mass() - (s.spec.s1.dryMass + 31_000))).toBeLessThan(15)
    expect(s.sim.state.events.at(-1)!.type).toBe('stage-sep')
    expect(s.autopilot.booster.landingAlt).toBe(4_000)
  })

  it('cannot hover: three engines at their 40% floor push the booster at about 1.5 times its weight when the landing burn lights', () => {
    const d = descentSnapshot(l)
    const { floor, full } = landingThrust(l)
    expect(floor / (d.mass * 9.80665)).toBeGreaterThan(1.4)
    expect(floor / (d.mass * 9.80665)).toBeLessThan(1.6)
    expect(full / floor).toBeCloseTo(2.5, 9)
    const s = new FlightSession(DEFAULT_VEHICLE, l)
    s.sim.setThrottle(0.1)
    expect(s.sim.state.throttle).toBe(0.4)
    s.sim.setThrottle(0)
    expect(s.sim.state.throttle).toBe(0)
  })

  it('the planner flies each height: lit between about 1.4 and 3.8 km it lands; at 4 km it stops in mid-air, at 1 km it hits', () => {
    const w = landingWindow(l)!
    expect(w.low).toBeGreaterThan(1_200)
    expect(w.low).toBeLessThan(1_600)
    expect(w.high).toBeGreaterThan(3_500)
    expect(w.high).toBeLessThan(4_000)
    expect(planLanding(l).result).toBe('stopped')
    expect(planLanding(l, { landingAltM: 1_000 }).result).toBe('crash')
    // Lighting late saves the gravity loss of a longer burn.
    const low = planLanding(l, { landingAltM: 2_000 }), high = planLanding(l, { landingAltM: 3_000 })
    expect(low.result).toBe('landed')
    expect(high.result).toBe('landed')
    expect(low.landingFuel).toBeLessThan(high.landingFuel - 200)
  })

  it('flies the plan lit at 2 km: boostback, entry burn, landing burn, standing on the pad as planned: ★★★', () => {
    const plan = { landingAltM: 2_000 }
    const p = planLanding(l, plan)
    const s = new FlightSession(DEFAULT_VEHICLE, l, { plan })
    const cards: string[] = []
    const r = flyToResult(s, 1_000, cards)
    expect(cards).toEqual(['stage-sep', 'boostback', 'entry-burn', 'landing-burn', 'touchdown'])
    expect(r.outcome).toBe('success')
    const x = r.landing!
    expect(x.landed).toBe(true)
    expect(x.miss!).toBeCloseTo(p.miss, 6)
    expect(x.landing.fuel).toBeCloseTo(p.landingFuel, 6)
    expect(x.touchdown!.vertical).toBeLessThan(2)
    expect(x.miss!).toBeLessThan(10)
    expect(x.landing.fuel).toBeLessThan(2_000)
    expect(x.boostback.dv).toBeGreaterThan(2_000)
    expect(r.stars.stars).toBe(3)
  })

  it('the default 4 km stops it 76 m up and it falls: stopped-high; lit at 1 km it hits too fast: crash-landing', () => {
    const high = flyToResult(new FlightSession(DEFAULT_VEHICLE, l, { breakpoints: false }), 1_000)
    expect(high.outcome).toBe('fail')
    expect(high.reason).toBe('stopped-high')
    expect(high.landing!.stoppedAlt!).toBeGreaterThan(50)
    const low = flyToResult(new FlightSession(DEFAULT_VEHICLE, l, { breakpoints: false, plan: { landingAltM: 1_000 } }), 1_000)
    expect(low.reason).toBe('crash-landing')
    expect(low.landing!.touchdown!.vertical).toBeGreaterThan(6)
  })
})

function l3(id: string) {
  return getLevel(id)
}

/** Goal radius of an orbit level, m. */
function goalRadius(level: ReturnType<typeof getLevel>): number {
  return R_EARTH + (level.goal.type === 'orbit' ? level.goal.altitudeKm * 1000 : 0)
}