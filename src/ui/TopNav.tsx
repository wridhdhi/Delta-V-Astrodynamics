import { Pause, Play, Save, Settings2 } from 'lucide-react'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keyboard } from '@/input/controller'
import type { View } from '@/input/keymap'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@/components/ui/select'
import { ACTS, getLevel } from '@/game/levels'
import { totalStars } from '@/game/progress'
import { useProgress } from '@/store/progress'
import { useApp } from '@/store/app'
import { useFlight, type FlightPhase } from '@/store/flight'
import { formatMET } from './format'

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: 'design', label: 'Design', key: '1' },
  { id: 'launch', label: 'Launch', key: '2' },
]

const PHASE_PILL: Record<FlightPhase, { label: string } & Pick<BadgeProps, 'tone' | 'dot' | 'pulse'>> = {
  prelaunch: { label: 'On pad', tone: 'neutral', dot: 'ink' },
  burning: { label: 'Burning', tone: 'orange', dot: 'ink', pulse: true },
  coasting: { label: 'Coasting', tone: 'neutral', dot: 'blue' },
  orbit: { label: 'In orbit', tone: 'emerald', dot: 'ink' },
  aborted: { label: 'Aborted', tone: 'red' },
  crashed: { label: 'Lost', tone: 'red' },
}

export function TopNav() {
  const view = useApp((s) => s.view)
  const vehicleName = useApp((s) => s.vehicleName)

  return (
    <header className="hud-card absolute left-3 right-3 top-3 flex h-11 items-center justify-between pl-3 pr-1.5">
      <div className="flex items-center gap-2.5">
        <div className="flex size-7 items-center justify-center rounded-[7px] bg-ink text-md font-bold text-white">
          Δ
        </div>
        <span className="text-md font-semibold">Delta-V</span>
        <span className="text-base text-muted">/ {vehicleName}</span>
        <LevelSelect />
      </div>

      <nav className="seg-track absolute left-1/2 -translate-x-1/2" aria-label="Views">
        {VIEWS.map((v) => (
          <Button
            key={v.id}
            variant="segment"
            size="seg"
            className="w-[120px]"
            data-active={view === v.id}
            aria-current={view === v.id ? 'page' : undefined}
            onClick={() => keyboard.trigger(v.id === 'design' ? 'view.design' : 'view.launch')}
          >
            {v.label} <Kbd>{v.key}</Kbd>
          </Button>
        ))}
      </nav>

      <div className="flex items-center gap-2">
        {view === 'design' ? <DesignStatus /> : <LaunchStatus />}
        <SaveButton />
        <SettingsButton />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              aria-label="Keyboard shortcuts"
              onClick={() => keyboard.trigger('help.toggle')}
            >
              ?
            </Button>
          </TooltipTrigger>
          <TooltipContent>Shortcuts · ?</TooltipContent>
        </Tooltip>
      </div>
    </header>
  )
}

function SettingsButton() {
  const setModal = useApp((s) => s.setModal)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon" aria-label="Settings" onClick={() => setModal('settings')}>
          <Settings2 />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Settings · sky, atmosphere, smoke</TooltipContent>
    </Tooltip>
  )
}

function SaveButton() {
  const stars = useProgress((s) => totalStars(s.progress))
  const setModal = useApp((s) => s.setModal)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button aria-label="Progress and save code" className="gap-1.5 px-2.5" onClick={() => setModal('savecode')}>
          <Save /> {stars} ★
        </Button>
      </TooltipTrigger>
      <TooltipContent>Progress · save code</TooltipContent>
    </Tooltip>
  )
}

function DesignStatus() {
  return <Badge dot="blue">Building</Badge>
}

/** Levels by act with their best stars; planned levels are listed but locked. Picking one starts a fresh flight (and Need) for it. */
function LevelSelect() {
  const levelId = useApp((s) => s.levelId)
  const setLevel = useApp((s) => s.setLevel)
  const progress = useProgress((s) => s.progress)
  const level = getLevel(levelId)
  return (
    <Select value={levelId} onValueChange={setLevel}>
      <SelectTrigger className="ml-1.5 h-7 rounded-full bg-fill px-3" aria-label="Level">
        <span>
          Level {level.id} · {level.name}
        </span>
      </SelectTrigger>
      <SelectContent className="max-h-[70vh] w-[300px]">
        {ACTS.map((act) => (
          <SelectGroup key={act.id}>
            <SelectLabel className="px-2 pb-1 pt-1.5 text-2xs font-medium uppercase tracking-wider text-muted">
              Act {act.id} · {act.title}
            </SelectLabel>
            {act.levels.map((l) => {
              const stars = progress.levels[l.id]?.stars ?? 0
              return (
                <SelectItem key={l.id} value={l.id} className="py-2">
                  <span className="flex w-[250px] items-center justify-between gap-3">
                    <span className="flex flex-col">
                      <span className="font-semibold">
                        {l.id} {l.name}
                      </span>
                      <span className="text-muted">{l.brief}</span>
                    </span>
                    <span className="shrink-0 tracking-wide" aria-label={`${stars} of 3 stars`}>
                      {'★'.repeat(stars)}
                      <span className="text-line-strong">{'★'.repeat(3 - stars)}</span>
                    </span>
                  </span>
                </SelectItem>
              )
            })}
            {act.planned.map((l) => (
              <SelectItem key={l.id} value={l.id} disabled className="py-2 text-muted opacity-70">
                <span className="flex w-[250px] items-center justify-between gap-3">
                  <span className="flex flex-col">
                    <span className="font-semibold">
                      {l.id} {l.name}
                    </span>
                    <span>{l.brief}</span>
                  </span>
                  <span className="shrink-0 text-2xs uppercase tracking-wider">Planned</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

function LaunchStatus() {
  const phase = useFlight((s) => s.hud?.phase ?? 'prelaunch')
  const missionTime = useFlight((s) => s.hud?.met ?? 0)
  const paused = useFlight((s) => s.hud?.paused ?? false)
  const warp = useFlight((s) => s.hud?.warp ?? 1)
  const pill = PHASE_PILL[phase]
  return (
    <>
      <span className="mr-1.5 text-lg font-semibold">T+ {formatMET(missionTime)}</span>
      {paused ? (
        <Badge tone="outline">Paused</Badge>
      ) : (
        warp > 1 && <Badge tone="outline">Warp {warp}×</Badge>
      )}
      <Badge tone={pill.tone} dot={pill.dot} pulse={pill.pulse}>
        {pill.label}
      </Badge>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            aria-label={paused ? 'Resume' : 'Pause'}
            aria-pressed={paused}
            onClick={() => keyboard.trigger('sim.pause')}
          >
            {paused ? <Play className="fill-ink" /> : <Pause className="fill-ink" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{paused ? 'Resume' : 'Pause'} · P</TooltipContent>
      </Tooltip>
    </>
  )
}
