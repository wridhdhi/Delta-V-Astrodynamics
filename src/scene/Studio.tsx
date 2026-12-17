import { ContactShadows } from '@react-three/drei'
import { EffectComposer, N8AO } from '@react-three/postprocessing'
import { neutral } from '@/styles/tokens'

/** Soft studio lighting, contact shadows and ambient occlusion. */
export function Studio({ shadowY = 0 }: { shadowY?: number }) {
  return (
    <>
      <color attach="background" args={[neutral.bg]} />
      <hemisphereLight args={['#FFFFFF', '#D9DCE1', 1.1]} />
      <directionalLight position={[4, 8, 5]} intensity={1.6} />
      <directionalLight position={[-6, 3, -4]} intensity={0.5} />
      {/* Rendered once: the floor shadow comes only from the turntable disk.
          Re-rendering every frame under N8AO greys the whole shadow plane. */}
      <ContactShadows
        position={[0, shadowY, 0]}
        opacity={0.4}
        scale={7}
        blur={2.4}
        far={5}
        resolution={512}
        color="#111827"
        frames={1}
      />
      <EffectComposer multisampling={0} enableNormalPass={false}>
        <N8AO aoRadius={0.5} intensity={2} distanceFalloff={0.5} halfRes quality="medium" />
      </EffectComposer>
    </>
  )
}
