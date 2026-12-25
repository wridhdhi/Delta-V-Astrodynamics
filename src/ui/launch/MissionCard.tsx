import { useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import type { FlightHud } from '@/game/hud'
import { R_EARTH } from '@/sim/constants'
import { levelSites, siteReachesGoal, type LaunchSite, type LevelMeta } from '@/game/levels'
import type { FlightPhase } from '@/game/session'
import { cn } from '@/lib/utils'
import { useApp } from '@/store/app'
import { useFlight } from '@/store/flight'
import { fmtClock, fmtHour, fmtKm, fmtKms, fmtLat, fmtLon, fmtMinSec, parseMinSec } from '../format'
import { ProgressLine } from './parts'
import { VoyageRows } from './VoyageRows'
import { ExtRows } from './ExtRows'
import { LanderRows } from './LanderPanels'
import { FieldRows } from './FieldRows'
import { useWorkingOpen } from '@/store/working'

const STATUS: Record<FlightPhase, { label: string } & Pick<BadgeProps, 'tone' | 'dot'>> = {
  prelaunch: { label: 'On pad', dot: 'ink' },
  burning: { label: 'In progress', dot: 'blue' },
  coasting: { label: 'In progress', dot: 'blue' },
  orbit: { label: 'In orbit', dot: 'emerald' },
  aborted: { label: 'Aborted', tone: 'red' },
  crashed: { label: 'Failed', tone: 'red' },
}

export function MissionCard({ hud }: { hud: FlightHud }) {
  const level = useFlight((s) => s.session?.level)
  const restart = useFlight((s) => s.restart)
  const r = hud.result
  const status = r ? (r.outcome === 'success' ? { label: 'Goal met', dot: 'emerald' as const, tone: undefined } : { label: 'Failed', tone: 'red' as const, dot: undefined }) : STATUS[hud.phase]
  const showRestart = hud.over || hud.payload.status === 'deployed' || r !== null
  const launched = hud.phase !== 'prelaunch'
  const sites = level ? levelSites(level) : []

  return (
    <section className="flex h-[200px] flex-col gap-3 p-4" aria-label="Mission">
      <div className="flex items-center justify-between">
        <h2 className="truncate text-md font-semibold">
          Mission · {level?.id} {level?.name ?? '—'}
        </h2>
        <div className="flex shrink-0 items-center gap-1.5">
          {showRestart && (
            <Button size="sm" variant="ghost" className="h-[22px] px-2" onClick={restart}>
              <RotateCcw /> Restart
            </Button>
          )}
          <Badge tone={status.tone} dot={status.dot}>
            {status.label}
          </Badge>
        </div>
      </div>
      {level && sites.length > 1 && !launched ? (
        <SitePicker level={level} sites={sites} current={hud.site} />
      ) : (
        <p className="truncate text-xs text-muted" title={level?.text}>
          {planLine(hud) ?? (
            <>
              {sites.length > 1 ? `${hud.site.name} · ${fmtLat(hud.site.latitudeDeg)} · ` : ''}
              {level?.brief}
            </>
          )}
        </p>
      )}
      {hud.lander ? (
        <LanderRows hud={hud} />
      ) : hud.rendezvous ? (
        <RendezvousRows hud={hud} />
      ) : hud.field ? (
        <FieldRows hud={hud} />
      ) : hud.voyage ? (
        <VoyageRows hud={hud} />
      ) : hud.ext ? (
        <ExtRows hud={hud} />
      ) : hud.landing ? (
        <LandingRows hud={hud} />
      ) : hud.entry ? (
        <EntryRows hud={hud} />
      ) : hud.target.type === 'altitude' ? (
        <HopRows hud={hud} />
      ) : hud.pass ? (
        <PassRows hud={hud} />
      ) : hud.slot ? (
        <SlotRows hud={hud} />
      ) : hud.predict ? (
        <PredictRows hud={hud} />
      ) : (
        <OrbitRows hud={hud} launched={launched} />
      )}
    </section>
  )
}

/** Before launch on a level with a choice of pads: pick one. The pad moves with the choice. */
function SitePicker({ level, sites, current }: { level: LevelMeta; sites: LaunchSite[]; current: LaunchSite }) {
  const setSite = useApp((s) => s.setSite)
  const reachable = siteReachesGoal(level, current)
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-muted">Site</span>
      <Select value={current.id} onValueChange={(id) => setSite(level.id, id)}>
        <SelectTrigger className="h-6 min-w-0 flex-1" aria-label="Launch site">
          <span className="truncate">
            {current.name} · {fmtLat(current.latitudeDeg)}
          </span>
        </SelectTrigger>
        <SelectContent>
          {sites.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name} · {fmtLat(s.latitudeDeg)}
              {siteReachesGoal(level, s) ? '' : ' · too far north'}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className={cn('whitespace-nowrap', reachable ? 'text-muted' : 'font-semibold text-red')} title="A direct ascent reaches i ≥ |latitude|">
        {reachable ? 'i reachable' : `i ≥ ${Math.abs(current.latitudeDeg).toFixed(1)}°`}
      </span>
    </div>
  )
}

function HopRows({ hud }: { hud: FlightHud }) {
  const target = hud.target.altitude
  const km = (m: number) => Math.max(0, m / 1000).toFixed(1)
  const ap = Number.isFinite(hud.apAlt) ? hud.apAlt : Infinity
  return (
    <>
      <Row label="Altitude" value={`${km(hud.alt)} / ${target / 1000} km`}>
        <ProgressLine value={hud.alt / target} tone={hud.goal?.alt ? 'emerald' : 'ink'} />
      </Row>
      <Row label="Apoapsis · peak" value={Number.isFinite(ap) ? `${km(ap)} / ${target / 1000} km` : 'escape'}>
        <ProgressLine value={ap / target} tone={ap >= target ? 'emerald' : 'ink'} />
      </Row>
      <Row label="Δv used" value={`${fmtKms(hud.dvSpent)} / ${fmtKms(hud.need)} km/s Need`}>
        <ProgressLine value={hud.need > 0 ? hud.dvSpent / hud.need : 0} tone="ink" />
      </Row>
    </>
  )
}

function OrbitRows({ hud, launched }: { hud: FlightHud; launched: boolean }) {
  const { apoapsis, periapsis, tolerance, inclinationDeg, inclinationTolerance, maxBurns } = hud.target
  const km = (m: number) => Math.round(m / 1000)
  const goalText = (t: number) => `${km(t).toLocaleString('en-US')}${tolerance >= 20_000 ? ` ± ${km(tolerance)}` : ''} km`
  const within = (m: number, t: number) => Math.abs(m - t) <= tolerance
  const escape = !Number.isFinite(hud.apAlt)
  const subOrbital = hud.peAlt < 0
  return (
    <>
      <Row
        label="Apoapsis"
        value={escape ? `escape / ${goalText(apoapsis)}` : `${km(Math.max(0, hud.apAlt)).toLocaleString('en-US')} / ${goalText(apoapsis)}`}
      >
        <ProgressLine value={escape ? 1 : hud.apAlt / apoapsis} tone={!escape && within(hud.apAlt, apoapsis) ? 'emerald' : 'ink'} />
      </Row>
      <Row
        label="Periapsis"
        value={subOrbital ? `sub-orbital / ${goalText(periapsis)}` : `${km(hud.peAlt).toLocaleString('en-US')} / ${goalText(periapsis)}`}
        muted={subOrbital}
      >
        <ProgressLine value={subOrbital ? 0 : hud.peAlt / periapsis} tone={within(hud.peAlt, periapsis) ? 'emerald' : 'ink'} />
      </Row>
      {hud.target.argpDeg !== null ? (
        <ArgpRow hud={hud} />
      ) : maxBurns !== null ? (
        <Row label="Burns" value={`${hud.burns} / ${maxBurns}${hud.burning ? ' · burning' : ''}`} warn={hud.burns > maxBurns}>
          <ProgressLine value={hud.burns / maxBurns} tone={hud.burns > maxBurns ? 'red' : hud.burning ? 'orange' : 'ink'} tick={1} />
        </Row>
      ) : inclinationDeg !== null ? (
        <Row
          label="Inclination"
          value={`${launched ? hud.inclinationDeg.toFixed(2) : '—'}° / ${inclinationDeg.toFixed(1)}° ± ${inclinationTolerance}`}
        >
          <ProgressLine
            value={launched ? Math.max(0, 1 - Math.abs(hud.inclinationDeg - inclinationDeg) / Math.max(inclinationDeg, 1)) : 0}
            tone={launched && Math.abs(hud.inclinationDeg - inclinationDeg) <= inclinationTolerance ? 'emerald' : 'ink'}
          />
        </Row>
      ) : hud.lossLimit !== null ? (
        <Row label="Ascent losses" value={`${fmtKms(hud.lossTotal)} / limit ${fmtKms(hud.lossLimit)} km/s`} warn={hud.lossTotal > 0.9 * hud.lossLimit}>
          <ProgressLine value={hud.lossTotal / hud.lossLimit} tone={hud.lossTotal > hud.lossLimit ? 'red' : 'ink'} tick={1} />
        </Row>
      ) : (
        <Row label="Inclination" value={`${launched ? hud.inclinationDeg.toFixed(2) : '—'}° · any`}>
          <ProgressLine value={0} tone="ink" />
        </Row>
      )}
    </>
  )
}

/** Entry (Act IV): perigee until the air, then the deceleration and the heat against their limits; the ship or the water last. */
function EntryRows({ hud }: { hud: FlightHud }) {
  const e = hud.entry!
  const started = e.inAir || e.splashed || e.peakG > 0
  const t = e.target
  return (
    <>
      {started ? (
        <Row label="Deceleration" value={`${e.g.toFixed(1)} g · peak ${e.peakG.toFixed(1)} / ${e.gMax} g`} warn={e.peakG > 0.9 * e.gMax}>
          <ProgressLine value={e.peakG / e.gMax} tone={e.peakG > e.gMax ? 'red' : e.g > 0.5 ? 'orange' : 'ink'} tick={1} />
        </Row>
      ) : (
        <Row label="Perigee" value={hud.peAlt < 0 ? `${fmtKm(hud.peAlt)} km · below the surface` : `${fmtKm(hud.peAlt)} km · still in orbit`}>
          <ProgressLine value={Math.max(0, Math.min(1, 1 - hud.peAlt / Math.max(1, hud.apAlt)))} tone={hud.peAlt < 100_000 ? 'emerald' : 'ink'} />
        </Row>
      )}
      <Row
        label="Heat load"
        value={`${(e.heatLoad / 1e6).toFixed(1)} / ${(e.heatBudget / 1e6).toFixed(0)} MJ/m² · q̇ ${(e.heatFlux / 1e3).toFixed(0)} kW/m²`}
        warn={e.heatLoad > 0.9 * e.heatBudget}
      >
        <ProgressLine value={e.heatLoad / e.heatBudget} tone={e.heatLoad > e.heatBudget ? 'red' : e.heatFlux > 1e4 ? 'orange' : 'ink'} tick={1} />
      </Row>
      {t ? (
        <Row
          label={e.splashed ? 'Missed the ship by' : `Ship ${fmtKm(t.rangeToGo)} km · miss`}
          value={`${t.miss === null ? '—' : `${fmtKm(t.miss)} km`} / ≤ ${fmtKm(t.radius)} km`}
          warn={e.splashed && t.miss !== null && t.miss > t.radius}
        >
          <ProgressLine value={t.miss === null ? 0 : 1 - Math.min(1, t.miss / (4 * t.radius))} tone={t.miss !== null && t.miss <= t.radius ? 'emerald' : 'ink'} tick={0.75} />
        </Row>
      ) : (
        <Row
          label="Splashdown"
          value={e.splashSpeed !== null ? `${e.splashSpeed.toFixed(1)} m/s / ≤ ${e.splashMax}` : `≤ ${e.splashMax} m/s · canopies ${e.chutes.filter((c) => c.phase === 'open' || c.phase === 'cut').length}/2`}
          warn={e.splashSpeed !== null && e.splashSpeed > e.splashMax}
        >
          <ProgressLine value={e.splashed ? 1 : e.chutes.filter((c) => c.phase === 'open' || c.phase === 'cut').length / 2} tone={e.splashed ? (e.splashSpeed !== null && e.splashSpeed <= e.splashMax ? 'emerald' : 'red') : 'ink'} />
        </Row>
      )}
    </>
  )
}

/** Metres near the pad, kilometres far from it. */
const fmtDist = (m: number) => (m < 100 ? `${m.toFixed(1)} m` : m < 10_000 ? `${Math.round(m).toLocaleString('en-US')} m` : `${fmtKm(m)} km`)

/** Booster Back: the impact point against the pad, the landing burn against the fall, then the touchdown. */
function LandingRows({ hud }: { hud: FlightHud }) {
  const l = hud.landing!
  const td = l.touchdown
  const miss = l.landed || td ? l.toPad : l.predictedMiss
  const lim = l.limits
  const lit = l.landingAlt !== null
  // The stopping height matters on the last few kilometres (above, the air and the entry burn still slow it).
  const stop = l.stopHeight !== null && hud.alt < 10_000 ? l.stopHeight : null
  const late = stop !== null && !lit && stop > hud.alt
  return (
    <>
      <Row
        label={l.landed || td ? "From the pad's centre" : 'Impact point to pad'}
        value={`${miss === null ? '—' : fmtDist(miss)} / ≤ ${l.padRadius} m`}
        warn={(l.landed || td !== null) && miss !== null && miss > l.padRadius}
      >
        <ProgressLine value={miss === null ? 0 : 1 - Math.min(1, miss / (4 * l.padRadius))} tone={miss !== null && miss <= l.padRadius ? 'emerald' : 'ink'} tick={0.75} />
      </Row>
      <Row
        label={lit ? `Burn lit at ${Math.round(l.landingAlt!).toLocaleString('en-US')} m` : `Burn plan ${Math.round(l.landingAltPlan).toLocaleString('en-US')} m`}
        value={l.stoppedAlt !== null ? `stopped ${Math.round(l.stoppedAlt)} m up` : stop !== null ? `full-thrust stop ${fmtDist(stop)}` : '—'}
        warn={late || l.stoppedAlt !== null}
      >
        <ProgressLine value={stop !== null && hud.alt > 0 ? stop / hud.alt : lit ? 1 : 0} tone={late ? 'red' : l.burn === 'landing' ? 'orange' : 'ink'} tick={1} />
      </Row>
      <Row
        label="Touchdown"
        value={
          td
            ? `${td.vertical.toFixed(1)} m/s · ${td.horizontal.toFixed(1)} side · ${td.tiltDeg.toFixed(1)}°`
            : `≤ ${lim.vertical} m/s · ≤ ${lim.horizontal} side · ≤ ${lim.tiltDeg}°`
        }
        warn={td !== null && !l.landed}
      >
        <ProgressLine value={td ? 1 : lit && l.landingAlt! > 0 ? 1 - hud.alt / l.landingAlt! : 0} tone={l.landed ? 'emerald' : td ? 'red' : 'ink'} />
      </Row>
    </>
  )
}

/** Act V: range to the target and the aim point, the filter or the ports, relative speed and the RCS propellant. */
function RendezvousRows({ hud }: { hud: FlightHud }) {
  const rv = hud.rendezvous!
  const d = rv.dock
  const nav = rv.nav
  const r = hud.result
  return (
    <>
      <Row label={`Range to ${rv.targetName}`} value={`${fmtDist(rv.range)} · ${rv.rangeRate >= 0 ? 'opening' : 'closing'} ${Math.abs(rv.rangeRate).toFixed(rv.range < 10_000 ? 2 : 1)} m/s`}>
        <ProgressLine value={rv.range > 0 ? 1 - Math.min(1, Math.log10(Math.max(1, rv.range)) / 7) : 1} tone={r?.outcome === 'success' ? 'emerald' : 'ink'} />
      </Row>
      {d ? (
        <Row label={d.contact ? (d.contact.captured ? 'Docked · latched' : 'Contact · no capture') : 'Port gap · closing'} value={d.contact ? `${d.contact.closing.toFixed(3)} m/s · ${(d.contact.lateral * 100).toFixed(1)} cm · ${d.contact.angleDeg.toFixed(2)}°` : `${fmtDist(Math.max(0, d.gap))} · ${d.closing.toFixed(3)} m/s · off ${(d.lateral * 100).toFixed(1)} cm`} warn={d.contact !== null && !d.contact.captured}>
          <ProgressLine value={d.contact ? 1 : 1 - Math.min(1, Math.max(0, d.gap) / 200)} tone={d.contact?.captured ? 'emerald' : d.closing > d.limits.closingMax && d.gap < 10 ? 'red' : 'ink'} />
        </Row>
      ) : nav ? (
        <Row label={`Estimate · ${nav.count} fixes`} value={`σ ${nav.sigmaPos.toFixed(1)} m · ${(nav.sigmaVel * 100).toFixed(1)} cm/s`}>
          <ProgressLine value={1 - Math.min(1, Math.log10(Math.max(1, nav.sigmaPos)) / 3)} tone={nav.sigmaPos < rv.rangeMax ? 'emerald' : 'ink'} />
        </Row>
      ) : null}
      {d ? (
        <Row label="Contact limits" value={`${d.limits.closingMin}–${d.limits.closingMax} m/s · < ${d.limits.lateralMax * 100} cm · < ${d.limits.angleMaxDeg}°`}>
          <ProgressLine value={Math.min(1, Math.max(0, d.closing) / d.limits.closingMax)} tone={d.closing > d.limits.closingMax && d.gap < 10 ? 'red' : d.closing >= d.limits.closingMin && d.closing <= d.limits.closingMax ? 'emerald' : 'ink'} />
        </Row>
      ) : (
        <Row label={`Hold point · ≤ ${fmtDist(rv.rangeMax)}, ${rv.speedMax} m/s`} value={`${fmtDist(rv.toHold)} · ${rv.mode === 'phasing' ? `${rv.phaseDeg.toFixed(2)}° ahead` : `${rv.speedToHold.toFixed(rv.speedToHold < 10 ? 3 : 1)} m/s`}`}>
          <ProgressLine value={rv.toHold <= rv.rangeMax ? 1 : 1 - Math.min(1, Math.log10(rv.toHold / rv.rangeMax) / 4)} tone={rv.toHold <= rv.rangeMax ? 'emerald' : 'ink'} />
        </Row>
      )}
      <Row label="RCS propellant" value={`${rv.rcsUsed.toFixed(2)} kg used · ${rv.fuelLeft.toFixed(1)} kg left`}>
        <ProgressLine value={rv.fuelLeft / Math.max(1e-9, rv.fuelLeft + rv.rcsUsed)} tone={rv.burning ? 'orange' : 'ink'} />
      </Row>
    </>
  )
}

/** The plan autopilot's next burn, in place of the brief while it waits or burns. */
function planLine(hud: FlightHud): string | null {
  const rv = hud.rendezvous
  if (rv) {
    if (hud.result || !rv.next) return rv.manual ? 'RCS by hand · Y/N fore-aft · U/M up-down · O/L sideways' : null
    if (rv.burning) return `${rv.next} · burning${rv.vgo !== null ? ` · ${rv.vgo.toFixed(2)} m/s to go` : ''}`
    if (rv.nextAt !== null) return `${rv.next} in ${fmtClock(Math.max(0, rv.nextAt - hud.t))}${rv.vgo !== null ? ` · Δv ${rv.vgo.toFixed(rv.vgo < 10 ? 2 : 1)} m/s` : ''}`
    return rv.next
  }
  const p = hud.plan
  if (!p || p.index >= p.total || hud.result) return null
  const head = `Burn ${p.index + 1}/${p.total} ${p.at}`
  if (p.nextBurnIn !== null) return `${head} · in ${fmtClock(p.nextBurnIn)} · Δv ${Math.round(p.dv)} m/s`
  return hud.autopilot.flying && hud.burning ? `${head} · burning` : null
}

/** Six Numbers: where periapsis sits (ω), with the burn count. */
function ArgpRow({ hud }: { hud: FlightHud }) {
  const { argpDeg, argpTolerance, maxBurns } = hud.target
  const target = argpDeg!
  // ω is undefined on a circular orbit: there is no periapsis to point at yet.
  const defined = hud.e > 0.005
  const err = defined ? Math.abs(((hud.argpDeg - target + 540) % 360) - 180) : 180
  const burns = maxBurns !== null ? ` · burns ${hud.burns}/${maxBurns}` : ''
  return (
    <Row label="Arg. of periapsis ω" value={`${defined ? `${hud.argpDeg.toFixed(1)}°` : 'circular'} / ${target}° ± ${argpTolerance}${burns}`} warn={maxBurns !== null && hud.burns > maxBurns}>
      <ProgressLine value={defined ? 1 - err / 180 : 0} tone={defined && err <= argpTolerance ? 'emerald' : 'ink'} />
    </Row>
  )
}

/** Ground Track: the window, the miss the orbit gives now, the phasing Δv. */
function PassRows({ hud }: { hud: FlightHud }) {
  const p = hud.pass!
  const t = hud.t
  const before = t < p.windowStart
  const open = !before && !p.done && t <= p.windowEnd
  const windowText = before ? `in ${fmtClock(p.windowStart - t)}` : open ? `open · ${fmtClock(p.windowEnd - t)} left` : 'closed'
  const miss = p.predicted ?? (p.best !== null ? { distance: p.best, side: 0 } : null)
  const ok = miss !== null && miss.distance <= p.missLimit
  const side = miss && miss.side !== 0 ? (miss.side > 0 ? ' E' : ' W') : ''
  return (
    <>
      <Row label={`Window ${fmtHour(p.localStart)}–${fmtHour(p.localEnd)} local`} value={windowText}>
        <ProgressLine value={before ? t / p.windowStart : (t - p.windowStart) / (p.windowEnd - p.windowStart)} tone={open ? 'blue' : 'ink'} />
      </Row>
      <Row label={p.predicted ? `Miss at ${p.siteName}` : `Closest to ${p.siteName}`} value={miss ? `${fmtKm(miss.distance)} km${side} / ≤ ${fmtKm(p.missLimit)} km` : '—'}>
        <ProgressLine value={miss ? 1 - Math.min(1, miss.distance / (4 * p.missLimit)) : 0} tone={ok ? 'emerald' : 'ink'} tick={0.75} />
      </Row>
      <Row label="Phasing Δv" value={`${Number.isFinite(hud.dvToGoal) ? hud.dvToGoal.toFixed(1) : '—'} m/s to go · burns ${hud.burns}`}>
        <ProgressLine value={hud.need > 0 ? hud.dvSpent / hud.need : 0} tone="ink" />
      </Row>
    </>
  )
}

/** Slot: where the satellite is over the equator, how fast it drifts, the days left. */
function SlotRows({ hud }: { hud: FlightHud }) {
  const g = hud.slot!
  const err = Math.abs(g.lonErrorDeg)
  const onSlot = err <= g.lonTolDeg
  const drift = g.driftDegPerDay
  const still = Math.abs(drift) <= g.driftMaxDegDay
  // The plan's drift rate: the bar is full at it.
  const planDrift = Math.max(g.driftMaxDegDay, Math.abs(g.startErrorDeg) / Math.max(1, g.revs))
  const day = hud.met / 86_400
  const { maxBurns } = hud.target
  const burns = maxBurns !== null ? ` · burns ${hud.burns}/${maxBurns}` : ''
  return (
    <>
      <Row label="Longitude" value={`${fmtLon(g.lonDeg, 2)} /${fmtLon(g.lonGoalDeg, 0)} ± ${g.lonTolDeg}`}>
        <ProgressLine value={1 - Math.min(1, err / Math.max(Math.abs(g.startErrorDeg), g.lonTolDeg))} tone={onSlot ? 'emerald' : 'ink'} />
      </Row>
      <Row label="Drift" value={`${drift >= 0 ? '+' : '−'}${Math.abs(drift).toFixed(3)}°/day · ≤ ${g.driftMaxDegDay}`}>
        <ProgressLine value={Math.min(1, Math.abs(drift) / planDrift)} tone={still ? 'emerald' : hud.burning ? 'orange' : 'blue'} />
      </Row>
      <Row label="Time" value={`day ${day.toFixed(2)} / ${g.withinDays}${burns}`} warn={maxBurns !== null && hud.burns > maxBurns}>
        <ProgressLine value={day / g.withinDays} tone="ink" tick={g.revs / g.withinDays} />
      </Row>
    </>
  )
}

/** Where Will It Be?: the debris orbit, the answer box, the result. */
function PredictRows({ hud }: { hud: FlightHud }) {
  const d = hud.predict!
  const command = useFlight((s) => s.command)
  const [text, setText] = useState('')
  const workingOpen = useWorkingOpen((s) => s.open)
  const setWorkingOpen = useWorkingOpen((s) => s.setOpen)
  const value = parseMinSec(text)
  const valid = Number.isFinite(value) && value > 0
  const error = d.crossingMet !== null && d.lockedMet !== null ? d.crossingMet - d.lockedMet : null
  return (
    <>
      <Row label={d.name} value={`a ${fmtKm(d.a)} km · e ${d.e.toFixed(4)} · ν₀ ${d.nu0Deg.toFixed(0)}°`}>
        <p className="text-xs text-muted">
          {fmtKm(d.rp - R_EARTH)} × {fmtKm(d.ra - R_EARTH)} km · n {(d.n * 1e3).toFixed(4)} mrad/s · T {fmtClock(d.period)}
        </p>
      </Row>
      {d.lockedMet === null ? (
        <form
          className="flex items-center gap-2 text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) command((s) => s.lockPrediction(value))
          }}
        >
          <label htmlFor="predict-time" className="whitespace-nowrap">
            Crosses {fmtKm(d.crossAltitude)} km at T+
          </label>
          <input
            id="predict-time"
            className="h-6 w-20 min-w-0 rounded-md border border-line bg-background px-2 text-xs tabular-nums outline-none focus:border-ink"
            placeholder="mm:ss"
            value={text}
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" size="sm" className="h-6 px-2" disabled={!valid}>
            Lock
          </Button>
        </form>
      ) : (
        <Row
          label={error === null ? `Locked ${fmtMinSec(d.lockedMet)}` : `Crossed ${fmtMinSec(d.crossingMet!)}`}
          value={error === null ? `now ${fmtMinSec(hud.met, 0)}` : `off by ${error >= 0 ? '+' : '−'}${Math.abs(error).toFixed(1)} s`}
          warn={error !== null && Math.abs(error) > d.tolerance}
        >
          <ProgressLine
            value={error === null ? hud.met / d.lockedMet : 1 - Math.min(1, Math.abs(error) / (2 * d.tolerance))}
            tone={error === null ? 'blue' : Math.abs(error) <= d.tolerance ? 'emerald' : 'red'}
            tick={error === null ? undefined : 0.5}
          />
        </Row>
      )}
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          ± {d.tolerance} s to pass · ± {d.good} s ★★
        </span>
        {!d.workingShown && !hud.result ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-[22px] px-2"
            onClick={() => {
              command((s) => s.showWorking())
              setWorkingOpen(true)
            }}
            title="Shows the steps ν → E → M → t. ★★★ needs them unopened."
          >
            Show working
          </Button>
        ) : (
          !workingOpen && (
            <Button size="sm" variant="ghost" className="h-[22px] px-2" onClick={() => setWorkingOpen(true)}>
              Working
            </Button>
          )
        )}
      </div>
    </>
  )
}

function Row({ label, value, muted, warn, children }: { label: string; value: string; muted?: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs">
        <span className={warn ? 'font-semibold text-red' : undefined}>{label}</span>
        <span className={muted ? 'text-muted' : undefined}>{value}</span>
      </div>
      {children}
    </div>
  )
}
