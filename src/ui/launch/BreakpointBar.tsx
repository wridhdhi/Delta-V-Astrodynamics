import { Badge } from '@/components/ui/badge'
import { Kbd } from '@/components/ui/kbd'
import type { FlightHud } from '@/game/hud'
import { cn } from '@/lib/utils'
import { formatMET } from '../format'

/**
 * The flight's milestones on a rail. Passed: ink dot. Latest: pulsing orange.
 * Ahead: hollow. Skipped (passed with breakpoints off): a dashed ring.
 * With breakpoints on, the flight pauses at each stop and KEPLER explains it.
 */
export function BreakpointBar({ hud }: { hud: FlightHud }) {
  const stops = hud.breakpoints
  let latest = -1
  let latestMet = -Infinity
  stops.forEach((b, i) => {
    if (b.met !== null && b.met >= latestMet) {
      latest = i
      latestMet = b.met
    }
  })
  const last = Math.max(1, stops.length - 1)
  const furthest = stops.reduce((acc, b, i) => (b.met !== null ? i : acc), -1)
  // Continuous position (stop units), never behind the last stop reached.
  const progress = Math.max(furthest, hud.railProgress)
  const between = progress > furthest + 0.01 && furthest < stops.length - 1

  return (
    <section className="flex h-11 items-center gap-5 px-5" aria-label="Breakpoints">
      <span className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold">
        Breakpoints <Kbd>K</Kbd>
        <Badge tone={hud.breakpointsOn ? 'orange' : 'dim'} dot={hud.breakpointsOn ? 'ink' : undefined}>
          {hud.breakpointsOn ? 'On' : 'Off · no ★★★'}
        </Badge>
      </span>
      <div className="relative h-[34px] flex-1">
        <div className="absolute inset-x-10 top-1.5 h-px bg-line-strong" />
        {progress > 0 && (
          <div
            className="absolute left-10 top-[5px] h-[3px] bg-ink transition-[width] duration-100 ease-linear"
            style={{ width: `calc((100% - 80px) * ${progress / last})` }}
          />
        )}
        {/* The head: where the flight is between stops, moving toward the next event. */}
        {between && (
          <div
            className="absolute top-[2px] h-[9px] w-[3px] -translate-x-1/2 rounded-full bg-orange transition-[left] duration-100 ease-linear"
            style={{ left: `calc(40px + (100% - 80px) * ${progress / last})` }}
          />
        )}
        <ol className="absolute inset-0 flex justify-between text-2xs text-muted">
          {stops.map((b, i) => {
            const current = i === latest
            const done = b.met !== null && !current
            return (
              <li
                key={`${b.type}-${i}`}
                className={cn(
                  'flex w-20 flex-col items-center',
                  current ? 'gap-1 font-semibold text-ink' : 'gap-1.5',
                  b.na && 'opacity-40',
                )}
                title={b.met !== null ? `T+ ${formatMET(b.met)}${b.skipped ? ' · skipped' : ''}` : b.na ? 'Not on this vehicle' : undefined}
              >
                {current ? (
                  <span className="size-[13px] animate-dot-pulse rounded-full bg-orange" />
                ) : done && b.skipped ? (
                  <span className="mt-0.5 size-[9px] rounded-full border border-dashed border-ink bg-white" />
                ) : done ? (
                  <span className="mt-0.5 size-[9px] rounded-full bg-ink" />
                ) : (
                  <span className="mt-0.5 size-[9px] rounded-full border border-stroke bg-white" />
                )}
                <span className={cn(b.na && 'line-through')}>{b.label}</span>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
