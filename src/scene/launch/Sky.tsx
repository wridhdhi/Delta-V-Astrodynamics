import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { BODIES } from '@/sim/bodies'
import { useFlight } from '@/store/flight'
import { useSettings } from '@/store/settings'
import { neutral } from '@/styles/tokens'
import { sky, SKY, skyDarkness, useSkyDark } from './skyState'
import { view } from './view'

/**
 * Sets the scene background each frame from the Settings sky mode: Light, or
 * Space, which runs pale day → deep blue → black as the sky darkens (straight
 * from pale to black would pass through a flat grey). Also marks the page
 * data-sky="dark" so the HUD cards stay white over it.
 */
export function Sky() {
  const scene = useThree((s) => s.scene)
  const c = useMemo(
    () => ({
      bg: new THREE.Color(),
      day: new THREE.Color(SKY.day),
      dusk: new THREE.Color(SKY.dusk),
      space: new THREE.Color(SKY.space),
      light: new THREE.Color(neutral.bg),
    }),
    [],
  )

  useEffect(() => {
    const root = document.documentElement
    const apply = (dark: boolean) => {
      if (dark) root.dataset.sky = 'dark'
      else delete root.dataset.sky
    }
    apply(useSkyDark.getState().dark)
    const off = useSkyDark.subscribe((s) => apply(s.dark))
    return () => {
      off()
      delete root.dataset.sky
      useSkyDark.setState({ dark: false })
      sky.dark = 0
    }
  }, [])

  useFrame(() => {
    const sess = useFlight.getState().session
    let d = 0
    if (useSettings.getState().sky === 'space') {
      // The body's own air where it has one (Soup is still thick 20 km up); airless worlds keep the Earth profile.
      const air = sess ? BODIES[sess.sim.state.body].atmosphere : null
      d = sess && view.ready ? skyDarkness(sess.sim.altitude, view.z, air ? air.pressureRatio : undefined) : 0
      if (d < SKY.duskAt) c.bg.copy(c.day).lerp(c.dusk, d / SKY.duskAt)
      else c.bg.copy(c.dusk).lerp(c.space, (d - SKY.duskAt) / (1 - SKY.duskAt))
    } else {
      c.bg.copy(c.light)
    }
    sky.dark = d
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color()
    ;(scene.background as THREE.Color).copy(c.bg)
    const dark = useSkyDark.getState().dark
    if (!dark && d > 0.55) useSkyDark.setState({ dark: true })
    else if (dark && d < 0.45) useSkyDark.setState({ dark: false })
  }, -1)
  return null
}
