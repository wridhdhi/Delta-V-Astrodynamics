import { Check, X } from 'lucide-react'
import { STEP_LABELS, type BuildCheck, type BuilderStepId } from '@/game/builder'
import { cn } from '@/lib/utils'

/**
 * The live checks. Compact: failing ones first, one line each; the equation
 * shows under a failing check this step fixes (and on hover for the rest), and
 * the others link to their step. Full (Review): the equation under every one.
 */
export function ChecksList({
  checks,
  full = false,
  current,
  onFix,
}: {
  checks: BuildCheck[]
  full?: boolean
  /** The step shown: its own failing checks show their equation, not a link. */
  current?: BuilderStepId
  onFix: (s: BuilderStepId) => void
}) {
  const rows = full ? checks : [...checks.filter((c) => !c.ok), ...checks.filter((c) => c.ok)]
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Checks" aria-live="polite">
      {rows.map((c) => {
        const here = !c.ok && (!c.fixStep || c.fixStep === current)
        return (
          <li key={c.id} className="flex flex-col gap-0.5">
            <div className="flex items-start gap-1.5 text-xs">
              <span className={cn('mt-[2px] flex size-3.5 shrink-0 items-center justify-center rounded-full', c.ok ? 'bg-emerald' : 'bg-red')} aria-label={c.ok ? 'passes' : 'fails'}>
                {c.ok ? <Check className="size-2.5 text-white" strokeWidth={3.5} /> : <X className="size-2.5 text-white" strokeWidth={3.5} />}
              </span>
              <span className={cn('min-w-0', !full && c.ok && 'truncate', !c.ok && 'font-semibold')} title={c.why}>
                {c.text}
              </span>
            </div>
            {(full || here) && <p className="pl-5 text-2xs leading-snug text-muted">{c.why}</p>}
            {!c.ok && c.fixStep && c.fixStep !== current && (
              <button type="button" className="ml-5 self-start text-2xs font-semibold text-blue underline-offset-2 hover:underline" onClick={() => onFix(c.fixStep!)}>
                Fix it in {STEP_LABELS[c.fixStep]} →
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
