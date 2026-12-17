import { describe, expect, it } from 'vitest'
import { autopilotStep, createAutopilotMemory } from '@/sim/autopilot'
import { BOOSTER } from '@/sim/booster'
import { predictImpact } from '@/sim/boosterGuidance'
import { DEG, DT } from '@/sim/constants'
import { Simulation } from '@/sim/simulation'
import { angle3, len3, normalize3, rotateZ3, vec3 } from '@/sim/vec3'
import { buildVehicle, DEFAULT_VEHICLE } from '@/sim/vehicle'
import { getLevel, levelConfig, resolveSite } from './levels'
import { boosterAutopilot, landingSimOptions, stagingSnapshot } from './landingPlan'

/** A sim holding the 4.4 booster just after separation. */
function boosterAtStaging(): Simulation {
  const level = getLevel('4.4')
  const site = resolveSite(level)
  const sim = new Simulation(buildVehicle(levelConfig(DEFAULT_VEHICLE, level)), landingSimOptions(level, site))
  sim.restore(stagingSnapshot(level, site).state)
  return sim
}

describe('booster on its own (4.4 model)', () => {
  it("the impact predictor lands where the sim's own unpowered fall does", () => {
    const sim = boosterAtStaging()
    // No entry burn: the booster just falls, so the predictor has nothing to model but gravity, the turning Earth and drag.
    const p = predictImpact(sim, false)
    while (!sim.state.crashed && sim.state.t < 3_000) sim.step(DT)
    expect(sim.state.crashed).toBe(true)
    // The crash point, Earth-fixed (the frame the prediction is in).
    const hit = rotateZ3(sim.state.r, -sim.env.rotationRate * sim.state.t, vec3())
    const d = len3([hit[0] - p.fixed[0], hit[1] - p.fixed[1], hit[2] - p.fixed[2]])
    // A few hundred km of ballistic arc, predicted at a 0.5 s step against the sim's 0.02 s: within a kilometre.
    expect(d).toBeLessThan(1_000)
  })

  it('standing on its legs it turns with the ground: still upright ten minutes after touchdown', () => {
    const sim = boosterAtStaging()
    const set = boosterAutopilot(2000)
    const mem = createAutopilotMemory()
    while (!sim.state.crashed && !sim.state.booster.landed && sim.state.t < 3_000) {
      autopilotStep(sim, set, mem)
      sim.step(DT)
    }
    expect(sim.state.booster.landed).toBe(true)
    for (let i = 0; i < 600 / DT; i++) sim.step(DT)
    const tilt = angle3(sim.axis(), normalize3(sim.state.r)) / DEG
    expect(tilt).toBeLessThan(1)
    expect(sim.state.booster.g).toBe(1)
  })

  it('a lit booster engine cannot be throttled below its 40% floor; zero shuts it down', () => {
    const sim = boosterAtStaging()
    expect(sim.startBoosterBurn('boostback')).toBe(true)
    sim.setThrottle(0.1)
    expect(sim.state.throttle).toBeCloseTo(BOOSTER.minThrottle, 9)
    sim.setThrottle(0.7)
    expect(sim.state.throttle).toBeCloseTo(0.7, 9)
    // Climbing just after staging: no landing burn yet (it lights only on the way down).
    expect(sim.startBoosterBurn('landing')).toBe(false)
  })
})
