import { useMemo } from 'react'
import { create } from 'zustand'
import { autoSize, evaluateBuild, kickDeltaV, type AutosizeResult } from '@/game/autosize'
import { planEntry, planGuided, type EntryPlan } from '@/game/entryPlan'
import { planLanding, type LandingOutcome } from '@/game/landingPlan'
import { getLevel, levelConfig, levelNeed, resolveSite, startsInOrbit, type FlightPlanChoice, type Need } from '@/game/levels'
import { loadBuild, loadBuilderUi, saveBuild, saveBuilderUi } from '@/game/save'
import { isBuildLevel, liftoffNumbers, type BuilderStepId } from '@/game/builder'
import { ENGINES, type EngineId } from '@/sim/parts'
import { buildVehicle, DEFAULT_VEHICLE, type VehicleConfig, type VehicleSpec } from '@/sim/vehicle'
import { voyageBuild, type VoyageChoice } from '@/game/voyage'
import type { RealOrbitChoice as RealOrbitOnly } from '@/game/realOrbits'
import type { StrangeChoice } from '@/game/strange'
import { heavyNumbers, heavyOpts, isHeavyGoal, type HeavyChoice } from '@/game/heavy'
import type { LanderChoice } from '@/game/lander'
import { isFieldLevel, type FieldChoice } from '@/game/fieldFlight'
import { currentSiteId, useApp } from './app'

/** Act VIII's choices, and Act XI's beside them (strange.ts: the heading, the kick, the target height). */
type RealOrbitChoice = RealOrbitOnly & StrangeChoice

export type DesignPart = 'payload' | 'kick' | 's2' | 's1' | 'boosters'
export type ViewMode = 'transparent' | 'solid' | 'exploded'
export type PartsTab = 'engines' | 'tanks' | 'payload'
export type CameraCommand = { kind: 'in' | 'out' | 'reset'; n: number }

/** ★★ needs this margin over Need. */
export const TARGET_MARGIN = 0.1
/** A kick motor load within this of the burn it flies is on target, m/s (the 3.1 goal allows about ±9). */
export const KICK_TOLERANCE = 5

interface DesignState {
  config: VehicleConfig
  selected: DesignPart
  viewMode: ViewMode
  partsTab: PartsTab
  keepTWR: boolean
  /** Config as last saved, to show unsaved changes. */
  savedConfig: VehicleConfig | null
  /** Increments on every successful save (drives the "Saved" flash). */
  saveTick: number
  lastAutosize: AutosizeResult | null
  camera: CameraCommand
  /** Bi-elliptic turn-around r_b / r₁ the player picked, per level id (absent: the level's default). */
  turnRatio: Record<string, number>
  /** GEO phasing days the player picked, per level id (absent: the level's default). */
  phasingDays: Record<string, number>
  /** Deorbit burn time (mission s) the player picked, per level id (absent: the level's default). */
  retroAt: Record<string, number>
  /** Booster landing-burn height (m) the player picked, per level id (absent: the level's default). */
  landingAlt: Record<string, number>
  /** Act V rendezvous choices the player picked, per level id (revolutions, Lambert cell, burn time, approach speed). */
  rendezvousPlan: Record<string, RendezvousPlan>
  /** Act VI: the voyage choices (TLI, porkchop cell, flyby or capture periapsis), per level id. */
  voyageChoice: Record<string, VoyageChoice & FieldChoice>
  /** Act VIII: the inclination (8.1, 8.2) and the ceiling answer (8.3), per level id. */
  realChoice: Record<string, RealOrbitChoice & HeavyChoice>
  /** Act VII: the lander choice (PDI range, separation height, canopy, liftoff), per level id. */
  landerChoice: Record<string, LanderChoice>

  select: (p: DesignPart) => void
  setViewMode: (m: ViewMode) => void
  setPartsTab: (t: PartsTab) => void
  setEngine: (stage: 's1' | 's2', id: EngineId) => void
  setFuel: (stage: 's1' | 's2', fraction: number) => void
  setBoosters: (n: VehicleConfig['boosterCount']) => void
  /** Kick motor load, 0..1 of a full motor. */
  setKickFuel: (fraction: number) => void
  /** Retro pack load, 0..1 of a full pack. */
  setRetroFuel: (fraction: number) => void
  setKeepTWR: (on: boolean) => void
  runAutosize: (need: number) => void
  save: () => boolean
  /** Replace the build (save-code import) and save it. */
  loadConfig: (config: VehicleConfig) => void
  cameraCommand: (kind: CameraCommand['kind']) => void
  setTurnRatio: (levelId: string, ratio: number) => void
  setPhasingDays: (levelId: string, days: number) => void
  setRetroAt: (levelId: string, t: number) => void
  setLandingAlt: (levelId: string, m: number) => void
  setRendezvousPlan: (levelId: string, patch: RendezvousPlan) => void
  setVoyageChoice: (levelId: string, patch: VoyageChoice & FieldChoice) => void
  setRealChoice: (levelId: string, patch: RealOrbitChoice & HeavyChoice) => void
  /** 10.1: heavy boosters (0, 2, 4, 6) in place of the standard ones. */
  setHeavyBoosters: (n: number) => void
  /** 8.3: the drag sail on Kite-7. */
  setSail: (on: boolean) => void
  setLanderChoice: (levelId: string, patch: LanderChoice) => void
  /** Guided builder: the step shown (build levels), and free build (today's cards in its place). Saved in this browser. */
  builderStep: BuilderStepId
  freeBuild: boolean
  setBuilderStep: (step: BuilderStepId) => void
  setFreeBuild: (on: boolean) => void
  /** Guided builder: apply a step option to the build. */
  applyConfig: (f: (c: VehicleConfig) => VehicleConfig) => void
  /** Tug load, 0..1 of a full tank. */
  setTugFuel: (fraction: number) => void
}

/** The rendezvous fields of a flight plan (Act V). */
export type RendezvousPlan = Pick<FlightPlanChoice, 'catchUpRevs' | 'lambertDepartS' | 'lambertTofS' | 'navBurnS' | 'approachMs'>

/** The design state a page load starts from: the saved build and the builder's step (older saves: the defaults for whatever they lack). */
export function initialDesignState(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage) {
  const config = loadBuild(storage)
  return { config: config ?? DEFAULT_VEHICLE, savedConfig: config, ...loadBuilderUi(storage) }
}

/** Test hook (Review Focus 1): what the store would start with from this storage. */
export const rehydrateDesignForTest = initialDesignState

const initial = initialDesignState()

export const useDesign = create<DesignState>((set, get) => ({
  config: initial.config,
  selected: 's2',
  viewMode: 'transparent',
  partsTab: 'engines',
  keepTWR: true,
  savedConfig: initial.savedConfig,
  builderStep: initial.builderStep,
  freeBuild: initial.freeBuild,
  saveTick: 0,
  lastAutosize: null,
  camera: { kind: 'reset', n: 0 },
  turnRatio: {},
  phasingDays: {},
  retroAt: {},
  landingAlt: {},
  rendezvousPlan: {},
  voyageChoice: {},
  realChoice: {},
  landerChoice: {},

  select: (selected) => set({ selected }),
  setViewMode: (viewMode) => set({ viewMode }),
  setPartsTab: (partsTab) => set({ partsTab }),
  setEngine: (stage, id) => {
    if (ENGINES[id].solid) return
    set((s) => ({ config: { ...s.config, [stage]: { ...s.config[stage], engineId: id } }, lastAutosize: null }))
  },
  setFuel: (stage, fraction) =>
    set((s) => ({
      config: { ...s.config, [stage]: { ...s.config[stage], fuelFraction: Math.min(1, Math.max(0, fraction)) } },
      lastAutosize: null,
    })),
  setBoosters: (boosterCount) => set((s) => ({ config: { ...s.config, boosterCount }, lastAutosize: null })),
  setKickFuel: (fraction) =>
    set((s) => ({ config: { ...s.config, kick: { fuelFraction: Math.min(1, Math.max(0, fraction)) } }, lastAutosize: null })),
  setRetroFuel: (fraction) =>
    set((s) => ({ config: { ...s.config, retro: { fuelFraction: Math.min(1, Math.max(0, fraction)) } }, lastAutosize: null })),
  setKeepTWR: (keepTWR) => set({ keepTWR }),
  runAutosize: (need) => {
    const app = useApp.getState()
    const level = getLevel(app.levelId)
    const upperOnly = startsInOrbit(level)
    const flown = levelConfig(get().config, level)
    const burns = levelNeed(level, resolveSite(level, currentSiteId(app)), planChoiceFor(app.levelId)).burns
    const kickBurn = flown.kick && burns ? burns[burns.length - 1] : undefined
    const res = autoSize(flown, need, { minTWR: get().keepTWR ? 1.2 : 1.0, targetMargin: TARGET_MARGIN, upperOnly, kickBurn, fluid: level.fluid })
    // Only what the player sizes changes: a level-fixed Stage 2 load stays the player's own.
    const config = kickBurn !== undefined ? { ...get().config, kick: res.config.kick } : { ...res.config, kick: get().config.kick }
    set({ config, lastAutosize: res })
  },
  save: () => {
    const ok = saveBuild(get().config)
    if (ok) set((s) => ({ savedConfig: s.config, saveTick: s.saveTick + 1 }))
    return ok
  },
  loadConfig: (config) => {
    set({ config, lastAutosize: null })
    get().save()
  },
  cameraCommand: (kind) => set((s) => ({ camera: { kind, n: s.camera.n + 1 } })),
  setTurnRatio: (levelId, ratio) => set((s) => ({ turnRatio: { ...s.turnRatio, [levelId]: ratio } })),
  setPhasingDays: (levelId, days) => set((s) => ({ phasingDays: { ...s.phasingDays, [levelId]: days } })),
  setRetroAt: (levelId, t) => set((s) => ({ retroAt: { ...s.retroAt, [levelId]: t } })),
  setLandingAlt: (levelId, m) => set((s) => ({ landingAlt: { ...s.landingAlt, [levelId]: m } })),
  setRendezvousPlan: (levelId, patch) => set((s) => ({ rendezvousPlan: { ...s.rendezvousPlan, [levelId]: { ...s.rendezvousPlan[levelId], ...patch } } })),
  setVoyageChoice: (levelId, patch) => set((s) => ({ voyageChoice: { ...s.voyageChoice, [levelId]: { ...s.voyageChoice[levelId], ...patch } } })),
  setRealChoice: (levelId, patch) => set((s) => ({ realChoice: { ...s.realChoice, [levelId]: { ...s.realChoice[levelId], ...patch } } })),
  setHeavyBoosters: (n) => set((s) => ({ config: { ...s.config, heavyBoosters: n }, lastAutosize: null })),
  setSail: (sail) => set((s) => ({ config: { ...s.config, sail } })),
  setLanderChoice: (levelId, patch) => set((s) => ({ landerChoice: { ...s.landerChoice, [levelId]: { ...s.landerChoice[levelId], ...patch } } })),
  setBuilderStep: (builderStep) => {
    set({ builderStep })
    saveBuilderUi({ builderStep, freeBuild: get().freeBuild })
  },
  setFreeBuild: (freeBuild) => {
    set({ freeBuild })
    saveBuilderUi({ builderStep: get().builderStep, freeBuild })
  },
  applyConfig: (f) => set((s) => ({ config: f(s.config), lastAutosize: null })),
  setTugFuel: (fraction) =>
    set((s) => ({ config: { ...s.config, tug: { fuelFraction: Math.min(1, Math.max(0, fraction)) } }, lastAutosize: null })),
}))

/** The flight-plan choices for a level (what the Launch view's session flies). */
export function planChoiceFor(
  levelId: string,
  turnRatio: Record<string, number> = useDesign.getState().turnRatio,
  phasingDays: Record<string, number> = useDesign.getState().phasingDays,
  retroAt: Record<string, number> = useDesign.getState().retroAt,
  landingAlt: Record<string, number> = useDesign.getState().landingAlt,
  rendezvousPlan: Record<string, RendezvousPlan> = useDesign.getState().rendezvousPlan,
  voyageChoice: Record<string, VoyageChoice & FieldChoice> = useDesign.getState().voyageChoice,
  realChoice: Record<string, RealOrbitChoice & HeavyChoice> = useDesign.getState().realChoice,
  landerChoice: Record<string, LanderChoice> = useDesign.getState().landerChoice,
): FlightPlanChoice {
  const k = turnRatio[levelId]
  const d = phasingDays[levelId]
  const t = retroAt[levelId]
  const h = landingAlt[levelId]
  return {
    ...(k !== undefined && { turnRatio: k }),
    ...(d !== undefined && { phasingDays: d }),
    ...(t !== undefined && { retroAtS: t }),
    ...(h !== undefined && { landingAltM: h }),
    ...rendezvousPlan[levelId],
    ...voyageChoice[levelId],
    ...realChoice[levelId],
    ...landerChoice[levelId],
  }
}

/** The current level's flight-plan choices, as a hook. */
export function usePlanChoice(): FlightPlanChoice {
  const levelId = useApp((s) => s.levelId)
  const turnRatio = useDesign((s) => s.turnRatio)
  const phasingDays = useDesign((s) => s.phasingDays)
  const retroAt = useDesign((s) => s.retroAt)
  const landingAlt = useDesign((s) => s.landingAlt)
  const rendezvousPlan = useDesign((s) => s.rendezvousPlan)
  const voyageChoice = useDesign((s) => s.voyageChoice)
  const realChoice = useDesign((s) => s.realChoice)
  const landerChoice = useDesign((s) => s.landerChoice)
  return useMemo(
    () => planChoiceFor(levelId, turnRatio, phasingDays, retroAt, landingAlt, rendezvousPlan, voyageChoice, realChoice, landerChoice),
    [levelId, turnRatio, phasingDays, retroAt, landingAlt, rendezvousPlan, voyageChoice, realChoice, landerChoice],
  )
}

export interface DesignDerived {
  spec: VehicleSpec
  need: Need | null
  total: number
  twr: number
  margin: number | null
  /** Stars the build can earn before flight (★★★ is decided in flight). */
  stars: 0 | 1 | 2
  massKg: number
  burnTime: number
  byStage: ReturnType<typeof evaluateBuild>['budget']['byStage']
  /** The level starts in orbit: only Stage 2 and the payload fly. */
  upperOnly: boolean
  /** The satellite flies alone on its own thrusters (Stage 2 long gone). */
  satelliteOnly: boolean
  /** The capsule flies alone on its retro pack (Act IV). */
  capsule: boolean
  /** Act VI: a voyage (the departure stage and the probe fly alone). */
  voyage: boolean
  /** Act VII: a lander (its descent and ascent stages fly alone, loaded by the level). */
  lander: boolean
  /** The level fixes the retro pack's load, 0..1; null: the player's slider. */
  retroFixed: number | null
  /** The level fixes Stage 2's load (what the ascent left), 0..1; null: the player's slider. */
  upperFuelFixed: number | null
  /** The kick motor against the burns it must share with Stage 2; null without one. */
  kick: KickCheck | null
  /** The level's own ★★ test (in place of the margin), or null. */
  secondStarLabel: string | null
  /** Act IV: the deorbit and entry this build and plan fly, against the goal's limits; null on other levels. */
  entry: EntryCheck | null
  /** Booster Back: the landing this plan flies; null on other levels. */
  landing: LandingOutcome | null
}

export interface EntryCheck {
  plan: EntryPlan
  /** Target levels: whether the guidance can reach the target from this burn. */
  reach: 'ok' | 'short' | 'long' | null
  g: boolean
  heat: boolean
  splash: boolean
  /** Inside the target circle (undefined: no target). */
  target?: boolean
  ok: boolean
}

/** The predicted entry of a capsule level against its goal. */
export function entryCheck(level: ReturnType<typeof getLevel>, config: VehicleConfig, plan: FlightPlanChoice): EntryCheck | null {
  const g = level.goal
  if (g.type !== 'entry') return null
  const guided = g.target ? planGuided(level, config, plan) : null
  const p = guided?.plan ?? planEntry(level, config, plan)
  if (!p) return null
  const down = p.end === 'ground'
  const gOk = p.peakG <= g.gMax
  const heat = p.heatLoad <= g.heatLoadMaxMJ * 1e6
  const splash = down && p.speed <= g.splashMaxMs
  const target = g.target ? down && guided?.reach === 'ok' && p.miss !== null && p.miss <= g.target.radiusKm * 1000 : undefined
  return { plan: p, reach: guided?.reach ?? null, g: gOk, heat, splash, ...(target !== undefined && { target }), ok: gOk && heat && splash && target !== false }
}

/**
 * A kick motor level splits the transfer: Stage 2 flies the first burn (it
 * must hold at least that), the kick motor the last, all at once (its load
 * must give that Δv, no more and no less).
 */
export interface KickCheck {
  /** Kick motor Δv with the payload on top, and the burn it flies, m/s. */
  dv: number
  burn: number
  /** dv − burn, m/s (+ over, − short). */
  diff: number
  onTarget: boolean
  /** Stage 2 Δv (kick motor on top) and the burn it flies, m/s. */
  s2Dv: number
  s2Burn: number
  s2Ok: boolean
}

/** The vehicle the current level flies: the build with the level's hardware and fixed loads. */
export function useFlownConfig(): VehicleConfig {
  const config = useDesign((s) => s.config)
  const levelId = useApp((s) => s.levelId)
  return useMemo(() => levelConfig(config, getLevel(levelId)), [config, levelId])
}

/** Everything the Design HUD shows, computed from the config and the level. */
export function useDesignDerived(): DesignDerived {
  const config = useFlownConfig()
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  const plan = usePlanChoice()
  return useMemo(() => {
    const spec = buildVehicle(config)
    const level = getLevel(levelId)
    const need = levelNeed(level, resolveSite(level, siteId), plan)
    const upperOnly = startsInOrbit(level)
    const satelliteOnly = level.start?.satelliteOnly === true
    const capsule = Boolean(level.hardware?.includes('capsule'))
    // Act VI: only the departure stage and the probe fly (the launcher is gone).
    const voyage = Boolean(level.voyage) || (isFieldLevel(level) && level.start?.upperFuelFraction === undefined)
    const lander = Boolean(level.lander)
    const stats = voyage || lander ? voyageBuild(config, need?.total ?? 1) : evaluateBuild(config, need?.total ?? 1, upperOnly, satelliteOnly, capsule, level.fluid)
    // A level with no Δv Need (a prediction) has no margin to speak of.
    const margin = need && need.total > 0 ? stats.margin : null
    // Build levels: liftoff T/W at the level world's gravity at the site (the builder's check).
    if (isBuildLevel(level) && !upperOnly) stats.twr = liftoffNumbers(level, config, resolveSite(level, siteId)).twr
    // In orbit there is no weight to lift: any thrust will do.
    // 10.1: thrust-to-weight at Gravis's gravity, not Earth's.
    if (isHeavyGoal(level.goal)) stats.twr = heavyNumbers(config, level.goal.periapsisMinKm, heavyOpts(level, plan)).twr
    const canFly = upperOnly || voyage || lander ? stats.twr > 0 : stats.twr > 1
    let kick: KickCheck | null = null
    const burns = need?.burns
    if (config.kick && burns && burns.length >= 2) {
      const dv = kickDeltaV(config)
      const burn = burns[burns.length - 1]!
      const s2Burn = burns[0]!
      const s2Dv = stats.budget.byStage.s2.dv
      kick = { dv, burn, diff: dv - burn, onTarget: Math.abs(dv - burn) <= KICK_TOLERANCE, s2Dv, s2Burn, s2Ok: s2Dv >= s2Burn + (need?.losses ?? 0) }
    }
    const entry = capsule ? entryCheck(level, config, plan) : null
    const site = resolveSite(level, siteId)
    const landing = level.goal.type === 'landing' ? planLanding(level, plan, site) : null
    const stars: 0 | 1 | 2 = entry
      ? entry.ok ? (level.secondStar ? 2 : 1) : 0
      : landing
      ? landing.result !== 'landed' ? 0 : level.secondStar?.metric === 'missM' && landing.miss <= level.secondStar.max ? 2 : 1
      : kick
      ? !kick.s2Ok || stats.budget.total < (need?.total ?? 0) ? 0 : kick.onTarget ? 2 : 1
      : !need || !canFly || stats.budget.total < need.total
        ? 0
        : need.total <= 0 || level.secondStar || (margin ?? 0) >= TARGET_MARGIN
          ? 2
          : 1
    return {
      spec,
      need,
      total: stats.budget.total,
      twr: stats.twr,
      margin,
      stars,
      massKg: stats.budget.mass,
      burnTime: stats.budget.burnTime,
      byStage: stats.budget.byStage,
      upperOnly,
      satelliteOnly,
      capsule,
      voyage,
      lander,
      retroFixed: level.retro?.fill ?? null,
      upperFuelFixed: level.start?.upperFuelFraction ?? null,
      kick,
      secondStarLabel: level.secondStar?.label ?? null,
      entry,
      landing,
    }
  }, [config, levelId, siteId, plan])
}
