# Harbor City Demo

An original open-world crime sandbox for the browser: a third-person city you
can walk around, cars you can steal, traffic and pedestrians, two guns, a
five-star wanted level with police pursuit, and one timed delivery mission.

Everything on screen is generated in code — no downloaded art, audio, maps or
fonts — so there is nothing to license and the whole game is one ~750 kB
file (about 199 kB gzipped, well under the 20 MB budget).

![On foot](docs/img/onfoot.png)

## Tech choices

| Area | Choice |
| --- | --- |
| Rendering | Three.js 0.188 (WebGL2) |
| Language | Plain JavaScript ES modules |
| Dev / build | Vite 8 |
| Physics | cannon-es 0.20 — cars are `RaycastVehicle`s |
| Audio | WebAudio, synthesised only (oscillators + filtered noise) |
| Tests | Node unit checks + Playwright-driven headless Chromium |

## How to run

```bash
npm install
npm run build      # produces dist/index.html — one self-contained file
npm run dev        # dev server, open the printed URL
npm run preview    # serve dist/ on http://127.0.0.1:4173
npm run test:unit  # city generation and math checks (no browser)
npm test           # build + headless smoke test
npm run shots      # regenerate docs/img/*.png
```

There are three ways to play:

| What you open | Works? |
| --- | --- |
| `dist/index.html` (after `npm run build`), double-clicked | Yes. The build is one self-contained file with the script inlined, so it runs from `file://` |
| `http://127.0.0.1:4173/` after `npm run preview` | Yes |
| The `npm run dev` URL | Yes, with hot reload |

The repository's top-level `index.html` is the Vite source entry, not the
game file. Opened from disk it cannot load its module script (browsers block
module scripts on `file://`) and now says so on screen after four seconds
instead of hanging on "Building Harbor City…".

If the page says WebGL could not be created, the browser has hardware
acceleration switched off; turn it on or try another browser.

## Controls

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Move / drive (arrow keys also work) |
| Mouse | Look around — click the view to capture the mouse |
| `Shift` | Sprint |
| `Space` | Jump on foot, handbrake in a car |
| `F` | Enter / leave a car |
| `1` / `2` | Pistol / SMG |
| Right mouse | Aim (tightens the spread, shows the crosshair) |
| Left mouse | Fire |
| `R` | Reload |
| `H` | Horn |
| `L` | Headlights |
| `M` | Start the package job (inside the yellow depot marker) |
| `F3` | FPS counter |
| `Esc` / `P` | Pause, settings, controls help |

The title screen and the pause menu both have a quality selector
(low / medium / high) and a mute toggle.

## What is in the demo

1. **World** — an 8×8 block city generated from a seed (shown in the pause
   menu), with roads on a grid, pavements, 241 buildings with a procedural
   window shader that lights up at night, a harbor edge with one bridge to a
   docks island, street lamps, fog, a sky gradient with stars, and a
   six-minute day/night cycle.
2. **Player on foot** — third-person orbit camera, walking, sprinting,
   jumping, collision with buildings, trees, lamp posts and cars. The
   character is boxes and a sphere with swinging limbs.
3. **Cars** — sedan, sports, van and taxi (plus a police cruiser). Raycast
   suspension, speed-sensitive steering, handbrake, headlights and brake
   lights, a real spotlight when you drive with the lights on, body damage
   that darkens and sags the bodywork, smoke then fire as health drops, and
   an explosion when it reaches zero.
4. **Traffic and pedestrians** — AI cars follow the right-hand lane of the
   road graph, stop at red lights and keep a gap; pedestrians walk the
   pavements and flee from gunfire or fast cars. Counts are capped per
   quality level.
5. **Combat** — pistol and SMG, hitscan with spread, magazine and reserve
   ammo, reload, muzzle flash, sparks, blood, and a ragdoll (a physics body
   carrying the character mesh) on death.
6. **Wanted level** — 0 to 5 stars, raised by shooting, hitting or killing
   pedestrians, killing officers, ramming police cars, stealing an occupied
   car and destroying vehicles. Police cars chase and ram, officers get out
   and shoot, three stars and above add roadblocks. Stay out of sight for 20
   seconds and the stars drop. Death shows "Wasted" and respawns you at the
   hospital for 10% of your cash.
7. **Mission** — "Pick up the package": start at the depot marker, drive to
   the pickup, deliver to the drop-off within 150 seconds while the police
   are already looking for you. Pays $1,200 and shows "Mission passed".
8. **HUD** — rotating minimap with roads, player arrow, mission marker and
   police dots, health and armour bars, money, stars, weapon and ammo,
   speedometer with a damage bar, and a one-line objective.
9. **Menus** — title screen, pause, controls overlay, quality, mute.

## Screenshots

| On foot | Driving at night |
| --- | --- |
| ![On foot](docs/img/onfoot.png) | ![Night](docs/img/night.png) |

| Police chase, 3 stars | Minimap |
| --- | --- |
| ![Chase](docs/img/chase.png) | ![Minimap](docs/img/minimap.png) |

All four are 1280×720 and were captured from the headless run of
`npm run shots`.

## Architecture

```
src/
  config.js            every tunable number: speeds, counts, damage, quality
  main.js              Game object: owns the systems, wires the events
  core/                loop (fixed 60 Hz), input, camera, physics, math, assets
  world/               city.js (pure data + road graph), render.js, signals.js
  entities/            player.js, car.js, humanoid.js
  systems/             traffic, pedestrians, weapons, wanted, police, mission,
                       audio, effects, hud
  ui/                  menu.js
test/
  unit.mjs             19 checks on city generation, routing and math
  smoke.mjs            22 headless browser checks, including one that plays
                       dist/index.html from file://
  shots.mjs            the four screenshot scenarios
```

Physics and game logic run on a fixed 60 Hz step, separate from rendering,
and stop completely while paused. `src/world/city.js` has no Three.js or DOM
dependency, so the unit tests generate the city under Node.

## RaycastVehicle and the ground

The first vehicle probe used an infinite `CANNON.Plane` as the ground. With
that plane the chassis settled with about 0.09 rad of pitch, only the rear
wheels ever reported contact, the engine barely moved the car and steering
did nothing. The same car on a large static `CANNON.Box` slab rests level
with all four wheels in contact, accelerates forward and steers. The game
therefore uses one box slab with its top face at `y = 0`, and the working
convention is: forward `-z`, up `+y`, right `+x`, wheels 0/1 front, positive
engine force on wheels 2/3 drives forward, positive steering turns left.

## What is real vs simplified

| Real | Simplified |
| --- | --- |
| Raycast-vehicle suspension, tyre friction and sliding | One collision box per car; no separate panels |
| Road graph with Dijkstra routing; lane-accurate AI traffic | AI steers by pure pursuit, no path planning around jams |
| Traffic signals with green / all-red phases | Signals only exist on the 8×8 grid, not on the island |
| Hitscan ballistics with spread and range limits | No bullet penetration, no tracers, no headshots |
| Ragdoll bodies with real collisions | One box per ragdoll, limb motion is cosmetic |
| Deterministic city from a seed | One city layout; the seed only changes this layout |
| Synthesised engine, siren, gun, horn, skid, explosion | No music, no ambience, no radio |
| Police that ram, shoot, deploy and set up roadblocks | Officers are kinematic, not physics bodies |

## Known limitations

- Drive-by shooting from a car is not implemented; the weapon is holstered
  while driving.
- Body damage darkens, sags and shrinks the bodywork; it does not deform
  individual panels.
- A car that leaves the map (there is no way to drive into the water because
  of the seawalls) or falls out of the world is destroyed.
- No gamepad support.
- The bridge deck is a flat slab: the harbor is at road level, not below it.
- Headlights light the road only for the car the player is driving; other
  cars' lights are emissive only.

## What I did not verify

- Audio was never heard: the headless browser runs with `--mute-audio`, and
  the checks only confirm that no errors are thrown. Every sound is
  synthesised, so it needs a listen.
- No human playtest with a real mouse and keyboard. All input was driven by
  synthetic key and mouse events in headless Chromium, which cannot exercise
  pointer lock, mouse-look feel or the camera.
- Frame rate on real hardware. Software WebGL in the headless run managed
  10–16 FPS at 1280×720, which says nothing about a real GPU; the 60 FPS
  target is unmeasured.
- Only Chromium was tested. Firefox and Safari are untried.
- The screenshots were written and their file sizes and page errors were
  checked, but nobody has reviewed them by eye in this environment.

## Next steps

Interiors, story cutscenes, multiplayer, the in-game phone, vehicle
customisation and saving are deliberately out of scope for this demo.
