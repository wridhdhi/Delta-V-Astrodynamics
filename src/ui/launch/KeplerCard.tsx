import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import type { FlightHud } from '@/game/hud'
import { keyboard } from '@/input/controller'
import { cn } from '@/lib/utils'
import { PIP } from '@/scene/launch/view'
import { useFlight } from '@/store/flight'

/**
 * KEPLER, the flight computer, at a breakpoint: what just happened and the
 * equation behind it with this flight's numbers. The flight waits here.
 */
export function KeplerCard({ hud }: { hud: FlightHud }) {
  // Orbit zoom: the PiP takes the top left, so the card moves right (mockup).
  const orbitZoom = useFlight((s) => s.zoomTarget >= PIP.fromZoom)
  const bp = hud.breakpoint
  if (!bp) return null
  const { card } = bp

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="kepler-title"
      className={cn(
        'hud-card absolute flex flex-col gap-2.5 px-4 py-3.5',
        orbitZoom ? 'left-[800px] top-[210px] w-[280px]' : 'left-[344px] top-16 w-[340px]',
      )}
    >
      <div className="flex items-center justify-between">
        <Badge tone="orange" dot="ink">
          Breakpoint {bp.index} / {bp.total}
        </Badge>
        <span className="text-xs text-muted">KEPLER</span>
      </div>
      <h2 id="kepler-title" className="text-md font-semibold">
        {card.title}
      </h2>
      <p className="text-sm leading-[1.45] text-muted">{card.text}</p>
      <div className="rounded-lg border border-line bg-fill-soft px-2.5 py-2 text-xs tabular-nums">{card.equation}</div>
      {hud.explainOpen && <p className="border-l-2 border-blue pl-2.5 text-sm leading-[1.45]">{card.more}</p>}
      <div className="flex gap-2">
        <Button variant="primary" size="sm" className="h-8" onClick={() => keyboard.trigger('kepler.continue')} autoFocus={false}>
          Continue <Kbd className="border-[#374151] bg-[#374151] text-[#E5E7EB]">Enter</Kbd>
        </Button>
        <Button size="sm" className="h-8" aria-pressed={hud.explainOpen} onClick={() => keyboard.trigger('kepler.explain')}>
          {hud.explainOpen ? 'Less' : 'Explain more'} <Kbd>H</Kbd>
        </Button>
      </div>
    </section>
  )
}
