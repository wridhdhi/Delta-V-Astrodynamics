import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Switch } from '@/components/ui/switch'
import { keyboard } from '@/input/controller'
import { useDesign } from '@/store/design'
import { fmtPct } from '../format'

export function AutosizeCard({ onAutosize, onSave }: { onAutosize: () => void; onSave: () => void }) {
  const keepTWR = useDesign((s) => s.keepTWR)
  const setKeepTWR = useDesign((s) => s.setKeepTWR)
  const result = useDesign((s) => s.lastAutosize)

  const summary = !result
    ? 'Sets fuel per stage to reach ★★ with the least mass.'
    : result.ok
      ? `Boosters ${result.config.boosterCount} · S1 ${fmtPct(result.config.s1.fuelFraction, 0)} · S2 ${fmtPct(result.config.s2.fuelFraction, 0)} · margin ${fmtPct(result.stats.margin)}`
      : 'No fuel load reaches ★★ with these engines. Build unchanged.'

  return (
    <section className="hud-card absolute bottom-3 right-3 flex h-[236px] w-[512px] flex-col gap-3 p-4" aria-label="Auto-size">
      <div className="flex flex-1 flex-col gap-2.5 rounded-xl border border-dashed border-line-strong bg-stripes p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Auto-size stack</h2>
          <Badge tone="outline">Automation</Badge>
        </div>
        <p className="text-sm text-muted" aria-live="polite">
          {summary}
        </p>
        <div className="mt-auto flex items-center justify-between">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Switch checked={keepTWR} onCheckedChange={setKeepTWR} />
            Keep TWR ≥ 1.2
          </label>
          <Button onClick={onAutosize}>
            Run auto-size <Kbd>A</Kbd>
          </Button>
        </div>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

/** Save build (Ctrl S) and Go to launch (L), shared by the bottom-right Design cards. */
export function SaveLaunchButtons({ onSave }: { onSave: () => void }) {
  const config = useDesign((s) => s.config)
  const saved = useDesign((s) => s.savedConfig)
  const saveTick = useDesign((s) => s.saveTick)
  const isSaved = saved !== null && JSON.stringify(saved) === JSON.stringify(config)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    if (saveTick === 0) return
    setFlash(true)
    const t = setTimeout(() => setFlash(false), 1500)
    return () => clearTimeout(t)
  }, [saveTick])

  return (
    <div className="flex gap-2.5">
      <Button className="flex-1" onClick={onSave}>
        {flash ? <Check /> : null}
        {flash ? 'Saved' : isSaved ? 'Build saved' : 'Save build'} <Kbd>Ctrl S</Kbd>
      </Button>
      <Button variant="primary" className="flex-[1.4]" onClick={() => keyboard.trigger('design.goLaunch')}>
        Go to launch <Kbd dark>L</Kbd>
      </Button>
    </div>
  )
}
