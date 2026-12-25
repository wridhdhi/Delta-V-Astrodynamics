import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { DEG, DT } from '@/sim/constants'
import { LANDERS } from '@/sim/lander'
import { ENGINES, PAYLOADS } from '@/sim/parts'
import { Simulation } from '@/sim/simulation'
import { buildVehicle, DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { buildHud } from './hud'
import { landerChoiceValue } from './lander'
import { maxAccel, terminalAccel, toCommand } from './landerGuidance'
import { normalize3 } from '@/sim/vec3'
import { getLevel, levelConfig, levelNeed, type LevelMeta } from './levels'
import { FAIL_TEXT } from './mission'
import { FlightSession } from './session'

const FRAME = 1 / 60

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(l: LevelMeta, plan = {}) {
  const s = new FlightSession(DEFAULT_VEHICLE, l, { plan })
  const cards: string[] = []
  for (let frames = 0; !s.result || s.breakpoint; frames++) {
    if (frames > 200_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(1_000_000)
    s.tick(FRAME)
  }
  return { s, r: s.result!, f: s.result!.lander!, cards }
}

const L = (id: string) => getLevel(id)

describe('Act VII hardware and data', () => {
  it('loads four lander levels on the Moon, Mars and Titan', () => {
    expect(['7.1', '7.2', '7.3', '7.4'].map((id) => L(id).lander?.body)).toEqual(['moon', 'mars', 'titan', 'moon'])
    for (const id of ['7.1', '7.2', '7.3', '7.4']) {
      expect(levelNeed(L(id)).kind).toBe('lander')
      expect(FAIL_TEXT['parachute-only'].title.length).toBeGreaterThan(0)
    }
  })

  it('flies the lander alone: descent stage in the kick slot, ascent stage on the satellite slot', () => {
    const c = levelConfig(DEFAULT_VEHICLE, L('7.1'))
    expect(c.payloadId).toBe('heron')
    expect(c.lander).toEqual({ kind: 'heron', descentFill: 0.81, ascentFill: 1 })
    const v = buildVehicle(c)
    expect(v.kick?.engine.id).toBe('descent')
    expect(v.kick?.fuelMass).toBeCloseTo(0.81 * 8_200, 6)
    expect(v.sat?.engine.id).toBe('ascent')
    expect(v.sat?.fuelMass).toBe(2_350)
    // Isp 311 s in vacuum and at the (thin) ground alike.
    for (const id of ['descent', 'descentSmall', 'ascent'] as const) expect(ENGINES[id].ispVac).toBe(311)
    expect(PAYLOADS.heron.mass).toBe(2_150)
  })

  it('throttles the descent engine from 10% to full; the ascent engine is on or off', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, L('7.1'))
    s.sim.setThrottle(0.03)
    expect(s.sim.state.throttle).toBeCloseTo(0.1, 12)
    s.sim.setThrottle(0)
    expect(s.sim.state.throttle).toBe(0)
    const up = new FlightSession(DEFAULT_VEHICLE, L('7.4'))
    up.sim.setThrottle(0.4)
    expect(up.sim.state.throttle).toBe(1)
  })

  it('reads every HUD number from the sim: radar altitude, ground speeds, hover throttle m·g/T', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, L('7.1'))
    const h = buildHud(s).lander!
    expect(h.radarAlt).toBeCloseTo(s.sim.altitude, 6)
    const r = Math.hypot(...s.sim.state.r)
    const g = BODIES.moon.mu / (r * r)
    expect(h.hover).toBeCloseTo((s.sim.mass() * g) / s.sim.stageSpec('kick')!.thrustVac, 9)
    expect(h.rangeToSite).toBeGreaterThan(1_000_000)
    expect(buildHud(s).twr).toBeCloseTo(1 / h.hover!, 9)
  })
})

describe('Lander physics (sim)', () => {
  const entry = (kind: 'kite' | 'lantern', body: 'mars' | 'titan', h0: number, v0: number, gamma: number) => {
    const cfg: VehicleConfig = { ...DEFAULT_VEHICLE, payloadId: kind, lander: { kind, descentFill: 0.24, ascentFill: 0 } }
    const sim = new Simulation(buildVehicle(cfg), { body })
    const r = BODIES[body].radius + h0
    sim.startLander([r, 0, 0], [v0 * Math.sin(gamma * DEG), v0 * Math.cos(gamma * DEG), 0])
    return sim
  }

  it('a canopy opened above its Mach limit tears', () => {
    const sim = entry('kite', 'mars', 125_000, 5_800, -12)
    while (sim.state.lander!.mach < 3 || sim.altitude > 100_000) sim.step(DT)
    expect(sim.deployCanopy()).toBe(0)
    expect(sim.state.lander!.canopies[0]!.phase).toBe('torn')
    expect(sim.state.events.some((e) => e.type === 'chute-torn')).toBe(true)
  })

  it('holds the touchdown limits: too fast and the lander is lost', () => {
    const cfg: VehicleConfig = { ...DEFAULT_VEHICLE, payloadId: 'heron', lander: { kind: 'heron', descentFill: 0.5, ascentFill: 1 } }
    const R = BODIES.moon.radius
    const drop = (h: number, vz: number, guided: boolean) => {
      const sim = new Simulation(buildVehicle(cfg), { body: 'moon' })
      sim.startLander([R + h, 0, 0], [vz, BODIES.moon.rotationRate * (R + h), 0])
      if (guided) {
        sim.setThrottle(1)
        sim.stage()
      }
      for (let i = 0; i < 20_000 && !sim.state.crashed && !sim.state.lander!.landed; i++) {
        if (guided) {
          const c = toCommand(terminalAccel(sim, null), normalize3(sim.state.r), maxAccel(sim))
          sim.setThrottle(Math.max(0.1, c.throttle))
          sim.setLanderAim(c.aim)
        }
        sim.step(DT)
      }
      return sim
    }
    // The terminal descent (radar-altitude sink rate) sets it down soft and upright.
    const soft = drop(300, -2, true)
    expect(soft.state.lander!.landed).toBe(true)
    expect(soft.state.lander!.touchdown!.vertical).toBeLessThan(LANDERS.heron.touchdown.vertical)
    expect(soft.state.lander!.touchdown!.tiltDeg).toBeLessThan(LANDERS.heron.touchdown.tilt / DEG)
    const hard = drop(0.5, -3, false)
    expect(hard.state.crashed).toBe(true)
    expect(hard.state.lander!.touchdown!.vertical).toBeGreaterThan(LANDERS.heron.touchdown.vertical)
  })
})

describe('7.1 Moon: Powered Descent', () => {
  it('the default PDI at 600 km lands, on more propellant than ★★★ allows', () => {
    const { r, f } = fly(L('7.1'))
    expect(landerChoiceValue(L('7.1').lander!)).toBe(600)
    expect(r.outcome).toBe('success')
    expect(f.touchdown!.vertical).toBeLessThan(2)
    expect(f.touchdown!.horizontal).toBeLessThan(1)
    expect(f.touchdown!.tiltDeg).toBeLessThan(8)
    expect(f.missM!).toBeLessThan(50)
    expect(r.stars.stars).toBe(2)
  })

  it('PDI at 450 km flies to ★★★', () => {
    const { r, f, cards } = fly(L('7.1'), { pdiKm: 450 })
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.fuelUsedKg).toBeLessThan(6_300)
    // About 1.9 km/s of Δv: all of the orbital speed and the gravity loss of the burn.
    expect(f.dvSpent).toBeGreaterThan(1_850)
    expect(f.dvSpent).toBeLessThan(2_000)
    expect(cards).toEqual(['descent-engine', 'touchdown'])
  })

  it('lit too late (300 km), full thrust cannot stop it', () => {
    const { r, f } = fly(L('7.1'), { pdiKm: 300 })
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('late-pdi')
    expect(f.fuelLeftKg).toBeGreaterThan(0)
  })

  it('lit too early (800 km), the long burn runs the tanks dry', () => {
    const { r, f } = fly(L('7.1'), { pdiKm: 800 })
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('fuel')
    expect(f.fuelLeftKg).toBe(0)
  })
})

describe('7.2 Mars: Seven Minutes', () => {
  it('the default rides the parachute to the ground and hits at its terminal speed (~55 m/s)', () => {
    const { r, f, cards } = fly(L('7.2'))
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('parachute-only')
    expect(f.touchdown!.vertical).toBeGreaterThan(50)
    expect(f.touchdown!.vertical).toBeLessThan(60)
    expect(f.litMet).toBeNull()
    expect(cards).toEqual(['parachute', 'shield-sep'])
  })

  it('separating at 300 m flies to ★★★, from the top of the air in under seven minutes', () => {
    const { r, f, cards } = fly(L('7.2'), { sepM: 300 })
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.touchdown!.vertical).toBeLessThan(2.5)
    expect(f.downMet!).toBeLessThan(420)
    expect(f.peakG).toBeGreaterThan(5)
    expect(cards).toEqual(['parachute', 'shield-sep', 'backshell-sep', 'descent-engine', 'touchdown'])
  })

  it('separated too low (150 m), the engine cannot stop the fall', () => {
    const { r } = fly(L('7.2'), { sepM: 150 })
    expect(r.reason).toBe('late-burn')
  })

  it('separated too high (3 km), the tanks run dry in the air', () => {
    const { r, f } = fly(L('7.2'), { sepM: 3_000 })
    expect(r.reason).toBe('fuel')
    expect(f.fuelLeftKg).toBe(0)
  })
})

describe('7.3 Titan: Long Float', () => {
  it('the default 8.3 m descent canopy floats too slowly: the battery runs out in the air', () => {
    const { r, f } = fly(L('7.3'))
    expect(r.reason).toBe('battery')
    expect(f.landed).toBe(false)
  })

  it('a 2.8 m canopy flies to ★★★, under 5 m/s at the ground after about 2.5 h', () => {
    const { r, f, cards } = fly(L('7.3'), { chuteM: 2.8 })
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.touchdown!.vertical).toBeLessThan(5)
    expect(f.touchdown!.vertical).toBeGreaterThan(4)
    expect(f.batteryPct!).toBeLessThan(90)
    expect(f.downMet! / 3600).toBeGreaterThan(2)
    expect(cards).toEqual(['parachute', 'shield-sep', 'parachute', 'touchdown'])
  })

  it('a 1.5 m canopy comes down too hard', () => {
    const { r, f } = fly(L('7.3'), { chuteM: 1.5 })
    expect(r.reason).toBe('hard-touchdown')
    expect(f.touchdown!.vertical).toBeGreaterThan(6)
  })
})

describe('7.4 Ride Home', () => {
  it('lifting off at once, the orbiter is far out of reach: the intercept drains the tanks', () => {
    const { r, f } = fly(L('7.4'))
    expect(r.reason).toBe('fuel')
    expect(f.insertion!.periKm).toBeCloseTo(15, 0)
    expect(f.insertion!.apoKm).toBeGreaterThan(99.5)
  })

  it('lifting off at T+18:00 meets Albatross: ★★★', () => {
    const { r, f, cards } = fly(L('7.4'), { liftoffS: 1_080 })
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.rangeM!).toBeLessThan(200)
    expect(f.relSpeed!).toBeLessThan(0.5)
    expect(f.fuelUsedKg).toBeLessThan(2_150)
    expect(cards).toEqual(['liftoff', 'insertion'])
  })
})
