import { useEffect, useRef } from 'react'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { view } from '@/scene/launch/view'
import { heightsDrawnTrue } from '@/scene/launch/zoomStops'
import { ALTITUDE_EXAGGERATION, useFlight, ZOOM_MAX, ZOOM_STOPS } from '@/store/flight'

/** Stop buttons are w-10: their centres sit 20 px in from each end of the rail. */
const RAIL_INSET = 20

export function ZoomCard() {
  const zoom = useFlight((s) => s.zoomTarget)
  const exaggerate = useFlight((s) => s.exaggerate)
  const setZoom = useFlight((s) => s.setZoom)
  const toggle = useFlight((s) => s.toggleExaggerate)
  // Act XI · Pebble: heights are drawn true about a tiny world, whatever the toggle says.
  const trueHeights = useFlight((s) => (s.session ? heightsDrawnTrue(s.session.sim.state.body) : false))
  const active = Math.round(zoom)
  const fill = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)

  // Follow the camera's live zoom (it eases toward the target) every frame, without re-rendering.
  useEffect(() => {
    let raf = 0
    let last = -1
    const loop = () => {
      const z = view.ready ? view.z : useFlight.getState().zoomTarget
      if (Math.abs(z - last) > 1e-4) {
        last = z
        const f = Math.min(1, Math.max(0, z / ZOOM_MAX))
        const at = `calc(${RAIL_INSET}px + (100% - ${2 * RAIL_INSET}px) * ${f.toFixed(4)})`
        if (fill.current) fill.current.style.width = `calc((100% - ${2 * RAIL_INSET}px) * ${f.toFixed(4)})`
        if (head.current) head.current.style.left = at
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <section className="flex h-24 flex-col gap-2.5 px-4 py-3.5" aria-label="Zoom">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">
          Zoom <Kbd>Scroll</Kbd> <Kbd>[</Kbd> <Kbd>]</Kbd>
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-pressed={exaggerate}
              onClick={toggle}
              className={cn(
                'inline-flex h-[22px] items-center rounded-full border px-[9px] text-xs font-medium',
                exaggerate ? 'border-line bg-white text-ink' : 'border-transparent bg-fill text-muted',
              )}
            >
              Altitude ×{exaggerate && !trueHeights ? ALTITUDE_EXAGGERATION : 1}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            Display only: altitudes drawn {ALTITUDE_EXAGGERATION}× taller (eased off near the pad). Click to toggle.
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="relative h-7">
        <div className="absolute inset-x-5 top-[5px] h-px bg-line-strong" />
        <div ref={fill} className="absolute left-5 top-[4px] h-[3px] w-0 rounded-full bg-ink" />
        <div className="absolute inset-0 flex justify-between text-2xs text-muted">
          {ZOOM_STOPS.map((label, i) => {
            const on = i === active
            return (
              <button
                key={label}
                type="button"
                onClick={() => setZoom(i)}
                className={cn('relative flex w-10 flex-col items-center gap-[5px] hover:text-ink', on && 'font-semibold text-ink')}
                aria-current={on ? 'true' : undefined}
              >
                <span className={cn('mt-px size-[9px] rounded-full border', i <= zoom ? 'border-ink bg-ink' : 'border-stroke bg-white')} />
                {label}
              </button>
            )
          })}
        </div>
        {/* Live zoom: glides between the stops as the camera eases. */}
        <div ref={head} className="pointer-events-none absolute left-5 top-0 size-[11px] -translate-x-1/2 rounded-full bg-orange" />
      </div>
    </section>
  )
}
