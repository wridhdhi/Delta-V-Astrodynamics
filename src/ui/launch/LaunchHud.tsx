import { useAction } from '@/input/useKeyboard'
import { useFlight } from '@/store/flight'
import { resetCameraRotation } from '@/scene/launch/view'
import { BreakpointBar } from './BreakpointBar'
import { ControlDock } from './ControlDock'
import { Debrief } from './Debrief'
import { KeplerCard } from './KeplerCard'
import { MissionCard } from './MissionCard'
import { SceneLabels } from './SceneLabels'
import { TelemetryCard } from './TelemetryCard'
import { VehicleCard } from './VehicleCard'
import { WorkingCard } from './WorkingCard'
import { ZoomCard } from './ZoomCard'

/** Zoom stops per [ or ] press. */
const KEY_ZOOM = 0.25

/** Launch view HUD. Every number comes from the sim snapshot in the flight store. */
export function LaunchHud() {
  const hud = useFlight((s) => s.hud)
  // Which Launch scene draws this level (LaunchScene picks the same way).
  const sceneKind = useFlight((s) => {
    const l = s.session?.level
    if (!l) return 'none'
    return l.voyage ? 'voyage' : s.session?.field ? 'field' : l.lander ? 'lander' : l.body && l.body !== 'earth' ? 'heavy' : 'earth'
  })
  useLaunchActions()
  if (!hud) return null
  return (
    <>
      {/* Every scene places the labels it uses (Acts VI–X: the craft pill, the attitude readout); the rest stay hidden.
          Keyed by the kind of scene, so labels a previous scene placed do not linger. */}
      <SceneLabels key={sceneKind} hud={hud} />
      {/* Three combined panels (left, right, bottom), their sections split by hairlines. Keep HUD_FRAME in step. */}
      <div className="hud-card absolute left-3 top-16 flex w-80 flex-col divide-y divide-line">
        <MissionCard hud={hud} />
        <VehicleCard hud={hud} />
      </div>
      <div className="hud-card absolute right-3 top-16 flex w-80 flex-col divide-y divide-line">
        <TelemetryCard hud={hud} />
        <ZoomCard />
      </div>
      <div className="hud-card absolute bottom-3 left-3 right-3 flex flex-col divide-y divide-line">
        <BreakpointBar hud={hud} />
        <ControlDock hud={hud} />
      </div>
      <WorkingCard hud={hud} />
      <KeplerCard hud={hud} />
      <Debrief hud={hud} />
    </>
  )
}

function useLaunchActions() {
  const command = useFlight((s) => s.command)
  const zoomBy = useFlight((s) => s.zoomBy)

  useAction('engine.ignite', () => command((s) => s.ignite()))
  useAction('engine.stage', () => command((s) => s.stage()))
  useAction('sep.boosters', () => command((s) => s.separateBoosters()))
  useAction('sep.fairing', () => command((s) => s.jettisonFairing()))
  useAction('sep.payload', () => command((s) => s.deployPayload()))
  useAction('abort', () => command((s) => s.abort()))

  useAction('throttle.up', () => command((s) => s.nudgeThrottle(0.05)))
  useAction('throttle.down', () => command((s) => s.nudgeThrottle(-0.05)))
  useAction('throttle.max', () => command((s) => s.setThrottle(1)))
  useAction('throttle.cut', () => command((s) => s.setThrottle(0)))

  useAction('sas.toggle', () => command((s) => s.setSas(!s.sim.state.sas)))
  useAction('autopilot.gravityTurn', () => command((s) => s.setGravityTurn(!s.autopilot.gravityTurn)))

  useAction('warp.up', () => command((s) => s.warpUp()))
  useAction('warp.down', () => command((s) => s.warpDown()))
  useAction('zoom.in', () => zoomBy(-KEY_ZOOM))
  useAction('zoom.out', () => zoomBy(KEY_ZOOM))
  useAction('camera.reset', resetCameraRotation)

  useAction('breakpoints.toggle', () => command((s) => s.toggleBreakpoints()))
  useAction('kepler.continue', () => command((s) => s.continueBreakpoint()))
  useAction('kepler.explain', () => command((s) => s.toggleExplain()))
}
