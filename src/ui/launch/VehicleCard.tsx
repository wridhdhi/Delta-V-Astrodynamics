import type { ReactNode } from 'react'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import type { FlightHud, StageRow } from '@/game/hud'
import type { TankHud } from '@/game/tankHud'
import { fmtVoyageDistance } from '@/game/voyageHud'
import { LanderVehicle } from './LanderPanels'
import { cn } from '@/lib/utils'
import { TARGET_MARGIN } from '@/store/design'
import { fuel } from '@/styles/tokens'
import { fmtKms, fmtPct, fmtTonnes } from '../format'
import { ProgressLine } from './parts'
import { TankCutaway, type TankBadge } from './TankCutaway'

const ROWS = [
  { id: 'sat', label: 'Thrusters', tone: 'emerald' },
  { id: 'kick', label: 'Kick motor', tone: 'ink' },
  { id: 's2', label: 'Stage 2', tone: 'blue' },
  { id: 's1', label: 'Stage 1', tone: 'orange' },
  { id: 'boosters', label: 'Boosters', tone: 'emerald' },
] as const

function stagePill(row: StageRow, ullage: string | null, tank?: TankHud): { label: string } & Pick<BadgeProps, 'tone' | 'dot' | 'className'> {
  if (!row.present) return { label: 'None', tone: 'dim' }
  // Full-fluid levels: gas reaching the outlet throttles the engine down.
  if (tank && row.status === 'burning' && tank.coverage < 1) return { label: 'Starved', tone: 'red' }
  // Propellant floating in the tank: RCS pushes it down before the engine can light.
  if (ullage === row.id && row.status !== 'separated') return { label: 'Ullage', dot: 'orange' }
  switch (row.status) {
    case 'burning':
      return { label: 'Burning', tone: 'orange' }
    case 'ready':
      return { label: 'Ready', dot: 'emerald' }
    case 'shutdown':
      // What the outlet cannot draw (full-fluid levels) is not fuel to idle on.
      return row.fuelKg > 0 && !(tank && tank.fill <= tank.residual + 1e-9) ? { label: 'Idle', dot: 'ink' } : { label: 'Empty' }
    case 'separated':
      return { label: 'Separated', tone: 'dim' }
  }
}

export function VehicleCard({ hud }: { hud: FlightHud }) {
  // Act VII: the lander's shell, canopies, engine and tanks.
  if (hud.lander) return <LanderVehicle hud={hud} />
  const en = hud.entry
  const ld = hud.landing
  const payloadPill = ld
    ? { label: 'With Stage 2', dot: 'ink' as const }
    : en
    ? en.splashed
      ? { label: 'On the water', dot: 'emerald' as const }
      : en.inAir
        ? { label: 'Entry', dot: 'orange' as const }
        : { label: 'In orbit', dot: 'ink' as const }
    : hud.rendezvous
    ? hud.rendezvous.dock?.contact?.captured
      ? { label: 'Docked', dot: 'emerald' as const }
      : { label: 'Chaser', dot: 'ink' as const }
    : hud.field
    ? { label: hud.field.level === 'IX' ? 'Earth–Moon field' : hud.field.level === 'XIII' ? 'Mid-mission' : 'Two-star field', dot: hud.result?.outcome === 'success' ? ('emerald' as const) : ('ink' as const) }
    : hud.voyage
    ? { label: `About ${hud.voyage.bodyName}`, dot: hud.voyage.inTargetSoi ? ('emerald' as const) : ('ink' as const) }
    : hud.stages.sat.present && hud.ext?.kind !== 'strange'
    ? { label: 'In GEO', dot: 'emerald' as const }
    : {
        stowed: { label: 'Stowed' },
        exposed: { label: 'Fairing off' },
        deployed: { label: 'Deployed', dot: 'emerald' as const },
      }[hud.payload.status]

  const goalMet = hud.result?.outcome === 'success' || (Number.isFinite(hud.dvToGoal) && hud.dvToGoal <= 1)
  // With a kick motor (Act III) only it and Stage 2 fly: the ascent stages are long gone.
  const kickFitted = hud.stages.kick.present
  // A satellite on station (Act III): only its own thrusters are left.
  const satOnly = hud.stages.sat.present
  const vy = hud.voyage
  const rows = ROWS.filter((r) => (ld ? r.id === 's1' : vy || hud.field ? r.id === 'kick' || r.id === 'sat' : en ? r.id === 'kick' : satOnly ? r.id === 'sat' : kickFitted ? r.id === 'kick' || r.id === 's2' : r.id !== 'kick' && r.id !== 'sat'))
  // Its budget is tens of m/s: km/s would read 0.04.
  const small = (satOnly && !vy) || en
  const dv = (x: number) => (small ? x.toFixed(en ? 0 : 1) : fmtKms(x))
  const unit = small ? 'm/s' : 'km/s'
  // A level with its own ★★ test (a kick motor spends all it carries: no margin to keep,
  // and a sized kick sits within a few m/s of the need either side).
  const slack = hud.secondStarLabel ? 5 : 0
  const short = !goalMet && hud.margin !== null && hud.margin < 0 && hud.dvToGoal - hud.dvLeft > slack
  const secondNote = hud.secondStarLabel ? `★★ needs ${hud.secondStarLabel}` : null
  // The liquid stages listed above, cut open (Stage 1 then Stage 2).
  const tanks = hud.tanks.filter((t) => rows.some((r) => r.id === t.id) && hud.stages[t.id].status !== 'separated')

  return (
    <section className={cn('flex flex-col gap-2.5 p-4', tanks.length ? 'h-[348px]' : 'h-[296px]')} aria-label="Vehicle">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Vehicle</h2>
        <span className="text-xs text-muted">
          Mass {fmtTonnes(hud.mass)} · TWR{hud.startsInOrbit ? ' vac' : ''} {hud.twr >= 1000 ? Math.round(hud.twr).toLocaleString('en-US') : hud.twr.toFixed(hud.twr > 0 && hud.twr < 0.1 ? 4 : 2)}
        </span>
      </div>

      <div className="grid grid-cols-[1fr_70px_88px] items-center gap-x-2.5 gap-y-[9px] text-sm">
        <span>Payload</span>
        <span className="text-xs text-muted">{hud.payload.name}</span>
        <Badge className="justify-self-end" dot={payloadPill.dot}>
          {payloadPill.label}
        </Badge>

        {rows.map((r) => {
          const row = hud.stages[r.id]
          const gone = !row.present || row.status === 'separated'
          const pill = ld && r.id === 's1' && ld.burn ? { label: `${ld.engines}/${ld.engineCount} lit`, tone: 'orange' as const } : stagePill(row, hud.ullage, hud.tanks.find((t) => t.id === r.id))
          return (
            <StageLine key={r.id} label={(vy || hud.field?.level === 'XII') && r.id === 'kick' ? 'Departure stage' : vy && r.id === 'sat' ? 'Ion engine' : en && r.id === 'kick' ? 'Retro pack' : ld ? 'Stage 1 · booster' : hud.rendezvous && r.id === 'sat' ? 'Hydrazine tank' : r.label} muted={gone} pill={pill}>
              {gone ? (
                <span className="text-xs text-muted">—</span>
              ) : (
                <ProgressLine value={row.fuel} tone={r.tone} />
              )}
            </StageLine>
          )
        })}
        {hud.rendezvous && (
          <StageLine label="RCS quads · 16 × 440 N" muted={false} pill={hud.rendezvous.burning || hud.rendezvous.duty.some((x) => x !== 0) ? { label: 'Firing', tone: 'orange' } : hud.rendezvous.manual ? { label: 'By hand', dot: 'orange' } : { label: 'Guided', dot: 'emerald' }}>
            <span className="text-xs text-muted">{hud.rendezvous.rcsUsed.toFixed(2)} kg used{hud.rendezvous.dock ? ' · docking port' : ''}</span>
          </StageLine>
        )}
        {ld && (
          <StageLine label="Legs · grid fins" muted={false} pill={ld.legs ? { label: 'Legs out', tone: 'orange' } : { label: 'Stowed' }}>
            <span className="text-xs text-muted">{ld.legs ? 'four legs down' : 'open with the landing burn'}</span>
          </StageLine>
        )}
        {en?.chutes.map((c) => (
          <StageLine key={c.id} label={c.name} muted={c.phase === 'cut'} pill={chutePill(c.phase, c.windowOpen)}>
            <span className="text-xs text-muted">{c.phase === 'stowed' ? (c.windowOpen ? 'can open' : 'not yet') : ''}</span>
          </StageLine>
        ))}
      </div>

      {tanks.length > 0 && (
        <div className="flex gap-3 border-t border-line pt-2.5" aria-label="Propellant">
          {tanks.map((t) => (
            <TankCutaway key={t.id} tank={t} label={t.id === 's1' ? 'Stage 1 tank' : 'Stage 2 tank'} color={t.id === 's1' ? fuel.stage1 : fuel.stage2} badge={tankBadge(t, hud)} />
          ))}
        </div>
      )}

      <div className="mt-auto grid grid-cols-2 gap-2.5 border-t border-line pt-3">
        <Stat label="Δv left" value={dv(hud.dvLeft)} unit={unit} />
        {ld ? (
          <Stat label="Kerolox left" value={Math.round(ld.fuel).toLocaleString('en-US')} unit="kg" />
        ) : (
          <Stat label="Δv to goal" value={Number.isFinite(hud.dvToGoal) ? dv(hud.dvToGoal) : '—'} unit={unit} />
        )}
      </div>
      <div className={cn('text-xs', short ? 'text-red' : 'text-muted')}>
        {ld
          ? ld.landed
            ? 'Standing on its legs: the flight is over'
            : ld.landingAlt !== null
              ? `Landing burn lit at ${Math.round(ld.landingAlt).toLocaleString('en-US')} m · floor ${ld.floorTwr.toFixed(2)}× weight: no hovering`
              : `Landing burn at ${Math.round(ld.landingAltPlan).toLocaleString('en-US')} m on the plan, or with Space`
          : en
          ? en.splashed
            ? 'Splashdown: the flight is over'
            : en.inAir
              ? `Peak ${en.peakG.toFixed(1)} of ${en.gMax} g · heat ${Math.round((en.heatLoad / en.heatBudget) * 100)}% of the shield`
              : hud.peAlt < 0
                ? 'Perigee below the surface: the air will take it from here'
                : 'Retro pack: fires on the plan, or with Space'
          : vy
          ? `Δv spent ${dv(hud.dvSpent)} ${unit} · ${vy.inTargetSoi ? `inside ${vy.targetName}'s SOI` : `${fmtVoyageDistance(vy.toTarget)} to ${vy.targetName}`}`
          : hud.target.type === 'predict'
          ? 'No burn needed: predict the crossing'
          : goalMet
          ? hud.target.type === 'altitude'
            ? 'Goal altitude reached'
            : hud.target.type === 'groundtrack'
              ? 'On course for the pass'
              : hud.target.type === 'slot'
                ? 'On station'
                : 'Goal orbit reached'
          : hud.margin === null
            ? hud.target.type === 'groundtrack'
              ? 'Window open: too late to phase'
              : 'Margin — (escape trajectory)'
            : hud.margin > 9.995
              ? 'Margin over 1,000% of Need · ★★ on track'
              : short
              ? `Short by ${dv(hud.dvToGoal - hud.dvLeft)} ${unit}`
              : secondNote
              ? secondNote
              : `Margin ${fmtPct(hud.margin, 0)} · ★★ ${hud.margin >= TARGET_MARGIN ? 'on track' : `needs ${fmtPct(TARGET_MARGIN, 0)}`}`}
      </div>
    </section>
  )
}

/** Starved while it runs; Ullage when a relight now would draw gas (or the RCS is settling it). */
function tankBadge(t: TankHud, hud: FlightHud): TankBadge | null {
  const status = hud.stages[t.id].status
  if (status === 'burning' && t.coverage < 1) return { label: 'Starved', tone: 'red' }
  if (hud.ullage === t.id) return { label: 'Ullage', dot: 'orange' }
  if (status === 'burning' || status === 'separated' || t.fill <= t.residual + 1e-9) return null
  return !t.settled || t.coverage < 1 ? { label: 'Ullage', dot: 'orange' } : null
}

function chutePill(phase: string, windowOpen: boolean): ReturnType<typeof stagePill> {
  if (phase === 'open') return { label: 'Open', tone: 'orange' }
  if (phase === 'torn') return { label: 'Torn', tone: 'red' }
  if (phase === 'cut') return { label: 'Cut away', tone: 'dim' }
  return windowOpen ? { label: 'Ready', dot: 'emerald' } : { label: 'Stowed' }
}

function StageLine({
  label,
  muted,
  pill,
  children,
}: {
  label: string
  muted: boolean
  pill: ReturnType<typeof stagePill>
  children: ReactNode
}) {
  return (
    <>
      <span className={muted ? 'text-muted' : undefined}>{label}</span>
      {children}
      <Badge className="justify-self-end" tone={pill.tone} dot={pill.dot}>
        {pill.label}
      </Badge>
    </>
  )
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className="text-[20px] font-semibold leading-tight">
        {value} <span className="text-xs font-medium text-muted">{unit}</span>
      </span>
    </div>
  )
}
