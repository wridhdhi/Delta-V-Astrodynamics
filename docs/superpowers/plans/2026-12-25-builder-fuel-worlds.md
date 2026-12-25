# Guided builder, visible fuel, Acts XI–XIII · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A step-by-step rocket builder with new boosters, payloads and delivery stages; propellant you can see (and that starves engines on new levels); 13 new levels (38–50) on other worlds.

**Architecture:** Extend the fixed stage model (`boosters`, `s1`, `s2`, `kick`, `sat`) with new options per slot instead of a new stage model. A pure `src/game/builder.ts` decides steps, options and checks; a React step flow edits the same `useDesign` store the cards edit today. Fuel starvation is a sim option (`fluid: 'full'`) that only new levels set. New levels are JSON plus per-act logic files, hooked into the hub files beside the existing act branches.

**Tech Stack:** Vite + React 18 + strict TS + Tailwind/shadcn + R3F/drei + zustand + vitest. `src/sim/` pure TS, RK4 at 0.02 s.

**Spec:** `docs/superpowers/specs/2026-12-25-builder-fuel-worlds-design.md` (read it with this plan).

## Global Constraints

- Never fake numbers: every HUD figure comes from sim state and carries units; every world is built from μ, R, spin, atmosphere and real equations.
- Levels 1–37: tests and stored ★★★ numbers unchanged; Launch view looks the same. Only the Design view of build levels (1.1–1.4, 10.1) gains the step flow.
- Every new level: a headless test that flies it to ★★★, plus a test that the wrong or default choice fails for the right reason.
- 60 fps, < 150 draw calls, 1440 × 900 browser pass with screenshots of every new or changed level; every body and the craft visible.
- Gates per hand-off: `npx tsc --noEmit -p tsconfig.json`, `npm run lint` (0 warnings), `npx vitest run`, `npm run build`.
- Node is off PATH: Git Bash `export PATH="/c/Program Files/nodejs:$PATH"`.
- Agents: at most 3 in parallel, each in its own worktree off `campaign-v-x`, node_modules junctioned from the main checkout, own dev port (5176–5178; never 5173), commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, no push, lead merges.
- Merge-friendliness: new logic in new files; hub-file edits small and additive beside the existing `rendezvous` / `voyage` / `lander` / `ext` / `field` branches; no reformatting or renaming of existing code.

## Review Focus

1. **Old saves.** A browser with a saved design and progress from before this work (configs without the new fields, `useDesign` state without `builderStep`/`freeBuild`) must load with defaults, no crash. Test in Task 3.
2. **Switching level mid-build.** A config carrying parts the new level does not allow (a liquid strap-on, a tug, a rover) must be reduced to what the level allows before it flies (`levelConfig`), and the step flow must not show a step with no options. Test in Task 2.
3. **No passing option.** When every option of a step fails its check (e.g. base stack on 1.4 g), the step must say why and which other step fixes it, never leave the player stuck. Test in Task 2.
4. **Warp with the full fluid model.** At high warp and on rails, feed coverage must stay finite (no NaN) and must not flicker into starvation while engines are off. Test in Task 5.
5. **Tiny worlds.** On a world a few hundred metres across (Pebble), speeds are cm/s and one RK4 step of main-engine thrust passes escape speed: HUD formatting must show cm/s with units, rails/SOI code must not divide by ~0, and the level must still be flyable. Test in Task 7.

---

## Wave 1 (now, in parallel with the running Act VI–X render fix)

### Task 1: Parts catalog: boosters, payloads, delivery

**Files:**
- Modify: `src/sim/parts.ts`, `src/sim/vehicle.ts`, `src/sim/layout.ts` (station layout of new parts)
- Test: `src/sim/parts2.test.ts` (new)

**Interfaces:**
- Produces (`src/sim/parts.ts`):
  - `type BoosterKind = 'standard' | 'small' | 'large' | 'liquid'` and `BOOSTERS: Record<BoosterKind, BoosterSpec>`, `BoosterSpec = { id: BoosterKind; name: string; casingDry: number; fuel: number; diameter: number; engine: EngineSpec; throttle: boolean; recoverable: boolean; unlockAct: ActId }`. `standard` equals today's `SLOTS.booster` + `ENGINES.solid` exactly. Heavy boosters stay on `heavyBoosters` (unchanged).
  - `PayloadId` gains `'cubesats' | 'comsat' | 'rover' | 'telescope' | 'smallsat'` with masses in real-class ranges (builder's call; cubesat cluster tens of kg, comsat 3–4 t, rover ~1 t, telescope 5–7 t, smallsat 150–300 kg).
  - `SLOTS.tug = { tankDry, capacity, diameter }` and `ENGINES.biprop` (restartable storable bipropellant, Isp ~320 s, thrust a few to tens of kN; `unlockAct: 'III'`).
  - `SLOTS.dispenser = { frameDry: number }`.
- Produces (`src/sim/vehicle.ts`, `VehicleConfig` additions, all optional): `boosterKind?: BoosterKind` (applies to `boosterCount`), `tug?: { fuelFraction: number }` (flies in the `kick` slot, like `departure`), `dispenser?: { count: 2 | 3 | 4 }` (payload is `count` × `PAYLOADS.smallsat` + frame), `baffles?: boolean` (mass only here; behaviour in Task 5).

- [x] **Step 1: Write the failing tests**

```ts
it('the standard booster is exactly today’s', () => {
  expect(buildVehicle(DEFAULT_VEHICLE)).toEqual(buildVehicle({ ...DEFAULT_VEHICLE, boosterKind: 'standard' }))
})
it('a liquid strap-on throttles and adds its tank to liftoff mass', () => {
  const a = buildVehicle(DEFAULT_VEHICLE), b = buildVehicle({ ...DEFAULT_VEHICLE, boosterKind: 'liquid' })
  expect(BOOSTERS.liquid.throttle).toBe(true)
  expect(stackMass(stackFromSpec(b))).not.toBe(stackMass(stackFromSpec(a)))
})
it('a tug flies in the kick slot and relights', () => {
  const s = buildVehicle({ ...DEFAULT_VEHICLE, tug: { fuelFraction: 1 } })
  expect(s.stages.find((x) => x.id === 'kick')?.engine.id).toBe('biprop')
})
it('a dispenser of 3 carries three smallsats plus its frame', () => {
  const s = buildVehicle({ ...DEFAULT_VEHICLE, payloadId: 'smallsat', dispenser: { count: 3 } })
  expect(s.payloadMass).toBe(3 * PAYLOADS.smallsat.mass + SLOTS.dispenser.frameDry)
})
```

- [x] **Step 2: Run** `npx vitest run src/sim/parts2.test.ts` — expect FAIL (`BOOSTERS` not exported).
- [x] **Step 3: Implement** the catalog entries and the `buildVehicle` branches. Use the existing field names of `VehicleSpec` (read it; if `payloadMass` is named differently, use that name in the test).
- [x] **Step 4: Run** `npx vitest run` — all pass, including `vehicle.test.ts` (default stack: liftoff 246 t, TWR 1.38, ≈ 10.0 km/s unchanged).
- [x] **Step 5: Commit** `git commit -m "Parts: booster kinds, new payloads, tug and dispenser"`

### Task 2: Builder rules (pure)

**Files:**
- Create: `src/game/builder.ts`, `src/game/builder.test.ts`
- Modify: `src/game/levels.ts` (add `build?: BuildSpec` and `fluid?: 'full'` to `LevelMeta` and its validator; `levelConfig` strips parts the level's `build` does not allow)

**Interfaces:**
- Consumes: Task 1 types; `levelNeed(level, site, plan)`, `evaluateBuild(config, need)`, `liftoffTWR(spec)`, `BODIES`.
- Produces:
  - `interface BuildSpec { payloads: PayloadId[]; deliveries: DeliveryKind[]; boosters: (BoosterKind | 'heavy')[]; engines?: EngineId[] }`, `type DeliveryKind = 'direct' | 'kick' | 'tug' | 'dispenser' | 'lander' | 'aeroshell'`.
  - `type BuilderStepId = 'mission' | 'payload' | 'delivery' | 's2' | 's1' | 'boosters' | 'review'`
  - `isBuildLevel(level: LevelMeta): boolean` (true iff `level.build`)
  - `builderSteps(level: LevelMeta): BuilderStepId[]` (mid-mission build levels, i.e. `build` with `start`: only `mission`, `payload`, `delivery`, `review`)
  - `stepOptions(step: BuilderStepId, level: LevelMeta, config: VehicleConfig): PartOption[]`, `PartOption = { id: string; label: string; massKg: number; dvMs: number | null; note: string; selected: boolean; apply: (c: VehicleConfig) => VehicleConfig }`
  - `buildChecks(level: LevelMeta, config: VehicleConfig): BuildCheck[]`, `BuildCheck = { id: 'dv' | 'liftoffTwr' | 'stageTwr' | 'fit' | 'missing'; ok: boolean; text: string; why: string; fixStep: BuilderStepId | null }`. TWR is against the level's world: `g = BODIES[level.body ?? 'earth'].mu / radius²`.
  - `surfaceGravity(bodyId: BodyId): number`

- [x] **Step 1: Write the failing tests**

```ts
it('1.4 with the default stack passes Δv and liftoff T/W', () => {
  const c = buildChecks(getLevel('1.4'), DEFAULT_VEHICLE)
  expect(c.find((x) => x.id === 'dv')!.ok).toBe(true)
  expect(c.find((x) => x.id === 'liftoffTwr')!.ok).toBe(true)
})
it('10.1 base stack fails liftoff T/W on Gravis and points at the boosters step', () => {
  const t = buildChecks(getLevel('10.1'), levelConfig(DEFAULT_VEHICLE, getLevel('10.1'))).find((x) => x.id === 'liftoffTwr')!
  expect(t.ok).toBe(false)
  expect(t.text).toMatch(/0\.99/)        // the measured 10.1 number
  expect(t.fixStep).toBe('boosters')
})
it('fixed-vehicle levels are not build levels', () => {
  expect(isBuildLevel(getLevel('2.1'))).toBe(false)
  expect(isBuildLevel(getLevel('1.1'))).toBe(true)
})
it('levelConfig strips parts the level does not allow (Review Focus 2)', () => {
  const c = levelConfig({ ...DEFAULT_VEHICLE, boosterKind: 'liquid', tug: { fuelFraction: 1 }, payloadId: 'rover' }, getLevel('1.1'))
  expect(c.boosterKind ?? 'standard').toBe('standard'); expect(c.tug).toBeUndefined(); expect(c.payloadId).toBe('relay1')
})
it('every step of every build level offers at least one option (Review Focus 2, 3)', () => {
  for (const l of allLevels().filter(isBuildLevel)) for (const s of builderSteps(l)) if (s !== 'mission' && s !== 'review') expect(stepOptions(s, l, levelConfig(DEFAULT_VEHICLE, l)).length).toBeGreaterThan(0)
})
it('a failing check always names a fix step (Review Focus 3)', () => {
  const c = buildChecks(getLevel('1.4'), { ...DEFAULT_VEHICLE, boosterCount: 0, s1: { engineId: 'kerolox', fuelFraction: 1 }, s2: { engineId: 'keroloxVac', fuelFraction: 0.05 } })
  for (const x of c.filter((x) => !x.ok)) expect(x.fixStep).not.toBeNull()
})
```

- [x] **Step 2: Run** `npx vitest run src/game/builder.test.ts` — FAIL.
- [x] **Step 3: Implement** `builder.ts`; add `build` blocks to `act1.json` (1.1–1.4: standard boosters 0/2/4, Relay-1, direct) and to 10.1 in `act10.json` (standard and heavy boosters). Use `allLevels()` or whatever the levels module exports for the list (read it). Each check's `why` carries the equation in the breakpoint-card style (e.g. `T/W = T / (m g) = …`).
- [x] **Step 4: Run** `npx vitest run` — all pass; the 1.x and 10.1 flight tests unchanged.
- [x] **Step 5: Commit** `git commit -m "Builder: steps, options and checks per level"`

### Task 3: Step-flow UI in the Design view

**Files:**
- Create: `src/ui/design/builder/BuilderFlow.tsx`, `StepRail.tsx`, `StepPanel.tsx`, `ChecksList.tsx`
- Modify: `src/ui/design/DesignHud.tsx` (render `BuilderFlow` when `isBuildLevel(level) && !freeBuild`), `src/store/design.ts` (`builderStep: BuilderStepId`, `setBuilderStep`, `freeBuild: boolean`, `setFreeBuild`; persisted state merges defaults for missing keys)
- Test: `src/store/design.test.ts` (extend or create)

**Interfaces:**
- Consumes: Task 2 (`builderSteps`, `stepOptions`, `buildChecks`, `isBuildLevel`).
- Produces: the layout of the spec's sketch (rail of steps with ✓ / ● / ✗, one panel, the checks list with one-line why); a "Free build" toggle that shows today's cards; Auto-size kept on the Stage 2 / Stage 1 steps.

- [x] **Step 1: Write the failing test (Review Focus 1)**

```ts
it('loads a pre-builder saved design with defaults', () => {
  localStorage.setItem(DESIGN_STORAGE_KEY, JSON.stringify({ state: { config: DEFAULT_VEHICLE }, version: 0 }))
  const s = rehydrateDesignForTest()          // whatever the store's persist API offers; read src/store/design.ts
  expect(s.builderStep).toBe('mission'); expect(s.freeBuild).toBe(false); expect(s.config.boosterKind ?? 'standard').toBe('standard')
})
```

- [x] **Step 2: Run** `npx vitest run src/store/design.test.ts` — FAIL. (If the design store does not persist, assert the same against the save module that does: `src/game/save.ts`.)
- [x] **Step 3: Implement** the store fields and the components (existing design tokens and shadcn parts; text in the house style: short, plain, units on every number).
- [x] **Step 4: Browser check** on your port: 1.1, 1.4, 10.1 walk every step; 2.1 and 6.1 show today's Design view; screenshots, no console errors.
- [x] **Step 5: Run gates, commit** `git commit -m "Design view: guided step flow with live checks"`

### Task 4: Models for the new parts

**Files:**
- Modify: `src/scene/rocketParts.ts` / `src/scene/RocketModel.tsx` (booster variants, tug, dispenser with its satellites, cubesats, comsat, rover, telescope), `src/scene/DesignScene.tsx`

- [x] **Step 1:** Cheap geometry only (merged/instanced where there are several); each part sized from its catalog diameter and the layout stations.
- [x] **Step 2: Browser check:** each new part in Design (transparent, solid, exploded) and Launch views; draw calls < 150; screenshots of each.
- [x] **Step 3: Gates, commit** `git commit -m "Models: booster kinds, tug, dispenser and new payloads"`

### Task 5: Fluid model: feed coverage, starvation, residuals, baffles

**Files:**
- Modify: `src/sim/simulation.ts` (option, coverage, thrust factor, events), `src/sim/layout.ts` if a helper belongs there
- Create: `src/sim/fluid.ts` (pure helpers), `src/sim/fluid.test.ts`

**Interfaces:**
- Produces:
  - Sim option `fluid?: 'classic' | 'full'` (default `'classic'`: bit-identical to today). `SimEventType` gains `'starve'` and `'feed-restored'`.
  - `feedCoverage(fillHeight: number, sloshAmp: number, feedGap: number): number` in [0, 1] (`src/sim/fluid.ts`); `Simulation.feedCoverage(id: TankId): number` (1 in classic mode).
  - Full mode: engine thrust × `starveFactor(coverage)` (0 below a threshold, 1 when covered, smooth between); unusable residual `RESIDUAL_FRACTION` of each liquid tank's capacity (a few tenths of a percent) not burnable; slosh damping ratio `SLOSH_ZETA = { bare, baffled }` (bare ≈ 0.005–0.01, baffled ≈ 0.05), `VehicleConfig.baffles` selects it.
  - `LevelMeta.fluid === 'full'` passes the option through the session (Task 2 added the field).

- [x] **Step 1: Write the failing tests**

```ts
it('classic mode is unchanged', () => { /* fly the 1.4 plan with fluid omitted and with 'classic': identical final state */ })
it('a nearly empty tank under side load uncovers the feed', () => {
  expect(feedCoverage(0.05, 0.4, 0.05)).toBeLessThan(1)
  expect(feedCoverage(5, 0.4, 0.05)).toBe(1)
})
it('full mode: uncovered feed drops thrust and emits starve', () => { /* sim with fluid 'full', S2 at 1% fill, impose lateral acceleration; expect thrust < nominal and a 'starve' event */ })
it('baffles damp slosh faster', () => { /* same kick, 10 s: amplitude(baffles) < 0.5 × amplitude(bare) */ })
it('no NaN and no starve while coasting at high warp (Review Focus 4)', () => { /* full mode, engines off, rails 1000×, 1 day: every coverage finite, no starve events */ })
```

- [x] **Step 2: Run** `npx vitest run src/sim/fluid.test.ts` — FAIL.
- [x] **Step 3: Implement.** Coverage from the liquid height above the outlet versus the lateral slosh displacement (first mode: the free surface tilts by ≈ the displacement over the tank radius); keep it allocation-free inside RK4 stages.
- [x] **Step 4: Run** `npx vitest run` — all 37 levels' tests unchanged.
- [x] **Step 5: Commit** `git commit -m "Fluid: feed coverage, starvation and residuals on full-fluid levels; baffles"`

### Task 6: Fuel you can see

**Files:**
- Modify: `src/game/hud.ts` (`FlightHud.tanks`), `src/ui/launch/VehicleCard.tsx`, `src/scene/RocketModel.tsx` (liquid band), `src/game/kepler.ts` (new breakpoint card)
- Create: `src/ui/launch/TankCutaway.tsx`, `src/game/tankHud.test.ts`

**Interfaces:**
- Consumes: Task 5 (`feedCoverage`), sim `LiquidState` (`u`, `dx`, `dz`, `settled`).
- Produces: `FlightHud.tanks: TankHud[]`, `TankHud = { id: TankId; fill: number; tiltDeg: number; settled: boolean; coverage: number; floating: boolean }`; card type `'slosh'` explaining the slosh frequency (Abramson first mode), settling and ullage motors.

- [x] **Step 1: Write the failing test**

```ts
it('tanks: settled on the pad, floating in a coast', () => {
  const s = sessionFor('1.4'); expect(hudFor(s).tanks.every((t) => t.settled && !t.floating && Math.abs(t.tiltDeg) < 1)).toBe(true)
  const o = sessionFor('2.1') /* starts in orbit, engines off */; expect(hudFor(o).tanks.some((t) => t.floating)).toBe(true)
})
```

- [x] **Step 2: Run** — FAIL. **Step 3: Implement** (cutaway: one small SVG per liquid tank; free fall draws the liquid as a few blobs; an "ullage" badge when a relight would ingest gas). **Step 4:** gates + browser screenshots of 1.4 ascent, 3.1 coast and relight, 4.4 boost-back. **Step 5: Commit** `git commit -m "Vehicle card and model show the propellant"`

---

## Wave 2 (after the render fix, Wave 1 and their merge into campaign-v-x)

Each act task: new bodies in `src/sim/bodies.ts` (`BodyId` union and `BODIES` entries; use `rockyWorld` from `src/sim/heavyWorld.ts` where it fits), `ActId`/`ACT_ORDER` gains its act, `src/game/levels/actNN.json` loaded in `loadActs` after act10, logic in new files, `build` blocks naming the parts each level offers, `fluid: "full"` on every new level, headless ★★★ test and failing-choice test per level, browser screenshots of every level (bodies and craft visible), and the act's "As built" section in `docs/campaign-plan.md` with measured numbers.

### Task 7: Act XI · Strange Worlds (38–42)

**Files:** `src/game/levels/act11.json`, `src/game/strange.ts` (+ HUD/cards files as needed), `src/game/act11.test.ts`, `src/sim/extendedGravity.ts` (+ test)

- 38 **Pebble**: rubble-pile body sized so the Kestrel stack is ≈ 1/10 of its diameter; ρ ≈ 2,000 kg/m³; `v_esc = R √(8πGρ/3)` (≈ 0.26 m/s at R = 250 m). Extended-body gravity: per-station gravity and the gravity-gradient torque `τ = (3μ/r³) r̂ × (I r̂)` (`extendedGravity.ts`, a sim option the level sets). Test (Review Focus 5): torque on a 50 m uniform rod at 45° at r = 300 m matches the analytic value within 1%; the HUD shows `cm/s` with units below 1 m/s; a 1-step main-engine burst escapes (fail reason `escaped`), gentle RCS reaches orbit ★★★.
- 39 **Spinner**: near-break-up spin (equatorial `ω²R` a large fraction of `g`); east launch ★★★, west fails on Δv.
- 40 **Lead Moon**: small, dense, high `g`: low Δv to orbit, high liftoff T/W required; a stage with too little thrust fails `no-liftoff`.
- 41 **Soup**: low `g`, thick air; drag dominates the turn; a steep turn ★★★, a flat turn fails on drag losses.
- 42 **Tidal Lock**: a moon close to a giant, small Hill radius `r_H = a (m/3M)^{1/3}`; an orbit above a stated fraction of `r_H` escapes, a low one ★★★, then landing.
- Steps: test → fail → implement → pass → commit per level (`git commit -m "Act XI: 38 Pebble"` etc.).

### Task 8: Act XII · Other Suns (43–46)

**Files:** `src/game/levels/act12.json`, `src/game/otherSuns.ts`, `src/game/act12.test.ts`

- 43 **Red Dwarf Hop**: compact system (planet periods of days); the porkchop of Act VI with windows every few days (synodic period `1/|1/T₁ − 1/T₂|` shown); ★★★ in the window, the default date off-window fails on Δv.
- 44 **Wait or Burn**: missed window; waiting for the next one ★★★, burning now costs more (fails a Δv budget).
- 45 **Backwards World**: retrograde spin; west launch ★★★, east fails on Δv.
- 46 **Binary Hop**: planet-to-planet inside a binary (n-body field of Act X); stable S-type orbits only.
- Reuse `voyage.ts` / `lambertUV` / `nbody.ts`; no new solvers unless a level needs one.

### Task 9: Act XIII · Grand Tour (47–50), mid-mission starts

**Files:** `src/game/levels/act13.json`, `src/game/grandTour.ts`, `src/game/act13.test.ts`

- Every level here starts mid-mission (`start` set) and carries the payload and delivery the player picked in the builder (`build` with `start` → steps `mission`, `payload`, `delivery`, `review`).
- 47 **Delivery Run**: dispenser releases its satellites one by one (J) into phased slots (Act III phasing, Act V catch-up); ★★★ all slots within tolerance; one in the wrong slot fails `slot`.
- 48 **Fetch**: rover to a low-g moon and ascent back to an orbiter (Act VII lander + Act V rendezvous).
- 49 **Aerocapture**: through a moon-with-air or giant's atmosphere into orbit (Act IV corridor + Act VI capture); too shallow skips out, too deep burns up.
- 50 **Grand Tour**: multi-flyby tour (Act VI patched conics) ending in capture.

---

## Wave 3

### Task 10: Whole-game pass and hand-off

- [x] Merge Wave 2; resolve hub conflicts keeping every branch.
- [x] Gates: tsc, lint, vitest, build.
- [x] Browser pass with `scratchpad/final/drv.mjs` adapted to 50 levels: Design, Launch, mid-flight and end screenshots per level, contact sheets, fps and draw calls; fix anything not rendered.
- [x] Update `docs/campaign-plan.md` (acts table, milestones), memory, and report to the user.
