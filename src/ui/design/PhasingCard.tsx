import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { getLevel, phasingDaysOf, slotPhasing } from '@/game/levels'
import { cn } from '@/lib/utils'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { SaveLaunchButtons } from './AutosizeCard'

/**
 * Phasing planner (GEO slot levels): the player picks how many revolutions
 * (days) the drift takes and sees the drift orbit's period and the two equal
 * burns for every choice, against what the satellite's hydrazine holds.
 * Every number is the two-body phasing formula.
 */
export function PhasingCard({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const setDays = useDesign((s) => s.setPhasingDays)
  const d = useDesignDerived()
  const ph = level.phasing!
  const days = phasingDaysOf(level, plan)!
  const chosen = slotPhasing(level, plan)!
  const have = d.byStage.sat.dv
  const loss = d.need?.losses ?? 0
  const options = Array.from({ length: ph.maxDays - ph.minDays + 1 }, (_, i) => slotPhasing(level, { phasingDays: ph.minDays + i })!)
  const dir = chosen.dLonDeg >= 0 ? 'east' : 'west'

  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Phasing planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Phasing planner</h2>
          <Badge dot={have >= 2 * chosen.dv + loss ? 'emerald' : 'red'}>Thrusters hold {Math.round(have)} m/s</Badge>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[118px] shrink-0 text-sm">
            {days} {days === 1 ? 'day' : 'days'} · {days} rev
          </span>
          <Slider
            aria-label="Phasing days"
            value={[days]}
            min={ph.minDays}
            max={ph.maxDays}
            step={1}
            tone="ink"
            onValueChange={([v]) => setDays(levelId, v ?? ph.defaultDays)}
          />
          <span className="w-[92px] shrink-0 text-right text-xs text-muted">
            {Math.abs(chosen.dLonDeg).toFixed(0)}° {dir}
          </span>
        </div>
        <div className="grid grid-cols-[1fr_84px_84px_84px] gap-x-3 gap-y-0.5 text-xs">
          <span className="hud-label">Drift orbit</span>
          <span className="hud-label text-right">Period</span>
          <span className="hud-label text-right">Each burn</span>
          <span className="hud-label text-right">Total Δv</span>
          {options.map((o) => {
            const on = o.revs === days
            const fits = have >= 2 * o.dv + loss
            return (
              <Row key={o.revs} on={on}>
                <span>
                  {o.revs} {o.revs === 1 ? 'day' : 'days'} · {Math.abs(o.driftDegPerDay).toFixed(1)}°/day{on ? ' · flown' : ''}
                </span>
                <span className="text-right">{(o.period / 3600).toFixed(3)} h</span>
                <span className="text-right">{o.dv.toFixed(1)} m/s</span>
                <span className={cn('text-right', !fits && 'text-red')}>{(2 * o.dv).toFixed(1)} m/s</span>
              </Row>
            )
          })}
        </div>
        <p className="text-xs text-muted">
          Drift per revolution = 360° · (T₀ − T) / T₀, T₀ = 23.934 h. Half the days, about twice the hydrazine.
        </p>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function Row({ on, children }: { on: boolean; children: React.ReactNode[] }) {
  return <div className={cn('col-span-4 grid grid-cols-subgrid', on ? 'font-semibold' : 'text-muted')}>{children}</div>
}
