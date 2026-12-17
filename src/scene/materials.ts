import * as THREE from 'three'
import { accent, fuel, material, neutral } from '@/styles/tokens'

/** Shared materials: one instance each, so meshes batch and stay cheap. */
export const clayMaterial = new THREE.MeshStandardMaterial({
  color: material.clay.color,
  roughness: material.clay.roughness,
  metalness: material.clay.metalness,
})

/** Slightly darker clay for engine bells and hardware. */
export const hardwareMaterial = new THREE.MeshStandardMaterial({
  color: neutral.fill,
  roughness: material.clay.roughness,
  metalness: 0,
})

/** Transparent rocket shell (transmission renders the opaque fuel inside). */
export const shellMaterial = new THREE.MeshPhysicalMaterial({
  color: material.shell.color,
  transmission: material.shell.transmission,
  roughness: material.shell.roughness,
  thickness: material.shell.thickness,
  ior: material.shell.ior,
})

const fuelMat = (color: string) =>
  // Emissive lift keeps the fuel colour vivid through the milky shell.
  new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0, emissive: color, emissiveIntensity: 0.4 })

export const fuelMaterials = {
  s1: fuelMat(fuel.stage1),
  s2: fuelMat(fuel.stage2),
  boosters: fuelMat(fuel.boosters),
}

export const panelMaterial = new THREE.MeshStandardMaterial({ color: accent.blue, roughness: 0.4, metalness: 0.1 })

export const ringMaterial = new THREE.MeshBasicMaterial({ color: accent.blue, transparent: true, opacity: 0.35 })
