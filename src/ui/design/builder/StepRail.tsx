import { Check, X } from 'lucide-react'
import { STEP_LABELS, type BuilderStepId, type StepState } from '@/game/builder'
import { cn } from '@/lib/utils'

const WORD: Record<StepState, string> = { done: 'done', current: 'current step', fail: 'a check fails here', todo: 'not yet' }

/** The steps of the build in a row: ✓ done, ● the one shown, ✗ a check that this step fixes fails, a number for those ahead. */
export function StepRail({
  steps,
  states,
  currentFails,
  onPick,
}: {
  steps: BuilderStepId[]
  states: Record<BuilderStepId, StepState>
  /** The step shown also has a failing check: its dot turns red. */
  currentFails: boolean
  onPick: (s: BuilderStepId) => void
}) {
  return (
    <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label="Build steps">
      <span aria-hidden className="absolute top-[11px] h-px bg-line-strong" style={{ left: `${50 / steps.length}%`, right: `${50 / steps.length}%` }} />
      {steps.map((s, i) => {
        const st = states[s]
        return (
          <li key={s} className="relative flex justify-center">
            <button
              type="button"
              onClick={() => onPick(s)}
              aria-current={st === 'current' ? 'step' : undefined}
              aria-label={`${STEP_LABELS[s]}: ${WORD[st]}`}
              className="group flex flex-col items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue/40"
            >
              <span
                className={cn(
                  'relative z-10 flex size-[22px] items-center justify-center rounded-full border text-2xs font-semibold transition-colors',
                  st === 'current' && (currentFails ? 'border-red bg-white text-red ring-2 ring-red/25' : 'border-blue bg-blue text-white ring-2 ring-blue/20'),
                  st === 'done' && 'border-ink bg-ink text-white',
                  st === 'fail' && 'border-red bg-red text-white',
                  st === 'todo' && 'border-line-strong bg-white text-muted group-hover:border-ink',
                )}
              >
                {st === 'done' ? (
                  <Check className="size-3" strokeWidth={3} />
                ) : st === 'fail' ? (
                  <X className="size-3" strokeWidth={3} />
                ) : st === 'current' ? (
                  <span className={cn('size-2 rounded-full', currentFails ? 'bg-red' : 'bg-white')} />
                ) : (
                  i + 1
                )}
              </span>
              <span className={cn('whitespace-nowrap text-[10px] leading-none tracking-tight', st === 'current' ? 'font-semibold text-ink' : 'text-muted group-hover:text-ink')}>
                {STEP_LABELS[s]}
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
