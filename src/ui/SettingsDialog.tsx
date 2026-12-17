import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useApp } from '@/store/app'
import { PANEL_OPACITY_MIN, useSettings, type Settings } from '@/store/settings'

/** Display settings: sky, atmosphere halo, smoke style. None of them changes the simulation. */
export function SettingsDialog() {
  const open = useApp((s) => s.modal === 'settings')
  const setModal = useApp((s) => s.setModal)
  const sky = useSettings((s) => s.sky)
  const atmosphere = useSettings((s) => s.atmosphere)
  const smoke = useSettings((s) => s.smoke)
  const panelOpacity = useSettings((s) => s.panelOpacity)
  const set = useSettings((s) => s.set)
  const reset = useSettings((s) => s.reset)

  return (
    <Dialog open={open} onOpenChange={(o) => setModal(o ? 'settings' : 'none')}>
      <DialogContent className="max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Display only: the flight and its numbers are the same either way. Saved in this browser.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col divide-y divide-line">
          <Row
            title="Sky"
            note={
              sky === 'space'
                ? 'A pale sky on the pad that darkens to black space as the rocket climbs or you zoom out, so the white planet and rocket stand out.'
                : 'The pale backdrop of the mockups throughout.'
            }
          >
            <Segmented<Settings['sky']>
              label="Sky"
              value={sky}
              options={[
                ['light', 'Light'],
                ['space', 'Space'],
              ]}
              onChange={(v) => set({ sky: v })}
            />
          </Row>
          <Row title="Atmosphere halo" note="A blue shell round the planet and a blue tint toward its edge (from the Ascent zoom outward).">
            <Switch aria-label="Atmosphere halo" checked={atmosphere} onCheckedChange={(on) => set({ atmosphere: on })} />
          </Row>
          <Row
            title="Smoke"
            note={
              smoke === 'flow'
                ? 'A stream of small particles carried by the exhaust jet and a swirling flow field, so the plume winds into threads.'
                : 'Soft lit cloud billows with fine grains.'
            }
          >
            <Segmented<Settings['smoke']>
              label="Smoke"
              value={smoke}
              options={[
                ['flow', 'Flow'],
                ['billows', 'Billows'],
              ]}
              onChange={(v) => set({ smoke: v })}
            />
          </Row>
          <Row title="Panel opacity" note="How solid the HUD panels are: lower lets more of the scene show through them.">
            <div className="flex w-[150px] items-center gap-3">
              <Slider
                aria-label="Panel opacity"
                value={[Math.round(panelOpacity * 100)]}
                min={PANEL_OPACITY_MIN * 100}
                max={100}
                step={5}
                onValueChange={([v]) => set({ panelOpacity: (v ?? 95) / 100 })}
              />
              <span className="w-9 text-right text-xs tabular-nums">{Math.round(panelOpacity * 100)}%</span>
            </div>
          </Row>
        </div>

        <Button className="self-start" onClick={reset}>
          Reset to defaults
        </Button>
      </DialogContent>
    </Dialog>
  )
}

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-3.5">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted">{note}</span>
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  )
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: [T, string][]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg-track" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <Button
          key={v}
          variant="segment"
          size="seg"
          className="w-[76px]"
          role="radio"
          aria-checked={value === v}
          data-active={value === v}
          onClick={() => onChange(v)}
        >
          {text}
        </Button>
      ))}
    </div>
  )
}
