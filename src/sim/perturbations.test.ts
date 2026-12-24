import { describe, expect, it } from 'vitest'
import { DEG, MU, OMEGA_EARTH, R_EARTH } from './constants'
import { Dopri5 } from './dopri'
import { elementsFromState, stateFromElements } from './orbit'
import {
  advanceMeanElementsJ2, ballisticCoefficient, CRITICAL_INCLINATION, decayRates, DRAG_SAIL, dragAcceleration, dragPerturbation,
  exponentialDensity, exosphericTemperature, ipsDensity, j2Acceleration, j2Perturbation, j2Potential,
  j2SecularRates, J2_EARTH, maxAltitudeForLifetime, molniyaDesign, orbitLifetime, SIDEREAL_DAY, solarCycle,
  SOLAR_MAX, SOLAR_MEAN, SOLAR_MIN, sunSyncInclination, SUN_SYNC_RATE, thermosphereDensity, T_REF_TABLE,
  type AccelFn, type SolarActivity,
} from './perturbations'
import type { Vec3 } from './vec3'

const DAY = 86_400
const degPerDay = (radPerS: number) => (radPerS / DEG) * DAY

/** Cartesian two-body + hooks, for checking the analytic rates against direct integration. */
function cartesian(perturb: AccelFn, mu = MU) {
  const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0], a: Vec3 = [0, 0, 0]
  return (t: number, y: Float64Array, dy: Float64Array) => {
    r[0] = y[0]!; r[1] = y[1]!; r[2] = y[2]!
    v[0] = y[3]!; v[1] = y[4]!; v[2] = y[5]!
    const rr = Math.hypot(r[0], r[1], r[2])
    const k = -mu / (rr * rr * rr)
    a[0] = k * r[0]; a[1] = k * r[1]; a[2] = k * r[2]
    perturb(r, v, t, a)
    dy[0] = v[0]; dy[1] = v[1]; dy[2] = v[2]
    dy[3] = a[0]; dy[4] = a[1]; dy[5] = a[2]
  }
}

function stateArray(a: number, e: number, inc: number, raan: number, argp: number, nu: number) {
  const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
  stateFromElements(a, e, inc, raan, argp, nu, MU, r, v)
  return new Float64Array([...r, ...v])
}

describe('J₂ acceleration', () => {
  it('is minus the gradient of the J₂ potential (central differences)', () => {
    const r: Vec3 = [5.1e6, -3.3e6, 2.7e6]
    const a = j2Acceleration(r, MU, R_EARTH, J2_EARTH, [0, 0, 0])
    const h = 1
    for (let i = 0; i < 3; i++) {
      const rp: Vec3 = [...r], rm: Vec3 = [...r]
      rp[i]! += h
      rm[i]! -= h
      const g = -(j2Potential(rp, MU, R_EARTH, J2_EARTH) - j2Potential(rm, MU, R_EARTH, J2_EARTH)) / (2 * h)
      expect(a[i]!).toBeCloseTo(g, 9)
    }
  })

  it('is about 1e-3 of central gravity at the equator: (3/2) J₂ (R/r)² · μ/r²', () => {
    const r: Vec3 = [R_EARTH, 0, 0]
    const a = j2Acceleration(r, MU, R_EARTH, J2_EARTH, [0, 0, 0])
    expect(a[0] / (-1.5 * J2_EARTH * MU / R_EARTH ** 2)).toBeCloseTo(1, 12)
  })

  it('the hook adds into out', () => {
    const out: Vec3 = [1, 2, 3]
    const r: Vec3 = [7e6, 0, 1e6]
    const a = j2Acceleration(r, MU, R_EARTH, J2_EARTH, [0, 0, 0])
    j2Perturbation()(r, [0, 0, 0], 0, out)
    expect(out[0]).toBeCloseTo(1 + a[0], 12)
    expect(out[2]).toBeCloseTo(3 + a[2], 12)
  })
})

describe('J₂ secular rates and design inclinations', () => {
  it('sun-synchronous inclination: 97.79° at 600 km, 97.40° at 500 km', () => {
    // Note: the campaign plan's "≈ 97.4° at 600 km" is the 500 km value.
    expect(sunSyncInclination(R_EARTH + 600e3) / DEG).toBeCloseTo(97.79, 2)
    expect(sunSyncInclination(R_EARTH + 500e3) / DEG).toBeCloseTo(97.40, 2)
  })

  it('matches flown sun-synchronous missions within 0.05°', () => {
    // Landsat 8: 705 km, i = 98.2° (USGS). Sentinel-1: 693 km, i = 98.18° (ESA).
    expect(Math.abs(sunSyncInclination(R_EARTH + 705e3) / DEG - 98.2)).toBeLessThan(0.05)
    expect(Math.abs(sunSyncInclination(R_EARTH + 693e3) / DEG - 98.18)).toBeLessThan(0.05)
  })

  it('the sun-sync node rate is 0.9856°/day', () => {
    expect(degPerDay(SUN_SYNC_RATE)).toBeCloseTo(0.98565, 5)
    const a = R_EARTH + 600e3
    expect(degPerDay(j2SecularRates(a, 0, sunSyncInclination(a)).raanDot)).toBeCloseTo(0.98565, 5)
  })

  it('critical inclination 63.435° stops the apsides; ω̇ changes sign there', () => {
    expect(CRITICAL_INCLINATION / DEG).toBeCloseTo(63.4349, 4)
    const m = molniyaDesign(600e3)
    expect(Math.abs(m.rates.argpDot)).toBeLessThan(1e-15)
    expect(j2SecularRates(m.a, m.e, 60 * DEG).argpDot).toBeGreaterThan(0)
    expect(j2SecularRates(m.a, m.e, 65 * DEG).argpDot).toBeLessThan(0)
  })

  it('Molniya: 12 sidereal hours, a = 26,562 km, e = 0.737, apogee 39,767 km for a 600 km perigee', () => {
    // Published Molniya orbits: period ≈ 718 min, apogee ≈ 39,700–40,000 km, perigee ≈ 500–1,000 km.
    const m = molniyaDesign(600e3)
    expect(m.period).toBeCloseTo(SIDEREAL_DAY / 2, 6)
    expect(m.period / 60).toBeCloseTo(718.0, 0)
    expect(m.a / 1e3).toBeCloseTo(26_561.8, 0)
    expect(m.e).toBeCloseTo(0.7373, 4)
    expect(m.apogeeAlt / 1e3).toBeCloseTo(39_767, 0)
    expect(degPerDay(m.rates.raanDot)).toBeCloseTo(-0.1451, 4)
    // Off the critical inclination by 1.6° (65°): apogee drifts 0.0174°/day, 6.4°/year.
    expect(degPerDay(j2SecularRates(m.a, m.e, 65 * DEG).argpDot)).toBeCloseTo(-0.0174, 4)
    expect(degPerDay(j2SecularRates(m.a, m.e, 60 * DEG).argpDot)).toBeCloseTo(0.0406, 4)
  })

  it('8.1 tolerance: 0.05° of inclination error drifts the node 0.0063°/day (2.3°/year of local time)', () => {
    const a = R_EARTH + 600e3, i = sunSyncInclination(a)
    const d = j2SecularRates(a, 0, i + 0.05 * DEG).raanDot - j2SecularRates(a, 0, i).raanDot
    expect(degPerDay(d)).toBeCloseTo(0.00629, 5)
    expect(degPerDay(d) * 365.25).toBeCloseTo(2.30, 2)
    // A 28.5° orbit at the same height regresses −6.39°/day instead.
    expect(degPerDay(j2SecularRates(a, 0, 28.5 * DEG).raanDot)).toBeCloseTo(-6.393, 3)
  })

  it('8.2 tolerance: 0.048° off 63.43° moves a Molniya apogee 0.2°/year (1° in 5 years); 1.6° off: 6.5°/year', () => {
    const m = molniyaDesign(600e3)
    const perYear = (di: number) => degPerDay(j2SecularRates(m.a, m.e, CRITICAL_INCLINATION + di * DEG).argpDot) * 365.25
    expect(perYear(0.048)).toBeCloseTo(-0.198, 3)
    expect(perYear(1.6)).toBeCloseTo(-6.48, 2)
  })

  it('rails: a year of mean-element advance turns a sun-sync node through 360°', () => {
    const a = R_EARTH + 600e3
    const el = { a, e: 0, inc: sunSyncInclination(a), raan: 1, argp: 0, M: 0 }
    const out = advanceMeanElementsJ2(el, 365.2421897 * DAY)
    expect(out.raan).toBeCloseTo(1, 9)
    expect(advanceMeanElementsJ2(el, DAY).raan - 1).toBeCloseTo(0.98565 * DEG, 7)
  })

  it('direct integration with the J₂ hook reproduces Ω̇ of a 600 km sun-sync orbit within 0.5%', () => {
    const a = R_EARTH + 600e3
    const inc = sunSyncInclination(a)
    const y = stateArray(a, 0.001, inc, 0, 0, 0)
    const f = cartesian(j2Perturbation())
    const ode = new Dopri5(6, { rtol: 1e-11, atol: 1e-6 })
    // Ω at successive ascending nodes (z rising through 0) removes the short-period terms.
    const nodes: [number, number][] = []
    let t = 0
    const hHat = (s: Float64Array) => elementsFromState([s[0]!, s[1]!, s[2]!], [s[3]!, s[4]!, s[5]!]).raan
    // Step off the starting node first.
    t = ode.integrate(f, 0, y, 600)
    for (let k = 0; k < 15; k++) {
      const te = ode.integrateToEvent(f, t, y, t + 2 * 6000, (_t, s) => s[2]!, 1)
      expect(te).not.toBeNull()
      t = te!
      nodes.push([t, hHat(y)])
      t = ode.integrate(f, t, y, t + 600)
    }
    const [t0, o0] = nodes[0]!, [t1, o1] = nodes[nodes.length - 1]!
    const measured = (o1 - o0) / (t1 - t0)
    expect(Math.abs(measured / SUN_SYNC_RATE - 1)).toBeLessThan(0.005)
  })

  it('direct integration reproduces ω̇ on a Molniya-shaped orbit at 50° within 3%, and ω stays put at 63.4°', () => {
    const m = molniyaDesign(600e3)
    for (const incDeg of [50, CRITICAL_INCLINATION / DEG]) {
      const inc = incDeg * DEG
      const y = stateArray(m.a, m.e, inc, 0, m.argp, Math.PI) // start at apogee
      const f = cartesian(j2Perturbation())
      const ode = new Dopri5(6, { rtol: 1e-11, atol: 1e-6 })
      const peris: [number, number][] = []
      let t = 0
      for (let k = 0; k < 20; k++) {
        // Perigee: r·v rising through 0.
        const te = ode.integrateToEvent(f, t, y, t + 2 * m.period, (_t, s) => s[0]! * s[3]! + s[1]! * s[4]! + s[2]! * s[5]!, 1)
        t = te!
        peris.push([t, elementsFromState([y[0]!, y[1]!, y[2]!], [y[3]!, y[4]!, y[5]!]).argp])
        t = ode.integrate(f, t, y, t + 600)
      }
      const [t0, w0] = peris[0]!, [t1, w1] = peris[peris.length - 1]!
      const measured = (w1 - w0) / (t1 - t0)
      const predicted = j2SecularRates(m.a, m.e, inc).argpDot
      if (incDeg === 50) expect(Math.abs(measured / predicted - 1)).toBeLessThan(0.03)
      else expect(Math.abs(degPerDay(measured))).toBeLessThan(0.002) // vs 0.17°/day at 50°
    }
  })
})

describe('thermosphere', () => {
  it('reproduces the exponential table at its base altitudes (Vallado Table 8-4)', () => {
    expect(exponentialDensity(0)).toBeCloseTo(1.225, 6)
    expect(exponentialDensity(400e3)).toBeCloseTo(3.725e-12, 15)
    expect(exponentialDensity(600e3)).toBeCloseTo(1.454e-13, 16)
    // Continuity across a table boundary (within 2%: the published table is not exactly continuous).
    expect(exponentialDensity(399_999) / exponentialDensity(400_000)).toBeCloseTo(1, 1)
  })

  it('IPS exospheric temperature: 900 K at F10.7 = 70, Ap = 0; 2.5 K per sfu', () => {
    expect(exosphericTemperature({ f107: 70, ap: 0 })).toBe(900)
    expect(exosphericTemperature({ f107: 170, ap: 10 })).toBe(1_165)
  })

  it('T_ref is the least-squares fit to the IPS model over 200–500 km', () => {
    let best = 0, bestErr = Infinity
    for (let T = 950; T <= 1_200; T += 5) {
      let s = 0
      for (let h = 200; h <= 500; h += 10) {
        const base = exponentialDensity(h * 1e3), anc = exponentialDensity(175e3)
        for (const f107 of [70, 100, 135, 170, 200, 250]) {
          const sa = { f107, ap: 9 }
          s += (Math.log(anc * Math.pow(base / anc, T / exosphericTemperature(sa))) - Math.log(ipsDensity(h * 1e3, sa))) ** 2
        }
      }
      if (s < bestErr) { bestErr = s; best = T }
    }
    expect(best).toBe(T_REF_TABLE)
  })

  it('agrees with the independent IPS model within a factor 2 over 200–500 km, solar min to max', () => {
    for (let h = 200e3; h <= 500e3; h += 25e3) {
      for (const s of [SOLAR_MIN, SOLAR_MEAN, SOLAR_MAX]) {
        const ratio = thermosphereDensity(h, s) / ipsDensity(h, s)
        expect(ratio).toBeGreaterThan(0.5)
        expect(ratio).toBeLessThan(2)
      }
    }
  })

  it('solar max raises density: ×5.5 at 400 km, ×16 at 600 km, ×37 at 800 km over solar min', () => {
    const r = (h: number) => thermosphereDensity(h, SOLAR_MAX) / thermosphereDensity(h, SOLAR_MIN)
    // Published MSIS-class ranges: 400 km ≈ 1e-12 (min) to 7e-12 (max), 800 km ≈ 1e-15 to 5e-14 kg/m³.
    expect(thermosphereDensity(400e3, SOLAR_MIN)).toBeCloseTo(1.33e-12, 14)
    expect(thermosphereDensity(800e3, SOLAR_MAX)).toBeCloseTo(4.89e-14, 16)
    expect(r(400e3)).toBeCloseTo(5.52, 2)
    expect(r(600e3)).toBeCloseTo(15.98, 2)
    expect(r(800e3)).toBeCloseTo(36.51, 2)
    // Below the 175 km anchor the Sun does not change the model.
    expect(thermosphereDensity(150e3, SOLAR_MAX)).toBe(thermosphereDensity(150e3, SOLAR_MIN))
  })

  it('is continuous at the anchor and decreasing with altitude', () => {
    expect(thermosphereDensity(175_001, SOLAR_MAX) / thermosphereDensity(174_999, SOLAR_MAX)).toBeCloseTo(1, 3)
    let prev = Infinity
    for (let h = 100e3; h <= 1_500e3; h += 5e3) {
      const rho = thermosphereDensity(h, SOLAR_MEAN)
      expect(rho).toBeLessThan(prev)
      prev = rho
    }
  })
})

describe('drag', () => {
  it('opposes the air-relative velocity with magnitude ½ρBv²', () => {
    const r: Vec3 = [R_EARTH + 400e3, 0, 0]
    const v: Vec3 = [0, 7_669, 0]
    const out = dragAcceleration(r, v, 3.7e-12, 0.01, OMEGA_EARTH, [0, 0, 0])
    const vRel = 7_669 - OMEGA_EARTH * r[0]
    expect(out[1]).toBeCloseTo(-0.5 * 3.7e-12 * 0.01 * vRel * vRel, 15)
    expect(out[0]).toBe(-0)
  })

  it('the drag sail multiplies the ballistic coefficient of a 150 kg, 1 m² satellite by 9.7', () => {
    const bare = ballisticCoefficient(150, 1)
    const sail = ballisticCoefficient(150 + DRAG_SAIL.mass, 1 + DRAG_SAIL.area)
    expect(bare).toBeCloseTo(0.014667, 6)
    expect(sail / bare).toBeCloseTo(9.71, 2)
  })

  it('averaged ȧ of a circle equals −Bρ√(μa) (no rotation), and ė = 0', () => {
    const a = R_EARTH + 400e3
    const r = decayRates(a, 0, 0, 0.01, SOLAR_MEAN, { omega: 0 })
    expect(r.aDot / (-0.01 * thermosphereDensity(400e3, SOLAR_MEAN) * Math.sqrt(MU * a))).toBeCloseTo(1, 10)
    expect(r.eDot).toBeCloseTo(0, 20)
  })

  it('eccentric orbits circularise: apogee falls faster than perigee', () => {
    const rp = R_EARTH + 300e3, ra = R_EARTH + 2_000e3
    const a = (rp + ra) / 2, e = (ra - rp) / (ra + rp)
    const d = decayRates(a, e, 0, 0.01, SOLAR_MEAN)
    expect(d.eDot).toBeLessThan(0)
    const rpDot = d.aDot * (1 - e) - a * d.eDot
    const raDot = d.aDot * (1 + e) + a * d.eDot
    expect(raDot).toBeLessThan(rpDot * 10)
  })
})

describe('orbit lifetime (averaged elements)', () => {
  it('matches the closed-form lifetime in a pure exponential atmosphere within 0.5%', () => {
    // ρ = ρ₀ e^(−(h−h₀)/H), circular, no rotation: t = ∫ da / (Bρ√(μa)), done here by Simpson's rule.
    const rho0 = 3e-12, h0 = 400e3, H = 60e3, B = 0.02
    const dens = (h: number, _s: SolarActivity) => rho0 * Math.exp(-(h - h0) / H)
    const life = orbitLifetime(500e3, 500e3, B, SOLAR_MEAN, { density: dens, omega: 0, reentryAlt: 150e3 })
    const n = 2_000, aLo = R_EARTH + 150e3, aHi = R_EARTH + 500e3, dA = (aHi - aLo) / n
    let sum = 0
    for (let k = 0; k <= n; k++) {
      const a = aLo + k * dA
      const g = 1 / (B * dens(a - R_EARTH, SOLAR_MEAN) * Math.sqrt(MU * a))
      sum += g * (k === 0 || k === n ? 1 : k % 2 ? 4 : 2)
    }
    const exact = (sum * dA) / 3 / (365.25 * DAY)
    expect(Math.abs(life.years / exact - 1)).toBeLessThan(0.005)
  })

  it('matches a direct Cartesian drag integration (rotating air) within 3%', () => {
    // A high-drag case short enough to integrate every orbit: 220 km, B = 0.1 m²/kg, solar mean, i = 51.6°.
    const B = 0.1, inc = 51.6 * DEG, h0 = 220e3
    const averaged = orbitLifetime(h0, h0, B, SOLAR_MEAN, { inc, reentryAlt: 150e3 })
    const y = stateArray(R_EARTH + h0, 0, inc, 0, 0, 0)
    const f = cartesian(dragPerturbation({ ballistic: B, solar: SOLAR_MEAN }))
    const ode = new Dopri5(6, { rtol: 1e-10, atol: 1e-4 })
    let t = 0
    const te = ode.integrateToEvent(f, 0, y, 60 * DAY, (_t, s) => Math.hypot(s[0]!, s[1]!, s[2]!) - (R_EARTH + 150e3), -1)
    expect(te).not.toBeNull()
    t = te!
    expect(Math.abs(t / (averaged.years * 365.25 * DAY) - 1)).toBeLessThan(0.03)
  })

  it('a 150 kg, 1 m² satellite at 750 km stays ≈ 110 years; with the 10 m² sail ≈ 11 (level 8.3)', () => {
    const inc = sunSyncInclination(R_EARTH + 750e3)
    const bare = ballisticCoefficient(150, 1)
    const sail = ballisticCoefficient(170, 11)
    const fromMin = solarCycle(SOLAR_MIN, SOLAR_MAX, 0)
    const fromMax = solarCycle(SOLAR_MIN, SOLAR_MAX, 0.5)
    const lb = orbitLifetime(750e3, 750e3, bare, fromMin, { inc, maxYears: 1_000 }).years
    const ls = orbitLifetime(750e3, 750e3, sail, fromMin, { inc }).years
    const lsMax = orbitLifetime(750e3, 750e3, sail, fromMax, { inc }).years
    expect(lb).toBeGreaterThan(100)
    expect(lb).toBeLessThan(125)
    expect(ls).toBeGreaterThan(9)
    expect(ls).toBeLessThan(14)
    expect(lsMax).toBeGreaterThan(9)
    expect(lsMax).toBeLessThan(14)
    // Constant activity brackets the spread: solar max ≈ 4.6 yr, solar min ≈ 100 yr.
    expect(orbitLifetime(750e3, 750e3, sail, SOLAR_MAX, { inc }).years).toBeLessThan(6)
    expect(orbitLifetime(750e3, 750e3, sail, SOLAR_MIN, { inc }).years).toBeGreaterThan(80)
  })

  it('the 25-year ceiling: ≈ 633 km bare, ≈ 812 km with the sail (solar cycle from minimum)', () => {
    const inc = 98 * DEG
    const cyc = solarCycle(SOLAR_MIN, SOLAR_MAX, 0)
    const hBare = maxAltitudeForLifetime(ballisticCoefficient(150, 1), cyc, 25, { inc })
    const hSail = maxAltitudeForLifetime(ballisticCoefficient(170, 11), cyc, 25, { inc })
    expect(hBare / 1e3).toBeGreaterThan(600)
    expect(hBare / 1e3).toBeLessThan(660)
    expect(hSail / 1e3).toBeGreaterThan(780)
    expect(hSail / 1e3).toBeLessThan(880)
  })

  it('without a sail, lowering perigee to 550 km (53.4 m/s) gives 23.8 years', () => {
    const ra = R_EARTH + 750e3, rp = R_EARTH + 550e3
    const dv = Math.sqrt(MU / ra) - Math.sqrt((MU * 2 * rp) / (ra * (ra + rp)))
    expect(dv).toBeCloseTo(53.4, 1)
    const life = orbitLifetime(550e3, 750e3, ballisticCoefficient(150, 1), solarCycle(SOLAR_MIN, SOLAR_MAX, 0), { inc: sunSyncInclination(ra) })
    expect(life.years).toBeGreaterThan(22)
    expect(life.years).toBeLessThan(25)
  })

  it('a century of decay runs in milliseconds', () => {
    const t0 = performance.now()
    const r = orbitLifetime(750e3, 750e3, ballisticCoefficient(150, 1), solarCycle(), { inc: 98 * DEG, maxYears: 1_000 })
    const ms = performance.now() - t0
    expect(r.years).toBeGreaterThan(100)
    expect(ms).toBeLessThan(200)
  })
})
