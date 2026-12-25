import { Badge } from '@/components/ui/badge'
import { descentSnapshot, type LandingOutcome } from '@/game/landingPlan'
import { getLevel, resolveSite } from '@/game/levels'
import { currentSiteId, useApp } from '@/store/app'
import { KICK_TOLERANCE, TARGET_MARGIN, useDesignDerived } from '@/store/design'
import { fmtKms, fmtPct, fmtStars } from '../format'
import { LanderBudget } from './LanderDesign'

const SEGMENTS = [
  { id: 'boosters', label: 'Boosters', fill: 'bg-emerald' },
  { id: 's1', label: 'Stage 1', fill: 'bg-orange' },
  { id: 's2', label: 'Stage 2', fill: 'bg-blue' },
  { id: 'kick', label: 'Kick motor', fill: 'bg-ink' },
  { id: 'sat', label: 'Thrusters', fill: 'bg-emerald' },
] as const

/** Hide a segment label when its segment is narrower than this (fraction of the bar). */
const MIN_LABEL_WIDTH = 0.1

export function DeltaVCard() {
  const d = useDesignDerived()
  if (d.lander) return <LanderBudget />
  if (d.landing) return <ReturnBudget o={d.landing} stars={d.stars} />
  const need = d.need?.total ?? 0
  // A satellite on its own counts in m/s (its whole budget is under 200); a rocket in km/s.
  const small = d.satelliteOnly || d.capsule || (d.voyage && !d.spec.kick)
  const v = (x: number) => (small ? Math.round(x).toLocaleString('en-US') : fmtKms(x))
  const unit = small ? 'm/s' : 'km/s'
  // Whole km/s past the larger of total and need, at least 11 (mockup scale); 50 m/s steps for a satellite.
  const scale = small ? Math.ceil(Math.max(d.total, need, d.capsule ? 300 : 0) / 50 + 0.5) * 50 : Math.max(11, Math.ceil(Math.max(d.total, need) / 1000 + 0.5)) * 1000

  let x = 0
  const segs = SEGMENTS.map((s) => {
    const dv = d.byStage[s.id].dv
    const seg = { ...s, label: s.id === 'kick' && d.capsule ? 'Retro pack' : s.id === 'kick' && d.spec.config.tug ? 'Tug' : d.voyage && s.id === 'kick' ? (d.spec.kick?.engine.id === 'fusion' ? 'Fusion (fiction)' : 'Departure') : d.voyage && s.id === 'sat' && d.spec.sat?.engine.id === 'ion' ? 'Ion' : s.label, dv, left: x / scale, width: dv / scale }
    x += dv
    return seg
  })

  const k = d.kick
  const ms = (x: number) => `${Math.round(Math.abs(x)).toLocaleString('en-US')} m/s`
  const en = d.entry
  const status = en
    ? d.total < need
      ? { dot: 'red' as const, text: `Short of a deorbit by ${v(need - d.total)} m/s` }
      : en.ok
        ? { dot: 'emerald' as const, text: 'Deorbits · entry inside the limits' }
        : { dot: 'red' as const, text: 'Deorbits · entry outside the limits (see planner)' }
    : k && !k.s2Ok
      ? { dot: 'red' as const, text: `Stage 2 short of burn 1 by ${ms(k.s2Burn + (d.need?.losses ?? 0) - k.s2Dv)}` }
      : k && !k.onTarget
        ? { dot: 'red' as const, text: `Kick motor ${ms(k.diff)} ${k.diff > 0 ? 'over' : 'short of'} burn 2` }
        : k
          ? { dot: 'emerald' as const, text: 'Burns covered · kick motor on target' }
          : !d.upperOnly && !d.voyage && d.twr <= 1
      ? { dot: 'red' as const, text: 'Cannot lift off · TWR ≤ 1' }
      : !d.need
        ? { dot: 'blue' as const, text: 'No goal' }
        : d.total >= need
          ? { dot: 'emerald' as const, text: 'Goal reachable' }
          : { dot: 'red' as const, text: `Short by ${v(need - d.total)} ${unit}` }

  return (
    <section className="hud-card absolute bottom-3 left-3 flex h-[236px] w-[860px] flex-col gap-4 px-5 py-[18px]" aria-label="Δv budget">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Δv budget</h2>
        <Badge dot={status.dot}>{status.text}</Badge>
      </div>

      <div className="relative h-14" role="img" aria-label={`Total ${v(d.total)} ${unit} against a need of ${v(need)} ${unit}`}>
        <div className="absolute inset-x-0 top-6 h-px bg-line-strong" />
        {segs.map((s) =>
          s.width > 0 ? (
            <div
              key={s.id}
              className={`absolute top-[21px] h-1.5 ${s.fill}`}
              style={{ left: `${s.left * 100}%`, width: `calc(${s.width * 100}% - 2px)` }}
            />
          ) : null,
        )}
        {segs.map((s) =>
          s.width >= MIN_LABEL_WIDTH ? (
            <div key={s.id} className="absolute top-[34px] text-xs text-muted" style={{ left: `${s.left * 100}%` }}>
              {s.label} · {v(s.dv)}
            </div>
          ) : null,
        )}
        {d.need && (
          <>
            <div className="absolute top-2 h-8 w-px bg-ink" style={{ left: `${(need / scale) * 100}%` }} />
            <div className="absolute -top-2 w-[120px] -translate-x-1/2 text-center text-xs font-semibold" style={{ left: `${(need / scale) * 100}%` }}>
              Need {v(need)}
            </div>
          </>
        )}
        <div className="absolute right-0 top-[34px] text-xs text-muted">{small ? `${scale} m/s` : `${scale / 1000} km/s`}</div>
      </div>

      <div className="grid grid-cols-[1fr_1.35fr_1fr_1fr] gap-5 border-t border-line pt-3.5">
        <Stat label="Total Δv" value={v(d.total)} unit={unit} />
        <Stat
          label="Need"
          value={d.need ? v(d.need.total) : '—'}
          unit={d.need ? unit : undefined}
          note={
            !d.need
              ? undefined
              : d.need.kind === 'hop'
                ? `${fmtKms(d.need.ideal)} climb + ${fmtKms(d.need.losses)} loss`
                : d.need.kind === 'transfer'
                  ? d.need.burns && (k || d.need.burns.length > 2)
                    ? `${d.need.burns.map((b) => fmtKms(b)).join(' + ')} burns + ${fmtKms(d.need.losses)} finite`
                    : `${fmtKms(d.need.ideal)} vis-viva + ${fmtKms(d.need.losses)} finite burn`
                  : d.need.kind === 'phasing'
                    ? small && d.need.burns
                      ? `${d.need.burns.map((b) => b.toFixed(1)).join(' + ')} burns + ${Math.round(d.need.losses)} trim`
                      : `${fmtKms(d.need.ideal, 3)} phasing + ${fmtKms(d.need.losses, 3)} trim`
                    : d.need.kind === 'deorbit'
                      ? `Perigee to the surface ${Math.round(d.need.ideal)} + ${Math.round(d.need.losses)} finite`
                    : d.need.kind === 'none'
                      ? 'No burn: this one is worked out, not flown'
                      : d.need.spin < 0
                        ? `${fmtKms(d.need.ideal)} orbit + ${fmtKms(d.need.losses)} loss + ${fmtKms(-d.need.spin)} against the spin`
                        : `${fmtKms(d.need.ideal)} orbit + ${fmtKms(d.need.losses)} loss − ${fmtKms(d.need.spin)} spin`
          }
        />
        {k ? (
          <Stat
            label="Kick vs burn 2"
            value={`${k.diff >= 0 ? '+' : '−'}${Math.round(Math.abs(k.diff)).toLocaleString('en-US')}`}
            unit="m/s"
            note={`Burn 2 needs ${fmtKms(k.burn, 3)} · aim within ±${KICK_TOLERANCE}`}
          />
        ) : (
          <Stat
            label="Margin"
            value={d.margin === null ? '—' : fmtPct(d.margin)}
            note={
              d.need?.kind === 'none'
                ? 'Not scored on this level'
                : d.capsule
                  ? 'More is steeper: harder g, less heat'
                : d.secondStarLabel
                  ? `★★ needs ${d.secondStarLabel} in flight`
                  : `★★ needs ${fmtPct(TARGET_MARGIN, 0)}`
            }
          />
        )}
        <Stat label="Stars now" value={fmtStars(d.stars)} note="★★★ is earned in flight" />
      </div>
    </section>
  )
}

/** Booster Back: the propellant kept for the way home, burn by burn. */
function ReturnBudget({ o, stars }: { o: LandingOutcome; stars: 0 | 1 | 2 }) {
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  const level = getLevel(levelId)
  const ds = descentSnapshot(level, resolveSite(level, siteId))
  const parts = [
    { id: 'boostback', label: 'Boostback', fill: 'bg-orange', kg: ds.boostback.fuel, dv: ds.boostback.dv },
    { id: 'entry', label: 'Entry', fill: 'bg-blue', kg: ds.entry.fuel, dv: ds.entry.dv },
    { id: 'landing', label: 'Landing', fill: 'bg-ink', kg: o.landingFuel, dv: o.landingDv },
  ]
  const total = parts.reduce((a, p) => a + p.kg, 0) + o.fuelLeft
  const t = (kg: number) => (kg / 1000).toFixed(1)
  let x = 0
  const segs = parts.map((p) => {
    const seg = { ...p, left: x / total, width: p.kg / total }
    x += p.kg
    return seg
  })
  const ok = o.result === 'landed'
  return (
    <section className="hud-card absolute bottom-3 left-3 flex h-[236px] w-[860px] flex-col gap-4 px-5 py-[18px]" aria-label="Return budget">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Return budget · Stage 1 propellant</h2>
        <Badge dot={ok ? 'emerald' : 'red'}>{ok ? `Home with ${t(o.fuelLeft)} t to spare` : 'Does not land (see planner)'}</Badge>
      </div>
      <div className="relative h-14" role="img" aria-label={`${t(total)} t kept for the way home`}>
        <div className="absolute inset-x-0 top-6 h-px bg-line-strong" />
        {segs.map((s) => (
          <div key={s.id} className={`absolute top-[21px] h-1.5 ${s.fill}`} style={{ left: `${s.left * 100}%`, width: `calc(${s.width * 100}% - 2px)` }} />
        ))}
        {segs.map((s) =>
          s.width >= 0.06 ? (
            <div key={s.id} className="absolute top-[34px] text-xs text-muted" style={{ left: `${s.left * 100}%` }}>
              {s.label} · {t(s.kg)} t
            </div>
          ) : null,
        )}
      </div>
      <div className="grid grid-cols-[1fr_1.35fr_1fr_1fr] gap-5 border-t border-line pt-3.5">
        <Stat label="Kept for the return" value={t(total)} unit="t" note="fixed by the level: the ascent's reserve" />
        <Stat label="Δv spent coming home" value={fmtKms(parts.reduce((a, p) => a + p.dv, 0))} unit="km/s" note={parts.map((p) => Math.round(p.dv)).join(' + ') + ' m/s'} />
        <Stat label="Left at touchdown" value={t(o.fuelLeft)} unit="t" note={`${((o.fuelLeft / total) * 100).toFixed(0)}% of the reserve`} />
        <Stat label="Stars now" value={fmtStars(stars)} note="★★★ is earned in flight" />
      </div>
    </section>
  )
}

function Stat({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="hud-label">{label}</span>
      <span className="text-2xl font-semibold">
        {value}
        {unit && <span className="ml-1 text-sm font-medium text-muted">{unit}</span>}
      </span>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
  )
}
