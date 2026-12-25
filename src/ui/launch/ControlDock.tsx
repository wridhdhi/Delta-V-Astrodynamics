import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, RotateCw, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import type { FlightHud } from '@/game/hud'
import { WARP_STEPS } from '@/game/session'
import { keyboard } from '@/input/controller'
import { ABORT_HOLD_MS, type ActionId } from '@/input/keymap'
import { cn } from '@/lib/utils'
import { useFlight } from '@/store/flight'
import { LanderDock } from './LanderPanels'

const press = (action: ActionId) => () => keyboard.trigger(action)

export function ControlDock({ hud }: { hud: FlightHud }) {
  return (
    <section className="flex h-[164px] items-stretch gap-4 px-5 py-3" aria-label="Flight controls">
      <Throttle hud={hud} />
      <Divider />
      <Engine hud={hud} />
      <Divider />
      <Separation hud={hud} />
      <Divider />
      <Autopilot hud={hud} />
      <Divider />
      <Rcs hud={hud} />
      <Divider />
      <TimeWarp hud={hud} />
    </section>
  )
}

function Divider() {
  return <div className="w-px shrink-0 bg-line" />
}

function Throttle({ hud }: { hud: FlightHud }) {
  const command = useFlight((s) => s.command)
  const pct = Math.round(hud.throttle * 100)
  return (
    <div className="flex w-[150px] shrink-0 flex-col gap-2.5">
      <span className="hud-label">Throttle</span>
      <span className="text-[28px] font-semibold leading-none">{pct}%</span>
      <Slider
        tone="orange"
        value={[pct]}
        max={100}
        step={1}
        disabled={hud.over}
        aria-label="Throttle"
        onValueChange={([v]) => command((s) => s.setThrottle((v ?? 0) / 100))}
      />
      <div className="flex flex-wrap items-center gap-1 whitespace-nowrap text-xs text-muted">
        <Kbd>Shift</Kbd>
        <Kbd>Ctrl</Kbd>
        <span className="mr-1">±5%</span>
        <Kbd>Z</Kbd>
        <Kbd>X</Kbd>
        <span>max/cut</span>
      </div>
    </div>
  )
}

function Engine({ hud }: { hud: FlightHud }) {
  const burning = hud.burning
  const label = hud.over ? 'Engines off' : burning ? 'Burning' : hud.ignited ? 'Idle' : 'Ignite'
  return (
    <div className="flex w-[210px] shrink-0 flex-col gap-2.5">
      <span className="hud-label">Engine</span>
      <div className="flex flex-1 gap-2.5">
        <Button
          className={cn('h-auto flex-1 flex-col gap-1.5 text-base font-semibold', burning && 'border-orange bg-orange hover:bg-orange/90')}
          disabled={hud.over}
          onClick={press('engine.ignite')}
        >
          {label}
          <Kbd className={burning ? 'border-white bg-white text-ink' : undefined}>I</Kbd>
        </Button>
        <Button
          className="h-auto flex-[1.3] flex-col items-start justify-between whitespace-normal p-3 text-base font-semibold"
          disabled={!hud.nextStage.enabled}
          onClick={press('engine.stage')}
        >
          Stage
          <span className="text-left text-xs font-normal text-muted">Next: {hud.nextStage.label}</span>
          <Kbd>Space</Kbd>
        </Button>
      </div>
    </div>
  )
}

function Separation({ hud }: { hud: FlightHud }) {
  const b = hud.stages.boosters
  const boostersDone = b.present && b.status === 'separated'
  const fairingDone = hud.payload.status !== 'stowed'
  const deployed = hud.payload.status === 'deployed'
  // Act VII: the lander's shell and canopies go with Space (ahead of the flight computer).
  if (hud.lander) return <LanderDock hud={hud} />
  if (hud.landing) {
    // The booster flying home (4.4): the legs open with the landing burn, which Space lights.
    const l = hud.landing
    return (
      <div className="flex w-[244px] shrink-0 flex-col gap-2.5">
        <span className="hud-label">Landing</span>
        <div className="grid flex-1 grid-cols-2 content-start gap-2">
          <Button className="pointer-events-none justify-between bg-fill-soft text-muted" aria-disabled>
            {l.legs ? 'Legs out ✓' : 'Legs stowed'}
          </Button>
          <SepButton done={l.landingAlt !== null} disabled={hud.over || !hud.nextStage.enabled} label={l.landingAlt !== null ? 'Burn lit' : 'Land burn'} kbd="Space" action="engine.stage" />
          <AbortButton disabled />
        </div>
      </div>
    )
  }
  if (hud.voyage || hud.field) {
    // A voyage (Act VI), a three-body or n-body flight (Acts IX–X): the departure stage is the only thing left to drop.
    const dep = hud.stages.kick
    const dropped = dep.present && dep.status === 'separated'
    return (
      <div className="flex w-[244px] shrink-0 flex-col gap-2.5">
        <span className="hud-label">Separation</span>
        <div className="grid flex-1 grid-cols-2 content-start gap-2">
          <SepButton done={dropped} disabled={hud.over || !dep.present || dep.status === 'burning'} label={!dep.present ? 'No stage' : dropped ? 'Stage off' : 'Drop stage'} kbd="J" action="sep.payload" />
          <AbortButton disabled />
        </div>
      </div>
    )
  }
  if (hud.entry) {
    // The capsule (Act IV): nothing below it but the retro pack; the canopies go with Space.
    const retro = hud.stages.kick
    const dropped = retro.status === 'separated'
    return (
      <div className="flex w-[244px] shrink-0 flex-col gap-2.5">
        <span className="hud-label">Separation</span>
        <div className="grid flex-1 grid-cols-2 content-start gap-2">
          <SepButton done={dropped} disabled={hud.over || !retro.present || retro.status === 'burning'} label={dropped ? 'Retro off' : 'Drop retro'} kbd="J" action="sep.payload" />
          <SepButton done={false} disabled={hud.over || !hud.nextStage.enabled} label="Canopy" kbd="Space" action="engine.stage" />
          <AbortButton disabled />
        </div>
      </div>
    )
  }
  return (
    <div className="flex w-[244px] shrink-0 flex-col gap-2.5">
      <span className="hud-label">Separation</span>
      <div className="grid flex-1 grid-cols-2 content-start gap-2">
        <SepButton done={boostersDone} disabled={!b.present || hud.over} label={b.present ? 'Boosters' : 'No boosters'} kbd="B" action="sep.boosters" />
        <SepButton done={fairingDone} disabled={hud.over} label="Fairing" kbd="F" action="sep.fairing" />
        {/* A satellite on station (3.4) has nothing left to separate from. */}
        <SepButton
          done={deployed}
          disabled={hud.over || hud.stages.sat.present}
          label={deployed ? 'Deployed' : hud.stages.sat.present ? 'On station' : 'Deploy sat'}
          kbd="J"
          action="sep.payload"
        />
        <AbortButton disabled={hud.over} />
      </div>
    </div>
  )
}

function SepButton({ done, disabled, label, kbd, action }: { done: boolean; disabled: boolean; label: string; kbd: string; action: ActionId }) {
  return (
    <Button
      className={cn('justify-between', done && 'pointer-events-none bg-fill-soft text-muted')}
      disabled={disabled}
      aria-disabled={done || undefined}
      onClick={press(action)}
    >
      {label}
      {done ? ' ✓' : ''}
      <Kbd>{kbd}</Kbd>
    </Button>
  )
}

/** Hold R (or press and hold the button) for 1 s. The fill shows the hold. */
function AbortButton({ disabled }: { disabled: boolean }) {
  const fill = useRef<HTMLSpanElement>(null)
  const hold = useRef<{ start: number; timer: ReturnType<typeof setTimeout> } | null>(null)

  useEffect(() => {
    let raf = 0
    const loop = () => {
      const kp = keyboard.longpressProgress()
      let p = kp?.action === 'abort' ? kp.progress : 0
      if (hold.current) p = Math.max(p, Math.min(1, (performance.now() - hold.current.start) / ABORT_HOLD_MS))
      if (fill.current) fill.current.style.transform = `scaleX(${p})`
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  const release = () => {
    if (hold.current) clearTimeout(hold.current.timer)
    hold.current = null
  }
  useEffect(() => release, [])

  return (
    <Button
      className="relative justify-between overflow-hidden border-red ring-1 ring-red"
      disabled={disabled}
      onPointerDown={() => {
        release()
        hold.current = { start: performance.now(), timer: setTimeout(() => { release(); keyboard.trigger('abort') }, ABORT_HOLD_MS) }
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
    >
      <span ref={fill} className="absolute inset-0 origin-left scale-x-0 bg-red/15" aria-hidden />
      <span className="relative flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-red" />
        Abort
      </span>
      <Kbd className="relative">Hold R</Kbd>
    </Button>
  )
}

function Autopilot({ hud }: { hud: FlightHud }) {
  const command = useFlight((s) => s.command)
  const ap = hud.autopilot
  const pill = ap.flying ? { label: 'Active', tone: 'orange' as const } : ap.anyOn ? { label: 'Standby', tone: 'neutral' as const } : { label: 'Off', tone: 'dim' as const }
  return (
    <div
      className={cn(
        'flex w-[250px] shrink-0 flex-col justify-between rounded-xl border px-3 py-2',
        ap.flying ? 'border-orange bg-stripes-on' : 'border-line',
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Autopilot</span>
        <Badge tone={pill.tone}>{pill.label}</Badge>
      </div>
      <SwitchRow label={PROFILE_LABEL[ap.profile]} kbd="G" checked={ap.gravityTurn} disabled={hud.over} onChange={(on) => command((s) => s.setGravityTurn(on))} />
      <SwitchRow label="Auto-stage on empty" checked={ap.autoStage} disabled={hud.over} onChange={(on) => command((s) => s.setAutoStage(on))} />
      <SwitchRow label="Circularize at Ap" checked={ap.circularize} disabled={hud.over} onChange={(on) => command((s) => s.setCircularize(on))} />
      <SwitchRow label="SAS attitude hold" kbd="T" checked={hud.sas} disabled={hud.over} onChange={(on) => command((s) => s.setSas(on))} />
    </div>
  )
}

const PROFILE_LABEL: Record<FlightHud['autopilot']['profile'], string> = {
  'gravity-turn': 'Gravity turn',
  vertical: 'Vertical climb to Ap',
  'orbit-burn': 'Prograde burn to Ap',
  plan: 'Fly the planned burns',
  booster: 'Fly the booster home',
}

function SwitchRow({ label, kbd, checked, disabled, onChange }: { label: string; kbd?: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center justify-between text-sm">
      {label}
      <span className="flex items-center gap-2">
        {kbd && <Kbd>{kbd}</Kbd>}
        <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
      </span>
    </label>
  )
}

function TimeWarp({ hud }: { hud: FlightHud }) {
  const command = useFlight((s) => s.command)

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2.5">
      <span className="hud-label">Time warp ×</span>
      <div className="seg-track max-w-[320px]" role="radiogroup" aria-label="Time warp">
        {/* The voyage steps (100k×, 1M×) show only on an Act VI voyage. */}
        {/* Act VIII: up to 10M× on the J₂ rails, and 10 years a second (the decades warp) on a drag decay. */}
        {WARP_STEPS.filter((w) => (hud.ext && hud.ext.kind !== 'heavy' && hud.ext.kind !== 'strange' ? w !== 2 && w !== 20 && (w <= 10_000_000 || hud.ext.decades) : w <= 10_000 || ((hud.voyage || hud.field) && w <= 1_000_000))).map((w) => (
          <Button
            key={w}
            variant="segment"
            size="sm"
            className={cn('h-[30px] min-w-0 flex-1 px-0 tabular-nums', hud.voyage || hud.ext || hud.field ? 'text-[10px]' : 'text-xs')}
            role="radio"
            aria-label={`${w}×`}
            aria-checked={hud.warp === w}
            data-active={hud.warp === w}
            disabled={w > hud.maxWarp}
            onClick={() => command((s) => s.setWarp(w))}
          >
            {w >= 100_000_000 ? '10y/s' : w >= 1_000_000 ? `${w / 1_000_000}M` : w >= 1000 ? `${w / 1000}k` : w}
          </Button>
        ))}
      </div>
      <Hint>
        <div className="flex items-center gap-1 whitespace-nowrap">
          <Kbd>,</Kbd>
          <Kbd>.</Kbd> warp
        </div>
        {hud.warpNote && <div className="truncate" title={hud.warpNote}>{hud.warpNote}</div>}
      </Hint>
    </div>
  )
}

/** RCS: hold to turn. With SAS on the thrusters move the attitude it holds; off, they push and nothing stops the turn. */
const RCS_AXES: { label: string; a: RcsKey; b: RcsKey }[] = [
  {
    label: 'Pitch',
    a: { action: 'pitch.up', key: 'S', icon: ArrowUp, title: 'Pitch up, toward vertical (S)' },
    b: { action: 'pitch.down', key: 'W', icon: ArrowDown, title: 'Pitch down, toward the horizon (W)' },
  },
  {
    label: 'Yaw',
    a: { action: 'yaw.left', key: 'A', icon: ArrowLeft, title: 'Yaw left (A)' },
    b: { action: 'yaw.right', key: 'D', icon: ArrowRight, title: 'Yaw right (D)' },
  },
  {
    label: 'Roll',
    a: { action: 'roll.left', key: 'Q', icon: RotateCcw, title: 'Roll left (Q)' },
    b: { action: 'roll.right', key: 'E', icon: RotateCw, title: 'Roll right (E)' },
  },
]

interface RcsKey {
  action: ActionId
  key: string
  icon: LucideIcon
  title: string
}

function Rcs({ hud }: { hud: FlightHud }) {
  return (
    <div className="flex w-[150px] shrink-0 flex-col gap-2" role="group" aria-label="RCS controls">
      <div className="flex items-center justify-between">
        <span className="hud-label">RCS</span>
        <span className="text-2xs text-muted">{hud.sas ? 'steers SAS' : 'free torque'}</span>
      </div>
      {RCS_AXES.map((axis) => {
        // With SAS holding a straight-up nose there is no heading to yaw: pitch over first.
        const noYaw = axis.label === 'Yaw' && hud.sas && hud.yawDeg === null
        return (
          <div key={axis.label} className="flex items-center gap-1.5" title={noYaw ? 'Yaw turns the heading: pitch over first (the nose is straight up)' : undefined}>
            <span className="w-8 shrink-0 text-xs text-muted">{axis.label}</span>
            <RcsButton k={axis.a} disabled={hud.over || noYaw} />
            <RcsButton k={axis.b} disabled={hud.over || noYaw} />
          </div>
        )
      })}
    </div>
  )
}

/** Held while the pointer is down, like its key. */
function RcsButton({ k, disabled }: { k: RcsKey; disabled: boolean }) {
  const Icon = k.icon
  const release = () => keyboard.setVirtualHold(k.action, false)
  useEffect(() => () => keyboard.setVirtualHold(k.action, false), [k.action])
  return (
    <Button
      size="sm"
      className="h-7 flex-1 touch-none select-none justify-between gap-1 px-1.5 active:bg-fill"
      title={k.title}
      aria-label={k.title}
      disabled={disabled}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        keyboard.setVirtualHold(k.action, true)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <Icon className="size-3.5" />
      <Kbd>{k.key}</Kbd>
    </Button>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1 text-xs text-muted">{children}</div>
}
