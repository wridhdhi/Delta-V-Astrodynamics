import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { planEntry, splashShiftPerSecond } from '@/game/entryPlan'
import { getLevel, retroAtOf } from '@/game/levels'
import { cn } from '@/lib/utils'
import { CHUTES } from '@/sim/capsule'
import { CHUTE_PLAN } from '@/sim/entry'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, useFlownConfig, usePlanChoice, type EntryCheck } from '@/store/design'
import { fmtClock } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

/** Retro loads in the corridor table, 0..1. */
const LOADS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]

/**
 * Entry planner (Act IV): what this build's deorbit burn does to the entry.
 * Every number is a prediction on the flight's own force model (entry.ts):
 * the retro burn flown as the autopilot flies it, then the entry, lift up (or
 * on a target level, the lift share the guidance will need) to the water.
 */
export function EntryCard({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const d = useDesignDerived()
  const e = d.entry
  const g = level.goal
  if (!e || g.type !== 'entry') return null
  const status = statusOf(e, g.gMax)

  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Entry planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Entry planner</h2>
          <Badge dot={status.ok ? 'emerald' : 'red'}>{status.text}</Badge>
        </div>
        {level.retro?.minS !== undefined ? <TimingRow /> : level.retro?.fill === undefined ? <CorridorTable /> : <CanopyNote />}
        <Predicted e={e} />
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function statusOf(e: EntryCheck, gMax: number): { ok: boolean; text: string } {
  const p = e.plan
  if (p.end === 'skip') return { ok: false, text: 'Skips off the air' }
  if (p.end !== 'ground') return { ok: false, text: 'Never comes down' }
  if (e.reach === 'short') return { ok: false, text: 'Falls short of the ship' }
  if (e.reach === 'long') return { ok: false, text: `Overshoots: lift down needs ${p.peakG.toFixed(1)} g` }
  if (!e.heat) return { ok: false, text: 'Too shallow: shield burns through' }
  if (!e.g) return { ok: false, text: `Too steep: ${p.peakG.toFixed(1)} g over ${gMax}` }
  if (!e.splash) return { ok: false, text: 'Hits the water too fast' }
  if (e.target === false) return { ok: false, text: 'Outside the recovery circle' }
  return { ok: true, text: e.target ? 'On the ship · inside every limit' : 'Inside the corridor' }
}

/** 4.1: the corridor by retro load, lift up, from this start orbit. */
function CorridorTable() {
  const levelId = useApp((s) => s.levelId)
  const fill = useDesign((s) => s.config.retro?.fuelFraction ?? 1)
  const rows = useMemo(() => {
    const level = getLevel(levelId)
    return LOADS.map((f) => ({ f, p: planEntry(level, { ...DEFAULT_VEHICLE, retro: { fuelFraction: f } }, {}, 1) }))
  }, [levelId])
  const level = getLevel(levelId)
  const g = level.goal
  if (g.type !== 'entry') return null
  const near = LOADS.reduce((a, b) => (Math.abs(b - fill) < Math.abs(a - fill) ? b : a))
  return (
    <div className="grid grid-cols-[72px_repeat(9,1fr)] gap-x-1 gap-y-0.5 text-xs tabular-nums">
      <span className="hud-label">Load</span>
      {rows.map(({ f }) => (
        <span key={f} className={cn('text-right', f === near ? 'font-semibold' : 'text-muted')}>
          {Math.round(f * 100)}%
        </span>
      ))}
      <span className="text-muted">Δv m/s</span>
      {rows.map(({ f, p }) => (
        <span key={f} className={cn('text-right', f === near ? 'font-semibold' : 'text-muted')}>
          {p ? Math.round(p.retroDv) : '—'}
        </span>
      ))}
      <span className="text-muted">γ at 120 km</span>
      {rows.map(({ f, p }) => (
        <span key={f} className={cn('text-right', f === near ? 'font-semibold' : 'text-muted')}>
          {p && p.entryGammaDeg !== null ? `${p.entryGammaDeg.toFixed(1)}°` : '—'}
        </span>
      ))}
      <span className="text-muted">Peak g</span>
      {rows.map(({ f, p }) => (
        <span key={f} className={cn('text-right', p && p.peakG > g.gMax ? 'text-red' : f === near ? 'font-semibold' : 'text-muted')}>
          {p ? p.peakG.toFixed(1) : '—'}
        </span>
      ))}
      <span className="text-muted">Heat %</span>
      {rows.map(({ f, p }) => (
        <span key={f} className={cn('text-right', p && p.heatLoadPct > 100 ? 'text-red' : f === near ? 'font-semibold' : 'text-muted')}>
          {p ? Math.round(p.heatLoadPct) : '—'}
        </span>
      ))}
    </div>
  )
}

/** 4.2: the player opens the canopies; the prediction opens them on the autopilot's plan. */
function CanopyNote() {
  return (
    <p className="text-xs text-muted">
      You open the canopies in flight (Space). Drogues tear above Mach {CHUTES.drogue.machMax} or {CHUTES.drogue.qMax / 1000} kPa, mains above Mach{' '}
      {CHUTES.mains.machMax} or {CHUTES.mains.qMax / 1000} kPa. Predicted here on the autopilot's timing: drogues at{' '}
      {CHUTE_PLAN.drogue.altitudeMax / 1000} km, mains at {CHUTE_PLAN.mains.altitudeMax / 1000} km. The later each opens, the lower q, the softer the jolt.
    </p>
  )
}

/** 4.3: when to burn. Each second moves the splash about 7 km along the track. */
function TimingRow() {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const config = useFlownConfig()
  const setRetroAt = useDesign((s) => s.setRetroAt)
  const rs = level.retro!
  const at = retroAtOf(level, plan)!
  const shift = splashShiftPerSecond(level)
  // The guidance's starting point: 60° of bank all the way. Its error tells the burn time to move by.
  const nominal = useMemo(() => planEntry(level, config, plan, 1), [level, config, plan])
  const dr = nominal?.downrange ?? null
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <span className="w-[118px] shrink-0 text-sm">Burn at T+ {fmtClock(at)}</span>
        <Slider
          aria-label="Retro burn time"
          value={[at]}
          min={rs.minS!}
          max={rs.maxS!}
          step={5}
          tone="ink"
          onValueChange={([v]) => setRetroAt(levelId, v ?? rs.atS)}
        />
        <span className="w-[92px] shrink-0 text-right text-xs text-muted">≈ {(shift / 1000).toFixed(1)} km per s</span>
      </div>
      <p className="text-xs text-muted">
        {dr === null
          ? 'At 60° of bank all the way this burn does not come down.'
          : `At 60° of bank all the way: ${(Math.abs(dr) / 1000).toFixed(0)} km ${dr < 0 ? 'short of' : 'past'} the ship. ` +
            (Math.abs(dr) < 2 * shift ? 'Lined up: guidance trims the rest.' : `Burn about ${Math.round(Math.abs(dr) / shift)} s ${dr < 0 ? 'later' : 'earlier'}.`)}
      </p>
    </div>
  )
}

/** The flight this build and plan predict, against the limits. */
function Predicted({ e }: { e: EntryCheck }) {
  const levelId = useApp((s) => s.levelId)
  const g = getLevel(levelId).goal
  if (g.type !== 'entry') return null
  const p = e.plan
  const down = p.end === 'ground'
  return (
    <div className="grid grid-cols-4 gap-x-3 gap-y-2 border-t border-line pt-2.5">
      <Stat label="Retro Δv" value={`${Math.round(p.retroDv)} m/s`} />
      <Stat label="γ at 120 km" value={p.entryGammaDeg === null ? '—' : `${p.entryGammaDeg.toFixed(2)}°`} />
      <Stat label="Peak g" value={`${p.peakG.toFixed(2)} g`} note={`limit ${g.gMax}`} bad={!e.g} />
      <Stat label="Heat load" value={`${(p.heatLoad / 1e6).toFixed(0)} MJ/m²`} note={`${Math.round(p.heatLoadPct)}% of ${g.heatLoadMaxMJ}`} bad={!e.heat} />
      <Stat label="Peak q̇" value={`${(p.peakHeatFlux / 1e3).toFixed(0)} kW/m²`} />
      <Stat label="Canopy g" value={p.canopyG > 0 ? `${p.canopyG.toFixed(2)} g` : '—'} />
      <Stat label="Splash" value={down ? `${p.speed.toFixed(1)} m/s` : '—'} note={`limit ${g.splashMaxMs}`} bad={!e.splash} />
      {g.target ? (
        <Stat
          label="Miss"
          value={p.miss === null ? '—' : `${(p.miss / 1000).toFixed(1)} km`}
          note={e.reach === 'ok' ? `cos φ ${p.cosBank.toFixed(2)} · ≤ ${g.target.radiusKm}` : `≤ ${g.target.radiusKm} km`}
          bad={e.target === false}
        />
      ) : (
        <Stat label="Down after" value={down ? fmtClock(p.t - p.retroAt) : '—'} note="from the burn" />
      )}
    </div>
  )
}

function Stat({ label, value, note, bad }: { label: string; value: string; note?: string; bad?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className={cn('text-sm font-semibold tabular-nums', bad && 'text-red')}>{value}</span>
      {note && <span className="text-[11px] text-muted">{note}</span>}
    </div>
  )
}
