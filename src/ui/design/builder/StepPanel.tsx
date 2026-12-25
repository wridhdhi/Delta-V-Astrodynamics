import { Fragment, useMemo } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  baffleOption,
  levelWorld,
  startRows,
  liftoffNumbers,
  needWhy,
  dvText,
  stackBudget,
  stackWords,
  STEP_LABELS,
  stepAdvice,
  stepOptions,
  type BuildCheck,
  type BuilderStepId,
  type PartOption,
} from '@/game/builder'
import { levelConfig, levelNeed, type FlightPlanChoice, type LaunchSite, type LevelMeta } from '@/game/levels'
import { cn } from '@/lib/utils'
import { BODIES } from '@/sim/bodies'
import { G0 } from '@/sim/constants'
import { SLOTS } from '@/sim/parts'
import { buildVehicle, type VehicleConfig } from '@/sim/vehicle'
import { useDesign } from '@/store/design'
import { fmtKms, fmtTonnes } from '../../format'
import { ChecksList } from './ChecksList'

const mass = (kg: number) => (kg <= 0 ? '+0 kg' : kg < 1000 ? `${Math.round(kg)} kg` : fmtTonnes(kg))

export interface StepPanelProps {
  step: BuilderStepId
  level: LevelMeta
  config: VehicleConfig
  site: LaunchSite
  plan: FlightPlanChoice
  checks: BuildCheck[]
  onStep: (s: BuilderStepId) => void
  /** Auto-size (Stage 2 and Stage 1 steps); null where the level's planner sizes the loads. */
  onAutosize: (() => void) | null
}

/** The body of the step shown: the mission and its world, a list of options, or the review. */
export function StepPanel(p: StepPanelProps) {
  if (p.step === 'mission') return <MissionPanel {...p} />
  if (p.step === 'review') return <ReviewPanel {...p} />
  return <OptionsPanel {...p} />
}

function OptionsPanel({ step, level, config, site, plan, onStep, onAutosize }: StepPanelProps) {
  const apply = useDesign((s) => s.applyConfig)
  const options = useMemo(() => stepOptions(step, level, config, site), [step, level, config, site])
  const advice = useMemo(() => stepAdvice(step, level, config, site, plan), [step, level, config, site, plan])
  const flown = useMemo(() => levelConfig(config, level), [config, level])
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={STEP_LABELS[step]} className="flex flex-col gap-1.5">
        {options.map((o) => (
          <OptionRow key={o.id} o={o} onPick={() => apply(o.apply)} />
        ))}
      </div>
      {options.length === 1 && <p className="text-2xs text-muted">The only {STEP_LABELS[step].toLowerCase()} this level offers; later levels open more.</p>}
      {(step === 's1' || step === 's2') && <FuelRow stage={step} flown={flown} onAutosize={onAutosize} />}
      {(step === 's1' || step === 's2') && <BaffleRow level={level} config={config} />}
      {step === 'delivery' && (flown.kick || flown.tug) && <LoadRow flown={flown} />}
      {advice && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-red/60 bg-red/5 p-2.5" role="status">
          <p className="text-xs">{advice.text}</p>
          <Button size="sm" className="self-start" onClick={() => onStep(advice.fixStep)}>
            Go to {STEP_LABELS[advice.fixStep]} <ArrowRight />
          </Button>
        </div>
      )}
    </div>
  )
}

function OptionRow({ o, onPick }: { o: PartOption; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={o.selected}
      onClick={onPick}
      className={cn(
        'hud-row flex w-full flex-col gap-0.5 px-2.5 py-[7px] text-left outline-none transition-shadow hover:border-line-strong focus-visible:ring-2 focus-visible:ring-blue/40',
        o.selected && 'border-blue shadow-[0_0_0_1px_#1D4ED8] hover:border-blue',
      )}
    >
      <span className="flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2 font-semibold">
          <span className={cn('flex size-3.5 shrink-0 items-center justify-center rounded-full border', o.selected ? 'border-blue' : 'border-stroke')} aria-hidden>
            {o.selected && <span className="size-[7px] rounded-full bg-blue" />}
          </span>
          <span className="truncate">{o.label}</span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted">
          {mass(o.massKg)}
          {o.dvMs !== null && <span className="text-ink"> · {fmtKms(o.dvMs)} km/s</span>}
        </span>
      </span>
      <span className="pl-[22px] text-2xs leading-snug text-muted">{o.note}</span>
    </button>
  )
}

/** Full-fluid levels: ring baffles in both liquid tanks, on or off, with their mass, Δv and what they do. */
function BaffleRow({ level, config }: { level: LevelMeta; config: VehicleConfig }) {
  const apply = useDesign((s) => s.applyConfig)
  const b = useMemo(() => baffleOption(level, config), [level, config])
  if (!b) return null
  return (
    <div className="hud-row flex flex-col gap-1 p-2.5">
      <label className="flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold">Ring baffles</span>
        <Switch aria-label="Ring baffles" checked={b.on} onCheckedChange={() => apply(b.apply)} />
      </label>
      <span className="text-2xs tabular-nums text-muted">
        {b.text} · {b.on ? 'removing gives' : 'fitting costs'} {b.dvChangeMs >= 0 ? '+' : '−'}
        {Math.abs(b.dvChangeMs).toFixed(0)} m/s
      </span>
      <span className="text-2xs leading-snug text-muted">{b.why}</span>
    </div>
  )
}

/** Stage 1 or 2: the tank's fill, and Auto-size. */
function FuelRow({ stage, flown, onAutosize }: { stage: 's1' | 's2'; flown: VehicleConfig; onAutosize: (() => void) | null }) {
  const setFuel = useDesign((s) => s.setFuel)
  const fill = useDesign((s) => s.config[stage].fuelFraction)
  const pct = Math.round(fill * 100)
  const cap = stage === 's1' ? SLOTS.s1.tankCapacity : SLOTS.s2.tankCapacity
  const spec = buildVehicle(flown)[stage]
  const burn = spec.mdot > 0 ? spec.fuelMass / spec.mdot : 0
  return (
    <div className="hud-row flex flex-col gap-2 p-2.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">Propellant</span>
        <span className="text-xs tabular-nums text-muted">
          {fmtTonnes(cap * fill)} of {fmtTonnes(cap)} · burns {Math.round(burn)} s
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <Slider aria-label={`${STEP_LABELS[stage]} propellant`} value={[pct]} min={0} max={100} step={1} tone={stage === 's1' ? 'orange' : 'blue'} onValueChange={([v]) => setFuel(stage, (v ?? 0) / 100)} />
        <span className="w-10 text-right text-sm tabular-nums">{pct}%</span>
      </div>
      {onAutosize && (
        <Button size="sm" className="self-start" onClick={onAutosize}>
          <Sparkles /> Auto-size both stages <Kbd>A</Kbd>
        </Button>
      )}
    </div>
  )
}

/** Delivery: the kick motor's or the tug's load. */
function LoadRow({ flown }: { flown: VehicleConfig }) {
  const setKick = useDesign((s) => s.setKickFuel)
  const setTug = useDesign((s) => s.setTugFuel)
  const tug = Boolean(flown.tug)
  const fill = tug ? (flown.tug?.fuelFraction ?? 1) : (flown.kick?.fuelFraction ?? 1)
  const cap = tug ? SLOTS.tug.capacity : SLOTS.kick.capacity
  const pct = Math.round(fill * 1000) / 10
  return (
    <div className="hud-row flex flex-col gap-2 p-2.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">{tug ? 'Tug propellant' : 'Kick motor load'}</span>
        <span className="text-xs tabular-nums text-muted">
          {Math.round(cap * fill).toLocaleString('en-US')} of {cap.toLocaleString('en-US')} kg
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <Slider
          aria-label={tug ? 'Tug propellant' : 'Kick motor propellant'}
          value={[Math.round(fill * 1000)]}
          min={0}
          max={1000}
          step={1}
          tone="ink"
          onValueChange={([v]) => (tug ? setTug : setKick)((v ?? 0) / 1000)}
        />
        <span className="w-12 text-right text-sm tabular-nums">{pct.toFixed(1)}%</span>
      </div>
      <span className="text-2xs text-muted">{tug ? 'Relights: carry what the burns need plus a margin.' : 'A solid burns all it holds: load only what the burn needs.'}</span>
    </div>
  )
}

/** Mission: the goal, the world it is flown from, and the Δv it needs. */
function MissionPanel({ level, site, plan, config }: StepPanelProps) {
  const w = levelWorld(level, site)
  const need = useMemo(() => levelNeed(level, site, plan), [level, site, plan])
  const flown = useMemo(() => levelConfig(config, level), [config, level])
  const lift = liftoffNumbers(level, flown, site)
  const away = startRows(level)
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-semibold">{level.brief}</span>
        <p className="line-clamp-5 text-xs leading-snug text-muted" title={level.text}>
          {level.text}
        </p>
      </div>
      {away ? (
        <div className="hud-row grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-2.5 text-xs">
          {away.map((r) => (
            <Fragment key={r.label}>
              <span className="text-muted">{r.label}</span>
              <span className="text-right tabular-nums">{r.value}</span>
            </Fragment>
          ))}
        </div>
      ) : (
      <div className="hud-row grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-2.5 text-xs">
        <span className="text-muted">World</span>
        <span className="text-right">
          {w.name} · from {site.name}
        </span>
        <span className="text-muted">Gravity</span>
        <span className="text-right tabular-nums">
          {w.g < 0.01 ? `${(w.g * 1000).toFixed(3)} mm/s² (${(w.g / G0).toExponential(1)} g)` : `${w.g.toFixed(2)} m/s² (${(w.g / G0).toFixed(2)} g)`}
        </span>
        <span className="text-muted">Air at the pad</span>
        <span className="text-right tabular-nums">{w.air ? `${(w.air.p0 / 1000).toFixed(1)} kPa · ${w.air.rho0.toFixed(2)} kg/m³` : 'none (vacuum)'}</span>
        <span className="text-muted">Spin</span>
        <span className="text-right tabular-nums">{Number.isFinite(w.dayH) ? `pad ${w.spinMs < 1 ? `${(w.spinMs * 100).toFixed(1)} cm/s` : `${Math.round(w.spinMs)} m/s`} ${BODIES[level.body ?? 'earth'].rotationRate < 0 ? 'west' : 'east'} · day ${w.dayH.toFixed(1)} h` : 'none'}</span>
        <span className="text-muted">Weight</span>
        <span className="text-right tabular-nums">{lift.mass * lift.g < 1000 ? `${(lift.mass * lift.g).toFixed(1)} N` : `${Math.round((lift.mass * lift.g) / 1000).toLocaleString('en-US')} kN`}</span>
        <span className="col-span-2 text-right text-2xs tabular-nums text-muted">
          W = m g = {fmtTonnes(lift.mass)} × {lift.g < 0.01 ? `${(lift.g * 1000).toFixed(3)} mm/s²` : `${lift.g.toFixed(2)} m/s²`} (gravity less spin)
        </span>
      </div>
      )}
      <div className="flex flex-col gap-0.5">
        <span className="text-xs">
          Needs <span className="font-semibold tabular-nums">{dvText(need.total)}</span> of Δv
        </span>
        <span className="text-2xs leading-snug text-muted">{needWhy(need)}</span>
      </div>
      {level.goal.type === 'heavy' && <p className="text-2xs text-muted">The {w.name} ascent model (bottom right) flies the stack you build here.</p>}
    </div>
  )
}

/** Review: the stack in words, its numbers and every check with its equation. */
function ReviewPanel({ level, config, site, plan, onStep, checks }: StepPanelProps) {
  const flown = useMemo(() => levelConfig(config, level), [config, level])
  const budget = useMemo(() => stackBudget(level, flown), [level, flown])
  const failing = checks.filter((c) => !c.ok).length
  void plan
  return (
    <div className="flex flex-col gap-2.5">
      <ol className="hud-row flex flex-col gap-0.5 p-2.5 text-xs">
        {stackWords(flown)
          .slice()
          .reverse()
          .map((w) => (
            <li key={w} className="flex items-center gap-2">
              <span className="size-1 rounded-full bg-ink" aria-hidden />
              {w}
            </li>
          ))}
        <li className="mt-1 border-t border-line pt-1 text-muted tabular-nums">
          {fmtTonnes(buildVehicle(flown).payloadMass)} payload · {fmtKms(budget.total)} km/s · {fmtTonnes(budget.mass)} at liftoff
          {!level.start && ` · T/W ${liftoffNumbers(level, flown, site).twr.toFixed(2)}`}
        </li>
      </ol>
      <p className={cn('text-sm font-semibold', failing ? 'text-red' : 'text-ink')}>
        {failing ? `${failing} check${failing > 1 ? 's' : ''} fail: fix ${failing > 1 ? 'them' : 'it'} before launch` : 'Every check passes: save the build and go to launch'}
      </p>
      <ChecksList checks={checks} full onFix={onStep} />
    </div>
  )
}

