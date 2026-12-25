/**
 * Act VII: the Launch HUD's lander panels (Mission rows, Telemetry,
 * Vehicle, the dock's left block, the Debrief rows). Every number is from
 * the lander HUD snapshot (game/landerHud.ts), with its unit.
 */
import type { ReactNode } from 'react'
import { Check, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { FlightHud } from '@/game/hud'
import type { FlightResult } from '@/game/session'
import { cn } from '@/lib/utils'
import { fmtTonnes, formatMET } from '../format'
import { ProgressLine, Sparkline } from './parts'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { keyboard } from '@/input/controller'
import { ENGINES } from '@/sim/parts'
import { choiceText } from './landerWords'

const m = (x: number) => (Math.abs(x) < 10_000 ? `${Math.round(x).toLocaleString('en-US')} m` : `${(x / 1000).toFixed(1)} km`)
const ms = (x: number) => `${Math.abs(x) < 100 ? x.toFixed(1) : Math.round(x).toLocaleString('en-US')} m/s`
const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`
const kN = (n: number) => `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} kN`
const pct = (x: number) => `${Math.round(x * 100)}%`

// ---------------------------------------------------------------------------
// Mission rows
// ---------------------------------------------------------------------------

export function LanderRows({ hud }: { hud: FlightHud }) {
  const l = hud.lander!
  if (l.goal.type === 'ascent') {
    const t = l.target
    return (
      <>
        <Row label={`Range to ${t?.name ?? 'the orbiter'}`} value={t ? `${m(t.range)} / ≤ ${l.goal.rangeM} m` : '—'}>
          <ProgressLine value={t ? Math.min(1, l.goal.rangeM / Math.max(1, t.range)) : 0} tone={t && t.range <= l.goal.rangeM ? 'emerald' : 'ink'} />
        </Row>
        <Row label="Relative speed" value={t ? `${t.speed < 10 ? t.speed.toFixed(2) : Math.round(t.speed).toLocaleString('en-US')} m/s / ≤ ${l.goal.speedMs} m/s` : '—'}>
          <ProgressLine value={t ? Math.min(1, l.goal.speedMs / Math.max(0.01, t.speed)) : 0} tone={t && t.speed <= l.goal.speedMs ? 'emerald' : 'ink'} />
        </Row>
        <Row label={l.phase} value={choiceText(l)}>
          <ProgressLine value={l.fuelLoadedKg > 0 ? l.fuelKg / l.fuelLoadedKg : 0} tone="blue" />
        </Row>
      </>
    )
  }
  const lim = l.limits
  return (
    <>
      <Row label={l.landed ? `Down on ${l.bodyName}` : `Radar altitude · ${l.bodyName}`} value={l.landed ? 'on its legs' : m(l.radarAlt)}>
        <ProgressLine value={l.landed ? 1 : 0} tone={l.landed ? 'emerald' : 'ink'} />
      </Row>
      <Row label="Sink · drift" value={`${ms(-l.vz)} · ${ms(l.vh)} / ≤ ${lim.vertical} · ${lim.horizontal} m/s`} warn={!l.landed && l.radarAlt < 200 && (-l.vz > lim.vertical * 2 || l.vh > lim.horizontal * 3)}>
        <ProgressLine value={Math.min(1, lim.vertical / Math.max(0.01, Math.abs(l.vz)))} tone={Math.abs(l.vz) <= lim.vertical ? 'emerald' : 'ink'} />
      </Row>
      {l.batteryPct !== null ? (
        <Row label={`Battery · ${l.phase}`} value={`${l.batteryPct.toFixed(0)}% used`} warn={l.batteryPct > 90}>
          <ProgressLine value={l.batteryPct / 100} tone={l.batteryPct > 90 ? 'red' : 'blue'} tick={1} />
        </Row>
      ) : (
        <Row label={l.rangeToSite !== null ? `${l.phase} · ${m(l.rangeToSite)} to site` : l.phase} value={choiceText(l)}>
          <ProgressLine value={l.fuelLoadedKg > 0 ? l.fuelKg / l.fuelLoadedKg : 0} tone="blue" />
        </Row>
      )}
    </>
  )
}

function Row({ label, value, warn, children }: { label: string; value: string; warn?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-2 text-xs">
        <span className={warn ? 'truncate font-semibold text-red' : 'truncate'}>{label}</span>
        <span className="shrink-0">{value}</span>
      </div>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Telemetry
// ---------------------------------------------------------------------------

export function LanderTelemetry({ hud }: { hud: FlightHud }) {
  const l = hud.lander!
  const h = hud.history
  const air = l.shield !== null
  return (
    <section className="flex h-[400px] flex-col gap-3 p-4" aria-label="Telemetry">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Telemetry · {l.craftName}</h2>
        <span className="text-xs text-muted">over the ground · last 60 s</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-3">
        <Cell label="Radar altitude" value={m(l.radarAlt)}>
          <Sparkline values={h.alt} />
        </Cell>
        <Cell label="Vertical speed" value={`${l.vz >= 0 ? '+' : '−'}${ms(Math.abs(l.vz))}`}>
          <span className="text-xs text-muted">{l.landed ? 'on the ground' : l.vz >= 0 ? 'climbing' : 'descending'}</span>
        </Cell>
        <Cell label="Horizontal speed" value={ms(l.vh)}>
          <span className="text-xs text-muted">tilt {l.tiltDeg.toFixed(1)}° off vertical</span>
        </Cell>
        {air ? (
          <Cell label="Mach · q" value={`${l.mach.toFixed(2)} · ${l.q < 1000 ? `${Math.round(l.q)} Pa` : `${(l.q / 1000).toFixed(1)} kPa`}`}>
            <Sparkline values={h.q} markMax />
          </Cell>
        ) : (
          <Cell label="Throttle · hover" value={`${pct(l.throttle)} · ${l.hover !== null ? pct(l.hover) : '—'}`}>
            <span className="text-xs text-muted">hover = m·g / T</span>
          </Cell>
        )}
        <Cell label="Load" value={`${l.g.toFixed(2)} g`}>
          <span className="text-xs text-muted">peak {l.peakG.toFixed(1)} g</span>
        </Cell>
        {air ? (
          <Cell label="Heat flux" value={`${Math.round(l.heatFlux / 1000)} kW/m²`}>
            <span className="text-xs text-muted">Sutton–Graves, stagnation point</span>
          </Cell>
        ) : (
          <Cell label="T / W local" value={l.twrLocal !== null ? l.twrLocal.toFixed(2) : '—'}>
            <span className="text-xs text-muted">against g of {l.bodyName}</span>
          </Cell>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3 text-xs">
        <div className="flex justify-between">
          <span className="hud-label">{l.phase}</span>
          <span className="text-muted">{choiceText(l)}</span>
        </div>
        {air && l.hover !== null && (
          <div className="flex justify-between">
            <span>Engine · hover throttle</span>
            <span>
              {hud.burning ? pct(l.throttle) : 'off'} · {pct(l.hover)}
            </span>
          </div>
        )}
        {l.target && (
          <div className="flex justify-between">
            <span>{l.target.name}</span>
            <span>
              {m(l.target.range)} · {l.target.speed < 10 ? l.target.speed.toFixed(2) : Math.round(l.target.speed)} m/s · closing {l.target.closing.toFixed(1)} m/s
            </span>
          </div>
        )}
      </div>
    </section>
  )
}

function Cell({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="hud-label">{label}</span>
      <span className="text-lg font-semibold leading-tight">{value}</span>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Vehicle
// ---------------------------------------------------------------------------

const CANOPY_PILL: Record<string, { label: string; tone?: 'orange' | 'red' | 'dim'; dot?: 'emerald' }> = {
  stowed: { label: 'Stowed' },
  open: { label: 'Open', dot: 'emerald' },
  torn: { label: 'Torn', tone: 'red' },
  cut: { label: 'Cut away', tone: 'dim' },
}

export function LanderVehicle({ hud }: { hud: FlightHud }) {
  const l = hud.lander!
  const share = l.fuelLoadedKg > 0 ? l.fuelKg / l.fuelLoadedKg : 0
  const engine = l.hover !== null
  const burning = hud.burning
  return (
    <section className="flex h-[296px] flex-col gap-2.5 p-4" aria-label="Vehicle">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Vehicle · {l.craftName}</h2>
        <span className="text-xs text-muted">
          Mass {fmtTonnes(hud.mass)}
          {engine && l.twrLocal !== null ? ` · T/W ${l.twrLocal.toFixed(2)}` : ''}
        </span>
      </div>
      <div className="grid grid-cols-[1fr_88px] items-center gap-x-2.5 gap-y-[9px] text-sm">
        {l.shield !== null && (
          <>
            {/* One row for the aeroshell: the craft panel has room for five rows. */}
            <span className={cn(!l.shield && !l.backshell && 'text-muted')}>Heat shield · backshell</span>
            <Badge className="justify-self-end" tone={l.shield || l.backshell ? undefined : 'dim'}>
              {l.shield && l.backshell ? 'Sealed' : l.shield ? 'Shield only' : l.backshell ? 'Shield off' : 'Both gone'}
            </Badge>
          </>
        )}
        {l.canopies.map((c) => {
          const p = CANOPY_PILL[c.phase] ?? { label: c.phase }
          return (
            <span key={c.name} className="contents">
              <span className={cn(c.phase === 'cut' && 'text-muted')}>
                {c.name} · {c.diameter.toFixed(1)} m
              </span>
              <Badge className="justify-self-end" tone={p.tone} dot={p.dot}>
                {p.label}
              </Badge>
            </span>
          )
        })}
        {engine && (
          <>
            <span>{l.goal.type === 'ascent' ? `Ascent engine · ${kN(ENGINES.ascent.thrustVac)}` : l.kind === 'heron' ? `Descent engine · ${kN(ENGINES.descent.thrustVac)}` : `Lander engine · ${kN(ENGINES.descentSmall.thrustVac)}`}</span>
            <Badge className="justify-self-end" tone={burning ? 'orange' : undefined}>
              {burning ? `${pct(l.throttle)}` : 'Off'}
            </Badge>
          </>
        )}
        <span>Legs</span>
        <Badge className="justify-self-end" dot={l.legs ? 'emerald' : undefined}>
          {l.landed ? 'Down' : l.legs ? 'Out' : 'Stowed'}
        </Badge>
      </div>
      {engine && (
        <div className="flex flex-col gap-1.5 text-xs">
          <div className="flex justify-between">
            <span>Propellant</span>
            <span>
              {kg(l.fuelKg)} of {kg(l.fuelLoadedKg)}
            </span>
          </div>
          <ProgressLine value={share} tone="blue" />
        </div>
      )}
      <div className="mt-auto grid grid-cols-2 gap-2.5 border-t border-line pt-3">
        <Stat label="Δv left" value={Math.round(hud.dvLeft).toLocaleString('en-US')} unit="m/s" />
        <Stat label={l.batteryPct !== null ? 'Battery used' : 'Hover throttle'} value={l.batteryPct !== null ? l.batteryPct.toFixed(0) : l.hover !== null ? Math.round(l.hover * 100).toString() : '—'} unit="%" />
      </div>
      <div className="text-xs text-muted">{hud.secondStarLabel ? `★★ needs ${hud.secondStarLabel}` : ''}</div>
    </section>
  )
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className="text-lg font-semibold leading-tight">
        {value} <span className="text-xs font-normal text-muted">{unit}</span>
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Control dock (left block)
// ---------------------------------------------------------------------------

export function LanderDock({ hud }: { hud: FlightHud }) {
  const l = hud.lander!
  return (
    <div className="flex w-[244px] shrink-0 flex-col gap-2.5">
      <span className="hud-label">{l.craftName} · flight computer</span>
      <div className="grid flex-1 grid-cols-2 content-start gap-2">
        <Button className="justify-between" disabled={hud.over || !hud.nextStage.enabled} onClick={() => keyboard.trigger('engine.stage')}>
          <span className="truncate">{hud.nextStage.enabled ? hud.nextStage.label : 'Plan flying'}</span>
          <Kbd>Space</Kbd>
        </Button>
        <span className="self-center text-xs text-muted">{choiceText(l)}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Debrief
// ---------------------------------------------------------------------------

export function LanderDebriefRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const f = r.lander
  if (!f) return null
  const l = hud.lander!
  const td = f.touchdown
  const lim = f.limits
  const met = (t: number | null) => (t === null ? '—' : `T+${formatMET(t)}`)
  if (l.goal.type === 'ascent') {
    return (
      <>
        <Row2 label="Liftoff" value={met(f.litMet)} goal={choiceText(l)} ok={undefined} />
        <Row2 label="Insertion orbit" value={f.insertion ? `${f.insertion.periKm.toFixed(1)} × ${f.insertion.apoKm.toFixed(1)} km` : '—'} goal={l.target ? `apolune ${l.target.altitudeKm} km` : '—'} ok={f.insertion && l.target ? f.insertion.apoKm >= l.target.altitudeKm - 1 : false} />
        <Row2 label={`Range to ${l.target?.name ?? 'orbiter'}`} value={f.rangeM !== null ? m(f.rangeM) : '—'} goal={`≤ ${l.goal.rangeM} m`} ok={f.rangeM !== null ? f.rangeM <= l.goal.rangeM : undefined} />
        <Row2 label="Relative speed" value={f.relSpeed !== null ? `${f.relSpeed.toFixed(2)} m/s` : '—'} goal={`≤ ${l.goal.speedMs} m/s`} ok={f.relSpeed !== null ? f.relSpeed <= l.goal.speedMs : undefined} />
        <Row2 label="Closest approach" value={f.closestM !== null ? m(f.closestM) : '—'} goal="" ok={undefined} />
        <Row2 label="Ascent propellant" value={kg(f.fuelUsedKg)} goal={`${kg(f.fuelLeftKg)} left`} ok={undefined} />
        <Row2 label="Δv spent" value={`${Math.round(f.dvSpent).toLocaleString('en-US')} m/s`} goal="" ok={undefined} />
      </>
    )
  }
  return (
    <>
      <Row2 label="Plan" value={choiceText(l)} goal="" ok={undefined} />
      {f.chuteMet !== null && <Row2 label="Parachute" value={met(f.chuteMet)} goal={`peak ${f.peakG.toFixed(1)} g · ${Math.round(f.peakHeatKW)} kW/m²`} ok={undefined} />}
      {f.sepMet !== null && <Row2 label="Backshell sep" value={met(f.sepMet)} goal={f.sepSpeed !== null ? `at ${f.sepSpeed.toFixed(1)} m/s` : ''} ok={undefined} />}
      {f.litMet !== null && <Row2 label="Engine lit" value={met(f.litMet)} goal={`${kg(f.fuelUsedKg)} · ${Math.round(f.dvSpent)} m/s`} ok={undefined} />}
      <Row2 label="Touchdown, down" value={td ? `${td.vertical.toFixed(2)} m/s` : '—'} goal={`≤ ${lim.vertical} m/s`} ok={td ? td.vertical <= lim.vertical : undefined} />
      <Row2 label="Touchdown, sideways" value={td ? `${td.horizontal.toFixed(2)} m/s` : '—'} goal={`≤ ${lim.horizontal} m/s`} ok={td ? td.horizontal <= lim.horizontal : undefined} />
      <Row2 label="Tilt" value={td ? `${td.tiltDeg.toFixed(1)}°` : '—'} goal={`≤ ${Math.round(lim.tiltDeg)}°`} ok={td ? td.tiltDeg <= lim.tiltDeg : undefined} />
      {f.missM !== null && <Row2 label="From the site" value={m(f.missM)} goal="≤ 1 km" ok={f.missM <= 1000} />}
      {f.batteryPct !== null && <Row2 label="Battery used" value={`${f.batteryPct.toFixed(1)}%`} goal="< 100%" ok={f.batteryPct < 100} />}
      {f.fuelUsedKg > 0 && <Row2 label="Propellant left" value={kg(f.fuelLeftKg)} goal="" ok={undefined} />}
      <Row2 label="Down at" value={met(f.downMet)} goal="" ok={undefined} />
    </>
  )
}

function Row2({ label, value, goal, ok }: { label: string; value: string; goal: string; ok: boolean | undefined }) {
  return (
    <>
      <span>{label}</span>
      <span className="text-right">{value}</span>
      <span className="text-right text-muted">{goal}</span>
      <span className="flex items-center">{ok === undefined ? null : ok ? <Check className="size-3.5" /> : <X className="size-3.5 text-red" />}</span>
    </>
  )
}
