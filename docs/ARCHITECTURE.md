# VIBE architecture

VIBE is a static browser app: TypeScript, Vite, Three.js and the native Web Audio API.
No framework, no server code. `npm run build` produces `dist/`, which any web server can serve.

## The one idea

**The show is plain data.** `src/core/state.ts` defines `ShowState`. The UI writes it, every
engine reads it each frame, and show control snapshots and cross-fades it. That is why a cue
can store lighting, the ball, atmosphere, the LED wall, the mixer and the camera without any
module knowing about the others.

```
UI  --set-->  Store (ShowState)  --read each frame-->  engines  -->  pixels and sound
                    ^                                      |
                    +---- show control (presets, cues) ----+
```

Things that are actions rather than settings (load a file, press GO, hold FOG) go through the
API objects in `src/core/contracts.ts`.

## Modules and who owns them

| Folder | Factory | Provides |
|---|---|---|
| `src/core/` | | State, store, venue layout, contracts, helpers. **Shared: do not edit without the lead.** |
| `src/render/` | `createStage(canvas, ctx): StageAPI` | Renderer, venue, mirror ball and its reflections, cameras, quality scaling, stats |
| `src/lighting/` | `createLighting(ctx): LightingAPI` | Fixture bodies, beams, movement patterns, DMX view |
| `src/atmos/` | `createAtmos(ctx): AtmosAPI` | Haze, smoke, low fog, dust, CO2, confetti, bubbles |
| `src/audio/` | `createAudio(ctx): AudioAPI` | Two decks, mixer, effects, demo tracks, analysis |
| `src/led/` | `createLed(ctx): LedAPI` | LED wall pixel source, wall meshes, standalone board |
| `src/show/` | `createShow(ctx, opts): ShowAPI` | Presets, cue stack, fades, import/export, IndexedDB |
| `src/react/` | `createReact(ctx): Engine` | Audio-reactive modulation and the automatic director |
| `src/ui/` | `mountShell(ctx, root): Engine`, `buildQuick/buildDj/buildProduction(ctx): Panel` | The desk |

Each factory lives in the folder's `index.ts`. `src/main.ts` wires them together.

## Rules every module follows

1. **Stay in your folder.** Import from `src/core/*`, `src/ui/kit` and `three` only. Never import
   another module's files; reach it through `ctx` (for example `ctx.audio.frame`).
2. **Do nothing with other modules at construction time.** `ctx` is filled in as factories run,
   so `ctx.audio` may not exist yet inside `createStage`. Read other modules inside `update()`
   or in event handlers only.
3. **Read state every frame; do not cache it.** `ctx.store.state` can be replaced section by
   section at any moment by a preset or cue (`store.patch`). Hold no references into it across frames.
4. **State stays JSON.** No classes, no `Map`, no `undefined` values in `ShowState`.
5. **Respect the master.** Multiply every light you draw by `outputLevel(state)` from `state.ts`.
   Blackout and effects-off must go dark within one fade, with the UI still usable.
6. **Respect the visitor.** `state.quality.reducedMotion` means no fast movement and no flashing;
   `state.quality.flashLimit` (on by default) caps any intensity change to at most 3 flashes a
   second; `state.quality.lowPower` means spend less (fewer particles, lower resolution).
7. **Never autoplay audio.** The audio context is created only inside `audio.unlock()`, which the
   UI calls from a click or key press.
8. **Visitor media stays local.** Files are read with the File API in the browser. Nothing is
   uploaded, logged or sent to analytics.
9. **Text is text.** Visitor-entered strings are drawn to canvas or set with `textContent`.
   Never `innerHTML` with anything that is not a constant in the source.
10. **Pool and dispose.** Reuse geometries, materials and particles. Use `InstancedMesh` for
    anything repeated. `dispose()` must free GPU resources and remove listeners.
11. **No new dependencies.** `three` and its `examples/jsm` addons are available. Ask the lead
    before adding anything else.
12. **Plain language in the UI.** Legends are short, uppercase and real desk vocabulary. Help text
    says what a control does, not how it is built.

## Frame order

`audio` (analysis) → `react` (writes `ctx.mod`) → `show` (fades state) → `atmos` (writes `ctx.env`)
→ `lighting` → `led` → `stage` (ball, cameras) → `stage.render()` → UI.

## Venue coordinates

Metres, Y up. The stage is at negative Z; the audience looks from positive Z towards it.
All positions come from `src/core/layout.ts` (`ROOM`, `STAGE`, `TRUSS`, `BALL`, `BOOTH`,
`SPEAKERS`, `LED_WALL`, `FOH`, `FIXTURES`). Never hard-code a position that exists there.

- The render module draws the room, stage, truss, booth, speakers, floor and the mirror ball.
- The lighting module draws fixture bodies and beams at `FIXTURES[*].pos`.
- The LED module draws the wall panels.
- The atmosphere module draws particles and publishes `ctx.env.haze` (0..1). Beams get brighter
  and more visible as haze rises; with no haze they are faint.

## Render layers and blending

Beams, reflections, particles and LED glow are additive and must not write depth
(`depthWrite: false`, `blending: THREE.AdditiveBlending`). Opaque venue geometry draws first.
Use `renderOrder` 10 for beams, 20 for particles, 30 for ball reflections.
Tone mapping and output colour space are set once by the render module; other modules leave
renderer settings alone.

## The UI kit

`src/ui/kit.ts` and `kit.css` hold every shared control: `fader`, `encoder`, `slider`, `key`,
`toggle`, `choice`, `select`, `colorPick`, `lcd`, `meter`, `bay`, `well`, `h`. Controls bind to a
store path, handle pointer, wheel and keyboard input, and carry ARIA roles. Build panels from
these; add CSS for layout only. Design tokens are CSS variables on `:root` in `kit.css`
(`--go` live, `--data` readouts, `--fx` atmosphere, `--cue` standby, `--stop` stop).

The approved visual direction is "Front of House": matte charcoal chassis, black recessed wells,
2px corners, silkscreen legends, colour used only as a signal, LEDs lit only when a function is
active. No neon outlines, glass effects, pill buttons or decorative gradients.

## Testing a module on its own

Each module has a harness page: `harness/<module>.html` plus `harness/<module>.ts`. It builds a
minimal context (real `Store`, stub or real neighbours) and mounts just that module. Run
`npx vite --port <port>` and open `/harness/<module>.html`. Type-check with `npx tsc --noEmit`.
