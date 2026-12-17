import { describe, expect, it } from 'vitest'
import { density, speedOfSound } from './atmosphere'
import { CAPSULE, capsuleCd, chuteCdA, chuteInflation, chuteWindowOpen, heatFlux, SUTTON_GRAVES_K } from './capsule'
import { G0, MU, OMEGA_EARTH, R_EARTH } from './constants'
import { ENTRY_INTERFACE, predictEntry } from './entry'
import { circularSpeed } from './orbit'

describe('capsule physics (Act IV)', () => {
  it('Mach from the US-76 temperature: 340 m/s at sea level, 295 m/s in the stratosphere', () => {
    expect(speedOfSound(0)).toBeCloseTo(340.3, 0)
    expect(speedOfSound(15_000)).toBeCloseTo(295.1, 0)
  })

  it('Sutton–Graves: q̇ = k √(ρ/rₙ) v³, so twice the speed is eight times the heating', () => {
    const rho = density(60_000)
    expect(heatFlux(rho, 7_000)).toBeCloseTo(SUTTON_GRAVES_K * Math.sqrt(rho / CAPSULE.noseRadius) * 7_000 ** 3, 6)
    expect(heatFlux(rho, 7_000) / heatFlux(rho, 3_500)).toBeCloseTo(8, 9)
    expect(heatFlux(4 * rho, 7_000) / heatFlux(rho, 7_000)).toBeCloseTo(2, 9)
  })

  it('canopies: drag area, inflation as the square of time, the window, and the falling speed under the mains', () => {
    expect(chuteCdA('mains')).toBeCloseTo((3 * 0.8 * Math.PI * 25 * 25) / 4, 9)
    expect(chuteInflation('mains', 2.5)).toBeCloseTo(0.25, 12)
    expect(chuteInflation('mains', 9)).toBe(1)
    expect(chuteInflation('drogue', -1)).toBe(0)
    expect(chuteWindowOpen('drogue', 1.5, 8_000)).toBe(true)
    expect(chuteWindowOpen('drogue', 1.51, 1_000)).toBe(false)
    expect(chuteWindowOpen('mains', 0.3, 1_801)).toBe(false)
    // mg = ½ ρ v² (Cd A): under 9 m/s at sea level, the goal's limit.
    const v = Math.sqrt((2 * CAPSULE.mass * G0) / (density(0) * (chuteCdA('mains') + capsuleCd(0) * CAPSULE.area)))
    expect(v).toBeGreaterThan(6.5)
    expect(v).toBeLessThan(7.5)
  })

  it('lift up holds the capsule in the thin air longer: lower peak g, more heat load and further than a ballistic fall', () => {
    const r0 = R_EARTH + 300_000
    // Just after a 150 m/s retrograde burn at 300 km.
    const r: [number, number, number] = [r0, 0, 0]
    const v: [number, number, number] = [0, circularSpeed(r0, MU) - 150, 0]
    const opts = { chutes: true, stopAt: 'ground' as const, sideLift: false, dt: 0.5 }
    const up = predictEntry(r, v, 0, MU, OMEGA_EARTH, { ...opts, bank: 0 })
    const ballistic = predictEntry(r, v, 0, MU, OMEGA_EARTH, { ...opts, bank: Math.PI / 2 })
    expect(up.end).toBe('ground')
    expect(ballistic.end).toBe('ground')
    // The same corridor entry: the burn sets γ at the interface (the air above 120 km barely bends it).
    expect(up.entryGammaDeg!).toBeCloseTo(ballistic.entryGammaDeg!, 2)
    expect(up.entryGammaDeg!).toBeLessThan(0)
    expect(up.peakG).toBeLessThan(ballistic.peakG)
    expect(up.heatLoad).toBeGreaterThan(ballistic.heatLoad)
    expect(up.t).toBeGreaterThan(ballistic.t)
    // Both end under the mains, at the terminal speed.
    expect(up.speed).toBeLessThan(9)
    expect(ENTRY_INTERFACE).toBe(120_000)
  })
})
