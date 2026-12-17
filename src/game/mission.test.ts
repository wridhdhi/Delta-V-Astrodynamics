import { describe, expect, it } from 'vitest'
import { DEG, R_EARTH } from '@/sim/constants'
import { circularSpeed, elementsFromState, visViva } from '@/sim/orbit'
import { getLevel, type AltitudeGoal } from './levels'
import { checkGoal, checkPrecision, starsFor } from './mission'

const goal = getLevel('1.4').goal
const RT = R_EARTH + 200_000
const ctx = { altitude: 200_000, losses: 1_400, burns: 1 }

/** Orbit through (RT, 0, 0) at inclination i with speed v, horizontal. */
const orbit = (i: number, v = circularSpeed(RT), r = RT) =>
  elementsFromState([r, 0, 0], [0, v * Math.cos(i * DEG), v * Math.sin(i * DEG)])

describe('checkGoal · orbit', () => {
  it('passes the target orbit', () => {
    expect(checkGoal(orbit(51.6), goal, ctx)).toEqual({ ap: true, pe: true, e: true, inc: true, met: true })
  })

  it('fails on inclination outside the tolerance', () => {
    expect(checkGoal(orbit(51.6 + 0.4), goal, ctx).met).toBe(true)
    const c = checkGoal(orbit(52.3), goal, ctx)
    expect(c.inc).toBe(false)
    expect(c.met).toBe(false)
  })

  it('fails when an apsis is out of the altitude band', () => {
    const ra = R_EARTH + 230_000
    const c = checkGoal(orbit(51.6, visViva(RT, (RT + ra) / 2)), goal, ctx)
    expect(c.pe).toBe(true)
    expect(c.ap).toBe(false)
    expect(c.met).toBe(false)
  })

  it('fails a sub-orbital arc', () => {
    expect(checkGoal(orbit(51.6, 7_000), goal, ctx).met).toBe(false)
  })

  it('1.2 takes any inclination but holds the loss limit', () => {
    const thin = getLevel('1.2').goal
    const c = checkGoal(orbit(28.5), thin, ctx)
    expect(c.inc).toBeUndefined()
    expect(c).toMatchObject({ losses: true, met: true })
    // 1.2 allows ±50 km: a 240 × 200 km orbit passes, 1.4 (±10 km) would not.
    const ra = R_EARTH + 240_000
    expect(checkGoal(orbit(10, visViva(RT, (RT + ra) / 2)), thin, ctx).met).toBe(true)
    expect(checkGoal(orbit(28.5), thin, { ...ctx, losses: 1_801 })).toMatchObject({ losses: false, met: false })
  })
})

describe('checkGoal · altitude (hop)', () => {
  const hop = getLevel('1.1').goal as AltitudeGoal
  // Straight up from the surface at 1.5 km/s: a sub-orbital arc.
  const arc = elementsFromState([R_EARTH + 50_000, 0, 0], [1_300, 400, 0])
  it('is met only above the line, and says whether the coast gets there', () => {
    const below = checkGoal(arc, hop, { altitude: 50_000, losses: 0, burns: 1 })
    expect(below.met).toBe(false)
    expect(below.ap).toBe(arc.apAlt >= 100_000)
    expect(checkGoal(arc, hop, { altitude: 100_500, losses: 0, burns: 1 }).met).toBe(true)
  })
})

describe('precision bonus', () => {
  const x = { e: 0.001, apAlt: 103_000, losses: 1_400, inclinationDeg: 51.65, goalInclinationDeg: 51.6, goalApoapsis: 100_000 }
  it('reads the metric the level names', () => {
    expect(checkPrecision(getLevel('1.4').precision, x).met).toBe(true)
    expect(checkPrecision(getLevel('1.4').precision, { ...x, e: 0.003 }).met).toBe(false)
    expect(checkPrecision(getLevel('1.1').precision, x)).toMatchObject({ value: 103, met: true })
    expect(checkPrecision(getLevel('1.1').precision, { ...x, apAlt: 106_000 }).met).toBe(false)
    expect(checkPrecision(getLevel('1.2').precision, x).value).toBeCloseTo(1.4, 9)
    expect(checkPrecision(getLevel('1.3').precision, x).value).toBeCloseTo(0.05, 9)
    expect(checkPrecision(getLevel('1.3').precision, { ...x, inclinationDeg: 51.75 }).met).toBe(false)
  })
})

describe('starsFor', () => {
  const base = { goalMet: true, margin: 0.12, skipped: 0, precisionMet: true }
  it('scores each star on top of the one before', () => {
    expect(starsFor(base).stars).toBe(3)
    expect(starsFor({ ...base, precisionMet: false }).stars).toBe(2)
    expect(starsFor({ ...base, skipped: 1 }).stars).toBe(2)
    expect(starsFor({ ...base, margin: 0.08 }).stars).toBe(1)
    expect(starsFor({ ...base, goalMet: false }).stars).toBe(0)
    // Precision without margin does not skip a star.
    expect(starsFor({ ...base, margin: 0.05 }).criteria.precision).toBe(true)
    expect(starsFor({ ...base, margin: 0.05 }).stars).toBe(1)
  })
})
