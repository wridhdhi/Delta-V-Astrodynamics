/**
 * Acts VIII and X (10.1): the Launch HUD rows, the Debrief rows and texts of
 * the levels with their own flights (realOrbits.ts, heavy.ts). Every number
 * is read from the sim state or measured by the flight (mean elements from
 * the averaged orbit; the watch's drifts), with its unit; the plan's numbers
 * are shown only as the plan.
 */
import { BODIES } from '@/sim/bodies'
import { DEG, G0 } from '@/sim/constants'
import { CRITICAL_INCLINATION, SUN_SYNC_RATE, YEAR } from '@/sim/perturbations'
import { len3 } from '@/sim/vec3'
import type { PrecisionResult } from './mission'
import { argpRateDegYr, levelSolar, ltanHours, nodeRateDegDay, sunRa, type RealFlown } from './realOrbits'
import type { FlightResult, FlightSession } from './session'
import { strangeDebriefRows, strangeFailText, strangeHud, strangePrecisionText, strangeWinText } from './strangeHud'

export interface ExtRow {
  label: string
  value: string
  /** The goal or the reference it is read against (Debrief: the goal column). */
  goal?: string
  /** Inside the goal (Debrief tick; HUD green); undefined: no test. */
  ok?: boolean
  warn?: boolean
  /** 0..1 progress line (HUD), when it has one. */
  progress?: number
}

export interface ExtHud {
  kind: 'sunsync' | 'molniya' | 'decay' | 'heavy' | 'strange'
  title: string
  rows: ExtRow[]
  /** The level's warp ladder tops out here (J₂ rails, decades warp). */
  decades: boolean
  /** The body a heavy-goal flight climbs out of (10.1 Gravis, 45 Widdershins). */
  bodyName?: string
  /** The Debrief's title on a win (Act XI; absent: by kind). */
  winTitle?: string
}

const SUN_DEG_DAY = (SUN_SYNC_RATE / DEG) * 86_400
const km1 = (m: number) => `${(m / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`
const km0 = (m: number) => `${Math.round(m / 1000).toLocaleString('en-US')} km`
const hhmm = (h: number) => {
  const m = Math.round(h * 60)
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const signed = (x: number, d: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`

/** The HUD rows of an Act VIII or 10.1 level (null on other levels). */
export function extHud(session: FlightSession): ExtHud | null {
  const real = session.real
  if (real) {
    const sim = session.sim
    const s = sim.state
    const R = BODIES.earth.radius
    const m = real.meanNow()
    const g = real.goal
    const osc = sim.elements()
    const rows: ExtRow[] = []
    const watching = real.phase === 'watch' || real.phase === 'done'
    const nextBurn = real.phase === 'wait' && real.burnsLeft > 0 ? real.nextEvent() - s.t : null
    const burnRow = (): ExtRow | null => {
      if (real.phase === 'burn') return { label: 'Burn', value: `${real.plan?.burns[real.burnIndex]?.kind === 'plane' ? 'turning the plane' : 'raising the apogee'} · ${Math.round(real.dvToGoal())} m/s planned`, warn: false }
      if (nextBurn !== null && Number.isFinite(nextBurn)) {
        const b = real.plan!.burns[real.burnIndex]!
        return { label: b.kind === 'plane' ? 'Plane change at the node' : 'Apogee raise at u = 270°', value: `in ${Math.max(0, nextBurn / 60).toFixed(1)} min · ${Math.round(Math.abs(real.plan!.dv[real.burnIndex] ?? 0))} m/s` }
      }
      return null
    }
    if (g.type === 'sunsync' && m) {
      const sso = real.plan?.sunSyncIncDeg ?? NaN
      const rateNow = nodeRateDegDay(m.a - R, m.inc / DEG, sim.env.mu)
      const measured = real.nodeRate(m)
      const ltan = ltanHours(m.raan, sunRa(real.spec, s.t))
      const rate = measured ?? rateNow
      rows.push({ label: 'Mean inclination', value: `${(m.inc / DEG).toFixed(3)}°`, goal: `sun-sync ${sso.toFixed(2)}°`, ok: Math.abs(m.inc / DEG - sso) <= 0.05 })
      rows.push({ label: measured !== null ? 'Node rate (watched)' : 'Node rate (J₂, mean)', value: `${rate.toFixed(4)}°/day`, goal: `Sun ${SUN_DEG_DAY.toFixed(4)}°/day`, ok: Math.abs(rate - SUN_DEG_DAY) <= g.nodeRateTolDegDay, warn: Math.abs(rate - SUN_DEG_DAY) > g.nodeRateTolDegDay })
      rows.push({ label: 'Node local time', value: `${hhmm(ltan)} · ${signed(((rate - SUN_DEG_DAY) * 365.25 * 4), 1)} min/yr` })
      rows.push({ label: 'Mean alt · osc.', value: `${km1(m.a - R)} · ${km1(osc.a - R)}`, goal: `${g.altitudeKm} ± ${g.altitudeToleranceKm} km`, ok: Math.abs(m.a - R - g.altitudeKm * 1000) <= g.altitudeToleranceKm * 1000 })
      const b = burnRow()
      if (b) rows.push(b)
      if (watching) rows.push({ label: 'Watch', value: `day ${Math.floor((s.t - (real.watchT0 ?? s.t)) / 86_400)} of ${g.watchDays}`, progress: Math.min(1, (s.t - (real.watchT0 ?? s.t)) / (g.watchDays * 86_400)) })
      return { kind: 'sunsync', title: 'Sun-synchronous', rows, decades: false }
    }
    if (g.type === 'frozen' && m) {
      const pe = m.a * (1 - m.e) - R
      const rateNow = argpRateDegYr(m.a, m.e, m.inc / DEG, sim.env.mu)
      const measured = real.argpDrift(m)
      const w = m.argp / DEG
      // Apogee over latitude asin(sin i · sin(ω + 180°)).
      const apLat = Math.asin(Math.sin(m.inc) * Math.sin(m.argp + Math.PI)) / DEG
      rows.push({ label: 'Mean a', value: `${km1(m.a)}`, goal: `${g.aKm.toLocaleString('en-US')} ± ${g.aTolKm} km`, ok: Math.abs(m.a - g.aKm * 1000) <= g.aTolKm * 1000 })
      rows.push({ label: 'Mean perigee · ω', value: `${km0(pe)} · ${w.toFixed(2)}°`, goal: `${g.perigeeKm} km · ${g.argpDeg}°`, ok: Math.abs(pe - g.perigeeKm * 1000) <= g.perigeeTolKm * 1000 })
      const apOver = m.e > 0.1 ? ` · ${Math.abs(apLat).toFixed(1)}° ${apLat >= 0 ? 'N' : 'S'}` : ''
      rows.push({ label: m.e > 0.1 ? 'Mean i · apogee' : 'Mean inclination', value: `${(m.inc / DEG).toFixed(3)}°${apOver}`, goal: `critical ${(CRITICAL_INCLINATION / DEG).toFixed(2)}°` })
      rows.push({ label: measured !== null ? 'Perigee drift (watched)' : 'Perigee drift (J₂, mean)', value: `${signed(measured ?? rateNow, 3)}°/yr`, goal: `≤ ${g.driftMaxDegYr}°/yr`, ok: Math.abs(measured ?? rateNow) <= g.driftMaxDegYr, warn: Math.abs(measured ?? rateNow) > g.driftMaxDegYr })
      const b = burnRow()
      if (b) rows.push(b)
      if (watching) rows.push({ label: 'Watch', value: `year ${((s.t - (real.watchT0 ?? s.t)) / YEAR).toFixed(2)} of ${g.watchYears}`, progress: Math.min(1, (s.t - (real.watchT0 ?? s.t)) / (g.watchYears * YEAR)) })
      return { kind: 'molniya', title: 'Frozen perigee', rows, decades: false }
    }
    if (g.type === 'decay') {
      const d = real.decay!
      const years = (s.t - (real.watchT0 ?? 0)) / YEAR
      const ap = m ? m.a * (1 + m.e) - R : osc.apAlt
      const pe = m ? m.a * (1 - m.e) - R : osc.peAlt
      const solar = real.spec.decay ? levelSolar(real.spec.decay.solarPhase)(s.t) : null
      rows.push({ label: 'Mean perigee · apogee', value: `${km0(pe)} · ${km0(ap)}` })
      rows.push({ label: 'Years up', value: `${years.toFixed(1)} yr`, goal: `≤ ${g.withinYears} yr`, ok: years <= g.withinYears, warn: years > g.withinYears * 0.8, progress: Math.min(1, years / g.withinYears) })
      rows.push({ label: 'B = C_d A / m', value: `${d.ballistic.toFixed(4)} m²/kg · ${d.sail ? 'sail out' : 'no sail'}`, goal: `${d.mass} kg, ${d.area} m²` })
      if (solar) rows.push({ label: 'Sun (F10.7 · Ap)', value: `${solar.f107.toFixed(0)} sfu · ${solar.ap.toFixed(0)}` })
      rows.push({ label: 'Predicted lifetime', value: Number.isFinite(d.years) ? `${d.years.toFixed(1)} yr` : '> 300 yr', goal: 'orbitLifetime' })
      return { kind: 'decay', title: 'Drag decay', rows, decades: true }
    }
    return null
  }
  const h = session.heavy
  if (h) {
    const sim = session.sim
    const s = sim.state
    const el = sim.elements()
    const r = len3(s.r)
    const vc = Math.sqrt(sim.env.mu / r)
    const g = h.goal
    const pad = h.numbers.padAlong
    const rows: ExtRow[] = [
      { label: `Liftoff TWR at ${(h.numbers.g / G0).toFixed(1)} g`, value: h.numbers.twr.toFixed(2), goal: `Earth ${h.numbers.twrEarth.toFixed(2)}`, ok: h.numbers.twr > 1, warn: h.numbers.twr <= 1 },
      ...(g.chooseDirection ? [{ label: `Launched ${h.numbers.dir} · pad ωR`, value: `${pad >= 0 ? '+' : '−'}${(Math.abs(pad) / 1000).toFixed(2)} km/s`, goal: pad >= 0 ? 'with the spin' : 'against the spin', ok: pad >= 0, warn: pad < 0 }] : []),
      { label: 'Speed / circular here', value: `${(len3(s.v) / 1000).toFixed(2)} / ${(vc / 1000).toFixed(2)} km/s` },
      { label: 'Periapsis', value: el.e < 1 ? km0(el.peAlt) : 'escaping', goal: `≥ ${g.periapsisMinKm} km`, ok: el.e < 1 && el.peAlt >= g.periapsisMinKm * 1000 },
      { label: 'Stage 2 propellant', value: `${Math.round(s.stages.s2.fuel).toLocaleString('en-US')} kg`, goal: h.numbers.model.outcome === 'orbit' ? `model ${Math.round(h.numbers.model.s2Fuel).toLocaleString('en-US')} kg` : 'model: no orbit' },
    ]
    return { kind: 'heavy', title: h.opts.world.id === 'gravis' ? 'Heavy world' : `${h.numbers.world} ascent`, rows, decades: false, bodyName: h.numbers.world }
  }
  if (session.strange) return strangeHud(session.strange)
  return null
}

/** Debrief rows of an Act VIII / 10.1 flight. */
export function extDebriefRows(r: FlightResult, session: FlightSession): ExtRow[] {
  const f = r.real
  const R = BODIES.earth.radius
  if (f && session.real) {
    const g = session.real.goal
    const m = f.mean
    if (g.type === 'sunsync') {
      return [
        { label: 'Mean altitude', value: m ? km1(m.a - R) : '—', goal: `${g.altitudeKm} ± ${g.altitudeToleranceKm} km`, ok: r.goal?.ap },
        { label: 'Mean e', value: m ? m.e.toFixed(4) : '—', goal: `< ${g.eccentricityMax}`, ok: r.goal?.pe },
        { label: 'Mean inclination', value: m ? `${(m.inc / DEG).toFixed(3)}°` : '—', goal: f.sunSyncIncDeg !== null ? `sun-sync ${f.sunSyncIncDeg.toFixed(3)}°` : '' },
        { label: `Node rate over ${Math.round(f.watchedDays)} days`, value: f.nodeRateDegDay !== null ? `${f.nodeRateDegDay.toFixed(4)}°/day` : '—', goal: `${SUN_DEG_DAY.toFixed(4)} ± ${g.nodeRateTolDegDay}`, ok: r.goal?.inc },
        { label: 'Node local time', value: f.ltanStart !== null && f.ltanEnd !== null ? `${hhmm(f.ltanStart)} → ${hhmm(f.ltanEnd)}` : '—', goal: '' },
        { label: 'Δv spent', value: `${f.dvSpent.toFixed(1)} m/s`, goal: `ideal ${f.ideal.toFixed(1)} m/s` },
      ]
    }
    if (g.type === 'frozen') {
      return [
        { label: 'Mean a', value: m ? km1(m.a) : '—', goal: `${g.aKm.toLocaleString('en-US')} ± ${g.aTolKm} km`, ok: r.goal?.ap },
        { label: 'Mean perigee', value: m ? km0(m.a * (1 - m.e) - R) : '—', goal: `${g.perigeeKm} ± ${g.perigeeTolKm} km`, ok: r.goal?.pe },
        { label: 'ω', value: m ? `${(m.argp / DEG).toFixed(2)}°` : '—', goal: `${g.argpDeg} ± ${g.argpTolDeg}°`, ok: r.goal?.argp },
        { label: 'Mean inclination', value: m ? `${(m.inc / DEG).toFixed(3)}°` : '—', goal: `critical ${(CRITICAL_INCLINATION / DEG).toFixed(2)}°` },
        { label: `Perigee drift over ${(f.watchedDays / 365.25).toFixed(1)} yr`, value: f.argpDriftDegYr !== null ? `${signed(f.argpDriftDegYr, 3)}°/yr` : '—', goal: `≤ ${g.driftMaxDegYr}°/yr`, ok: r.goal?.inc },
        { label: 'Δv spent', value: `${Math.round(f.dvSpent).toLocaleString('en-US')} m/s`, goal: `ideal ${Math.round(f.ideal).toLocaleString('en-US')} m/s` },
      ]
    }
    return [
      { label: 'Re-entry', value: f.reentryYears !== null ? `after ${f.reentryYears.toFixed(1)} yr` : 'still up', goal: `≤ ${g.withinYears} yr`, ok: r.goal?.alt },
      { label: 'From the other phase of the cycle', value: f.otherPhaseYears !== null ? `${f.otherPhaseYears.toFixed(1)} yr` : '—', goal: `≤ ${g.withinYears} yr` },
      { label: 'Drag sail', value: f.sail ? 'deployed' : 'none', goal: '' },
      { label: '25-year ceiling (your answer)', value: f.ceilingAnswerKm !== null ? `${f.ceilingAnswerKm.toFixed(0)} km` : '—', goal: f.ceilingKm !== null ? `${f.ceilingKm.toFixed(0)} km` : '' },
    ]
  }
  const h = r.heavy
  if (h && session.heavy) {
    return [
      { label: `Liftoff TWR at ${(session.heavy.numbers.g / G0).toFixed(1)} g`, value: h.twr.toFixed(2), goal: '> 1', ok: h.twr > 1 },
      ...(session.heavy.goal.chooseDirection ? [{ label: 'Launch heading', value: `${session.heavy.numbers.dir} · pad ${session.heavy.numbers.padAlong >= 0 ? '+' : '−'}${(Math.abs(session.heavy.numbers.padAlong) / 1000).toFixed(2)} km/s`, goal: 'with the spin', ok: session.heavy.numbers.padAlong >= 0 }] : []),
      { label: 'Periapsis', value: km0(h.peAlt), goal: `≥ ${session.heavy.goal.periapsisMinKm} km`, ok: r.goal?.pe },
      { label: 'Apoapsis', value: Number.isFinite(h.apAlt) ? km0(h.apAlt) : '—', goal: '' },
      { label: 'Speed / circular', value: `${(h.speed / 1000).toFixed(2)} / ${(h.circular / 1000).toFixed(2)} km/s`, goal: '' },
      { label: 'Stage 2 propellant left', value: `${Math.round(h.s2Left).toLocaleString('en-US')} kg`, goal: h.modelS2Left !== null ? `model ${Math.round(h.modelS2Left).toLocaleString('en-US')} kg` : 'model: no orbit' },
      { label: 'Losses (gravity · drag · steering)', value: `${(h.losses.gravity / 1000).toFixed(2)} · ${(h.losses.drag / 1000).toFixed(2)} · ${(h.losses.steering / 1000).toFixed(2)} km/s`, goal: '' },
    ]
  }
  if (session.strange) return strangeDebriefRows(r, session.strange)
  return []
}

export function extWinText(r: FlightResult): string | null {
  const f: RealFlown | null | undefined = r.real
  if (f?.kind === 'sunsync') return `The node turned ${f.nodeRateDegDay?.toFixed(4) ?? '—'}°/day over ${Math.round(f.watchedDays)} days, with the Sun: local time ${f.ltanStart !== null ? hhmm(f.ltanStart) : '—'} → ${f.ltanEnd !== null ? hhmm(f.ltanEnd) : '—'}.`
  if (f?.kind === 'molniya') return `ω moved ${f.argpDriftDegYr !== null ? Math.abs(f.argpDriftDegYr).toFixed(3) : '—'}°/yr over ${(f.watchedDays / 365.25).toFixed(1)} years: the apogee still hangs over the north.`
  if (f?.kind === 'decay') return `Kite-7 came down after ${f.reentryYears?.toFixed(1) ?? '—'} years${f.sail ? ' on its sail' : ''}.`
  if (r.heavy) return `Periapsis ${km0(r.heavy.peAlt)} with ${Math.round(r.heavy.s2Left).toLocaleString('en-US')} kg of Stage 2 propellant left.`
  if (r.strange) return strangeWinText(r.strange)
  return null
}

/** A fail text of the level's own, where FAIL_TEXT's general one does not say what happened (Act XI; null: FAIL_TEXT). */
export function extFailText(r: FlightResult): { title: string; text: string } | null {
  return strangeFailText(r)
}

/** Debrief text of an Act VIII / 10.1 precision metric (null: not one of theirs). */
export function extPrecisionText(p: PrecisionResult): string | null {
  const ok = Number.isFinite(p.value)
  switch (p.metric) {
    case 'ssoIncErrorDeg':
      return ok ? `off by ${p.value.toFixed(3)}°` : '—'
    case 'ssoStar3':
      return ok ? `off by ${p.value.toFixed(3)}°` : 'Δv over 5% of the ideal, or not measured'
    case 'argpDriftDegYr':
      return ok ? `${p.value.toFixed(3)}°/yr` : 'not watched'
    case 'otherPhaseYears':
      return ok ? `${p.value.toFixed(1)} yr` : 'still up'
    case 'ceilingErrorKm':
      return ok ? `off by ${p.value.toFixed(0)} km` : '—'
    case 's2ShortKg':
      return ok ? (p.value <= 0 ? '≥ 2 t left' : `${Math.round(2000 - p.value).toLocaleString('en-US')} kg left`) : 'not in orbit'
    default:
      return strangePrecisionText(p)
  }
}
