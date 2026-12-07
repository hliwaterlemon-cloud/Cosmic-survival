# COSMIC FRONTIER — a 3D multiplayer space survival sandbox

A browser-based cosmic MMO sandbox in the spirit of EVE Online and Galactic
Frontier: fly, fight, mine, trade, survive, warp between star systems. Authoritative
Node WebSocket server with JSON persistence; three.js client with a volumetric
nebula, real-time hull reflections, dense asteroid fields, and planets with
atmospheric scattering.

## Features

- **Online multiplayer** — authoritative Node server, WebSocket, real players share one galaxy
- **50+ procedurally generated star systems** connected by a warp network
- **Four life-support resources** (oxygen, fuel, hull, reactor heat) that drain and must be managed
- **Mining + trading** — eight ore types, a dynamic market that moves with supply/demand
- **Ship combat** — plasma lasers, homing missiles, shields, 6DOF flight with afterburner
- **Ship upgrades** — hull, cargo, scanner, warp coil, weapon tiers, three ship chassis
- **Persistence** — every player's ship, cargo, credits and discovered systems saved to disk

### Graphics (built to melt a 5090)

- **Raymarched volumetric nebula** with god-rays from the local star
- **Screen-space reflections + per-system cubemap** so chromed hulls mirror the nebula
- **Thousands of instanced asteroids** with per-rock physics, rotation, and cascaded shadows
- **Atmospheric scattering on planets** (Rayleigh + Mie), cloud layer, surface detail from orbit
- **HDR pipeline**, ACES tonemap, bloom, SMAA, star streaks, warp tunnel effect

## Run it

Requires Node 20+.

```bash
cd server
npm install
npm start
```

Then open http://localhost:8080 in a modern browser (Chrome/Edge/Firefox).
Share the URL with friends on your LAN, or tunnel it with ngrok / cloudflared
for internet multiplayer.

## Controls

| Key           | Action                                 |
|---------------|----------------------------------------|
| `W / S`       | Throttle up / down                     |
| `X`           | Cut throttle to zero                   |
| `A / D`       | Yaw left / right                       |
| `Q / E`       | Roll left / right                      |
| Mouse         | Pitch & yaw (click once to capture)    |
| Mouse wheel   | Throttle                               |
| `Shift`       | Afterburner                            |
| `Space`       | Fire primary (plasma lasers)           |
| `F`           | Fire secondary (missile — needs lock)  |
| `R`           | Mining laser (when near an asteroid)   |
| `T`           | Target nearest hostile                 |
| `M`           | Galaxy map                             |
| `B`           | Station market (when docked)           |
| `J`           | Warp jump (needs target system)        |
| `Enter`       | Chat                                   |
| `Esc`         | Close any window                       |
| `1-5`         | Graphics preset (potato → godlike)     |
| `L`           | Land on a planet / board ship and launch |
| `Z`           | Toggle flight assist                   |
| `Shift+Y`     | Invert yaw                             |
| `Shift+P`     | Invert pitch                           |

### On foot (planetary surface)

| Key           | Action                                 |
|---------------|----------------------------------------|
| `W A S D`     | Walk                                   |
| Mouse         | Look                                   |
| `Shift`       | Sprint                                 |
| `Space`       | Jump                                   |
| `E`           | Harvest a mineral deposit              |
| `L`           | Board your ship and launch (stand near it) |

## Finding your way around

Everything worth flying to is marked on screen with its distance:

| Marker | Meaning |
|--------|---------|
| green `◉` | planet you can land on |
| grey `○` | gas giant — no solid surface |
| blue `▣` | station — dock here to trade, refuel and warp |
| gold `◆` | asteroid belt — mine here |
| red `✦` | another pilot |

Markers for things behind you or off the edge of the screen pin to the screen
border with a short label and distance, so you can always tell which way to
turn. The strip along the bottom is a heading compass.

The prompt above the compass always tells you what you can do right now and
what is stopping you — how far you are from a planet's surface, what speed you
need to be under to dock, which key to press.

## Planetary landing

Fly toward a green `◉` marker, get within ~900 m of the surface and slow to
under 60 m/s — the prompt turns into `[L] LAND`. Press `L` to set down.

On the surface you can walk, sprint and jump across procedurally generated
terrain that matches the biome you saw from orbit. Gravity scales with the
planet's radius, so small worlds are floaty and large ones heavy. Roughly 90
mineral deposits are scattered across each world; walk up to one and press `E`
to harvest it straight into your cargo hold, then sell it at any station.

**Oxygen drains much faster outside the ship** — about 1.6× on a world with an
atmosphere and 3.2× on an airless one. Watch the bar. Running out starts eating
your hull. Your ship projects a blue beacon visible from anywhere on the map;
walk back to it and press `L` to launch.

Gas giants have no solid surface and cannot be landed on.

The surface is shared: other pilots who land on the same planet appear and
move around in real time.

### A note on the terrain

Heights come from `shared/terrain.js`, which both the client (mesh generation
and walking collision) and the server (movement validation) import. There is
deliberately only one copy of the maths — an earlier version of this project
generated asteroid fields separately on each side, they drifted apart, and
players got yanked backwards through rocks the server didn't know existed.
Terrain is far less forgiving of that, so if you change the noise, both sides
change together by construction.

### Flight model

**Flight assist is on by default** (`Z` toggles it). With it on, your momentum
steers toward wherever the nose is pointing, so the ship flies where you aim
it — the arcade feel most space shooters use.

Turn it off for Newtonian flight: thrust changes velocity, but nothing else
does, so you keep drifting along your old heading after a turn. Useful for
strafing a target while facing it; disorienting if you aren't expecting it.

Yaw and pitch can each be inverted independently (`Shift+Y`, `Shift+P`) and
your choice is saved in the browser.

## Graphics presets

The default is **ULTRA**. Press `5` for **GODLIKE** to enable 16-sample
volumetric raymarching, 4096² cascaded shadows, SSR at full resolution, and
2x supersampled bloom. A 5090 will be busy; your laptop will not.

Press `1` for potato mode (no volumetrics, no shadows, no SSR) if you need to
test on weaker hardware.

## Project layout

```
cosmic-survival/
├── server/
│   ├── index.js            # HTTP + WebSocket entry
│   ├── world.js            # Galaxy + system simulation
│   ├── players.js          # Player session state
│   ├── combat.js           # Damage, projectiles
│   ├── economy.js          # Market prices
│   ├── persistence.js      # JSON save/load
│   └── package.json
├── shared/
│   └── constants.js        # Shared config between client & server
├── client/
│   ├── public/
│   │   └── index.html      # Entry HTML + importmap
│   └── src/
│       ├── main.js         # Boot
│       ├── render/         # Renderer, nebula, planets, asteroids, reflections
│       ├── game/           # Ship, combat, mining, warp, survival
│       ├── ui/             # HUD, map, market, chat
│       └── net/            # WebSocket client
└── saves/                  # Created at runtime
```

## Design notes

The server owns the truth. Clients predict movement locally for smoothness, but
the server resolves hits, resource drain, trades, and state transitions. Only
things that need to be shared cross the wire (positions at 20 Hz, events on
change). Everything else (nebula rendering, asteroid instancing, atmospheric
scattering) is client-side eye candy.

Credits start at 500. Starter ship is the **Hummingbird** — fragile, fast,
tiny cargo bay. Grind to an **Orca** (hauler) or **Dragon** (combat frigate).
