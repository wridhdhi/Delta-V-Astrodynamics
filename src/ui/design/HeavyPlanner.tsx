import { Minus, Plus } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { heavyNumbers, isHeavyGoal } from '@/game/heavy'
import { getLevel } from '@/game/levels'
import { HEAVY_BOOSTER, HEAVY_WORLD } from '@/sim/heavyWorld'
import { G0 } from '@/sim/constants'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, useFlownConfig } from '@/store/design'
import { fmtKms, fmtTonnes } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

const HEAVY_STEPS = [0, 2, 4, 6]

/**
 * 10.1 planner: the stack against Gravis. Thrust-to-weight at the local
 * gravity, the stack's Δv, and the planar ascent model's preview
 * (heavyWorld.ts) for the boosters and stages chosen; the 2.5 g world beside it.
 */
export function HeavyPlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const config = useFlownConfig()
  const d = useDesignDerived()
  const g = level.goal
  const n = useMemo(() => (isHeavyGoal(g) ? heavyNumbers(config, g.periapsisMinKm) : null), [config, g])
  if (!n || !isHeavyGoal(g)) return null
  const m = n.model
  const orbit = m.outcome === 'orbit'
  const status = n.twr <= 1 ? 'No liftoff: TWR ≤ 1' : orbit ? `Model: orbit, ${fmtTonnes(m.s2Fuel)} left` : `Model: falls back at ${((m.speed / m.circular) * 100).toFixed(0)}% of orbital speed`
  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Heavy world planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Gravis ascent</h2>
          <Badge dot={orbit && n.twr > 1 ? 'emerald' : 'red'}>{status}</Badge>
        </div>
        <div className="grid grid-cols-[1fr_150px] gap-x-3 gap-y-0.5 text-sm">
          <Pair label={`Surface gravity (${(HEAVY_WORLD.surfaceGravity / G0).toFixed(2)} g)`} value={`${n.g.toFixed(2)} m/s²`} />
          <Pair label="Liftoff thrust / weight here" value={`${n.twr.toFixed(2)} (Earth ${n.twrEarth.toFixed(2)})`} />
          <Pair label="Stack Δv (vacuum)" value={`${fmtKms(d.total)} km/s`} />
          <Pair label={`Circular speed at ${g.periapsisMinKm} km`} value={`${fmtKms(n.circular)} km/s`} />
          <Pair label="Model: kick · losses (gravity + drag)" value={orbit ? `${m.kickDeg}° · ${fmtKms(m.gravityLoss + m.dragLoss)} km/s` : '—'} />
          <Pair label="The same stack at 2.5 g" value={n.heavier.outcome === 'orbit' ? 'orbit' : `${((n.heavier.speed / n.heavier.circular) * 100).toFixed(0)}% of orbital speed`} />
        </div>
        <p className="text-xs text-muted">The model is a planar point mass (no attitude, no structural loads); the flight is the full sim, and loses more to the turns.</p>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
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

/** Stack card row: heavy strap-on boosters (10.1), in place of the standard ones. */
export function HeavyBoosterRow() {
  const n = useDesign((s) => s.config.heavyBoosters ?? 0)
  const set = useDesign((s) => s.setHeavyBoosters)
  const d = useDesignDerived()
  const idx = HEAVY_STEPS.indexOf(n)
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Heavy boosters · Solid</span>
        <div className="flex items-center gap-1.5">
          <Button size="icon-sm" aria-label="Fewer heavy boosters" disabled={idx <= 0} onClick={() => set(HEAVY_STEPS[idx - 1]!)}>
            <Minus />
          </Button>
          <span className="w-[18px] text-center text-sm">{n}</span>
          <Button size="icon-sm" aria-label="More heavy boosters" disabled={idx >= HEAVY_STEPS.length - 1} onClick={() => set(HEAVY_STEPS[idx + 1]!)}>
            <Plus />
          </Button>
        </div>
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>
          {fmtTonnes(HEAVY_BOOSTER.fuel + HEAVY_BOOSTER.casingDry)} each · {(HEAVY_BOOSTER.thrustVac / 1e6).toFixed(2)} MN{n > 0 ? ' · replace the standard pair' : ''}
        </span>
        <span>Δv {n > 0 ? fmtKms(d.byStage.boosters.dv) : '0.00'} km/s</span>
      </div>
    </div>
  )
}
