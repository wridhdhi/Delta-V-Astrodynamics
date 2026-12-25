import type { ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { isEngineUnlocked } from '@/game/unlocks'
import { CAPSULE, capsuleCd, chuteCdA, CHUTES } from '@/sim/capsule'
import { DEG, G0 } from '@/sim/constants'
import { BOOSTER } from '@/sim/booster'
import { getLevel, resolveSite } from '@/game/levels'
import { cn } from '@/lib/utils'
import { BOOSTERS, ENGINE_ORDER, ENGINES, SLOTS, type EngineId } from '@/sim/parts'
import { currentAct, currentSiteId, useApp } from '@/store/app'
import { stagingSnapshot } from '@/game/landingPlan'
import { useDesign, useDesignDerived, type DesignPart } from '@/store/design'
import { fmtBurn, fmtKms, fmtTonnes } from '../format'
import { DOCK, RCS } from '@/sim/rcs'
import { VoyageStack } from './VoyageStack'
import { HeavyBoosterRow } from './HeavyPlanner'
import { KiteStack } from './RealOrbitPlanner'
import { LanderStack } from './LanderDesign'

const BOOSTER_STEPS = [0, 2, 4] as const

export function StackCard() {
  const d = useDesignDerived()
  const config = useDesign((s) => s.config)
  const setBoosters = useDesign((s) => s.setBoosters)
  const idx = BOOSTER_STEPS.indexOf(config.boosterCount)
  const levelId = useApp((s) => s.levelId)

  if (d.lander) return <LanderStack />
  if (d.voyage) return <VoyageStack />
  if (getLevel(levelId).realOrbit?.kind === 'decay') return <KiteStack />
  if (d.satelliteOnly) return <SatelliteStack />
  if (d.capsule) return <CapsuleStack />
  if (d.landing) return <BoosterStack />

  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        {d.upperOnly && <span className="text-xs text-muted">Starts in orbit · Stage 2 flies alone</span>}
      </div>

      <StackRow part="payload" className="flex items-center justify-between px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">Payload · {d.spec.payloadName}</span>
          <span className="text-xs text-muted">{fmtTonnes(d.spec.payloadMass)} · deploy with J</span>
        </div>
        <Badge>Stowed</Badge>
      </StackRow>

      {/* Builder: a biprop tug flies in the kick motor's slot. */}
      {d.spec.kick && (d.spec.config.tug ? <TugRow /> : <KickRow />)}

      <StageRow stage="s2" label="Stage 2" tone="blue" dv={d.byStage.s2.dv} fuelKg={d.spec.s2.fuelMass} fixed={d.upperFuelFixed} />
      {d.upperOnly && d.upperFuelFixed !== null ? (
        <p className="px-1 text-xs text-muted">Stage 1 and the boosters were spent on the ascent.</p>
      ) : (
        <>
      <StageRow stage="s1" label="Stage 1" tone="orange" dv={d.byStage.s1.dv} fuelKg={d.spec.s1.fuelMass} />

      <StackRow part="boosters" className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Boosters · {BOOSTERS[d.spec.config.boosterKind ?? 'standard'].name}</span>
          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Button size="icon-sm" aria-label="Fewer boosters" disabled={idx <= 0} onClick={() => setBoosters(BOOSTER_STEPS[idx - 1]!)}>
              <Minus />
            </Button>
            <span className="w-[18px] text-center text-sm">{config.boosterCount}</span>
            <Button size="icon-sm" aria-label="More boosters" disabled={idx >= BOOSTER_STEPS.length - 1} onClick={() => setBoosters(BOOSTER_STEPS[idx + 1]!)}>
              <Plus />
            </Button>
          </div>
        </div>
        <div className="flex justify-between text-xs text-muted">
          <span>0, 2 or 4 · {BOOSTERS[d.spec.config.boosterKind ?? 'standard'].throttle ? 'throttles' : 'fixed fuel'}</span>
          <span>Δv {fmtKms(d.byStage.boosters.dv)} km/s</span>
        </div>
      </StackRow>
      {/* 10.1: heavy boosters, where the level offers them. */}
      {getLevel(levelId).hardware?.includes('heavy') && <HeavyBoosterRow />}
        </>
      )}

      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="Mass" value={fmtTonnes(d.massKg)} />
        <Stat label={d.upperOnly ? 'TWR · vac' : 'TWR'} value={d.twr.toFixed(2)} warn={!d.upperOnly && d.twr <= 1} />
        <Stat label="Burn" value={fmtBurn(d.burnTime)} />
      </div>
    </section>
  )
}

function StackRow({ part, className, children }: { part: DesignPart; className?: string; children: ReactNode }) {
  const selected = useDesign((s) => s.selected === part)
  const select = useDesign((s) => s.select)
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={() => select(part)}
      onKeyDown={(e) => e.key === 'Enter' && select(part)}
      className={cn('hud-row cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue/40', selected && 'border-blue shadow-[0_0_0_1px_#1D4ED8]', className)}
    >
      {children}
    </div>
  )
}

function StageRow({
  stage,
  label,
  tone,
  dv,
  fuelKg,
  fixed = null,
}: {
  stage: 's1' | 's2'
  label: string
  tone: 'blue' | 'orange'
  dv: number
  fuelKg: number
  /** The level fixes the load (what the ascent left): the slider is locked at it. */
  fixed?: number | null
}) {
  const cfg = useDesign((s) => s.config[stage])
  const selected = useDesign((s) => s.selected === stage)
  const setEngine = useDesign((s) => s.setEngine)
  const setFuel = useDesign((s) => s.setFuel)
  const count = stage === 's1' ? ' ×9' : ''
  const pct = Math.round((fixed ?? cfg.fuelFraction) * 100)
  const act = useApp(currentAct)
  // Unlocked engines, plus the one fitted (a build saved in a later act).
  const engines = ENGINE_ORDER.filter((id) => !ENGINES[id].solid && (isEngineUnlocked(ENGINES[id], act) || id === cfg.engineId))

  return (
    <StackRow part={stage} className="flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{label}</span>
        <Select value={cfg.engineId} onValueChange={(v) => setEngine(stage, v as EngineId)}>
          <SelectTrigger aria-label={`${label} engine`} onClick={(e) => e.stopPropagation()}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {engines.map((id) => (
              <SelectItem key={id} value={id}>
                {ENGINES[id].name}
                {count}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2.5">
        <Slider
          aria-label={`${label} fuel`}
          value={[pct]}
          min={0}
          max={100}
          step={1}
          tone={tone}
          selected={selected}
          disabled={fixed !== null}
          onValueChange={([v]) => setFuel(stage, (v ?? 0) / 100)}
        />
        <span className="w-10 text-right text-sm">{pct}%</span>
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>{fixed !== null ? `Left after ascent ${fmtTonnes(fuelKg)}` : `Fuel ${fmtTonnes(fuelKg)}`}</span>
        <span>Δv {fmtKms(dv)} km/s</span>
      </div>
    </StackRow>
  )
}

/** Kick motor: one solid grain, off-loaded to the Δv of the burn it flies. */
function KickRow() {
  const d = useDesignDerived()
  const fill = useDesign((s) => s.config.kick?.fuelFraction ?? 1)
  const selected = useDesign((s) => s.selected === 'kick')
  const setKickFuel = useDesign((s) => s.setKickFuel)
  const kick = d.spec.kick!
  const permille = Math.round(fill * 1000)
  const nudge = (k: number) => setKickFuel((permille + k) / 1000)
  const check = d.kick
  return (
    <StackRow part="kick" className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Kick motor · Solid</span>
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button size="icon-sm" aria-label="Less kick propellant" disabled={permille <= 0} onClick={() => nudge(-1)}>
            <Minus />
          </Button>
          <Button size="icon-sm" aria-label="More kick propellant" disabled={permille >= 1000} onClick={() => nudge(1)}>
            <Plus />
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2.5">
        <Slider
          aria-label="Kick motor propellant"
          value={[permille]}
          min={0}
          max={1000}
          step={1}
          tone="ink"
          selected={selected}
          onValueChange={([v]) => setKickFuel((v ?? 0) / 1000)}
        />
        <span className="w-12 text-right text-sm">{(permille / 10).toFixed(1)}%</span>
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>Load {Math.round(kick.fuelMass).toLocaleString('en-US')} kg</span>
        <span className={cn(check && !check.onTarget && 'font-semibold text-red')}>
          Δv {fmtKms(check?.dv ?? d.byStage.kick.dv, 3)} km/s
        </span>
      </div>
    </StackRow>
  )
}

/** A satellite already on station (3.4): it flies alone on its own hydrazine thrusters, loaded full. */
function SatelliteStack() {
  const d = useDesignDerived()
  const sat = d.spec.sat
  // Act V: the translation quads (and on 5.4 the docking port) ride on Relay-1.
  const rcs = d.spec.config.rcs === true
  const dock = d.spec.config.dock === true
  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        <span className="text-xs text-muted">On station · the satellite flies alone</span>
      </div>
      <StackRow part="payload" className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{d.spec.payloadName}</span>
          <Badge dot="emerald">{rcs ? 'In LEO' : 'In GEO'}</Badge>
        </div>
        <span className="text-xs text-muted">{fmtTonnes(d.spec.payloadMass)} dry · its own thrusters below</span>
      </StackRow>
      {sat && (
        <div className="hud-row flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Thrusters · Hydrazine</span>
            <span className="text-xs text-muted">
              {sat.engineCount} × {sat.engine.thrustVac} N · Isp {sat.engine.ispVac} s
            </span>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>Load {Math.round(sat.fuelMass)} kg · full</span>
            <span>Δv {Math.round(d.byStage.sat.dv)} m/s</span>
          </div>
        </div>
      )}
      {rcs && (
        <div className="hud-row flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">RCS quads · translation</span>
            <span className="text-xs text-muted">
              {RCS.quads} × {RCS.perQuad} × {RCS.thrust} N · Isp {RCS.isp} s
            </span>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>+{RCS.dryMass} kg · same hydrazine tank</span>
            <span>
              fore/aft {(RCS.axial / 1000).toFixed(2)} kN · sideways {(RCS.lateral / 1000).toFixed(2)} kN
            </span>
          </div>
        </div>
      )}
      {dock && (
        <div className="hud-row flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Docking port</span>
            <span className="text-xs text-muted">+{DOCK.mass} kg · on the nose</span>
          </div>
          <span className="text-xs text-muted">
            Latches catch at {DOCK.closingMin}–{DOCK.closingMax} m/s, under {DOCK.lateralMax * 100} cm off the line and {DOCK.angleMaxDeg}° of tilt.
          </span>
        </div>
      )}
      <p className="px-1 text-xs text-muted">
        Stage 2 and the kick motor were left behind on the way up. Every m/s from here is hydrazine the satellite cannot get back: it is its whole working life.
      </p>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="Mass" value={fmtTonnes(d.massKg)} />
        <Stat label="Thrust" value={`${Math.round(sat?.thrustVac ?? 0)} N`} />
        <Stat label="Burn" value={fmtBurn(d.burnTime)} />
      </div>
    </section>
  )
}

/**
 * Booster Back (4.4): the standard stack flies the ascent; what this level is
 * about is Stage 1 after staging, with legs and grid fins and the propellant
 * it kept for the way home.
 */
function BoosterStack() {
  const d = useDesignDerived()
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  const level = getLevel(levelId)
  const st = stagingSnapshot(level, resolveSite(level, siteId))
  const s1 = d.spec.s1
  const reserve = level.staging?.s1FuelKg ?? 0
  const perEngine = s1.engine.thrustVac
  const atSep = s1.dryMass + reserve
  const empty = s1.dryMass
  const dv = s1.engine.ispVac * G0 * Math.log(atSep / empty)
  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        <span className="text-xs text-muted">Standard stack · Stage 1 comes home</span>
      </div>
      <div className="hud-row flex flex-col gap-1 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Stage 2 + {d.spec.payloadName}</span>
          <Badge>Flies on</Badge>
        </div>
        <span className="text-xs text-muted">
          Separates at T+ {Math.round(st.met)} s: {(st.alt / 1000).toFixed(0)} km up, {(st.speed / 1000).toFixed(2)} km/s, {(st.downrange / 1000).toFixed(0)} km downrange, climbing at{' '}
          {st.gammaDeg.toFixed(0)}°. It flies on to orbit.
        </span>
      </div>
      <StackRow part="s1" className="flex flex-col gap-1.5 p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Stage 1 · {s1.engine.name} ×{s1.engineCount}</span>
          <Badge dot="orange">Returns</Badge>
        </div>
        <div className="flex justify-between text-xs text-muted">
          <span>Dry {fmtTonnes(empty)} · kept {fmtTonnes(reserve)}</span>
          <span>Δv {fmtKms(dv)} km/s</span>
        </div>
        <div className="flex justify-between text-xs text-muted">
          <span>Isp {s1.engine.ispSl}–{s1.engine.ispVac} s</span>
          <span>{(perEngine / 1000).toFixed(0)} kN each (vac)</span>
        </div>
      </StackRow>
      <div className="hud-row flex flex-col gap-1.5 p-3">
        <span className="text-sm font-semibold">Burns home</span>
        {(['boostback', 'entry', 'landing'] as const).map((id) => (
          <div key={id} className="flex justify-between text-xs text-muted">
            <span>{id === 'boostback' ? 'Boostback' : id === 'entry' ? 'Entry burn' : 'Landing burn'}</span>
            <span>
              {BOOSTER.engines[id]} engines · {((perEngine * BOOSTER.engines[id]) / 1e6).toFixed(2)} MN
            </span>
          </div>
        ))}
        <span className="text-[11px] text-muted">Throttle floor {Math.round(BOOSTER.minThrottle * 100)}%: the engines cannot run gentler than that.</span>
      </div>
      <div className="hud-row flex flex-col gap-1 p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Legs · grid fins</span>
          <span className="text-xs text-muted">+{fmtTonnes(BOOSTER.legsMass)}</span>
        </div>
        <span className="text-xs text-muted">
          Four legs open with the landing burn: ≤ {BOOSTER.touchdown.vertical} m/s down, ≤ {BOOSTER.touchdown.horizontal} m/s sideways, ≤ {Math.round(BOOSTER.touchdown.tilt / DEG)}°. Four fins steer the fall, up to {BOOSTER.finLD} of the drag as lift.
        </span>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="At staging" value={fmtTonnes(atSep)} />
        <Stat label="Empty" value={fmtTonnes(empty)} />
        <Stat label="Mass ratio" value={(atSep / empty).toFixed(2)} />
      </div>
    </section>
  )
}

/** Sea-level density for the terminal speed under a canopy, kg/m³. */
const RHO_SL = 1.225

/**
 * Act IV: the capsule on its own in orbit, the retro pack on its heat shield
 * (in the kick motor's place) and the parachutes in its nose.
 */
function CapsuleStack() {
  const d = useDesignDerived()
  const fill = useDesign((s) => s.config.retro?.fuelFraction ?? 1)
  const selected = useDesign((s) => s.selected === 'kick')
  const setRetroFuel = useDesign((s) => s.setRetroFuel)
  const retro = d.spec.kick
  const fixed = d.retroFixed
  const pct = Math.round((fixed ?? fill) * 100)
  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        <span className="text-xs text-muted">In orbit · the capsule flies home alone</span>
      </div>
      <StackRow part="payload" className="flex flex-col gap-1 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Capsule · {d.spec.payloadName}</span>
          <Badge>Crewed</Badge>
        </div>
        <span className="text-xs text-muted">
          {fmtTonnes(CAPSULE.mass)} · {CAPSULE.diameter} m shield · L/D up to 0.3 · trim {Math.round(CAPSULE.trimAlpha * 57.2958)}°
        </span>
      </StackRow>
      {retro && (
        <StackRow part="kick" className="flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Retro pack · Solid</span>
            <span className="text-xs text-muted">
              {retro.engineCount} × {retro.engine.thrustVac / 1000} kN · Isp {retro.engine.ispVac} s
            </span>
          </div>
          <div className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
            <Slider
              aria-label="Retro pack propellant"
              value={[pct]}
              min={0}
              max={100}
              step={1}
              tone="ink"
              selected={selected}
              disabled={fixed !== null}
              onValueChange={([v]) => setRetroFuel((v ?? 0) / 100)}
            />
            <span className="w-10 text-right text-sm">{pct}%</span>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>
              {fixed !== null ? 'Load set by the mission' : 'Load'} {Math.round(retro.fuelMass)} kg · burns {retro.mdot > 0 ? (retro.fuelMass / retro.mdot).toFixed(0) : 0} s
            </span>
            <span>Δv {Math.round(d.byStage.kick.dv)} m/s</span>
          </div>
        </StackRow>
      )}
      <div className="hud-row flex flex-col gap-1.5 p-3">
        <span className="text-sm font-semibold">Parachutes</span>
        {(['drogue', 'mains'] as const).map((id) => {
          const c = CHUTES[id]
          const vt = Math.sqrt((2 * CAPSULE.mass * G0) / (RHO_SL * (chuteCdA(id) + capsuleCd(0) * CAPSULE.area)))
          return (
            <div key={id} className="flex justify-between text-xs text-muted">
              <span>
                {c.name} · {c.count} × {c.diameter} m · open below Mach {c.machMax}, q {c.qMax / 1000} kPa
              </span>
              <span>{vt.toFixed(1)} m/s</span>
            </div>
          )
        })}
        <span className="text-[11px] text-muted">Right: falling speed at sea level under each alone, √(2mg / ρ·C_DA), capsule included.</span>
      </div>
      <p className="px-1 text-xs text-muted">
        Stage 2 put the capsule here and is gone. The retro pack brakes it out of orbit and drops away; the air does the rest of the braking.
      </p>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="Mass" value={fmtTonnes(d.massKg)} />
        <Stat label="Thrust" value={`${((retro?.thrustVac ?? 0) / 1000).toFixed(0)} kN`} />
        <Stat label="Burn" value={fmtBurn(d.burnTime)} />
      </div>
    </section>
  )
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className="flex items-center gap-1.5 text-[16px] font-semibold">
        {warn && <span className="size-1.5 rounded-full bg-red" aria-label="too low" />}
        {value}
      </span>
    </div>
  )
}

/** Builder: the biprop tug under the payload, its propellant load (it relights: carry what the burns need). */
function TugRow() {
  const d = useDesignDerived()
  const fill = useDesign((s) => s.config.tug?.fuelFraction ?? 1)
  const selected = useDesign((s) => s.selected === 'kick')
  const setTugFuel = useDesign((s) => s.setTugFuel)
  const tug = d.spec.kick!
  const pct = Math.round(fill * 100)
  return (
    <StackRow part="kick" className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Tug · Biprop</span>
        <span className="text-xs text-muted">
          {(tug.thrustVac / 1000).toFixed(0)} kN · Isp {tug.engine.ispVac} s · relights
        </span>
      </div>
      <div className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
        <Slider aria-label="Tug propellant" value={[pct]} min={0} max={100} step={1} tone="ink" selected={selected} onValueChange={([v]) => setTugFuel((v ?? 0) / 100)} />
        <span className="w-10 text-right text-sm">{pct}%</span>
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>
          Load {Math.round(tug.fuelMass).toLocaleString('en-US')} of {SLOTS.tug.capacity.toLocaleString('en-US')} kg
        </span>
        <span>Δv {fmtKms(d.byStage.kick.dv)} km/s</span>
      </div>
    </StackRow>
  )
}
