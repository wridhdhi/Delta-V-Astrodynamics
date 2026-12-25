import { Crosshair, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAction } from '@/input/useKeyboard'
import { useDesign, useDesignDerived, type ViewMode } from '@/store/design'
import { getLevel } from '@/game/levels'
import { useApp } from '@/store/app'
import { AutosizeCard } from './AutosizeCard'
import { PhasingCard } from './PhasingCard'
import { TransferCard } from './TransferCard'
import { DeltaVCard } from './DeltaVCard'
import { EntryCard } from './EntryCard'
import { LandingCard } from './LandingCard'
import { PartsCard } from './PartsCard'
import { RendezvousCard } from './RendezvousCard'
import { StackCard } from './StackCard'
import { VoyagePlanner } from './VoyagePlanner'
import { RealOrbitPlanner } from './RealOrbitPlanner'
import { HeavyPlanner } from './HeavyPlanner'
import { StrangePlanner } from './StrangePlanner'
import { LanderPlanner } from './LanderDesign'
import { FieldPlanner } from './FieldPlanner'
import { isFieldLevel } from '@/game/fieldFlight'
import { isBuildLevel } from '@/game/builder'
import { BuilderFlow, BuildModeToggle } from './builder/BuilderFlow'

const MODES: { id: ViewMode; label: string }[] = [
  { id: 'transparent', label: 'Transparent' },
  { id: 'solid', label: 'Solid' },
  { id: 'exploded', label: 'Exploded' },
]

export function DesignHud() {
  const derived = useDesignDerived()
  const runAutosize = useDesign((s) => s.runAutosize)
  const save = useDesign((s) => s.save)
  const planner = useApp((s) => {
    const l = getLevel(s.levelId)
    return l.lander ? 'lander' : l.realOrbit ? 'real' : l.goal.type === 'heavy' ? 'heavy' : l.goal.type === 'strange' ? 'strange' : l.rendezvous ? 'rendezvous' : l.voyage ? 'voyage' : isFieldLevel(l) ? 'field' : l.biElliptic ? 'transfer' : l.phasing ? 'phasing' : l.goal.type === 'entry' ? 'entry' : l.goal.type === 'landing' ? 'landing' : null
  })

  const autosize = () => {
    if (derived.need && !planner) runAutosize(derived.need.total)
  }
  useAction('design.autosize', autosize)
  useAction('design.save', save)
  // Build levels walk the guided step flow in the left column (or free build: today's cards).
  const build = useApp((s) => isBuildLevel(getLevel(s.levelId)))
  const freeBuild = useDesign((s) => s.freeBuild)

  return (
    <>
      <ViewToggle />
      <ZoomCard />
      {build && <BuildModeToggle />}
      {build && !freeBuild ? <BuilderFlow onAutosize={derived.need && !planner ? autosize : null} /> : <PartsCard />}
      <StackCard />
      <DeltaVCard />
      {/* A level with a route or a drift to choose plans it here; the loads are fixed, so there is nothing to auto-size. */}
      {planner === 'lander' ? (
        <LanderPlanner onSave={save} />
      ) : planner === 'real' ? (
        <RealOrbitPlanner onSave={save} />
      ) : planner === 'heavy' ? (
        <HeavyPlanner onSave={save} />
      ) : planner === 'strange' ? (
        <StrangePlanner onSave={save} />
      ) : planner === 'voyage' ? (
        <VoyagePlanner onSave={save} />
      ) : planner === 'field' ? (
        <FieldPlanner onSave={save} />
      ) : planner === 'transfer' ? (
        <TransferCard onSave={save} />
      ) : planner === 'phasing' ? (
        <PhasingCard onSave={save} />
      ) : planner === 'entry' ? (
        <EntryCard onSave={save} />
      ) : planner === 'landing' ? (
        <LandingCard onSave={save} />
      ) : planner === 'rendezvous' ? (
        <RendezvousCard onSave={save} />
      ) : (
        <AutosizeCard onAutosize={autosize} onSave={save} />
      )}
    </>
  )
}

function ViewToggle() {
  const mode = useDesign((s) => s.viewMode)
  const setMode = useDesign((s) => s.setViewMode)
  return (
    <div className="pointer-events-auto absolute left-[344px] top-16 flex rounded-[10px] border border-line bg-white/70 p-[3px]" role="radiogroup" aria-label="Rocket view">
      {MODES.map((m) => (
        <Button
          key={m.id}
          variant="segment"
          size="sm"
          className="h-[30px] px-3 text-sm"
          role="radio"
          aria-checked={mode === m.id}
          data-active={mode === m.id}
          onClick={() => setMode(m.id)}
        >
          {m.label}
        </Button>
      ))}
    </div>
  )
}

function ZoomCard() {
  const command = useDesign((s) => s.cameraCommand)
  const items = [
    { kind: 'in' as const, label: 'Zoom in', icon: <Plus /> },
    { kind: 'out' as const, label: 'Zoom out', icon: <Minus /> },
    { kind: 'reset' as const, label: 'Reset camera', icon: <Crosshair /> },
  ]
  return (
    <div className="hud-card absolute right-[344px] top-1/2 flex w-12 -translate-y-1/2 flex-col gap-1.5 p-1.5">
      {items.map((it) => (
        <Tooltip key={it.kind}>
          <TooltipTrigger asChild>
            <Button size="icon" aria-label={it.label} onClick={() => command(it.kind)}>
              {it.icon}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{it.label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
}
