import { useEffect } from 'react'
import { useSettings } from '@/store/settings'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAction, useKeyboardLayer } from '@/input/useKeyboard'
import { AppCanvas } from '@/scene/AppCanvas'
import { currentSiteId, useApp } from '@/store/app'
import { planChoiceFor, useDesign } from '@/store/design'
import { useFlight } from '@/store/flight'
import { DesignHud } from '@/ui/design/DesignHud'
import { LaunchHud } from '@/ui/launch/LaunchHud'
import { SaveCodeDialog } from '@/ui/SaveCodeDialog'
import { SettingsDialog } from '@/ui/SettingsDialog'
import { ShortcutSheet } from '@/ui/ShortcutSheet'
import { TopNav } from '@/ui/TopNav'

/** A flight for the current build, level and site: kept if unchanged, new otherwise. */
function ensureFlight() {
  const app = useApp.getState()
  useFlight.getState().ensureSession(useDesign.getState().config, app.levelId, currentSiteId(app), planChoiceFor(app.levelId))
}

export default function App() {
  const view = useApp((s) => s.view)
  const appModal = useApp((s) => s.modal !== 'none')
  const debriefOpen = useFlight((s) => Boolean(s.hud?.debriefDue) && s.debriefClosed !== s.session?.id)
  const modalOpen = appModal || (view === 'launch' && debriefOpen)
  const setView = useApp((s) => s.setView)
  const toggleShortcuts = useApp((s) => s.toggleShortcuts)
  const togglePause = useFlight((s) => s.togglePause)

  const goLaunch = () => {
    ensureFlight()
    setView('launch')
  }

  useKeyboardLayer(view, modalOpen)
  useAction('view.design', () => setView('design'))
  useAction('view.launch', goLaunch)
  useAction('design.goLaunch', goLaunch)
  useAction('help.toggle', toggleShortcuts)
  useAction('sim.pause', togglePause)

  // Covers any other way into the Launch view, and a level or site change while in it.
  const levelId = useApp((s) => s.levelId)
  const siteId = useApp(currentSiteId)
  useEffect(() => {
    if (view === 'launch') ensureFlight()
  }, [view, levelId, siteId])

  // Panel opacity (Settings) drives every .hud-card through one CSS variable.
  const panelOpacity = useSettings((s) => s.panelOpacity)
  useEffect(() => {
    document.documentElement.style.setProperty('--hud-alpha', String(panelOpacity))
  }, [panelOpacity])

  return (
    <TooltipProvider delayDuration={300}>
      <main className="fixed inset-0 overflow-hidden">
        <AppCanvas view={view} />
        {/* HUD wrapper: clicks pass through to the canvas; each card opts back in.
            z-10 keeps cards above the 3D callout labels. */}
        <div className="pointer-events-none absolute inset-0 z-10">
          {view === 'design' ? <DesignHud /> : <LaunchHud />}
          <TopNav />
        </div>
        <ShortcutSheet />
        <SaveCodeDialog />
        <SettingsDialog />
      </main>
    </TooltipProvider>
  )
}
