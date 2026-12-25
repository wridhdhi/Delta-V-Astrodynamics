import type { ReactNode } from 'react'
import type { FlightHud } from '@/game/hud'
import { cn } from '@/lib/utils'
import { PIP } from '@/scene/launch/view'
import { useFlight } from '@/store/flight'
import { fmtFixed, fmtKms, fmtSmallMs } from '../format'
import { ProgressLine, Sparkline } from './parts'
import { RendezvousTelemetry } from './RendezvousTelemetry'
import { fmtVoyageDistance } from '@/game/voyageHud'
import { LanderTelemetry } from './LanderPanels'
import { fmtDistance, fmtSpeed } from '@/game/strangeHud'

export function TelemetryCard({ hud }: { hud: FlightHud }) {
  // Orbit zoom swaps the ascent read-outs (q, pitch) for orbit ones (e, i), as in the mockups.
  const orbitZoom = useFlight((s) => s.zoomTarget >= PIP.fromZoom)
  const h = hud.history
  const targetKm = hud.target.altitude / 1000
  const escape = !Number.isFinite(hud.apAlt)
  const subOrbital = hud.peAlt < 0
  const totalLoss = hud.lossTotal
  // Bars against the hard limit when the level has one, else against the Need's loss budget.
  const limit = hud.lossLimit ?? hud.lossAllowance
  const hard = hud.lossLimit !== null
  // A satellite's burns lose fractions of a m/s: km/s would read 0.00.
  const small = hud.stages.sat.present
  const fmtLoss = (x: number) => (small ? fmtSmallMs(x) : fmtKms(x))
  // A voyage: distances about whichever body the conic is about, far out in Gm or AU.
  const vy = hud.voyage
  // Act XI · Pebble: a whole orbit is 15 cm/s and 120 m: metres and cm/s, not 0.0 km and 0.00 km/s.
  const micro = hud.ext?.kind === 'strange' && hud.speed < 1
  const dist = (m: number) => (micro ? fmtDistance(m) : vy && Math.abs(m) >= 1e9 ? fmtVoyageDistance(m) : `${fmtFixed(m / 1000, 1)} km`)
  // Act X: about the barycentre of two stars, where no body is: radii from it, not altitudes. 12.4: radii from star A.
  const host = hud.field?.level === 'XII'
  const bary = hud.field && (hud.field.level === 'X' || host) ? hud.field.distance.m - hud.alt : null
  const apsis = (alt: number) => (bary === null ? dist(alt) : fmtVoyageDistance(alt + bary))

  if (hud.entry && (hud.entry.inAir || hud.entry.splashed || hud.entry.peakG > 0)) return <EntryTelemetry hud={hud} />
  if (hud.landing) return <BoosterTelemetry hud={hud} />
  if (hud.rendezvous) return <RendezvousTelemetry hud={hud} />
  if (hud.lander) return <LanderTelemetry hud={hud} />

  return (
    <section className="flex h-[400px] flex-col gap-3 p-4" aria-label="Telemetry">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Telemetry</h2>
        <span className="text-xs text-muted">{vy ? `About ${vy.bodyName}` : bary !== null ? (host ? 'About star A' : 'Barycentric') : 'ECI'} · last 60 s</span>
      </div>

      <div className="grid grid-cols-2 gap-x-3.5 gap-y-3">
        <Cell label={bary !== null ? (host ? 'From star A' : 'From barycentre') : 'Altitude'} value={apsis(hud.alt)}>
          <Sparkline values={h.alt} />
        </Cell>
        <Cell label="Velocity" value={micro ? fmtSpeed(hud.speed) : `${fmtKms(hud.speed)} km/s`}>
          <Sparkline values={h.speed} />
        </Cell>
        <Cell label="Apoapsis" value={escape ? (vy || bary !== null ? 'hyperbolic' : 'escape') : apsis(hud.apAlt)}>
          <Sparkline values={h.ap.map((v) => Math.max(0, v))} target={targetKm} />
        </Cell>
        <Cell label="Periapsis" value={subOrbital ? (vy ? 'impact' : 'sub-orbital') : apsis(hud.peAlt)} muted={subOrbital}>
          <Sparkline values={h.pe.map((v) => Math.max(0, v))} target={subOrbital ? undefined : targetKm} />
        </Cell>
        {orbitZoom ? (
          <>
            <Cell label="Eccentricity" value={hud.e < 10 ? hud.e.toFixed(4) : '—'}>
              <Sparkline values={h.e.map((v) => Math.min(v, 1))} target={hud.target.eMax ?? undefined} />
            </Cell>
            <Cell label="Inclination" value={`${hud.inclinationDeg.toFixed(2)}°`}>
              <Sparkline values={h.inc} target={hud.target.inclinationDeg ?? undefined} />
            </Cell>
          </>
        ) : (
          <>
            <Cell label="Dyn. pressure" value={`${(hud.q / 1000).toFixed(1)} kPa`}>
              <Sparkline values={h.q} markMax />
            </Cell>
            <Cell
              label={`Pitch · α ${hud.alphaDeg < 10 ? hud.alphaDeg.toFixed(1) : Math.round(hud.alphaDeg)}°`}
              value={`${Math.round(hud.pitchDeg)}°`}
              warn={hud.qAlpha > 0.5 * hud.qAlphaLimit}
            >
              <Sparkline values={h.pitch} />
            </Cell>
          </>
        )}
      </div>

      {/* Act X: thrust off the velocity is the plan there (Lambert departures), not a steering loss. */}
      {bary === null && (
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <div className="flex justify-between">
          <span className="hud-label">
            {hud.startsInOrbit ? 'Burn losses' : 'Ascent losses'} · {small ? 'm/s' : 'km/s'}
          </span>
          <span className={cn('text-xs', hard && totalLoss > limit ? 'text-red' : 'text-muted')}>
            {fmtLoss(totalLoss)} of {limit > 0 ? `${hard ? 'limit' : 'budget'} ${fmtLoss(limit)}` : 'no limit'}
          </span>
        </div>
        <div className="grid grid-cols-[62px_1fr_34px] items-center gap-2 text-xs">
          <LossRow label="Gravity" value={hud.losses.gravity} limit={limit} fmt={fmtLoss} tick />
          <LossRow label="Drag" value={hud.losses.drag} limit={limit} fmt={fmtLoss} />
          <LossRow label="Steering" value={hud.losses.steering} limit={limit} fmt={fmtLoss} />
        </div>
      </div>
      )}
    </section>
  )
}

const CHUTE_TEXT: Record<string, string> = { stowed: 'stowed', open: 'open', torn: 'torn', cut: 'cut away' }

/** In the air (Act IV): the entry's own read-outs in place of the orbit and the losses. */
function EntryTelemetry({ hud }: { hud: FlightHud }) {
  const e = hud.entry!
  const h = hud.history
  return (
    <section className="flex h-[400px] flex-col gap-3 p-4" aria-label="Telemetry">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Telemetry · entry</h2>
        <span className="text-xs text-muted">ECI · γ inertial · last 60 s</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-3">
        <Cell label="Altitude" value={`${fmtFixed(hud.alt / 1000, 1)} km`}>
          <Sparkline values={h.alt} />
        </Cell>
        <Cell label="Velocity" value={`${fmtKms(hud.speed)} km/s`}>
          <Sparkline values={h.speed} />
        </Cell>
        <Cell label="Flight path γ" value={`${e.gammaDeg.toFixed(2)}°`}>
          <span className="text-xs text-muted">{e.entryGammaDeg === null ? 'not at 120 km yet' : `${e.entryGammaDeg.toFixed(2)}° at 120 km`}</span>
        </Cell>
        <Cell label="Mach" value={e.mach.toFixed(e.mach < 10 ? 2 : 1)}>
          <span className="text-xs text-muted">{e.mach >= 1.5 ? 'lifting: L/D ≈ 0.3' : e.mach >= 1 ? 'transonic' : 'subsonic: no lift'}</span>
        </Cell>
        <Cell label="Dyn. pressure" value={`${(e.q / 1000).toFixed(2)} kPa`}>
          <Sparkline values={h.q} markMax />
        </Cell>
        <Cell label="Bank φ" value={`${e.bankDeg >= 0 ? '' : '−'}${Math.abs(Math.round(e.bankDeg))}°`}>
          <span className="text-xs text-muted">
            → {Math.round(e.bankTargetDeg)}° · lift {Math.abs(e.bankDeg) < 90 ? 'up' : 'down'} {Math.abs(Math.cos((e.bankDeg * Math.PI) / 180) * 100).toFixed(0)}%
          </span>
        </Cell>
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <div className="grid grid-cols-[62px_1fr_76px] items-center gap-2 text-xs">
          <span className="text-muted">Heat q̇</span>
          <ProgressLine value={e.peakHeatFlux > 0 ? e.heatFlux / e.peakHeatFlux : 0} tone={e.heatFlux > 1e4 ? 'orange' : 'ink'} />
          <span className="text-right">{(e.heatFlux / 1e3).toFixed(0)} kW/m²</span>
          <span className="text-muted">Heat load</span>
          <ProgressLine value={e.heatLoad / e.heatBudget} tone={e.heatLoad > e.heatBudget ? 'red' : 'ink'} tick={1} />
          <span className="text-right">{(e.heatLoad / 1e6).toFixed(1)} MJ/m²</span>
          {e.chutes.map((c) => (
            <ChuteRow key={c.id} name={c.name} phase={c.phase} windowOpen={c.windowOpen} machMax={c.machMax} qMax={c.qMax} />
          ))}
        </div>
      </div>
    </section>
  )
}

const BURN_ROWS = [
  { id: 'boostback', label: 'Boostback' },
  { id: 'entry', label: 'Entry' },
  { id: 'landing', label: 'Landing' },
] as const

/** Booster Back: speeds against the air, loads, and the propellant each burn takes. */
function BoosterTelemetry({ hud }: { hud: FlightHud }) {
  const l = hud.landing!
  const h = hud.history
  const used = l.burns.boostback.fuel + l.burns.entry.fuel + l.burns.landing.fuel
  const total = used + l.fuel
  return (
    <section className="flex h-[400px] flex-col gap-3 p-4" aria-label="Telemetry">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Telemetry · booster</h2>
        <span className="text-xs text-muted">air-relative · last 60 s</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-3">
        <Cell label="Altitude" value={hud.alt < 10_000 ? `${Math.round(Math.max(0, hud.alt)).toLocaleString('en-US')} m` : `${fmtFixed(hud.alt / 1000, 1)} km`}>
          <Sparkline values={h.alt} />
        </Cell>
        <Cell label="Vertical speed" value={`${l.vz >= 0 ? '+' : '−'}${Math.abs(l.vz) < 100 ? Math.abs(l.vz).toFixed(1) : Math.round(Math.abs(l.vz))} m/s`}>
          <span className="text-xs text-muted">{l.landed ? 'on its legs' : l.vz >= 0 ? 'climbing' : 'falling'}</span>
        </Cell>
        <Cell label="Horizontal speed" value={`${l.vh < 100 ? l.vh.toFixed(1) : Math.round(l.vh)} m/s`}>
          <span className="text-xs text-muted">tilt {l.tiltDeg.toFixed(1)}° off vertical</span>
        </Cell>
        <Cell label="Load" value={`${l.g.toFixed(2)} g`}>
          <span className="text-xs text-muted">peak {l.peakG.toFixed(1)} g</span>
        </Cell>
        <Cell label="Dyn. pressure" value={`${(hud.q / 1000).toFixed(1)} kPa`}>
          <Sparkline values={h.q} markMax />
        </Cell>
        <Cell label="Engines" value={`${l.engines} / ${l.engineCount}`}>
          <span className="text-xs text-muted">
            {l.burn ? `${l.burn} · ${Math.round(hud.throttle * 100)}%` : 'off'}
            {l.phase === 'descent' || l.phase === 'landing' ? ` · floor ${l.floorTwr.toFixed(2)}× wt` : ''}
          </span>
        </Cell>
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <div className="flex justify-between">
          <span className="hud-label">Propellant by burn</span>
          <span className="text-xs text-muted">{Math.round(l.fuel).toLocaleString('en-US')} left</span>
        </div>
        <div className="grid grid-cols-[62px_1fr_120px] items-center gap-2 text-xs">
          {BURN_ROWS.map((b) => (
            <BurnRow key={b.id} label={b.label} dv={l.burns[b.id].dv} fuel={l.burns[b.id].fuel} total={total} live={l.burn === b.id} />
          ))}
        </div>
      </div>
    </section>
  )
}

function BurnRow({ label, dv, fuel, total, live }: { label: string; dv: number; fuel: number; total: number; live: boolean }) {
  return (
    <>
      <span className={live ? 'font-semibold' : 'text-muted'}>{label}</span>
      <ProgressLine value={total > 0 ? fuel / total : 0} tone={live ? 'orange' : 'ink'} />
      <span className="text-right">
        {(fuel / 1000).toFixed(1)} t · {Math.round(dv)} m/s
      </span>
    </>
  )
}

function ChuteRow({ name, phase, windowOpen, machMax, qMax }: { name: string; phase: string; windowOpen: boolean; machMax: number; qMax: number }) {
  const stowed = phase === 'stowed'
  return (
    <>
      <span className={cn(phase === 'torn' ? 'font-semibold text-red' : 'text-muted')}>{name}</span>
      <span className={cn('truncate', stowed && windowOpen ? 'text-emerald' : 'text-muted')}>
        {stowed ? (windowOpen ? 'window open · Space' : `opens below M ${machMax}, ${qMax / 1000} kPa`) : ''}
      </span>
      <span className={cn('text-right', phase === 'torn' && 'text-red')}>{CHUTE_TEXT[phase] ?? phase}</span>
    </>
  )
}

function Cell({ label, value, muted, warn, children }: { label: string; value: string; muted?: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className={cn('hud-label', warn && 'text-red')} title={warn ? 'Bending load q·α is high' : undefined}>
        {label}
      </span>
      <span className={cn('text-lg font-semibold leading-tight', muted && 'text-muted')}>{value}</span>
      {children}
    </div>
  )
}

function LossRow({ label, value, limit, fmt, tick }: { label: string; value: number; limit: number; fmt: (x: number) => string; tick?: boolean }) {
  return (
    <>
      <span className="text-muted">{label}</span>
      <ProgressLine value={limit > 0 ? value / limit : 0} tick={tick ? 1 : undefined} />
      <span className="text-right">{fmt(value)}</span>
    </>
  )
}
