import { useMemo, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LEVELS } from '@/game/levels'
import { decodeSaveCode, encodeSaveCode, totalStars } from '@/game/progress'
import { useApp } from '@/store/app'
import { useDesign } from '@/store/design'
import { useProgress } from '@/store/progress'

/**
 * Progress lives in this browser. The save code carries it (and the current
 * rocket) to another device: copy it here, paste it there.
 */
export function SaveCodeDialog() {
  const open = useApp((s) => s.modal === 'savecode')
  const setModal = useApp((s) => s.setModal)
  const progress = useProgress((s) => s.progress)
  const replace = useProgress((s) => s.replace)
  const config = useDesign((s) => s.config)
  const loadConfig = useDesign((s) => s.loadConfig)
  const code = useMemo(() => encodeSaveCode(progress, config), [progress, config])
  const [copied, setCopied] = useState(false)
  const [input, setInput] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setMessage({ ok: false, text: 'Copy failed: select the code and copy it by hand.' })
    }
  }

  const load = () => {
    const r = decodeSaveCode(input)
    if (!r.ok) {
      setMessage({ ok: false, text: r.error })
      return
    }
    replace(r.progress)
    loadConfig(r.build)
    setInput('')
    setMessage({ ok: true, text: `Loaded: ${totalStars(r.progress)} stars over ${Object.keys(r.progress.levels).length} levels, and the rocket.` })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setModal(o ? 'savecode' : 'none')
        if (!o) setMessage(null)
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Save code</DialogTitle>
          <DialogDescription>
            Progress saves in this browser. To move it to a different device, copy this code and load it there. It also carries
            the current rocket.
          </DialogDescription>
        </DialogHeader>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="hud-label">Your progress</span>
            <span className="text-xs text-muted">
              {totalStars(progress)} of {LEVELS.filter((l) => l.goal).length * 3} ★
            </span>
          </div>
          <ul className="flex flex-wrap gap-2 text-xs">
            {LEVELS.map((l) => {
              const lp = progress.levels[l.id]
              return (
                <li key={l.id} className="rounded-md border border-line px-2 py-1">
                  {l.id} {l.name} · {lp ? '★'.repeat(lp.stars) || '—' : 'not flown'}
                </li>
              )
            })}
          </ul>
          <textarea
            readOnly
            value={code}
            aria-label="Your save code"
            className="h-20 resize-none rounded-lg border border-line bg-fill-soft p-2 font-mono text-xs break-all"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button className="self-start" onClick={copy}>
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy code'}
          </Button>
        </section>

        <section className="flex flex-col gap-2 border-t border-line pt-4">
          <span className="hud-label">Load a code</span>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="DV1-…"
            aria-label="Save code to load"
            className="h-20 resize-none rounded-lg border border-line bg-white p-2 font-mono text-xs break-all"
          />
          <div className="flex items-center gap-3">
            <Button variant="primary" disabled={!input.trim()} onClick={load}>
              Load
            </Button>
            <span className="text-xs text-muted">Loading replaces the progress and the rocket in this browser.</span>
          </div>
          {message && (
            <p role="status" className={message.ok ? 'text-sm' : 'text-sm text-red'}>
              {message.text}
            </p>
          )}
        </section>
      </DialogContent>
    </Dialog>
  )
}
