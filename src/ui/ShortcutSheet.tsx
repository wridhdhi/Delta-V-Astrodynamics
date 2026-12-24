import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { groupedBindings, type Binding } from '@/input/keymap'
import { useApp } from '@/store/app'

const SCOPE_NOTE: Record<Binding['scope'], string | null> = {
  global: null,
  design: 'Design',
  launch: null,
}

export function ShortcutSheet() {
  const open = useApp((s) => s.modal === 'shortcuts')
  const setModal = useApp((s) => s.setModal)
  const groups = groupedBindings()

  return (
    <Dialog open={open} onOpenChange={(o) => setModal(o ? 'shortcuts' : 'none')}>
      <DialogContent className="max-w-3xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Flight keys work in the Launch view. Press ? or Esc to close.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-x-8 gap-y-5">
          {groups.map(([group, bindings]) => (
            <section key={group} className="flex flex-col gap-1.5">
              <h3 className="hud-label mb-0.5">{group}</h3>
              {bindings.map((b) => (
                <div key={b.action} className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {b.label}
                    {SCOPE_NOTE[b.scope] && <span className="text-muted"> · {SCOPE_NOTE[b.scope]}</span>}
                  </span>
                  <Kbd className="shrink-0">{b.display}</Kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
        <p className="text-xs text-muted">
          Time warp is locked to 1–2× in the atmosphere and 20× while burning; in orbit, engines off with periapsis above the air, it goes to 100× and 1,000× (Kepler’s equation, on rails), dropping back to 20× a minute before the next event. Any RCS input (W A S D Q E, the RCS buttons, or on Act V the translation keys Y N U M O L) also drops warp off the rails. Translation fires at the throttle setting (Shift / Ctrl) and hands the RCS to you. Scroll also zooms.
        </p>
      </DialogContent>
    </Dialog>
  )
}
