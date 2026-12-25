import { describe, expect, it } from 'vitest'
import { heightsDrawnTrue, voyageStops } from '@/scene/launch/zoomStops'
import { BODIES } from '@/sim/bodies'
import { PROGRADE_STABLE_FRACTION, TETHER_A } from '@/sim/strangeWorlds'
import { G_NEWTON } from '@/sim/heavyWorld'
import { len3 } from '@/sim/vec3'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { buildChecks, builderSteps, isBuildLevel, stepOptions } from './builder'
import { getLevel, LEVELS, levelConfig, levelNeed, startsInOrbit, type FlightPlanChoice } from './levels'
import { FlightSession } from './session'
import { fmtSpeed, strangeFailText, strangeHud } from './strangeHud'

const FRAME = 1 / 60

function fly(s: FlightSession, maxS = 40_000) {
  const cards: string[] = []
  s.ignite()
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxS; frames++) {
    if (frames > 2_000_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(1e12)
    s.tick(FRAME)
  }
  return { r: s.result!, cards }
}

/** The player's build: a builder option applied to the default stack, as the step panel applies it. */
function pick(levelId: string, step: 'delivery' | 'boosters' | 'payload' | 's1' | 's2', id: string, base: VehicleConfig = DEFAULT_VEHICLE): VehicleConfig {
  const o = stepOptions(step, getLevel(levelId), base).find((x) => x.id === id)
  if (!o) throw new Error(`no ${step} option ${id} on ${levelId}`)
  return o.apply(base)
}

const session = (levelId: string, config: VehicleConfig = DEFAULT_VEHICLE, plan: FlightPlanChoice = {}) => new FlightSession(config, getLevel(levelId), { plan })

describe('Act XI · every level', () => {
  it('is a build level on a strange world with the full fluid model', () => {
    const xi = LEVELS.filter((l) => l.act === 'XI')
    expect(xi.length).toBeGreaterThan(0)
    for (const l of xi) {
      expect(isBuildLevel(l), l.id).toBe(true)
      expect(l.fluid, l.id).toBe('full')
      expect(l.goal.type, l.id).toBe('strange')
      expect(['pebble', 'spinner', 'leadmoon', 'soup', 'tether']).toContain(l.body)
    }
  })
})

describe('Act XI · 11.1 Pebble', () => {
  const b = BODIES.pebble

  it('a 500 m rubble pile at 2,000 kg/m³: v_esc = R √(8πGρ/3) ≈ 26.4 cm/s, the stack a tenth of its diameter', () => {
    expect(b.radius).toBe(250)
    const vEsc = b.radius * Math.sqrt((8 * Math.PI * G_NEWTON * 2000) / 3)
    expect(Math.sqrt((2 * b.mu) / b.radius)).toBeCloseTo(vEsc, 10)
    expect(vEsc).toBeGreaterThan(0.26)
    expect(vEsc).toBeLessThan(0.27)
    expect(b.mu / b.radius ** 2).toBeLessThan(1.5e-4)
    // The zoom stops still climb from Pad on a world this small.
    const z = voyageStops('pebble')
    for (let i = 1; i < z.length; i++) expect(z[i]!).toBeGreaterThan(z[i - 1]!)
  })

  it('on the RCS quads: up, coast, round off at the top: ★★★, a few tens of kg of hydrazine', () => {
    const c = pick('11.1', 'delivery', 'rcs')
    expect(levelConfig(c, getLevel('11.1')).rcs).toBe(true)
    const s = session('11.1', c)
    expect(s.sim.state.body).toBe('pebble')
    expect(s.strange?.mode).toBe('rcs')
    const { r, cards } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(cards).toContain('liftoff')
    // No main engine ever lit.
    expect(s.sim.state.stages.s1.ignited).toBe(false)
    expect(r.strange!.peAlt).toBeGreaterThan(50)
    expect(r.strange!.apAlt).toBeLessThan(400)
    expect(r.strange!.speed).toBeLessThan(r.strange!.vEsc)
    expect(r.strange!.rcsKg).toBeGreaterThan(5)
    expect(r.strange!.rcsKg).toBeLessThan(100)
    // The HUD reads cm/s below 1 m/s, with the unit.
    const hud = strangeHud(s.strange!)
    const speedRow = hud.rows.find((x) => x.label.startsWith('Speed'))!
    expect(speedRow.value).toMatch(/^\d+\.\d cm\/s \/ \d+\.\d cm\/s$/)
    expect(fmtSpeed(0.1534)).toBe('15.3 cm/s')
    expect(fmtSpeed(12.4)).toBe('12.4 m/s')
    expect(fmtSpeed(4590)).toBe('4.59 km/s')
    // On rails about a 250 m body, a day: no division by anything near zero, the orbit kept.
    const sim = s.sim
    expect(sim.canCoastOnRails()).toBe(true)
    expect(Number.isFinite(sim.maxWarp())).toBe(true)
    const el0 = sim.elements()
    expect(sim.coastOnRails(86_400)).toBe(true)
    const rNow = len3(sim.state.r)
    expect(Number.isFinite(rNow)).toBe(true)
    expect(rNow).toBeGreaterThan(el0.rp - 1)
    expect(rNow).toBeLessThan(el0.ra + 1)
  }, 60_000)

  it('the default delivery, Stage 1 for its shortest burn: escaped, at metres per second', () => {
    const s = session('11.1')
    expect(s.strange?.mode).toBe('burst')
    const { r } = fly(s)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('escaped')
    expect(r.strange!.speed).toBeGreaterThan(10 * r.strange!.vEsc)
    // Without strap-ons too: one second of Stage 1 alone is still forty times escape.
    const bare = session('11.1', pick('11.1', 'boosters', 'none'))
    const f = fly(bare).r
    expect(f.reason).toBe('escaped')
    expect(f.strange!.speed).toBeGreaterThan(5)
  })

  it('the builder reads the world in cm/s: the Need, the RCS option', () => {
    const l = getLevel('11.1')
    const need = levelNeed(l)
    expect(need.total).toBeGreaterThan(0.05)
    expect(need.total).toBeLessThan(0.3)
    const dv = buildChecks(l, pick('11.1', 'delivery', 'rcs')).find((x) => x.id === 'dv')!
    expect(dv.text).toMatch(/needs \d+\.\d cm\/s/)
    expect(stepOptions('delivery', l, DEFAULT_VEHICLE).map((o) => o.id)).toEqual(['direct', 'rcs'])
  })
})

describe('Act XI · 11.2 Spinner', () => {
  const b = BODIES.spinner
  const l = () => getLevel('11.2')

  it('an iron world turning in 1.71 h: ω²R is half of g, the pad moves east at 4.59 km/s', () => {
    const g = b.mu / b.radius ** 2
    expect(g).toBeCloseTo(9.37, 2)
    expect((b.rotationRate ** 2 * b.radius) / g).toBeCloseTo(0.5, 10)
    expect((2 * Math.PI) / b.rotationRate / 3600).toBeCloseTo(1.71, 2)
    expect(b.rotationRate * b.radius).toBeCloseTo(4592, -1)
    // East the spin gives most of it; west it has to be cancelled first.
    const east = levelNeed(l(), undefined, { strangeHeading: 'east' }).total
    const west = levelNeed(l(), undefined, { strangeHeading: 'west' }).total
    expect(east).toBeCloseTo(2286, -1)
    expect(west - east).toBeCloseTo(2 * b.rotationRate * b.radius, 6)
  })

  it('east with the telescope: Stage 1 alone reaches orbit, ★★★', () => {
    const c = pick('11.2', 'payload', 'telescope')
    const s = session('11.2', c, { strangeHeading: 'east' })
    expect(s.strange?.mode).toBe('ascent')
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(3)
    const f = r.strange!
    expect(f.peAlt).toBeGreaterThanOrEqual(100_000)
    expect(f.e).toBeLessThan(1)
    expect(f.payloadKg).toBe(6200)
    // Stage 2 never lit.
    expect(f.s2Left).toBe(s.sim.stageSpec('s2')!.fuelMass)
    expect(strangeHud(s.strange!).rows.find((x) => x.label === 'Heading')!.value).toMatch(/east/)
  })

  it('the default Relay-1 east reaches orbit but misses ★★★ on payload mass', () => {
    const { r } = fly(session('11.2', DEFAULT_VEHICLE, { strangeHeading: 'east' }))
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(2)
  })

  it('west, against the spin: out of Δv on every build (reason fuel)', () => {
    for (const pay of ['relay1', 'telescope']) {
      for (const bo of ['none', 'standard-4']) {
        const c = pick('11.2', 'boosters', bo, pick('11.2', 'payload', pay))
        const s = session('11.2', c, { strangeHeading: 'west' })
        expect(s.sim.remainingDeltaV().total).toBeLessThan(levelNeed(l(), undefined, { strangeHeading: 'west' }).total)
        if (pay === 'relay1' && bo === 'standard-4') {
          const { r } = fly(s)
          expect(r.outcome).toBe('fail')
          expect(r.reason).toBe('fuel')
          expect(r.strange!.west).toBe(true)
        }
      }
    }
  })
})

describe('Act XI · 11.3 Lead Moon', () => {
  const b = BODIES.leadmoon

  it('osmium-dense: 1.3 g on a world 4,036 km across, orbit at 5 km/s', () => {
    expect(b.mu / b.radius ** 2).toBeCloseTo(1.3 * 9.80665, 6)
    expect(b.radius / 1000).toBeCloseTo(2017.8, 0)
    expect(b.mu / ((4 / 3) * Math.PI * b.radius ** 3 * G_NEWTON)).toBeCloseTo(22_600, 3)
    expect(Math.sqrt(b.mu / b.radius)).toBeCloseTo(5072, -1)
  })

  it('airless: on the pad (−0 m) warp is not held to the in-the-air cap', () => {
    const s = session('11.3')
    expect(b.atmosphere).toBeNull()
    // Two seconds standing on the pad: the altitude settles a hair below 0 (rounding).
    for (let i = 0; i < 120; i++) s.tick(FRAME)
    expect(Math.abs(s.sim.altitude)).toBeLessThan(1e-3)
    expect(s.sim.maxWarp()).toBe(20)
  })

  it('Stage 1 alone (no strap-ons) or a nuclear Stage 1: thrust-to-weight under 1, no liftoff', () => {
    for (const c of [pick('11.3', 'boosters', 'none'), pick('11.3', 's1', 'nuclear')]) {
      const s = session('11.3', c)
      const { r } = fly(s)
      expect(r.outcome).toBe('fail')
      expect(r.reason).toBe('no-liftoff')
      expect(r.strange!.twr).toBeLessThan(1)
      expect(buildChecks(getLevel('11.3'), c).find((x) => x.id === 'liftoffTwr')!.ok).toBe(false)
    }
  })

  it('two standard solids (the default) reach orbit at T/W 1.16 but burn too much fighting gravity: ★★', () => {
    const s = session('11.3')
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(2)
    expect(r.strange!.twr).toBeCloseTo(1.156, 2)
    expect(r.strange!.s2Left).toBeLessThan(21_000)
  })

  it('four large solids: T/W 1.39, less lost to gravity, 21 t of Stage 2 left: ★★★', () => {
    const s = session('11.3', pick('11.3', 'boosters', 'large-4'))
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(3)
    expect(r.strange!.twr).toBeGreaterThan(1.35)
    expect(r.strange!.s2Left).toBeGreaterThanOrEqual(21_000)
    expect(r.strange!.peAlt).toBeGreaterThanOrEqual(50_000)
  })
})

describe('Act XI · 11.4 Soup', () => {
  const b = BODIES.soup

  it('3 bar of nitrogen at 90 K under 1.4 m/s²: 11.2 kg/m³ at the surface, a 19 km scale height', () => {
    expect(b.mu / b.radius ** 2).toBeCloseTo(1.4, 10)
    const air = b.atmosphere!
    expect(air.density(0)).toBeCloseTo(3e5 / (296.8 * 90), 6)
    expect(air.density(0) / 1.225).toBeGreaterThan(9)
    expect(air.pressureRatio(0)).toBeCloseTo(3e5 / 101_325, 6)
    // e-folding over one scale height.
    expect(air.density(19_084) / air.density(0)).toBeCloseTo(Math.exp(-1), 2)
    // 80 km up it is still denser than Earth's air at 15 km (0.19 kg/m³).
    expect(air.density(80_000)).toBeGreaterThan(0.15)
  })

  it('the default, liquid strap-ons and a 12° kick: a flat turn, drag loss over 1.3 km/s, fails on losses', () => {
    const s = session('11.4')
    expect(s.strange!.plan.kickDeg).toBe(12)
    const { r } = fly(s)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('losses')
    expect(r.strange!.losses.drag).toBeGreaterThanOrEqual(1300)
  })

  it('no strap-ons and a 2° kick: out of the soup first, total losses under 1.5 km/s: ★★★', () => {
    const s = session('11.4', pick('11.4', 'boosters', 'none'), { strangeKickDeg: 2 })
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(3)
    const x = r.strange!
    expect(x.peAlt).toBeGreaterThanOrEqual(300_000)
    expect(x.losses.gravity + x.losses.drag + x.losses.steering).toBeLessThan(1500)
  })

  it('the same steep turn on liquid strap-ons reaches orbit with more drag: ★★', () => {
    const { r } = fly(session('11.4', DEFAULT_VEHICLE, { strangeKickDeg: 2 }))
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(2)
  })

  it('a vacuum-nozzle Stage 1 gives no thrust at 3 bar: no liftoff', () => {
    const c = pick('11.4', 's1', 'keroloxVac', pick('11.4', 'boosters', 'none'))
    const { r } = fly(session('11.4', c, { strangeKickDeg: 2 }))
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('no-liftoff')
    expect(r.strange!.twr).toBe(0)
  })
})

describe('Act XI · 11.5 Tidal Lock', () => {
  const b = BODIES.tether
  const l = () => getLevel('11.5')

  it('a moon 4.26 Jupiter radii out: Hill radius 4,912 km, four of its radii; the stable edge 0.49 r_H', () => {
    const rH = TETHER_A * Math.cbrt(b.mu / (3 * BODIES.jupiter.mu))
    expect(rH / 1000).toBeCloseTo(4912, -1)
    expect(rH / b.radius).toBeGreaterThan(4)
    expect(rH / b.radius).toBeLessThan(4.2)
    expect(b.soi).toBeCloseTo(rH, 6)
    expect((PROGRADE_STABLE_FRACTION * rH - b.radius) / 1000).toBeCloseTo(1204, -1)
    // Tidally locked: one turn per orbit about Jupiter.
    expect(b.rotationRate).toBeCloseTo(Math.sqrt(BODIES.jupiter.mu / TETHER_A ** 3), 12)
    // Every orbit it holds stands a radius or so up: drawn at true heights (Europa, 6.2 Hill radii, keeps Altitude ×5).
    expect(heightsDrawnTrue('tether')).toBe(true)
    expect(heightsDrawnTrue('europa')).toBe(false)
    expect(heightsDrawnTrue('moon')).toBe(false)
  })

  it('starts mid-mission in its 100 km parking orbit: only the delivery stage flies', () => {
    expect(startsInOrbit(l())).toBe(true)
    expect(builderSteps(l())).not.toContain('s1')
    const s = session('11.5', pick('11.5', 'delivery', 'tug'))
    expect(s.strange?.mode).toBe('transfer')
    expect((len3(s.sim.state.r) - b.radius) / 1000).toBeCloseTo(100, 6)
    expect(s.sim.state.stages.s1.attached).toBe(false)
  })

  it('the default, a solid kick motor at 2,500 km: all its Δv in one burn, out of the Hill sphere: escaped', () => {
    const s = session('11.5')
    expect(s.config.kick).toBeDefined()
    const { r } = fly(s, 10 * 86_400)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('escaped')
    expect(r.strange!.maxR).toBeGreaterThan(r.strange!.hill)
    expect(strangeFailText(r)?.text).toContain('solid kick motor')
  })

  it('the tug to 800 km: two burns, three days held well inside the stable edge: ★★★', () => {
    const s = session('11.5', pick('11.5', 'delivery', 'tug'), { strangeAltKm: 800 })
    const { r } = fly(s, 10 * 86_400)
    expect(r.outcome).toBe('success')
    expect(r.stars?.stars).toBe(3)
    const x = r.strange!
    expect(x.heldDays).toBeGreaterThanOrEqual(3)
    expect(x.peAlt).toBeGreaterThanOrEqual(200_000)
    expect(x.maxR).toBeLessThan(PROGRADE_STABLE_FRACTION * x.hill)
  })

  it('the tug to 2,000 km, past 0.49 r_H: Jupiter pulls it out within the hold: escaped', () => {
    const s = session('11.5', pick('11.5', 'delivery', 'tug'), { strangeAltKm: 2000 })
    const { r } = fly(s, 10 * 86_400)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('escaped')
    expect(r.strange!.heldDays).toBeLessThan(3)
    expect(strangeFailText(r)?.text).toContain('The orbit planned 2,000 km up reaches past that edge.')
    // The hold clock stops at the verdict while the flight runs on.
    for (let i = 0; i < 600; i++) s.tick(FRAME)
    expect(s.strange!.heldDays()).toBe(r.strange!.heldDays)
  })
})
