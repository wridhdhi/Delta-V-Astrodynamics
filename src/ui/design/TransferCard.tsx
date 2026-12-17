import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { getLevel, transferRoute, turnRatioOf } from '@/game/levels'
import { cn } from '@/lib/utils'
import { R_EARTH } from '@/sim/constants'
import { biElliptic, hohmann } from '@/sim/orbit'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { fmtKms, fmtSpan } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

/** The ratio slider moves in these steps of r₁. */
const RATIO_STEP = 0.5

/**
 * Transfer planner (bi-elliptic levels): the player picks the turn-around
 * radius r_b and sees both routes side by side, Δv and time, against what
 * Stage 2 holds. Every number is computed from the two-body formulas.
 */
export function TransferCard({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const setTurnRatio = useDesign((s) => s.setTurnRatio)
  const d = useDesignDerived()
  const be = level.biElliptic!
  const ratio = turnRatioOf(level, plan)!
  const route = transferRoute(level, plan)!
  const h = hohmann(route.r1, route.r2)
  const rbM = ratio * route.r1
  const b = route.rb !== null ? biElliptic(route.r1, route.rb, route.r2) : null
  const have = d.byStage.s2.dv
  const loss = d.need?.losses ?? 0
  const fits = (dv: number) => have >= dv + loss

  const rows = [
    { id: 'hohmann', label: 'Hohmann', burns: 2, dv: h.total, time: h.tof, on: b === null },
    ...(b ? [{ id: 'bi', label: 'Bi-elliptic', burns: 3, dv: b.total, time: b.tof, on: true }] : []),
  ]

  return (
    <section className="hud-card absolute bottom-3 right-3 flex h-[236px] w-[512px] flex-col gap-3 p-4" aria-label="Transfer planner">
      <div className="flex flex-1 flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Transfer planner</h2>
          <Badge dot={fits(b ? b.total : h.total) ? 'emerald' : 'red'}>
            Stage 2 holds {fmtKms(have, 3)} km/s
          </Badge>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[118px] shrink-0 text-sm">
            r_b = {ratio.toFixed(1)} r₁
          </span>
          <Slider
            aria-label="Turn-around radius"
            value={[ratio]}
            min={be.minRatio}
            max={be.maxRatio}
            step={RATIO_STEP}
            tone="ink"
            onValueChange={([v]) => setTurnRatio(levelId, v ?? be.defaultRatio)}
          />
          <span className="w-[92px] shrink-0 text-right text-xs text-muted">{Math.round((rbM - R_EARTH) / 1000).toLocaleString('en-US')} km up</span>
        </div>
        <div className="grid grid-cols-[1fr_44px_84px_64px] gap-x-3 gap-y-1 text-sm">
          <span className="hud-label">Route</span>
          <span className="hud-label text-right">Burns</span>
          <span className="hud-label text-right">Δv</span>
          <span className="hud-label text-right">Time</span>
          {rows.map((r) => (
            <Row key={r.id} label={r.label} burns={r.burns} dv={r.dv} time={r.time} fits={fits(r.dv)} active={r.on} />
          ))}
        </div>
        <p className="mt-auto text-xs text-muted">
          {b === null
            ? 'At r_b = r₂ the route is a Hohmann. Drag r_b out past the goal.'
            : b.total < h.total
              ? `Saves ${Math.round(h.total - b.total)} m/s over the Hohmann and takes ${fmtSpan(b.tof - h.tof)} longer.`
              : `Costs ${Math.round(b.total - h.total)} m/s more than the Hohmann: r_b is not far enough out yet.`}
        </p>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function Row({ label, burns, dv, time, fits, active }: { label: string; burns: number; dv: number; time: number; fits: boolean; active: boolean }) {
  return (
    <>
      <span className={cn(active ? 'font-semibold' : 'text-muted')}>{label}{active ? ' · flown' : ''}</span>
      <span className="text-right">{burns}</span>
      <span className={cn('text-right', !fits && 'text-red')}>{fmtKms(dv, 3)} km/s</span>
      <span className="text-right">{fmtSpan(time)}</span>
    </>
  )
}
