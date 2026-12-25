import { useMemo } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buildChecks, builderSteps, STEP_LABELS, STEP_TITLES, stepStates, type BuilderStepId } from '@/game/builder'
import { getLevel, resolveSite } from '@/game/levels'
import { currentSiteId, useApp } from '@/store/app'
import { useDesign, usePlanChoice, type DesignPart } from '@/store/design'
import { ChecksList } from './ChecksList'
import { StepPanel } from './StepPanel'
import { StepRail } from './StepRail'

/** The rocket part each step is about (highlighted in the scene). */
const PART: Partial<Record<BuilderStepId, DesignPart>> = { payload: 'payload', delivery: 'kick', s2: 's2', s1: 's1', boosters: 'boosters' }

/**
 * The guided builder (left column of the Design view on build levels): a
 * rail of steps, the step's options with their mass and Δv, and the live
 * checks with the step that fixes each. It edits the same build the cards do.
 */
export function BuilderFlow({ onAutosize }: { onAutosize: (() => void) | null }) {
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  const level = getLevel(levelId)
  const site = useMemo(() => resolveSite(level, siteId), [level, siteId])
  const plan = usePlanChoice()
  const config = useDesign((s) => s.config)
  const stored = useDesign((s) => s.builderStep)
  const setStored = useDesign((s) => s.setBuilderStep)
  const select = useDesign((s) => s.select)
  const steps = builderSteps(level)
  // A step this level does not have (another level's) falls back to the first.
  const step: BuilderStepId = steps.includes(stored) ? stored : 'mission'
  const checks = useMemo(() => buildChecks(level, config, site, plan), [level, config, site, plan])
  const states = stepStates(level, checks, step)
  const at = steps.indexOf(step)
  const failing = checks.filter((c) => !c.ok)

  const go = (s: BuilderStepId) => {
    setStored(s)
    const part = s === 'delivery' && !config.kick && !config.tug ? 'payload' : PART[s]
    if (part) select(part)
  }

  return (
    <section className="hud-card absolute left-3 top-16 flex h-[576px] w-80 flex-col gap-2.5 p-4" aria-label="Build">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">
          Build <span className="font-normal text-muted">· step {at + 1} of {steps.length}</span>
        </h2>
        <Badge dot={failing.length ? 'red' : 'emerald'}>{failing.length ? `${failing.length} to fix` : 'All checks pass'}</Badge>
      </div>
      <StepRail steps={steps} states={states} currentFails={failing.some((c) => c.fixStep === step)} onPick={go} />
      <div className="flex flex-col gap-0.5 border-t border-line pt-2">
        <span className="text-sm font-semibold">
          {STEP_LABELS[step]} <span className="font-normal text-muted">· {STEP_TITLES[step]}</span>
        </span>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <StepPanel step={step} level={level} config={config} site={site} plan={plan} checks={checks} onStep={go} onAutosize={onAutosize} />
      </div>
      {step !== 'review' && (
        <div className="max-h-[132px] shrink-0 overflow-y-auto border-t border-line pt-2">
          <ChecksList checks={checks} current={step} onFix={go} />
        </div>
      )}
      <div className="flex shrink-0 gap-2">
        <Button size="sm" className="flex-1" disabled={at <= 0} onClick={() => go(steps[at - 1]!)}>
          <ChevronLeft /> Back
        </Button>
        <Button size="sm" variant="primary" className="flex-[1.4]" disabled={at >= steps.length - 1} onClick={() => go(steps[at + 1]!)}>
          {at < steps.length - 1 ? `Next · ${STEP_LABELS[steps[at + 1]!]}` : 'Last step'} <ChevronRight />
        </Button>
      </div>
    </section>
  )
}

/** Guided (the step flow) or free build (every slot at once, today's cards), on build levels. */
export function BuildModeToggle() {
  const free = useDesign((s) => s.freeBuild)
  const setFree = useDesign((s) => s.setFreeBuild)
  const modes = [
    { id: false, label: 'Guided' },
    { id: true, label: 'Free build' },
  ]
  return (
    <div className="pointer-events-auto absolute left-[344px] top-[110px] flex rounded-[10px] border border-line bg-white/70 p-[3px]" role="radiogroup" aria-label="Build mode">
      {modes.map((m) => (
        <Button key={m.label} variant="segment" size="sm" className="h-[30px] px-3 text-sm" role="radio" aria-checked={free === m.id} data-active={free === m.id} onClick={() => setFree(m.id)}>
          {m.label}
        </Button>
      ))}
    </div>
  )
}
