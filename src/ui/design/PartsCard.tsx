import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ispChartPosition, isEngineUnlocked } from '@/game/unlocks'
import { cn } from '@/lib/utils'
import { BOOSTER } from '@/sim/booster'
import { ENGINE_ORDER, ENGINES, PAYLOADS, SLOTS, type EngineSpec } from '@/sim/parts'
import { currentAct, useApp } from '@/store/app'
import { useDesign, useFlownConfig, type PartsTab } from '@/store/design'
import { fmtTonnes } from '../format'
import { ACT_ORDER } from '@/game/levels'
import { DOCK, RCS } from '@/sim/rcs'

export function PartsCard() {
  const tab = useDesign((s) => s.partsTab)
  const setTab = useDesign((s) => s.setPartsTab)
  const act = useApp(currentAct)
  const unlocked = ENGINE_ORDER.filter((id) => isEngineUnlocked(ENGINES[id], act)).length
  const flown = useFlownConfig()
  const capsule = flown.payloadId === 'capsule'
  const legs = Boolean(flown.legs)

  return (
    <section className="hud-card absolute left-3 top-16 flex h-[520px] w-80 flex-col gap-3 p-4" aria-label="Parts">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Parts</h2>
        <span className="text-xs text-muted">
          {unlocked} of {ENGINE_ORDER.length} unlocked
        </span>
      </div>
      <Tabs value={tab} onValueChange={(v) => setTab(v as PartsTab)} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList>
          <TabsTrigger value="engines">Engines</TabsTrigger>
          <TabsTrigger value="tanks">Tanks</TabsTrigger>
          <TabsTrigger value="payload">Payload</TabsTrigger>
        </TabsList>
        <TabsContent value="engines" className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex justify-between px-1 text-2xs text-muted">
            <span>Vacuum Isp, log scale</span>
            <span>200 s – 20,000 s</span>
          </div>
          <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-[5px] overflow-y-auto px-1 pb-1">
            {ENGINE_ORDER.map((id) => (
              <EngineRow key={id} engine={ENGINES[id]} />
            ))}
          </div>
        </TabsContent>
        <TabsContent value="tanks" className="flex flex-col gap-2">
          <InfoRow title="Stage 1 tank" value={`${fmtTonnes(SLOTS.s1.tankCapacity)} max`} sub={`Dry ${fmtTonnes(SLOTS.s1.tankDry)} · fill with the Stack slider`} />
          <InfoRow title="Stage 2 tank" value={`${fmtTonnes(SLOTS.s2.tankCapacity)} max`} sub={`Dry ${fmtTonnes(SLOTS.s2.tankDry)} · fill with the Stack slider`} />
          <InfoRow title="Kick motor" value={`${fmtTonnes(SLOTS.kick.capacity)} max`} sub={`Case ${fmtTonnes(SLOTS.kick.caseDry)} · solid, burns all it holds · Act III`} />
          <InfoRow
            title="Satellite thrusters"
            value={`${SLOTS.sat.capacity.toLocaleString('en-US')} kg max`}
            sub={`${SLOTS.sat.thrusters} × ${ENGINES.hydrazine.thrustVac} N hydrazine · Isp ${ENGINES.hydrazine.ispVac} s · Act III`}
          />
          <InfoRow
            title="Retro pack"
            value={`${SLOTS.retro.capacity} kg max`}
            sub={`${SLOTS.retro.motors} × ${ENGINES.retro.thrustVac / 1000} kN solids · Isp ${ENGINES.retro.ispVac} s · on the capsule's shield · Act IV`}
            inUse={capsule}
          />
          {/* Act IV hardware (unlocks with the retro pack). */}
          {isEngineUnlocked(ENGINES.retro, act) && (
            <InfoRow
              title="Landing legs · grid fins"
              value={`+${fmtTonnes(BOOSTER.legsMass)}`}
              sub={`On Stage 1 · legs take ≤ ${BOOSTER.touchdown.vertical} m/s · fins steer the fall · Act IV`}
              inUse={legs}
            />
          )}
          {/* Act V hardware. */}
          {ACT_ORDER.indexOf(act) >= ACT_ORDER.indexOf('V') && (
            <>
              <InfoRow title="RCS quads" value={`+${RCS.dryMass} kg`} sub={`${RCS.quads} × ${RCS.perQuad} × ${RCS.thrust} N · Isp ${RCS.isp} s · move without turning · Act V`} inUse={Boolean(flown.rcs)} />
              <InfoRow title="Docking port" value={`+${DOCK.mass} kg`} sub={`On Relay-1's nose · latches at ${DOCK.closingMin}–${DOCK.closingMax} m/s · Act V`} inUse={Boolean(flown.dock)} />
            </>
          )}
          {/* Act VI hardware (unlocks with the ion engine). */}
          {isEngineUnlocked(ENGINES.ion, act) && (
            <>
              <InfoRow title="Departure stage" value={`${fmtTonnes(SLOTS.departure.capacity)} max`} sub={`Dry ${fmtTonnes(SLOTS.departure.tankDry)} · hydrolox or nuclear thermal · relights · Act VI`} inUse={Boolean(flown.departure)} />
              <InfoRow title="Xenon tank" value={`${SLOTS.ion.capacity} kg max`} sub={`${SLOTS.ion.thrusters} × ${ENGINES.ion.thrustVac} N Hall thruster · Isp ${ENGINES.ion.ispVac.toLocaleString('en-US')} s · Act VI`} inUse={flown.sat?.engineId === 'ion'} />
            </>
          )}
          {/* Act X hardware: the fusion drive is fiction, and says so. */}
          {isEngineUnlocked(ENGINES.fusion, act) && (
            <InfoRow
              title="Fusion drive · fiction"
              value={`+${fmtTonnes(ENGINES.fusion.mass)}`}
              sub={`In the departure stage · ${ENGINES.fusion.thrustVac / 1000} kN · Isp ${ENGINES.fusion.ispVac.toLocaleString('en-US')} s · no such engine exists · Act X`}
              inUse={flown.departure?.engineId === 'fusion'}
            />
          )}
          <InfoRow title="Solid booster" value={`${fmtTonnes(SLOTS.booster.fuel)} fixed`} sub={`Casing ${fmtTonnes(SLOTS.booster.casingDry)} · burns once, can't stop`} />
        </TabsContent>
        <TabsContent value="payload" className="flex flex-col gap-2">
          <InfoRow title={PAYLOADS.relay1.name} value={fmtTonnes(PAYLOADS.relay1.mass)} sub="Relay satellite · deploy with J" inUse={!capsule && flown.payloadId !== 'probe'} />
          {isEngineUnlocked(ENGINES.retro, act) && (
            <>
              <InfoRow title={`Capsule · ${PAYLOADS.capsule.name}`} value={fmtTonnes(PAYLOADS.capsule.mass)} sub="Crew capsule · heat shield, lifting entry · Act IV" inUse={capsule} />
              <InfoRow title="Parachutes" value="2 + 3" sub="Drogues 2 × 7 m, mains 3 × 25 m · open with Space · Act IV" inUse={capsule} />
            </>
          )}
          {isEngineUnlocked(ENGINES.ion, act) && <InfoRow title={`Probe · ${PAYLOADS.probe.name}`} value={fmtTonnes(PAYLOADS.probe.mass)} sub="Interplanetary probe · leaves Earth on a departure stage · Act VI" inUse={flown.payloadId === 'probe'} />}
          <InfoRow title="Fairing" value={fmtTonnes(SLOTS.fairing.mass)} sub="Shields the payload · jettison with F" />
        </TabsContent>
      </Tabs>
    </section>
  )
}

function EngineRow({ engine }: { engine: EngineSpec }) {
  const config = useDesign((s) => s.config)
  const selected = useDesign((s) => s.selected)
  const setEngine = useDesign((s) => s.setEngine)

  const act = useApp(currentAct)
  const unlocked = isEngineUnlocked(engine, act)
  const flown = useFlownConfig()
  // A satellite on station flies none of the launcher's engines.
  // Act VI: the departure stage's engine and the probe's ion engine.
  const voyage = Boolean(flown.departure) || flown.sat?.engineId === 'ion'
  // Act VII: a lander flies its own engines (listed on its Stack), none of these.
  const inUse = flown.lander
    ? false
    : voyage
    ? engine.id === flown.departure?.engineId || engine.id === flown.sat?.engineId
    : flown.sat || flown.retro
    ? false
    : engine.id === 'akm'
      ? Boolean(flown.kick)
      : engine.solid
        ? config.boosterCount > 0
        : config.s1.engineId === engine.id || config.s2.engineId === engine.id
  const target = selected === 's1' || selected === 's2' ? selected : null
  const assignable = unlocked && !engine.solid && target !== null
  const p = ispChartPosition(engine.ispVac)
  const title = unlocked ? engine.name : `${engine.name} · Act ${engine.unlockAct}`

  const row = (
    <button
      type="button"
      disabled={!assignable}
      onClick={() => target && setEngine(target, engine.id)}
      className={cn(
        'hud-row flex w-full flex-col gap-[7px] px-3 py-[7px] text-left transition-shadow',
        unlocked ? 'enabled:hover:border-line-strong' : 'bg-fill-soft',
        inUse && 'border-orange shadow-[0_0_0_1px_#FF6B00]',
        !assignable && 'cursor-default',
      )}
    >
      <span className={cn('flex items-center justify-between text-sm', !unlocked && 'text-muted')}>
        <span className="font-semibold">{title}</span>
        <span className="flex items-center gap-2">
          {inUse && (
            <Badge tone="orange" className="h-5">
              In use
            </Badge>
          )}
          ~{engine.ispVac.toLocaleString('en-US')} s
        </span>
      </span>
      <span className="relative block h-[7px]" aria-hidden>
        <span className="absolute inset-x-0 top-[3px] h-px bg-line" />
        {unlocked && <span className="absolute left-0 top-[3px] h-px bg-ink" style={{ width: `${p * 100}%` }} />}
        <span
          className={cn(
            'absolute top-0 size-[7px] rounded-full',
            !unlocked ? 'border border-stroke bg-white' : inUse ? 'bg-orange' : 'bg-ink',
          )}
          style={{ left: `calc(${p * 100}% - ${p >= 1 ? 7 : 3}px)` }}
        />
      </span>
    </button>
  )

  const tip = !unlocked
    ? `Unlocks in Act ${engine.unlockAct}`
    : engine.id === 'akm'
      ? 'Kick motor: set its load in the Stack card'
      : engine.solid
        ? 'Boosters: set the count in the Stack card'
      : target
        ? `Use on ${target === 's1' ? 'Stage 1' : 'Stage 2'}`
        : 'Select Stage 1 or Stage 2 first'

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="block">{row}</span>
      </TooltipTrigger>
      <TooltipContent side="right">
        {tip}
        {engine.note ? ` · ${engine.note}` : ''}
      </TooltipContent>
    </Tooltip>
  )
}

function InfoRow({ title, value, sub, inUse }: { title: string; value: string; sub: string; inUse?: boolean }) {
  return (
    <div className={cn('hud-row flex flex-col gap-1 px-3 py-2.5', inUse && 'border-orange shadow-[0_0_0_1px_#FF6B00]')}>
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">{title}</span>
        <span>{value}</span>
      </div>
      <span className="text-xs text-muted">{sub}</span>
    </div>
  )
}
