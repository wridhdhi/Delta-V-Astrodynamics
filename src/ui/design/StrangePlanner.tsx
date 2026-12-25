import { type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { getLevel, levelNeed } from '@/game/levels'
import { isStrangeGoal, strangeMode, strangeNumbers, strangePlan } from '@/game/strange'
import { fmtAccel, fmtDistance, fmtSpeed } from '@/game/strangeHud'
import { BODIES } from '@/sim/bodies'
import { STRANGE_WORLDS, type StrangeBodyId } from '@/sim/strangeWorlds'
import { G0 } from '@/sim/constants'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, useFlownConfig, usePlanChoice } from '@/store/design'
import { SaveLaunchButtons } from './AutosizeCard'

/**
 * Act XI planner: the world in numbers (gravity, spin, escape and circular
 * speed, air, the Hill sphere), what the flight computer will fly for this
 * build, and the plan the level lets the player pick: the heading (39), the
 * pitch kick (41), the height to raise the orbit to (42).
 */
export function StrangePlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const config = useFlownConfig()
  const d = useDesignDerived()
  const choice = usePlanChoice()
  const setChoice = useDesign((s) => s.setRealChoice)
  const g = level.goal
  if (!isStrangeGoal(g) || !level.body) return null
  const n = strangeNumbers(level.body)
  const p = strangePlan(g, choice)
  const mode = strangeMode(level, config)
  const need = levelNeed(level, undefined, choice)
  const b = BODIES[level.body]
  const flies =
    mode === 'rcs'
      ? 'RCS quads only: up, coast, round off at the top'
      : mode === 'burst'
        ? "main engines: Stage 1's shortest burn (1 s)"
        : mode === 'transfer'
          ? `${config.tug ? 'tug: two burns (Hohmann)' : config.kick ? 'solid kick: one burn, all of it' : 'Stage 2'} to ${p.altKm ?? '—'} km`
          : `ascent ${p.west ? 'west' : 'east'}, kick ${p.kickDeg}°`
  const warn = mode === 'burst' || (mode === 'transfer' && p.altKm !== null && b.radius + p.altKm * 1000 > n.stableR) || p.west
  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Strange world planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{n.name}</h2>
          <Badge dot={warn ? 'red' : 'emerald'}>{flies}</Badge>
        </div>
        <div className="grid grid-cols-[1fr_190px] gap-x-3 gap-y-0.5 text-sm">
          <Pair label={`Radius · density`} value={`${fmtDistance(n.radius)} · ${Math.round(STRANGE_WORLDS[level.body as StrangeBodyId].density).toLocaleString('en-US')} kg/m³`} />
          <Pair label={`Surface gravity (${(n.g / G0).toPrecision(2)} g)`} value={fmtAccel(n.g)} />
          <Pair label="Escape · circular at the surface" value={`${fmtSpeed(n.vEsc)} · ${fmtSpeed(n.vCirc)}`} />
          <Pair label="Spin: pad speed · day" value={Number.isFinite(n.dayH) ? `${fmtSpeed(n.spinMs)} · ${n.dayH.toFixed(2)} h` : 'none'} />
          <Pair label="ω²R / g at the equator" value={`${((n.spinAccel / n.g) * 100).toFixed(1)}%`} />
          <Pair label="Air at the surface" value={n.air ? `${(n.air.p0 / 1e5).toFixed(1)} bar · ${n.air.rho0.toFixed(1)} kg/m³ · H ${fmtDistance(n.air.scaleHeight)}` : 'none'} />
          {Number.isFinite(n.hill) && <Pair label="Hill radius · stable edge (0.49 r_H)" value={`${fmtDistance(n.hill)} · ${fmtDistance(n.stableR)}`} />}
          <Pair label="Need · stack Δv" value={`${fmtSpeed(need.total)} · ${fmtSpeed(d.total)}`} />
        </div>
        {g.plan?.heading && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted">Launch heading</span>
            <div className="flex gap-1.5">
              <Button size="sm" variant={p.west ? 'default' : 'primary'} onClick={() => setChoice(levelId, { strangeHeading: 'east' })}>
                East · with the spin
              </Button>
              <Button size="sm" variant={p.west ? 'primary' : 'default'} onClick={() => setChoice(levelId, { strangeHeading: 'west' })}>
                West · against it
              </Button>
            </div>
          </div>
        )}
        {g.plan?.kickDeg && (
          <RangeRow label="Pitch kick" value={`${p.kickDeg.toFixed(0)}°`} min={g.plan.kickDeg.min} max={g.plan.kickDeg.max} step={1} at={p.kickDeg} onChange={(x) => setChoice(levelId, { strangeKickDeg: x })} />
        )}
        {g.plan?.altKm && p.altKm !== null && (
          <RangeRow
            label="Raise the orbit to"
            value={`${p.altKm.toFixed(0)} km up · ${fmtDistance(b.radius + p.altKm * 1000)} from the centre · ${(((b.radius + p.altKm * 1000) / n.hill) * 100).toFixed(0)}% of r_H`}
            min={g.plan.altKm.min}
            max={g.plan.altKm.max}
            step={50}
            at={p.altKm}
            onChange={(x) => setChoice(levelId, { strangeAltKm: x })}
          />
        )}
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function RangeRow({ label, value, min, max, step, at, onChange }: { label: string; value: string; min: number; max: number; step: number; at: number; onChange: (x: number) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-sm">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums">{value}</span>
      </div>
      <Slider min={min} max={max} step={step} value={[at]} tone="ink" onValueChange={([x]) => x !== undefined && onChange(x)} aria-label={label} />
    </div>
  )
}

function Pair({ label, value }: { label: ReactNode; value: string }) {
  return (
    <>
      <span className="text-muted">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </>
  )
}
