import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { descentSnapshot, landingThrust, landingWindow, planLanding, type LandingOutcome } from '@/game/landingPlan'
import { getLevel, landingAltOf, resolveSite } from '@/game/levels'
import { cn } from '@/lib/utils'
import { BOOSTER } from '@/sim/booster'
import { DEG, G0 } from '@/sim/constants'
import { currentSiteId, useApp } from '@/store/app'
import { useDesign, usePlanChoice } from '@/store/design'
import { SaveLaunchButtons } from './AutosizeCard'

/** Ignition heights in the table, m. */
const HEIGHTS = [1000, 1500, 2000, 2500, 3000, 3500, 4000, 5000]

const m = (x: number) => `${Math.round(x).toLocaleString('en-US')} m`
const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`

/**
 * Booster Back planner (4.4): when to light the landing burn. Every number is
 * the flight itself, flown on the sim from the staging the ascent reaches:
 * boostback and entry burn as the flight computer flies them, then the
 * landing burn lit at each height to the ground.
 */
export function LandingCard({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  const plan = usePlanChoice()
  const setLandingAlt = useDesign((s) => s.setLandingAlt)
  const level = getLevel(levelId)
  const ld = level.landing
  const g = level.goal
  const site = resolveSite(level, siteId)
  const fixed = useMemo(() => {
    if (!ld) return null
    return {
      descent: descentSnapshot(level, site),
      window: landingWindow(level, site),
      thrust: landingThrust(level),
      rows: HEIGHTS.filter((h) => h >= ld.minM && h <= ld.maxM).map((h) => planLanding(level, { landingAltM: h }, site)),
    }
  }, [level, site, ld])
  const h = landingAltOf(level, plan)
  const o = useMemo(() => (h === null ? null : planLanding(level, plan, site)), [level, plan, site, h])
  if (!ld || !fixed || !o || h === null || g.type !== 'landing') return null
  const { descent: d, window: w, thrust } = fixed
  const weight = d.mass * G0
  const status = statusOf(o, g.padRadiusM)

  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Landing planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Landing planner</h2>
          <Badge dot={status.ok ? 'emerald' : 'red'}>{status.text}</Badge>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[118px] shrink-0 whitespace-nowrap text-sm">Lit at {m(h)}</span>
          <Slider
            aria-label="Landing burn altitude"
            value={[h]}
            min={ld.minM}
            max={ld.maxM}
            step={50}
            tone="ink"
            onValueChange={([v]) => setLandingAlt(levelId, v ?? ld.atM)}
          />
        </div>
        <p className="text-xs text-muted">
          {kg(d.fuel)} left for the landing. Three engines: {(thrust.full / 1e3).toFixed(0)} kN, at their {Math.round(BOOSTER.minThrottle * 100)}% floor{' '}
          {(thrust.floor / 1e3).toFixed(0)} kN = {(thrust.floor / weight).toFixed(2)}× the weight: it cannot hover.{' '}
          {w ? `Lands if lit ${m(w.low)}–${m(w.high)}: lower cannot stop, higher stops in the air.` : 'No height in the range lands.'}
        </p>
        <Ladder rows={fixed.rows} at={h} radius={g.padRadiusM} />
        <Predicted o={o} radius={g.padRadiusM} miss2={level.secondStar?.metric === 'missM' ? level.secondStar.max : null} fuel3={level.precision?.metric === 'landingFuelKg' ? level.precision.max : null} />
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function statusOf(o: LandingOutcome, radius: number): { ok: boolean; text: string } {
  switch (o.result) {
    case 'landed':
      return { ok: true, text: `On the pad · ${o.miss.toFixed(1)} m from centre` }
    case 'off-pad':
      return { ok: false, text: `Down ${o.miss.toFixed(0)} m out (pad ${radius} m)` }
    case 'stopped':
      return { ok: false, text: `Stops ${Math.round(o.stoppedAlt ?? 0)} m up, then falls` }
    case 'fuel':
      return { ok: false, text: 'Runs dry before the ground' }
    case 'crash':
      return { ok: false, text: o.touchdown ? `Hits at ${o.touchdown.vertical.toFixed(0)} m/s` : 'Lost' }
  }
}

/** The same descent lit at each height. */
function Ladder({ rows, at, radius }: { rows: LandingOutcome[]; at: number; radius: number }) {
  const near = rows.reduce((a, b) => (Math.abs(b.landingAlt - at) < Math.abs(a.landingAlt - at) ? b : a), rows[0]!)
  const cell = (o: LandingOutcome, bad: boolean) => cn('text-right', bad ? 'text-red' : o === near ? 'font-semibold' : 'text-muted')
  return (
    <div className="grid gap-x-1 gap-y-0.5 text-xs tabular-nums" style={{ gridTemplateColumns: `84px repeat(${rows.length}, 1fr)` }}>
      <span className="hud-label">Lit at, km</span>
      {rows.map((o) => (
        <span key={o.landingAlt} className={cell(o, false)}>
          {(o.landingAlt / 1000).toFixed(1)}
        </span>
      ))}
      <span className="text-muted">Falling, m/s</span>
      {rows.map((o) => (
        <span key={o.landingAlt} className={cell(o, false)}>
          {Number.isFinite(o.speedAtIgnition) ? Math.round(o.speedAtIgnition) : '—'}
        </span>
      ))}
      <span className="text-muted" title="Speed at the ground, or ↑ the height it stopped at in the air">
        Down, m/s
      </span>
      {rows.map((o) => (
        <span key={o.landingAlt} className={cell(o, o.result !== 'landed')} title={o.result === 'stopped' ? `stops ${Math.round(o.stoppedAlt ?? 0)} m up` : o.result}>
          {o.result === 'stopped' ? `↑${Math.round(o.stoppedAlt ?? 0)}` : o.touchdown ? o.touchdown.vertical.toFixed(1) : '—'}
        </span>
      ))}
      <span className="text-muted">Burn, kg</span>
      {rows.map((o) => (
        <span key={o.landingAlt} className={cell(o, o.result === 'landed' && o.miss > radius)}>
          {Math.round(o.landingFuel).toLocaleString('en-US')}
        </span>
      ))}
    </div>
  )
}

/** The landing this plan flies, against the stars. */
function Predicted({ o, radius, miss2, fuel3 }: { o: LandingOutcome; radius: number; miss2: number | null; fuel3: number | null }) {
  const td = o.touchdown
  const lim = BOOSTER.touchdown
  return (
    <div className="grid grid-cols-4 gap-x-3 gap-y-2 border-t border-line pt-2.5">
      <Stat label="Burn" value={`${o.burnTime.toFixed(1)} s · ${Math.round(o.landingDv)} m/s`} note={`from ${Math.round(o.speedAtIgnition)} m/s`} />
      <Stat label="Landing fuel" value={kg(o.landingFuel)} note={fuel3 !== null ? `★★★ < ${kg(fuel3)}` : undefined} bad={fuel3 !== null && o.landingFuel >= fuel3} />
      <Stat
        label="Touchdown"
        value={o.result === 'stopped' ? `↑ ${Math.round(o.stoppedAlt ?? 0)} m` : td ? `${td.vertical.toFixed(1)} m/s` : '—'}
        note={o.result === 'stopped' ? 'stopped in the air' : `≤ ${lim.vertical} m/s · tilt ${td ? td.tiltDeg.toFixed(1) : '—'}° ≤ ${Math.round(lim.tilt / DEG)}`}
        bad={o.result !== 'landed' && o.result !== 'off-pad'}
      />
      <Stat
        label="From centre"
        value={o.result === 'landed' || o.result === 'off-pad' ? `${o.miss.toFixed(1)} m` : '—'}
        note={`pad ${radius} m${miss2 !== null ? ` · ★★ ≤ ${miss2}` : ''}`}
        bad={o.result === 'off-pad'}
      />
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
