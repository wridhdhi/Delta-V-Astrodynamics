/**
 * Act XI · Strange Worlds: the Launch HUD rows, the Debrief rows and texts
 * (realHud.ts calls these for the strange worlds' flights). Every number is
 * read from the sim state or the flight's record, with its unit. Speeds and
 * heights scale their units: on Pebble a whole orbit is 15 cm/s and 120 m.
 */
import { G0 } from '@/sim/constants'
import { PROGRADE_STABLE_FRACTION } from '@/sim/strangeWorlds'
import { len3 } from '@/sim/vec3'
import type { PrecisionResult } from './mission'
import type { ExtHud, ExtRow } from './realHud'
import type { FlightResult } from './session'
import type { StrangeFlight, StrangeFlown } from './strange'

/** A speed with the unit that suits it: "18.7 cm/s", "12.4 m/s", "4.59 km/s". */
export function fmtSpeed(ms: number): string {
  const a = Math.abs(ms)
  if (!Number.isFinite(a)) return '—'
  if (a === 0) return '0 m/s'
  if (a < 1) return `${(ms * 100).toFixed(1)} cm/s`
  if (a < 1000) return `${ms.toFixed(a < 100 ? 1 : 0)} m/s`
  return `${(ms / 1000).toFixed(2)} km/s`
}

/** A height or distance with the unit that suits it: "118 m", "2.4 km", "1,204 km". */
export function fmtDistance(m: number): string {
  if (!Number.isFinite(m)) return '—'
  const a = Math.abs(m)
  if (a < 10_000) return `${Math.round(m).toLocaleString('en-US')} m`
  if (a < 100_000) return `${(m / 1000).toFixed(1)} km`
  return `${Math.round(m / 1000).toLocaleString('en-US')} km`
}

/** An acceleration: "0.140 mm/s²" below 1 cm/s², else m/s². */
export function fmtAccel(a: number): string {
  if (Math.abs(a) < 0.01) return `${(a * 1000).toFixed(3)} mm/s²`
  return `${a.toFixed(2)} m/s²`
}

const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`

/** The HUD rows of an Act XI flight. */
export function strangeHud(f: StrangeFlight): ExtHud {
  const sim = f.sim
  const s = sim.state
  const n = f.numbers
  const g = f.goal
  const el = sim.elements()
  const r = len3(s.r)
  const v = len3(s.v)
  const vEsc = Math.sqrt((2 * sim.env.mu) / r)
  const vc = Math.sqrt(sim.env.mu / r)
  const bound = el.e < 1
  const pe = g.periapsisMinKm * 1000
  const orbitRow: ExtRow = {
    label: 'Periapsis · apoapsis',
    value: bound ? `${fmtDistance(el.peAlt)} · ${fmtDistance(el.apAlt)}` : 'unbound',
    goal: `≥ ${fmtDistance(pe)}${g.apoapsisMaxKm !== undefined ? ` · ≤ ${fmtDistance(g.apoapsisMaxKm * 1000)}` : ''}`,
    ok: bound && el.peAlt >= pe && (g.apoapsisMaxKm === undefined || el.apAlt <= g.apoapsisMaxKm * 1000),
  }
  const rows: ExtRow[] = []
  let title = n.name
  let winTitle = `In orbit about ${n.name}`
  if (n.world === 'pebble') {
    title = 'Pebble · 500 m across'
    rows.push({ label: 'Gravity here', value: fmtAccel(sim.env.mu / (r * r)), goal: `Earth ${G0.toFixed(2)} m/s²` })
    rows.push({ label: 'Speed / escape here', value: `${fmtSpeed(v)} / ${fmtSpeed(vEsc)}`, warn: v > vEsc, ok: v < vEsc })
    rows.push({ label: 'Circular speed here', value: fmtSpeed(vc) })
    rows.push(orbitRow)
    if (f.mode === 'rcs') rows.push({ label: 'RCS hydrazine used', value: `${f.rcsKg().toFixed(2)} kg`, goal: `${s.stages.sat.fuel.toFixed(1)} kg left` })
    else rows.push({ label: 'Stage 1 shortest burn', value: `1 s ≈ ${fmtSpeed(sim.stageSpec('s1')!.thrustVac / sim.mass())}`, warn: true })
  } else if (n.world === 'spinner') {
    rows.push({ label: 'Pad speed from the spin', value: fmtSpeed(n.spinMs), goal: `ω²R ${((n.spinAccel / n.g) * 100).toFixed(0)}% of g` })
    rows.push({ label: 'Heading', value: f.plan.west ? 'west: against the spin' : 'east: with the spin', warn: f.plan.west })
    rows.push({ label: 'Speed / circular here', value: `${fmtSpeed(v)} / ${fmtSpeed(vc)}` })
    rows.push(orbitRow)
    rows.push({ label: 'Δv left in the stack', value: fmtSpeed(sim.remainingDeltaV().total), goal: `to go ${fmtSpeed(f.dvToGoal())}`, warn: sim.remainingDeltaV().total < f.dvToGoal() })
  } else if (n.world === 'leadmoon') {
    rows.push({ label: `Liftoff T/W at ${(n.g / G0).toFixed(2)} g`, value: f.flown().twr.toFixed(2), goal: '> 1', ok: f.flown().twr > 1, warn: f.flown().twr <= 1 })
    rows.push({ label: 'Speed / circular here', value: `${fmtSpeed(v)} / ${fmtSpeed(vc)}` })
    rows.push(orbitRow)
    rows.push({ label: 'Gravity loss so far', value: fmtSpeed(s.losses.gravity) })
    rows.push({ label: 'Stage 2 propellant', value: kg(s.stages.s2.attached ? s.stages.s2.fuel : 0), goal: `≥ ${kg(g.s2MinKg ?? 2000)} for ★★★` })
  } else if (n.world === 'soup') {
    const q = sim.dynamicPressure()
    const cap = g.maxQkPa
    rows.push({ label: 'Dynamic pressure', value: `${(q / 1000).toFixed(1)} kPa`, goal: cap ? `cap ${cap} kPa (liquids throttle)` : '', warn: cap !== undefined && q > cap * 1000 })
    rows.push({ label: 'Drag loss', value: fmtSpeed(s.losses.drag), goal: g.dragMaxKmS !== undefined ? `≤ ${fmtSpeed(g.dragMaxKmS * 1000)}` : '', ok: g.dragMaxKmS === undefined || s.losses.drag <= g.dragMaxKmS * 1000, warn: g.dragMaxKmS !== undefined && s.losses.drag > 0.8 * g.dragMaxKmS * 1000, ...(g.dragMaxKmS !== undefined && { progress: Math.min(1, s.losses.drag / (g.dragMaxKmS * 1000)) }) })
    rows.push({ label: 'Air density here', value: `${sim.altitude < (n.air?.top ?? 0) ? (n.air!.rho0 * Math.exp(-Math.max(0, sim.altitude) / n.air!.scaleHeight)).toPrecision(3) : '0'} kg/m³`, goal: `surface ${n.air?.rho0.toFixed(1) ?? '—'}` })
    rows.push({ label: 'Speed / circular here', value: `${fmtSpeed(v)} / ${fmtSpeed(vc)}` })
    rows.push(orbitRow)
  } else {
    // Tether: how far out, against the Hill sphere.
    const tide = Number.isFinite(n.hill) ? (r / n.hill) ** 3 : 0
    title = 'Tether · near Jupiter'
    winTitle = 'Held inside Tether’s Hill sphere'
    rows.push({ label: 'From Tether’s centre', value: fmtDistance(r), goal: `stable < ${fmtDistance(n.stableR)} · r_H ${fmtDistance(n.hill)}`, ok: r < n.stableR, warn: r > n.stableR, progress: Math.min(1, r / n.hill) })
    rows.push({ label: 'Jupiter’s tide / Tether’s pull', value: tide.toFixed(3), goal: '1 at r_H' })
    rows.push(orbitRow)
    // Capped at the goal: the flight runs on after the win while the player keeps watching.
    const days = g.holdDays ?? 3
    const held = Math.min(days, f.heldDays())
    if (f.flightPhase === 'hold') rows.push({ label: 'Hold', value: `day ${held.toFixed(1)} of ${days}`, progress: held / days })
    else rows.push({ label: 'Plan', value: `raise to ${f.plan.altKm ?? '—'} km · ${f.flightPhase}` })
  }
  return { kind: 'strange', title, rows, decades: false, winTitle }
}

/** Debrief rows of an Act XI flight. */
export function strangeDebriefRows(r: FlightResult, f: StrangeFlight): ExtRow[] {
  const x = r.strange
  if (!x) return []
  const g = f.goal
  const pe = g.periapsisMinKm * 1000
  const rows: ExtRow[] = [
    { label: 'Periapsis', value: x.e < 1 ? fmtDistance(x.peAlt) : 'unbound', goal: `≥ ${fmtDistance(pe)}`, ok: r.goal?.pe },
    { label: 'Apoapsis', value: x.e < 1 ? fmtDistance(x.apAlt) : 'unbound', goal: g.apoapsisMaxKm !== undefined ? `≤ ${fmtDistance(g.apoapsisMaxKm * 1000)}` : '', ok: g.apoapsisMaxKm !== undefined ? r.goal?.ap : undefined },
    { label: 'Speed / escape at the end', value: `${fmtSpeed(x.speed)} / ${fmtSpeed(x.vEsc)}`, goal: `circular ${fmtSpeed(x.vCirc)}` },
  ]
  if (x.world === 'pebble') {
    rows.push(x.mode === 'rcs' ? { label: 'RCS hydrazine', value: `${x.rcsKg.toFixed(2)} kg`, goal: '' } : { label: 'Main engines', value: 'Stage 1, its shortest burn', goal: '' })
    rows.push({ label: 'Δv spent', value: fmtSpeed(x.dvSpent), goal: '' })
  } else if (x.world === 'tether') {
    rows.push({ label: 'Farthest from Tether', value: fmtDistance(x.maxR), goal: `r_H ${fmtDistance(x.hill)}`, ok: x.maxR < x.hill })
    rows.push({ label: 'Held under Jupiter’s pull', value: `${x.heldDays.toFixed(1)} days`, goal: `${g.holdDays ?? 3} days` })
  } else {
    rows.push({ label: 'Liftoff T/W here', value: x.twr.toFixed(2), goal: '> 1', ok: x.twr > 1 })
    rows.push({ label: 'Losses (gravity · drag · steering)', value: `${fmtSpeed(x.losses.gravity)} · ${fmtSpeed(x.losses.drag)} · ${fmtSpeed(x.losses.steering)}`, goal: g.dragMaxKmS !== undefined ? `drag ≤ ${fmtSpeed(g.dragMaxKmS * 1000)}` : '' })
    rows.push({ label: 'Stage 2 propellant left', value: kg(x.s2Left), goal: '' })
    if (x.world === 'spinner') rows.push({ label: 'Heading', value: x.west ? 'west' : 'east', goal: '', ok: !x.west })
  }
  return rows
}

export function strangeWinText(x: StrangeFlown): string {
  if (x.world === 'pebble') return `Round Pebble at ${fmtDistance(x.peAlt)} × ${fmtDistance(x.apAlt)}, moving ${fmtSpeed(x.speed)}: escape there is ${fmtSpeed(x.vEsc)}. ${x.rcsKg.toFixed(1)} kg of hydrazine for the whole flight.`
  if (x.world === 'spinner') return `Orbit at ${fmtDistance(x.peAlt)} × ${fmtDistance(x.apAlt)} with ${kg(x.payloadKg)} aboard. The pad’s spin gave ${fmtSpeed(x.spinMs)} of the ${fmtSpeed(x.vCirc)} circular speed at its height now; ${kg(x.s2Left)} of Stage 2 propellant left.`
  if (x.world === 'tether') return `${x.heldDays.toFixed(1)} days under Jupiter’s pull, never farther than ${fmtDistance(x.maxR)} from Tether’s centre (Hill radius ${fmtDistance(x.hill)}).`
  return `Periapsis ${fmtDistance(x.peAlt)}, ${kg(x.s2Left)} of Stage 2 propellant left; ${fmtSpeed(x.losses.gravity)} lost to gravity, ${fmtSpeed(x.losses.drag)} to drag.`
}

/** Fail texts for Act XI, where the general one does not say what happened here (null: use FAIL_TEXT). */
export function strangeFailText(r: FlightResult): { title: string; text: string } | null {
  const x = r.strange
  if (!x) return null
  if (r.reason === 'escaped' && x.world === 'pebble') {
    return {
      title: 'Escaped Pebble',
      text: `Escape speed here is ${fmtSpeed(x.vEsc)} and the stack left at ${fmtSpeed(x.speed)}. One second of Stage 1 is metres per second; the strap-ons cannot stop at all. Fly it on the RCS quads.`,
    }
  }
  if (r.reason === 'escaped' && x.world === 'tether') {
    return {
      title: 'Taken by Jupiter',
      text: `The craft crossed Tether’s Hill radius r_H = a (m/3M)^⅓ = ${fmtDistance(x.hill)}. Out there Jupiter’s tide is stronger than Tether’s pull. Prograde orbits stay only inside about 0.49 r_H, ${fmtDistance(PROGRADE_STABLE_FRACTION * x.hill)} from the centre. ${x.solidKick ? 'A solid kick motor puts all its Δv into one burn: it cannot stop at a low orbit.' : `The orbit planned ${fmtDistance((x.altKm ?? 0) * 1000)} up reaches past that edge.`}`,
    }
  }
  if (r.reason === 'no-liftoff') {
    return {
      title: 'No liftoff',
      text: `Thrust-to-weight here was ${x.twr.toFixed(2)}: the stack weighs more than its engines push. A dense world can be small and still heavy: g = (4/3) π G ρ R. Little Δv is needed to orbit, but the first second needs more thrust.`,
    }
  }
  if (r.reason === 'fuel' && x.world === 'spinner' && x.west) {
    return {
      title: 'Out of Δv, flying west',
      text: `Flying west, the pad’s ${fmtSpeed(x.spinMs)} of spin counts against the climb: the stack has to cancel it, then build orbital speed the other way, ${fmtSpeed(x.vCirc + x.spinMs)} in all before losses. Launch east and the spin gives it for free.`,
    }
  }
  if (r.reason === 'losses') {
    return {
      title: 'Drag losses over the limit',
      text: `${fmtSpeed(x.losses.drag)} went into pushing air. The air here is nine times Earth’s at the surface and thins slowly in the low gravity: a flat turn stays in it. Climb steeply out of the soup first.`,
    }
  }
  return null
}

/** Debrief text of the Act XI precision metric (null: not one of theirs). */
export function strangePrecisionText(p: PrecisionResult): string | null {
  if (p.metric === 's2MarkShortKg') return Number.isFinite(p.value) ? (p.value <= 0 ? 'enough left' : `${Math.round(p.value).toLocaleString('en-US')} kg short`) : '—'
  if (p.metric !== 'payloadShortKg') return null
  return Number.isFinite(p.value) ? (p.value <= 0 ? 'payload heavy enough' : `${Math.round(p.value).toLocaleString('en-US')} kg short`) : '—'
}
