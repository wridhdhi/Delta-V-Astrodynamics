import type { ReactNode } from 'react'
import { ArrowRight, Check, RotateCcw, Wrench, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fmtRel } from './rendezvousFormat'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { FlightHud } from '@/game/hud'
import { nextLevel } from '@/game/levels'
import { FAIL_TEXT, STAR2_MARGIN, type PrecisionResult } from '@/game/mission'
import type { FlightResult } from '@/game/session'
import { cn } from '@/lib/utils'
import { R_EARTH } from '@/sim/constants'
import { useApp } from '@/store/app'
import { useFlight } from '@/store/flight'
import { useProgress } from '@/store/progress'
import { fmtHour, fmtKms, fmtLon, fmtMinSec, fmtPct, fmtSmallMs, formatMET } from '../format'
import { VoyageDebriefRows } from './VoyageDebrief'
import { ExtDebriefRows } from './ExtRows'
import { extFailText, extPrecisionText, extWinText } from '@/game/realHud'
import { LanderDebriefRows } from './LanderPanels'
import { landerWinText, landerWinTitle } from './landerWords'
import { FieldDebriefRows } from './FieldRows'

/** After the flight: result, stars and why, final numbers against the goal. */
export function Debrief({ hud }: { hud: FlightHud }) {
  const open = useFlight((s) => Boolean(s.hud?.debriefDue) && s.debriefClosed !== s.session?.id)
  const level = useFlight((s) => s.session?.level)
  const closeDebrief = useFlight((s) => s.closeDebrief)
  const restart = useFlight((s) => s.restart)
  const setView = useApp((s) => s.setView)
  const setLevel = useApp((s) => s.setLevel)
  const best = useProgress((s) => (level ? s.progress.levels[level.id] : undefined))
  const r = hud.result
  if (!r || !level) return null

  const win = r.outcome === 'success'
  const fail = r.reason ? (extFailText(r) ?? FAIL_TEXT[r.reason]) : null
  const hop = hud.target.type === 'altitude'
  const next = nextLevel(level.id)
  const toDesign = () => {
    closeDebrief()
    setView('design')
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDebrief()}>
      <DialogContent className="max-w-[560px]" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <span className="hud-label">
            Debrief · Level {level.id} {level.name}
            {level.sites ? ` · ${hud.site.name}` : ''}
          </span>
          <DialogTitle className="text-lg">{win ? winTitle(hud, level.start !== undefined) : fail?.title}</DialogTitle>
          <DialogDescription>
            {win ? `${winText(hud, r)} Flight time T+ ${formatMET(r.met)}.` : `${fail?.text ?? ''} T+ ${formatMET(r.met)}.`}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-4">
          <span className="text-[32px] leading-none tracking-wide" aria-label={`${r.stars.stars} of 3 stars`}>
            {'★'.repeat(r.stars.stars)}
            <span className="text-line-strong">{'★'.repeat(3 - r.stars.stars)}</span>
          </span>
          {best && (
            <span className="text-xs text-muted">
              Best {'★'.repeat(best.stars) || '—'} · {best.attempts} {best.attempts === 1 ? 'flight' : 'flights'}
            </span>
          )}
        </div>

        <ul className="flex flex-col gap-1.5 text-sm">
          <Criterion ok={r.stars.criteria.goal} star="★">
            Goal met inside its tolerance
          </Criterion>
          <Criterion ok={r.stars.criteria.margin} star="★★">
            {hud.predict && r.prediction ? (
              <>
                Prediction within ± {hud.predict.good} s <span className="text-muted">· off by {Math.abs(r.prediction.error).toFixed(1)} s</span>
              </>
            ) : r.second ? (
              <>
                {r.second.label} <span className="text-muted">· {precisionText(r.second)}</span>
              </>
            ) : (
              <>
                Δv margin at the end ≥ {Math.round(STAR2_MARGIN * 100)}%{' '}
                <span className="text-muted">· {fmtPct(r.margin)} ({fmtKms(r.dvLeft)} km/s left)</span>
              </>
            )}
          </Criterion>
          <Criterion ok={r.stars.criteria.precision} star="★★★">
            No skipped breakpoints and {r.precision.label}{' '}
            <span className="text-muted">
              · {r.breakpointsSkipped} skipped, {precisionText(r.precision)}
            </span>
          </Criterion>
        </ul>

        <div className="grid grid-cols-[1fr_auto_auto_20px] gap-x-4 gap-y-1 rounded-xl border border-line px-4 py-3 text-sm tabular-nums">
          <span className="hud-label">{hud.lander ? (hud.lander.goal.type === 'ascent' ? 'Ascent' : 'Landing') : hud.rendezvous ? 'Meeting' : hud.field ? 'Flight' : hud.voyage ? 'Voyage' : hud.ext ? hud.ext.title : hud.landing ? 'Return' : hud.entry ? 'Entry' : hop ? 'Flight' : hud.pass ? 'Pass' : hud.predict ? 'Prediction' : hud.slot ? 'Station' : 'Final orbit'}</span>
          <span className="hud-label text-right">Flown</span>
          <span className="hud-label text-right">Goal</span>
          <span />
          {hud.lander ? (
            <LanderDebriefRows hud={hud} r={r} />
          ) : hud.rendezvous ? (
            <RendezvousRows hud={hud} r={r} />
          ) : hud.field ? (
            <FieldDebriefRows r={r} />
          ) : hud.voyage ? (
            <VoyageDebriefRows hud={hud} r={r} />
          ) : hud.ext ? (
            <ExtDebriefRows r={r} />
          ) : hud.landing ? (
            <LandingRows hud={hud} r={r} />
          ) : hud.entry ? (
            <EntryRows hud={hud} r={r} />
          ) : hop ? (
            <HopRows hud={hud} r={r} />
          ) : hud.pass ? (
            <PassRows hud={hud} r={r} />
          ) : hud.predict ? (
            <PredictRows hud={hud} r={r} />
          ) : hud.slot ? (
            <SlotRows hud={hud} r={r} />
          ) : (
            <OrbitRows hud={hud} r={r} />
          )}
        </div>

        <DialogFooter className="justify-between">
          <Button variant="ghost" onClick={closeDebrief}>
            Keep watching
          </Button>
          <div className="flex gap-2">
            <Button onClick={toDesign}>
              <Wrench /> Design
            </Button>
            <Button variant={win && next ? 'default' : 'primary'} onClick={restart}>
              <RotateCcw /> Retry
            </Button>
            {win && next && (
              <Button
                variant="primary"
                title={next.brief}
                onClick={() => {
                  setLevel(next.id)
                  toDesign()
                }}
              >
                Next · {next.id} {next.name} <ArrowRight />
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function winTitle(hud: FlightHud, fromOrbit: boolean): string {
  if (hud.lander) return landerWinTitle(hud)
  if (hud.rendezvous) return hud.rendezvous.dock ? `Docked with ${hud.rendezvous.targetName}` : `On station by ${hud.rendezvous.targetName}`
  if (hud.field) return hud.field.kind === 'l1' ? 'Stopped at L1' : hud.field.kind === 'halo' ? 'On station on the halo' : hud.field.kind === 'capture' ? 'In orbit about the Moon' : hud.field.kind === 'binary' ? 'In orbit about two suns' : 'On the chosen orbit'
  if (hud.voyage) return hud.voyage.goal.type === 'capture' ? `In orbit about ${hud.voyage.targetName}` : hud.voyage.goal.type === 'flyby' ? `Past ${hud.voyage.targetName}, turned toward the Sun` : `Past ${hud.voyage.targetName}`
  if (hud.ext?.winTitle) return hud.ext.winTitle
  if (hud.ext) return hud.ext.kind === 'sunsync' ? 'Sun-synchronous' : hud.ext.kind === 'molniya' ? 'Perigee frozen at 63.4°' : hud.ext.kind === 'decay' ? 'Back into the air in time' : `In orbit about ${hud.ext.bodyName ?? 'Gravis'}`
  if (hud.landing) return 'The booster is home'
  if (hud.entry) return hud.entry.target ? `Splashdown by the ${hud.entry.target.name.toLowerCase()}` : 'Splashdown'
  if (hud.target.type === 'altitude') return 'Space reached'
  if (hud.pass) return 'Over the site at dawn'
  if (hud.predict) return 'Prediction holds'
  if (hud.slot) return 'On station'
  return fromOrbit ? 'New orbit set' : 'Orbit reached'
}

function winText(hud: FlightHud, r: FlightResult): string {
  const ext = extWinText(r)
  if (ext) return ext
  if (hud.lander && r.lander) return landerWinText(hud, r.lander)
  if (hud.field && r.field) return `${r.field.rows.filter((x) => x.label !== 'Mission time').slice(-3).map((x) => `${x.label} ${x.value}`).join(' · ')}.`
  if (hud.rendezvous && r.rendezvous) {
    const v = r.rendezvous
    if (v.contact) return `The ports met at ${v.contact.closing.toFixed(3)} m/s, ${(v.contact.lateral * 100).toFixed(1)} cm off the line. The latches caught. ${v.rcsFuelKg.toFixed(2)} kg of hydrazine used.`
    return `Relay-1 holds ${v.rangeM.toFixed(1)} m from the aim point, moving ${v.speedMs.toFixed(3)} m/s relative to ${hud.rendezvous.targetName}. Δv ${v.dvSpent.toFixed(2)} m/s.`
  }
  if (hud.voyage && r.voyage) {
    const v = r.voyage
    const g = hud.voyage.goal
    const pass = v.periapsisAlt !== null ? `${Math.round(v.periapsisAlt / 1000).toLocaleString('en-US')} km` : '—'
    if (g.type === 'capture') return `Periapsis ${Math.round(r.peAlt / 1000).toLocaleString('en-US')} km, apoapsis ${Math.round(r.apAlt / 1000).toLocaleString('en-US')} km, for ${Math.round(v.dvSpent).toLocaleString('en-US')} m/s in all.`
    if (g.type === 'flyby') return `Lowest pass ${pass}; perihelion ${v.after ? v.after.perihelionAu.toFixed(3) : '—'} AU after the turn.`
    return `Lowest pass over ${hud.voyage.targetName} ${pass}, for ${Math.round(v.dvSpent).toLocaleString('en-US')} m/s in all.`
  }
  if (hud.landing && r.landing) {
    const l = r.landing
    const td = l.touchdown ? ` at ${l.touchdown.vertical.toFixed(1)} m/s` : ''
    const at = l.miss === null ? '' : ` ${l.miss.toFixed(1)} m from the pad's centre`
    return `Stage 1 touched down${td} and stands on its legs${at}, with ${Math.round(l.fuelLeft).toLocaleString('en-US')} kg of kerolox to spare.`
  }
  if (hud.entry && r.entry) {
    const e = r.entry
    const at = e.splashMs !== null ? `on the water at ${e.splashMs.toFixed(1)} m/s` : 'down'
    const miss = e.miss !== null && hud.entry.target ? `, ${(e.miss / 1000).toFixed(1)} km from the ${hud.entry.target.name.toLowerCase()}` : ''
    return `Wren is ${at}${miss}: peak ${e.peakG.toFixed(1)} g, ${e.heatLoadPct.toFixed(0)}% of the shield used.`
  }
  if (hud.target.type === 'altitude') return 'Above the line with the engines off.'
  if (hud.pass && r.passMiss !== null) return `Closest pass ${(r.passMiss / 1000).toFixed(1)} km from ${hud.pass.siteName}, inside the window.`
  if (hud.predict && r.prediction) return `${hud.predict.name} crossed ${hud.predict.crossAltitude / 1000} km ${Math.abs(r.prediction.error).toFixed(1)} s from your answer.`
  if (hud.slot && r.slot) return `Parked over ${fmtLon(r.slot.lonDeg, 3)}, drifting ${Math.abs(r.slot.driftDegPerDay).toFixed(3)}°/day.`
  return 'Every goal tolerance holds with the engines off.'
}

const km = (m: number) => (Number.isFinite(m) ? `${(m / 1000).toFixed(1)} km` : '—')

function precisionText(p: PrecisionResult): string {
  switch (p.metric) {
    case 'e':
      return `e = ${p.value < 10 ? p.value.toFixed(4) : '—'}`
    case 'apAltKm':
      return `peak ${Number.isFinite(p.value) ? p.value.toFixed(1) : '—'} km`
    case 'lossesKmS':
      return `losses ${p.value.toFixed(2)} km/s`
    case 'incErrorDeg':
      return `off by ${p.value.toFixed(2)}°`
    case 'apErrorKm':
      return `Ap off by ${Number.isFinite(p.value) ? p.value.toFixed(1) : '—'} km`
    case 'argpErrorDeg':
      return `ω off by ${Number.isFinite(p.value) ? p.value.toFixed(2) : '—'}°`
    case 'passMissKm':
      return `closest pass ${Number.isFinite(p.value) ? p.value.toFixed(1) : '—'} km`
    case 'predictErrorS':
      return Number.isFinite(p.value) ? `off by ${p.value.toFixed(1)} s` : 'working shown'
    case 'dvOverIdealPct':
      if (!Number.isFinite(p.value)) return '—'
      // No sign on a rounding-level zero (it reads "−0.00%").
      return Math.abs(p.value) < 0.005 ? 'on the ideal' : `${p.value >= 0 ? '+' : '−'}${Math.abs(p.value).toFixed(2)}% over ideal`
    case 'lonErrorDeg':
      return Number.isFinite(p.value) ? `off by ${p.value.toFixed(3)}°` : '—'
    case 'peakG':
      return Number.isFinite(p.value) ? `peak ${p.value.toFixed(2)} g` : '—'
    case 'heatLoadPct':
      return Number.isFinite(p.value) ? `${p.value.toFixed(0)}% of the shield` : '—'
    case 'canopyG':
      return Number.isFinite(p.value) ? `canopy peak ${p.value.toFixed(2)} g` : '—'
    case 'splashMs':
      return Number.isFinite(p.value) ? `${p.value.toFixed(2)} m/s at the water` : 'not down'
    case 'missKm':
      return Number.isFinite(p.value) ? `${p.value.toFixed(2)} km from the ship` : 'not down'
    case 'missM':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)} m from the pad's centre` : 'not down'
    case 'landingFuelKg':
      return Number.isFinite(p.value) ? `${Math.round(p.value).toLocaleString('en-US')} kg in the landing burn` : '—'
    case 'touchdownMs':
      return Number.isFinite(p.value) ? `${p.value.toFixed(2)} m/s at touchdown` : 'not down'
    case 'rangeM':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)} m from the hold point` : '—'
    case 'rcsFuelKg':
      return Number.isFinite(p.value) ? `${p.value.toFixed(2)} kg of RCS propellant` : '—'
    case 'lateralM':
      return Number.isFinite(p.value) ? `ports ${(p.value * 100).toFixed(1)} cm apart at contact` : 'no contact'
    case 'dvSpentKmS':
      return Number.isFinite(p.value) ? `${p.value.toFixed(3)} km/s spent` : '—'
    case 'c3OverMinPct':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)}% over the least C3` : '—'
    case 'perihelionAu':
      return Number.isFinite(p.value) ? `perihelion ${p.value.toFixed(3)} AU` : 'not out yet'
    case 'batteryPct':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)}% of the battery` : 'not down'
    case 'propellantKg':
      return Number.isFinite(p.value) ? `${Math.round(p.value).toLocaleString('en-US')} kg of propellant` : '—'
    case 'dvOverBestPct':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)}% over the planner's best` : '—'
    case 'trimDvMs':
      return Number.isFinite(p.value) ? `${p.value.toFixed(2)} m/s of trims` : '—'
    case 'lowEnergy':
      return p.value === 0 ? 'low-energy route' : 'Hohmann route'
    case 'insideCriticalPct':
      return Number.isFinite(p.value) ? (p.value < 0 ? `${(-p.value).toFixed(1)}% outside the critical radius` : `${p.value.toFixed(1)}% inside the critical radius`) : '—'
    case 'radiusOverCriticalPct':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)}% outside the critical radius` : '—'
    case 'transferDays':
      return Number.isFinite(p.value) ? `${p.value.toFixed(1)} d in transfer` : '—'
    // Act XIII.
    case 'slotErrorDeg':
      return Number.isFinite(p.value) ? `worst slot off by ${p.value.toFixed(3)}°` : '—'
    case 'dockMs':
      return Number.isFinite(p.value) ? `docked at ${p.value.toFixed(3)} m/s` : 'not docked'
    case 'apoErrorPct':
      return Number.isFinite(p.value) ? `apoapsis ${p.value.toFixed(1)}% off the plan` : '—'
    case 'tourDvMs':
      return Number.isFinite(p.value) ? `${Math.round(p.value).toLocaleString('en-US')} m/s spent` : '—'
    default:
      return extPrecisionText(p) ?? '—'
  }
}

function HopRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const t = hud.target
  return (
    <>
      <Row label="Peak (apoapsis)" value={km(r.apAlt)} goal={`≥ ${km(t.altitude)}`} ok={r.goal?.ap} />
      <Row label="Δv used" value={`${fmtKms(hud.dvSpent)} km/s`} goal={`Need ${fmtKms(hud.need)}`} ok={undefined} />
      <LossRow hud={hud} r={r} />
    </>
  )
}

function OrbitRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const t = hud.target
  const goal = r.goal
  return (
    <>
      <Row label="Apoapsis" value={km(r.apAlt)} goal={`${km(t.apoapsis)} ± ${t.tolerance / 1000}`} ok={goal?.ap} />
      <Row label="Periapsis" value={r.peAlt < 0 ? 'sub-orbital' : km(r.peAlt)} goal={`${km(t.periapsis)} ± ${t.tolerance / 1000}`} ok={goal?.pe} />
      <Row label="Eccentricity" value={r.e < 10 ? r.e.toFixed(4) : '—'} goal={t.eMax === null ? 'any' : `< ${t.eMax}`} ok={goal?.e} />
      {t.argpDeg !== null && (
        <Row label="Arg. of periapsis ω" value={r.e > 0.005 ? `${r.argpDeg.toFixed(1)}°` : 'circular'} goal={`${t.argpDeg}° ± ${t.argpTolerance}`} ok={goal?.argp} />
      )}
      {t.maxBurns !== null && <Row label="Burns" value={String(r.burns)} goal={`≤ ${t.maxBurns}`} ok={goal?.burns} />}
      {r.route && (
        <>
          <Row label="Turn-around (Ap)" value={`${Math.round((r.route.rb - R_EARTH) / 1000).toLocaleString('en-US')} km`} goal="your plan" ok={undefined} />
          <Row label="Δv spent" value={`${fmtKms(r.route.dvSpent, 3)} km/s`} goal={`ideal ${fmtKms(r.route.ideal, 3)} · Hohmann ${fmtKms(r.route.hohmann, 3)}`} ok={undefined} />
        </>
      )}
      <Row
        label="Inclination"
        value={`${r.inclinationDeg.toFixed(2)}°`}
        goal={t.inclinationDeg === null ? 'any' : `${t.inclinationDeg}° ± ${t.inclinationTolerance}`}
        ok={goal?.inc}
      />
      <LossRow hud={hud} r={r} />
    </>
  )
}

function PassRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const p = hud.pass!
  return (
    <>
      <Row label={`Closest to ${p.siteName}`} value={r.passMiss === null ? '—' : km(r.passMiss)} goal={`≤ ${km(p.missLimit)}`} ok={r.goal?.pass} />
      <Row
        label="Pass time"
        value={r.passT === null ? '—' : fmtHour(p.localStart + ((r.passT - p.windowStart) / (p.windowEnd - p.windowStart)) * (p.localEnd - p.localStart))}
        goal={`${fmtHour(p.localStart)}–${fmtHour(p.localEnd)}`}
        ok={r.passT === null ? false : r.passT >= p.windowStart && r.passT <= p.windowEnd}
      />
      <Row label="Periapsis" value={r.peAlt < 0 ? 'sub-orbital' : km(r.peAlt)} goal="above the air" ok={r.goal?.pe} />
      <Row label="Δv used" value={`${hud.dvSpent.toFixed(1)} m/s`} goal={`Need ${hud.need.toFixed(1)}`} ok={undefined} />
    </>
  )
}

function SlotRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const g = hud.slot!
  const s = r.slot
  const t = hud.target
  return (
    <>
      <Row label="Longitude" value={s ? fmtLon(s.lonDeg, 3) : '—'} goal={`${fmtLon(g.lonGoalDeg, 0)} ± ${g.lonTolDeg}`} ok={r.goal?.lon} />
      <Row label="Drift" value={s ? `${Math.abs(s.driftDegPerDay).toFixed(3)}°/day` : '—'} goal={`≤ ${g.driftMaxDegDay}`} ok={r.goal?.drift} />
      <Row label="Eccentricity" value={r.e < 10 ? r.e.toFixed(5) : '—'} goal={t.eMax === null ? 'any' : `< ${t.eMax}`} ok={r.goal?.e} />
      <Row label="Inclination" value={`${r.inclinationDeg.toFixed(3)}°`} goal="equatorial" ok={r.goal?.inc} />
      {t.maxBurns !== null && <Row label="Burns" value={String(r.burns)} goal={`≤ ${t.maxBurns}`} ok={r.goal?.burns} />}
      {s && (
        <>
          <Row label="Drift orbit" value={`${s.revs} ${s.revs === 1 ? 'day' : 'days'}`} goal="your plan" ok={undefined} />
          <Row label="Δv spent" value={`${s.dvSpent.toFixed(1)} m/s`} goal={`ideal ${s.ideal.toFixed(1)}`} ok={undefined} />
        </>
      )}
      <LossRow hud={hud} r={r} />
    </>
  )
}

function PredictRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const d = hud.predict!
  const pr = r.prediction
  return (
    <>
      <Row label="Your answer" value={pr ? fmtMinSec(pr.lockedMet) : '—'} goal="" ok={undefined} />
      <Row label={`Crossed ${d.crossAltitude / 1000} km`} value={pr ? fmtMinSec(pr.crossingMet) : '—'} goal="" ok={undefined} />
      <Row label="Error" value={pr ? `${pr.error >= 0 ? '+' : '−'}${Math.abs(pr.error).toFixed(1)} s` : '—'} goal={`± ${d.tolerance} s`} ok={r.goal?.predict} />
    </>
  )
}

function EntryRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const h = hud.entry!
  const e = r.entry
  if (!e) return null
  const t = h.target
  const torn = e.torn.length ? e.torn.map((c) => (c === 'drogue' ? 'drogues' : 'mains')).join(', ') : 'none'
  return (
    <>
      <Row label="Retro burn" value={`${Math.round(e.retroDv)} m/s`} goal="your load" ok={undefined} />
      <Row label="γ at 120 km" value={e.entryGammaDeg === null ? '—' : `${e.entryGammaDeg.toFixed(2)}°`} goal="the corridor" ok={undefined} />
      <Row label="Peak deceleration" value={`${e.peakG.toFixed(2)} g`} goal={`≤ ${h.gMax} g`} ok={r.goal?.g} />
      <Row
        label="Heat load"
        value={`${(e.heatLoad / 1e6).toFixed(1)} MJ/m²`}
        goal={`≤ ${(h.heatBudget / 1e6).toFixed(0)} (${e.heatLoadPct.toFixed(0)}%)`}
        ok={r.goal?.heat}
      />
      <Row label="Peak heat flux" value={`${(e.peakHeatFlux / 1e3).toFixed(0)} kW/m²`} goal="" ok={undefined} />
      <Row label="Canopy jolt" value={e.canopyG > 0 ? `${e.canopyG.toFixed(2)} g` : '—'} goal={`torn: ${torn}`} ok={undefined} />
      <Row label="Splashdown" value={e.splashMs === null ? '—' : `${e.splashMs.toFixed(2)} m/s`} goal={`≤ ${h.splashMax} m/s`} ok={r.goal?.splash} />
      {t && <Row label={`From the ${t.name.toLowerCase()}`} value={e.miss === null ? '—' : km(e.miss)} goal={`≤ ${km(t.radius)}`} ok={r.goal?.target} />}
    </>
  )
}

/** Act V: the meeting as flown: where the chaser ended, what it spent, and the plan or the contact. */
function RendezvousRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const h = hud.rendezvous!
  const v = r.rendezvous
  if (!v) return null
  const c = v.contact
  const L = h.dock?.limits
  const over = v.idealDv > 0 ? ((v.dvSpent - v.idealDv) / v.idealDv) * 100 : null
  const idealLabel = v.mode === 'lambert' ? 'porkchop min' : v.mode === 'nav' ? 'cheapest' : 'ideal'
  return (
    <>
      {c && L ? (
        <>
          <Row label="Closing speed" value={`${c.closing.toFixed(3)} m/s`} goal={`${L.closingMin}–${L.closingMax} m/s`} ok={c.closing >= L.closingMin && c.closing <= L.closingMax} />
          <Row label="Off the centre line" value={`${(c.lateral * 100).toFixed(1)} cm`} goal={`< ${L.lateralMax * 100} cm`} ok={c.lateral <= L.lateralMax} />
          <Row label="Tilt" value={`${c.angleDeg.toFixed(2)}°`} goal={`< ${L.angleMaxDeg}°`} ok={c.angleDeg <= L.angleMaxDeg} />
        </>
      ) : h.dock ? (
        <Row label="Contact" value="none" goal={`within ${Math.round(h.withinS / 60)} min`} ok={false} />
      ) : (
        <>
          <Row label="To the hold point" value={fmtRel(v.rangeM)} goal={`≤ ${h.rangeMax} m`} ok={r.goal?.range} />
          <Row label="Speed relative to it" value={`${v.speedMs.toFixed(3)} m/s`} goal={`≤ ${h.speedMax} m/s`} ok={r.goal?.relSpeed} />
        </>
      )}
      <Row label="Δv spent" value={`${v.dvSpent.toFixed(2)} m/s`} goal={`${idealLabel} ${v.idealDv.toFixed(2)}${over !== null ? ` · ${over >= 0 ? '+' : '−'}${Math.abs(over).toFixed(1)}%` : ''}`} ok={undefined} />
      <Row label="RCS propellant" value={`${v.rcsFuelKg.toFixed(2)} kg`} goal="" ok={undefined} />
      {v.mode === 'phasing' && <Row label="Revolutions" value={`${v.revs}`} goal="" ok={undefined} />}
      {v.mode === 'lambert' && <Row label="Left · flew" value={`T+${(v.departS / 60).toFixed(1)} · ${(v.tofS / 60).toFixed(1)} min`} goal={`plan ${v.planDv.toFixed(1)} m/s`} ok={undefined} />}
      {v.nav && (
        <Row
          label="Estimate at the burn"
          value={v.nav.errorAtBurn === null ? '—' : `${v.nav.errorAtBurn.toFixed(1)} m off`}
          goal={v.nav.sigmaPosAtBurn === null ? '' : `σ ${v.nav.sigmaPosAtBurn.toFixed(1)} m · ${v.nav.count} fixes`}
          ok={undefined}
        />
      )}
      {v.mode === 'dock' && <Row label="Approach speed" value={`${v.approachMs.toFixed(2)} m/s`} goal="" ok={undefined} />}
      <Row label="Closest to the target" value={fmtRel(v.closest)} goal="" ok={undefined} />
    </>
  )
}

function LandingRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const h = hud.landing!
  const l = r.landing
  if (!l) return null
  const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`
  const td = l.touchdown
  return (
    <>
      <Row label="Boostback" value={`${Math.round(l.boostback.dv)} m/s`} goal={kg(l.boostback.fuel)} ok={undefined} />
      <Row label="Entry burn" value={`${Math.round(l.entry.dv)} m/s`} goal={kg(l.entry.fuel)} ok={undefined} />
      <Row label="Landing burn" value={`${Math.round(l.landing.dv)} m/s`} goal={kg(l.landing.fuel)} ok={undefined} />
      <Row label="Lit at" value={l.landingAlt === null ? 'never' : `${Math.round(l.landingAlt).toLocaleString('en-US')} m`} goal={`plan ${Math.round(h.landingAltPlan).toLocaleString('en-US')} m`} ok={undefined} />
      {l.stoppedAlt !== null && <Row label="Stopped in the air" value={`${Math.round(l.stoppedAlt)} m up`} goal="at the ground" ok={false} />}
      <Row label="Touchdown, down" value={td ? `${td.vertical.toFixed(2)} m/s` : '—'} goal={`≤ ${h.limits.vertical} m/s`} ok={td ? td.vertical <= h.limits.vertical : undefined} />
      <Row label="Touchdown, sideways" value={td ? `${td.horizontal.toFixed(2)} m/s` : '—'} goal={`≤ ${h.limits.horizontal} m/s`} ok={td ? td.horizontal <= h.limits.horizontal : undefined} />
      <Row label="Tilt" value={td ? `${td.tiltDeg.toFixed(1)}°` : '—'} goal={`≤ ${h.limits.tiltDeg}°`} ok={td ? td.tiltDeg <= h.limits.tiltDeg : undefined} />
      <Row label="From the pad's centre" value={l.miss === null ? '—' : `${l.miss.toFixed(1)} m`} goal={`≤ ${h.padRadius} m`} ok={l.miss === null ? undefined : l.miss <= h.padRadius} />
      <Row label="Kerolox left" value={kg(l.fuelLeft)} goal="" ok={undefined} />
      <Row label="Peak load · peak q" value={`${l.peakG.toFixed(1)} g · ${(l.peakQ / 1000).toFixed(1)} kPa`} goal="" ok={undefined} />
    </>
  )
}

function LossRow({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const total = r.losses.gravity + r.losses.drag + r.losses.steering
  const limit = hud.lossLimit
  // A satellite's losses are fractions of a m/s.
  const small = hud.stages.sat.present
  const f = (x: number) => (small ? fmtSmallMs(x) : fmtKms(x))
  return (
    <>
      <span className="pt-1 text-muted">{hud.startsInOrbit ? 'Burn losses' : 'Ascent losses'}</span>
      <span className="pt-1 text-right">
        {f(total)} {small ? 'm/s' : 'km/s'}
      </span>
      <span className="pt-1 text-right text-muted">{limit !== null ? `limit ${f(limit)}` : `budget ${f(hud.lossAllowance)}`}</span>
      <span className="flex items-center pt-1">
        {limit === null ? null : total <= limit ? <Check className="size-3.5" /> : <X className="size-3.5 text-red" />}
      </span>
    </>
  )
}

function Criterion({ ok, star, children }: { ok: boolean; star: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5">
      <span className={cn('flex size-5 items-center justify-center rounded-full', ok ? 'bg-emerald' : 'bg-fill')}>
        {ok ? <Check className="size-3" /> : <X className="size-3 text-muted" />}
      </span>
      <span className="w-12 shrink-0 font-semibold">{star}</span>
      <span>{children}</span>
    </li>
  )
}

function Row({ label, value, goal, ok }: { label: string; value: string; goal: string; ok: boolean | undefined }) {
  return (
    <>
      <span>{label}</span>
      <span className="text-right">{value}</span>
      <span className="text-right text-muted">{goal}</span>
      <span className="flex items-center">{ok === undefined ? null : ok ? <Check className="size-3.5" /> : <X className="size-3.5 text-red" />}</span>
    </>
  )
}
