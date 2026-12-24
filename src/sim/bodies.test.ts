import { describe, expect, it } from 'vitest'
import { density, speedOfSound } from './atmosphere'
import {
  BODIES,
  bodyState,
  eclipticToGame,
  epochDate,
  epochSeconds,
  gameToEcliptic,
  heliocentricState,
  laplaceSoi,
  orbitalPeriod,
  surfaceGravity,
  type BodyId,
} from './bodies'
import { captureDv, departureDv, excessSpeed, impactParameter, periapsisFromImpact, propagateConic, timeToPeriapsis, timeToRadius, turnAngle } from './conics'
import { MU, OMEGA_EARTH, R_EARTH } from './constants'
import { lambertUV } from './lambert'
import { circularSpeed, elementsFromState, propagateKepler } from './orbit'
import { constantAcceleration } from './perturbations'
import { Simulation } from './simulation'
import { len3, type Vec3 } from './vec3'
import { buildVehicle, DEFAULT_VEHICLE } from './vehicle'

const AU = 1.495978707e11
const DAY = 86_400

describe('body catalog', () => {
  it('the Earth is the sim\'s own Earth', () => {
    const e = BODIES.earth
    expect(e.mu).toBe(MU)
    expect(e.radius).toBe(R_EARTH)
    expect(e.rotationRate).toBe(OMEGA_EARTH)
    for (const h of [0, 10_000, 50_000, 100_000, 139_000, 150_000]) {
      expect(e.atmosphere!.density(h)).toBe(density(h))
      expect(e.atmosphere!.speedOfSound(h)).toBe(speedOfSound(h))
    }
  })

  it('surface gravity: Moon 1.62, Mars 3.71, Titan 1.35, Jupiter 24.8 m/s²', () => {
    expect(surfaceGravity(BODIES.moon)).toBeCloseTo(1.62, 2)
    expect(surfaceGravity(BODIES.mars)).toBeCloseTo(3.71, 2)
    expect(surfaceGravity(BODIES.titan)).toBeCloseTo(1.35, 2)
    expect(surfaceGravity(BODIES.jupiter)).toBeCloseTo(24.8, 1)
  })

  it('spheres of influence follow Laplace: Moon 66,100 km, Earth 924,000 km, Mars 577,000 km, Jupiter 48.2 Gm', () => {
    const soi = (id: BodyId) => {
      const b = BODIES[id]
      return laplaceSoi(b.orbit!.a, b.mu, BODIES[b.parent!].mu)
    }
    for (const id of ['moon', 'earth', 'mars', 'jupiter', 'venus'] as const) {
      expect(Math.abs(BODIES[id].soi / soi(id) - 1)).toBeLessThan(0.01)
    }
    expect(BODIES.moon.soi / 1000).toBeCloseTo(66_100, -2)
  })

  it('air: Mars 0.020 kg/m³ with H 11.1 km, Titan 5.4 kg/m³; the Moon and Jupiter have none', () => {
    const mars = BODIES.mars.atmosphere!
    expect(mars.density(0)).toBeCloseTo(0.02, 6)
    expect(mars.density(11_100) / mars.density(0)).toBeCloseTo(Math.exp(-1), 9)
    expect(BODIES.titan.atmosphere!.density(0)).toBeCloseTo(5.4, 6)
    expect(BODIES.moon.atmosphere).toBeNull()
    expect(BODIES.jupiter.atmosphere).toBeNull()
  })
})

describe('ephemerides', () => {
  it('ecliptic and game frames turn into each other', () => {
    const v: Vec3 = [0.3, -0.7, 0.2]
    const back = gameToEcliptic(eclipticToGame(v, [0, 0, 0]), [0, 0, 0])
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(v[i]!, 14)
    expect(epochDate(epochSeconds('2033-04-20T00:00:00Z'))).toBe('2033-04-20')
  })

  it('the Earth goes round the Sun at 1 AU, 29.8 km/s, once a year', () => {
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    for (const t of [0, 1e8, 1e9]) {
      heliocentricState('earth', t, r, v)
      expect(Math.abs(len3(r) / AU - 1)).toBeLessThan(0.02)
      expect(len3(v) / 1000).toBeCloseTo(29.8, 0)
    }
    expect(orbitalPeriod('earth') / DAY).toBeCloseTo(365.26, 1)
  })

  it('the Earth is at perihelion in early January, the planets on their known distances', () => {
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    heliocentricState('earth', epochSeconds('2025-01-04T00:00:00Z'), r, v)
    expect(len3(r) / AU).toBeCloseTo(0.9833, 3)
    heliocentricState('earth', epochSeconds('2025-07-03T00:00:00Z'), r, v)
    expect(len3(r) / AU).toBeCloseTo(1.0167, 3)
    heliocentricState('jupiter', 0, r, v)
    expect(len3(r) / AU).toBeGreaterThan(4.95)
    expect(len3(r) / AU).toBeLessThan(5.46)
  })

  it('the Moon stays 356,000–407,000 km out and circles in 27.3 days', () => {
    const t0 = epochSeconds('2030-01-01T00:00:00Z')
    let lo = Infinity, hi = 0
    for (let d = 0; d < 60; d += 0.25) {
      const r = len3(bodyState('moon', 'earth', t0 + d * DAY).r)
      lo = Math.min(lo, r)
      hi = Math.max(hi, r)
    }
    expect(lo / 1000).toBeGreaterThan(355_000)
    expect(hi / 1000).toBeLessThan(408_000)
    // One sidereal month brings it back to (nearly) the same direction.
    const a = bodyState('moon', 'earth', t0).r
    const b = bodyState('moon', 'earth', t0 + 27.3217 * DAY).r
    const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len3(a) * len3(b))
    expect(Math.acos(cos) * (180 / Math.PI)).toBeLessThan(1)
  })

  it('relative states chain through the Sun and invert', () => {
    const t = epochSeconds('2033-04-20T00:00:00Z')
    const em = bodyState('mars', 'earth', t)
    const me = bodyState('earth', 'mars', t)
    for (let i = 0; i < 3; i++) expect(em.r[i]! + me.r[i]!).toBeCloseTo(0, -1)
    const ml = bodyState('moon', 'sun', t)
    const e = bodyState('earth', 'sun', t)
    expect(len3([ml.r[0] - e.r[0], ml.r[1] - e.r[1], ml.r[2] - e.r[2]]) / 1000).toBeGreaterThan(355_000)
  })
})

describe('conics (universal variables)', () => {
  const mu = MU
  it('match Kepler propagation on an ellipse, both ways in time', () => {
    const r: Vec3 = [7.0e6, 0, 0], v: Vec3 = [0, 8_200, 1_500]
    const a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0], c: Vec3 = [0, 0, 0], d: Vec3 = [0, 0, 0]
    for (const dt of [100, 3_000, 50_000, -7_000]) {
      expect(propagateConic(r, v, dt, mu, a, b)).toBe(true)
      expect(propagateKepler(r, v, dt, mu, c, d)).toBe(true)
      expect(len3([a[0] - c[0], a[1] - c[1], a[2] - c[2]])).toBeLessThan(1e-3)
      expect(len3([b[0] - d[0], b[1] - d[1], b[2] - d[2]])).toBeLessThan(1e-6)
    }
  })

  it('carry a hyperbola out and back, keeping its energy', () => {
    const r: Vec3 = [6.6e6, 0, 0], v: Vec3 = [0, 12_000, 0]
    const a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0], c: Vec3 = [0, 0, 0], d: Vec3 = [0, 0, 0]
    expect(propagateConic(r, v, 2 * DAY, mu, a, b)).toBe(true)
    expect(excessSpeed(a, b, mu)).toBeCloseTo(excessSpeed(r, v, mu), 6)
    expect(propagateConic(a, b, -2 * DAY, mu, c, d)).toBe(true)
    expect(len3([c[0] - r[0], c[1] - r[1], c[2] - r[2]])).toBeLessThan(1)
    // Time to the radius it reached, from the start, is the time flown.
    expect(timeToRadius(r, v, mu, len3(a), false) / DAY).toBeCloseTo(2, 6)
    // Coming back in: time to periapsis is the same two days.
    expect(timeToPeriapsis(a, [-b[0], -b[1], -b[2]], mu) / DAY).toBeCloseTo(2, 6)
    expect(elementsFromState(a, [-b[0], -b[1], -b[2]], mu).timeToPe / DAY).toBeCloseTo(2, 6)
  })

  it('flyby and capture numbers: δ, b, Oberth', () => {
    const muJ = BODIES.jupiter.mu
    const RJ = BODIES.jupiter.radius
    const vinf = 5_640
    // The impact parameter and periapsis invert each other.
    expect(periapsisFromImpact(impactParameter(5 * RJ, vinf, muJ), vinf, muJ) / RJ).toBeCloseTo(5, 9)
    // Capture into an orbit with apoapsis at 200 R_J: ≈ 0.9 km/s at 5 R_J, several km/s at 100 R_J.
    expect(captureDv(5 * RJ, vinf, 200 * RJ, muJ) / 1000).toBeCloseTo(0.9, 1)
    expect(captureDv(100 * RJ, vinf, 200 * RJ, muJ)).toBeGreaterThan(2_000)
    // A slow pass close in turns the most.
    expect(turnAngle(BODIES.venus.radius + 300e3, 2_700, BODIES.venus.mu) / (Math.PI / 180)).toBeGreaterThan(115)
    expect(departureDv(R_EARTH + 200e3, Math.sqrt(8.7e6), MU) / 1000).toBeCloseTo(3.6, 1)
  })
})

describe('lambertUV', () => {
  it('its transfer arrives where it was asked, when it was asked (ellipse and hyperbola)', () => {
    const muS = BODIES.sun.mu
    const r1: Vec3 = [AU, 0, 0]
    const r2: Vec3 = [-1.2 * AU, 0.9 * AU, 0.05 * AU]
    for (const tof of [120 * DAY, 220 * DAY, 30 * DAY]) {
      const sol = lambertUV(r1, r2, tof, muS)
      expect(sol).not.toBeNull()
      const a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0]
      expect(propagateConic(r1, sol!.v1, tof, muS, a, b)).toBe(true)
      expect(len3([a[0] - r2[0], a[1] - r2[1], a[2] - r2[2]]) / len3(r2)).toBeLessThan(1e-7)
      expect(len3([b[0] - sol!.v2[0], b[1] - sol!.v2[1], b[2] - sol!.v2[2]])).toBeLessThan(1e-2)
    }
  })

  it('a half-orbit Hohmann from 1 AU to 1.524 AU leaves at about 32.7 km/s', () => {
    const muS = BODIES.sun.mu
    const r2 = 1.524 * AU
    const at = (AU + r2) / 2
    const tof = Math.PI * Math.sqrt(at ** 3 / muS)
    const ang = 179 * (Math.PI / 180)
    const sol = lambertUV([AU, 0, 0], [r2 * Math.cos(ang), r2 * Math.sin(ang), 0], tof * (179 / 180), muS)
    expect(sol).not.toBeNull()
    expect(len3(sol!.v1) / 1000).toBeCloseTo(32.7, 0)
  })
})

describe('perturbation hook', () => {
  const spec = buildVehicle(DEFAULT_VEHICLE)
  it('adds its acceleration in the equations of motion and keeps the sim off rails', () => {
    const sim = new Simulation(spec, { env: { mu: 0, rotationRate: 0, atmosphere: false } })
    sim.setOrbitState([1e8, 0, 0], [0, 0, 0])
    sim.perturbations.push(constantAcceleration('push', [0.01, 0, 0]))
    for (let i = 0; i < 500; i++) sim.step(0.02)
    expect(sim.state.v[0]).toBeCloseTo(0.01 * 10, 9)
    expect(sim.state.r[0] - 1e8).toBeCloseTo(0.5 * 0.01 * 100, 6)
  })

  it('rails run only while every active one is railsSafe', () => {
    const sim = new Simulation(spec)
    const r = R_EARTH + 400e3
    sim.startInOrbit([r, 0, 0], [0, circularSpeed(r), 0])
    expect(sim.canCoastOnRails()).toBe(true)
    sim.perturbations.push(constantAcceleration('tiny', [1e-9, 0, 0], true))
    expect(sim.canCoastOnRails()).toBe(true)
    sim.perturbations.push(constantAcceleration('big', [1e-3, 0, 0]))
    expect(sim.canCoastOnRails()).toBe(false)
    expect(sim.maxWarp()).toBeLessThanOrEqual(20)
  })
})

describe('central body', () => {
  it('a sim about the Moon flies the Moon\'s gravity, radius and vacuum', () => {
    const spec = buildVehicle(DEFAULT_VEHICLE)
    const sim = new Simulation(spec, { body: 'moon' })
    const r = BODIES.moon.radius + 100e3
    sim.startInOrbit([r, 0, 0], [0, circularSpeed(r, BODIES.moon.mu), 0])
    expect(sim.env.mu).toBe(BODIES.moon.mu)
    expect(sim.env.atmosphere).toBe(false)
    expect(sim.altitude).toBeCloseTo(100e3, 3)
    const el = sim.elements()
    expect(el.peAlt / 1000).toBeCloseTo(100, 3)
    expect(sim.maxWarp()).toBe(10_000)
    expect(sim.coastOnRails(3_600)).toBe(true)
    expect(sim.altitude / 1000).toBeCloseTo(100, 3)
  })
})
