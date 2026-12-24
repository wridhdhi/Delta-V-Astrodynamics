# Bodies, frames and perturbations (sim API)

Act VI turned the sim's Earth constants into one entry of a body catalog.
Earth stays the default: every Act I–IV flight is numerically unchanged
(their tests are the regression gate). This page is the contract for the
acts built on top: VII (landing on the Moon, Mars, Titan), VIII (J₂, drag
decay), IX (CR3BP), X (n-body, a 2.5 g world).

## Files

| File | What |
|---|---|
| `src/sim/bodies.ts` | `Body`, the catalog `BODIES`, atmosphere models, ephemerides, frames, epochs |
| `src/sim/conics.ts` | Two-body motion on any conic (universal variables), v∞, turn angle, impact parameter, capture and departure Δv |
| `src/sim/lambert.ts` | `lambertUV`: the single-revolution Lambert transfer |
| `src/sim/patched.ts` | Sphere-of-influence tests, the change of frame, safe rails sub-steps |
| `src/sim/perturbations.ts` | The perturbation hook type |
| `src/sim/lowThrust.ts` | Point-mass RK4 for low-thrust burns under warp |

## Body

```ts
interface Body {
  id: BodyId            // 'sun' | 'mercury' | 'venus' | 'earth' | 'moon' | 'mars' | 'jupiter' | 'europa' | 'saturn' | 'titan'
  name: string
  mu: number            // GM, m³/s²
  radius: number        // m; altitudes are from it (Jupiter, Saturn: the 1-bar cloud tops)
  rotationRate: number  // rad/s about +z of the game frame (negative: retrograde)
  atmosphere: AtmosphereModel | null
  j2: number
  soi: number           // m (Infinity for the Sun)
  parent: BodyId | null
  orbit: KeplerEphemeris | null   // elements about the parent, ecliptic J2000
  color: string         // scene tint
}
interface AtmosphereModel {
  top: number; rho0: number; p0: number
  density(alt): number; pressureRatio(alt): number; temperature(alt): number; speedOfSound(alt): number
}
```

- `BODIES.earth` uses the sim's own `MU`, `R_EARTH`, `OMEGA_EARTH` and wraps
  `atmosphere.ts` (`EARTH_ATMOSPHERE`), so the numbers are bit-identical.
- `exponentialAtmosphere({ rho0, p0, scaleHeight, top, temperature, gamma, gasConstant })`
  builds an isothermal air (Mars, Venus, Titan use it). A later act can swap
  in a better profile: anything that meets `AtmosphereModel` works.
- `surfaceGravity(b)` = μ/R². `airTop(b)` = the top of the air, 0 without.
- Constants and sources are in the header of `bodies.ts`.

`constants.ts` still exports `MU`, `R_EARTH`, `OMEGA_EARTH`, `RHO0`,
`SCALE_HEIGHT`, `ATMOSPHERE_TOP` (the Earth's). Code that only ever flies
about the Earth may keep using them.

## Frames and time

- **Game frame**: the Earth's equatorial frame of J2000 (z along the Earth's
  spin axis, x toward the vernal equinox). Every body's spin axis is taken
  along z (only the Earth's really is).
- **The sim's r, v are relative to its central body** (`sim.state.body`,
  `sim.body`). Earth-centred on the pad; Moon-centred inside the Moon's
  sphere of influence; Sun-centred between planets.
- Ephemerides are ecliptic J2000 elements (Standish Table 1 for the planets,
  JPL mean elements for the Moon, Europa, Titan), turned into the game frame
  by the obliquity (`eclipticToGame`, `gameToEcliptic`, `ECLIPTIC_NORMAL`).
  The Earth's row is the Earth–Moon barycentre.
- **Time**: ephemerides take seconds past J2000 (`epochSeconds('2033-04-20T00:00:00Z')`,
  `epochDate(t)`). The sim's clock starts at 0; a patched sim adds
  `sim.epoch`. Absolute time of a sim state is `sim.epoch + sim.state.t`.
- `bodyState(id, frame, t)` → `{ r, v }` of body `id` seen from the centre of
  `frame` at absolute time t (game frame, SI). `heliocentricState(id, t, r, v)`,
  `bodyStateRelParent(id, t, r, v)`, `childrenOf(id)`, `orbitalPeriod(id)`.

## Picking the central body (Act VII: landing elsewhere)

```ts
const sim = new Simulation(spec, { body: 'moon' })   // μ, R, spin, air from BODIES.moon
sim.startInOrbit(r, v, 'kick')                         // r, v relative to the Moon's centre
```

- `env` (μ, spin, air on/off) is filled from the body; `opts.env` still
  overrides it (tests).
- `sim.radius`, `sim.airTop`, `sim.altitude`, `sim.elements()` (altitudes from
  this radius), ground contact (`len3(r) < sim.radius`), the pad
  (`padPosition`), lift-off weight, rails stopping above the air, and the
  rocket's own aero and thrust pressure all follow the body.
- **Not yet body-aware** (Act VII's job): `capsule.ts` (`capsuleForce` reads
  the Earth's air and Mach), `entry.ts` / `entryGuidance.ts`, `booster.ts` /
  `boosterGuidance.ts`, and much of `game/flightMath.ts`, `game/hud.ts` and
  the scene's planet (`R_EARTH` there). Pass `sim.body.atmosphere` and
  `sim.radius` through where a lander or an aeroshell needs them.
- Surface gravity for a hover throttle: `sim.env.mu / sim.radius²` (or
  `surfaceGravity(sim.body)`).

## Patched conics (Act VI)

```ts
new Simulation(spec, { body: 'earth', patched: { epoch, bodies: ['moon'] } })
```

- Inside a sphere of influence only that body pulls, as a point mass. When
  the vehicle crosses into a listed body's sphere (or out of its central
  body's, into the parent's), `switchBody` re-expresses r, v about the new
  body (`r' = r + r_old/new(t)`), sets `env` from it and emits
  `soi-enter` / `soi-exit` (`event.body`). Debris is dropped at a switch.
- Stepped flight checks after every step; rails (`coastOnRails`) move in
  sub-steps no longer than half the gap to any boundary over the closing
  speed (`soiSafeStep`) and bisect a crossing to half a second.
- Rails carry any conic (universal variables): escapes and approaches. A
  hyperbolic pass stops at periapsis and emits `periapsis` (stepped flight
  emits it too). `sim.maxWarp()` is `MAX_WARP_VOYAGE` (10⁶×) on rails.
- Only a patched sim does any of this: an unpatched sim keeps Kepler rails
  on ellipses, exactly as before.

## Perturbations

```ts
interface Perturbation { id: string; accel: (r, v, t, out) => void; railsSafe?: boolean }
sim.perturbations.push({ id: 'j2', accel: (r, v, t, out) => { /* write m/s² into out */ } })
```

- `accel` gets r, v relative to the central body (m, m/s), sim time t (s;
  absolute = `sim.epoch + t`) and writes its acceleration (m/s², game frame)
  into `out` (zeroed first). It runs at every RK4 stage of the main
  integrator: no allocation, no side effects. Debris ignores perturbations.
- **Rails rule**: rails run only while every active perturbation is
  `railsSafe` (negligible over a coast; its effect is then dropped). Anything
  else keeps the sim stepped (≤ 20×), because a Kepler conic cannot carry it.
  Act VIII (J₂ over days) should add its secular drift (Ω̇, ω̇) to the rails
  rather than mark J₂ railsSafe: give `coastOnRails` an averaged-element
  update there.
- Third bodies inside a patched flight: the sphere of influence already
  hands the vehicle from one body to the next. A CR3BP or n-body act should
  use its own integrator (as the plan says) rather than stack third-body
  perturbations on a patched sim.

## Low thrust under warp

A burn of only the satellite stage (`sat`) at under 0.01 m/s² (an ion
engine) above the air runs under warp (`MAX_WARP_LOW_THRUST`, 10,000×):
`burnOnRails` steps a point mass by RK4 with the step sized to the orbit
(at most 60 s, or 0.2% of r/v), the thrust along the held attitude, with
propellant, the engines' Δv and the gravity loss kept as in stepped flight.
`canBurnOnRails()` says when.

## Departure stage

A liquid engine in the kick slot (`VehicleConfig.departure`) is a departure
stage: it throttles, cuts off and relights (`departure-ignition`,
`departure-cutoff`), needs no ullage (its tanks have propellant-management
devices), and Space drops it (`dropDeparture`, a `stage-sep` with
`stage: 'kick'`).
