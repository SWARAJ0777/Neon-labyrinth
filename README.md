# NEON LABYRINTH

A complete, playable maze-escape adventure for the browser. Every maze is generated
on the fly with a seeded recursive-backtracker, guaranteed to be solvable, and
populated with keys, coins, vault doors, spike traps, patrol drones, laser gates,
collapsing floor and hunter drones. Built with vanilla HTML5, CSS3, ES modules and
Canvas — no frameworks, no build step, no mock gameplay.

```
npm install      # only needed for the browser QA suite (Playwright)
npm start        # http://localhost:8080
```

Open the printed URL, hit **Play**, and escape twelve escalating sectors across
four difficulties. Progress, stars, best scores, achievements and settings persist
in `localStorage`.

---

## Features

### Maze & levels
- **Procedural mazes** — odd-sized grids carved by an iterative recursive
  backtracker from a seeded `mulberry32` RNG. Every floor cell is reachable, the
  exit is the farthest cell from the start (BFS), and keys/coins/power-ups are
  validated to sit on reachable floor.
- **Braided loops** — later sectors add extra passages so corridors are not a
  single perfect tree; every braided level guarantees at least one loop.
- **12 campaign sectors** growing from 11×11 to 25×25, with more keys, traps,
  sentinels, laser gates, collapsing plates and hunters as you climb.
- **Daily challenge** — a 21×21 maze sealed to the calendar day, identical on every
  replay (seed `daily:YYYY-MM-DD`, Normal rules) with its own history and streak.
- **Shareable seed links** — a result screen link (`#nl2=…`) rebuilds the exact
  maze for a friend as an unranked run, so shared seeds never touch campaign
  bests, unlocks, ghosts or the cosmetics wallet.
- **Level select** with per-difficulty unlocks and replayable clears.

### Rules & mechanics
- **Exit stays sealed until every key is collected.** Keys are permanent passes and
  are never consumed. Vault doors sit in dead ends and open for anyone carrying a
  key; the coins behind them count toward the sector total.
- **Timed spike plates** cycle safe → warning → active, with a visible countdown
  ring. Contact costs a heart, time and score, then grants brief invulnerability.
- **Sentinel drones** patrol BFS routes between rooms. They can be outrun, cut
  behind, or revealed early with trap detection.
- **Laser gates** charge through an amber warning before firing across a corridor
  for a fraction of a second. Crossing an active beam costs a heart, time and score.
- **Collapsing floor** plates fall away shortly after you step off and rebuild a few
  seconds later. Standing still is safe; the route closes behind you.
- **Hunter drones** wake after a five-second grace period, then path toward you
  with a short think delay. Catching one resets it to its spawn and costs a heart.
- **Flow chain** — pickups, vaults and power-ups collected within 3.1 s of each other
  build a combo up to 10×. Every pickup after the first gains up to +90 % points,
  and every fifth link pays a milestone bonus.
- **Close calls** — skim past an active trap, laser, sentinel or hunter without
  taking the hit for bonus flow score (2.2 s cooldown).
- **Ghost replay** — your fastest clear of each sector is stored as a compact
  `[time, x, y]` path. Daily runs race the stored daily ghost automatically; the
  completion screen offers **Race Ghost** to rematch a campaign ghost on its seed.
- **Four power-ups**, no duration stacking (re-collecting refreshes to the cap):
  - `Shield` — blocks trap damage for 12 s.
  - `Extra Time` — adds time up to a 30 s cap above the sector limit.
  - `Speed Boost` — ~1.7× movement speed for 8 s.
  - `Trap Detection` — reveals hazard timing and patrol routes for 12 s.
- **Hearts / mistakes** — hazards drain hearts; losing the last heart ends the run.
- **Hints** — limited per difficulty, draws the shortest safe route for a few
  seconds (E / HUD button on touch).
- **Timer** — countdown with low/critical warnings, trap time penalties and timeout
  game over.

### Progression & scoring
- Score from coins, keys, power-ups and vaults, plus end-of-run bonuses for
  remaining time, flawless clears, objectives, stars, combo peaks, a no-backtrack
  route and beating a ghost, scaled per difficulty.
- **1–3 stars**: clear = 1★; ≥25 % time left = +1★; ≥75 % coins and ≤2 hits = +1★.
- **Per-level objectives** (`collect every coin`, `take no trap damage`,
  `finish with 30 % time left`, `collect every power-up`) award a bonus and are
  shown in the HUD.
- **Credits** are earned on every ranked clear (score, coins, stars and ghost wins)
  and spent in the cosmetics shop on four board themes and four movement trails.
- **14 achievements** including Flow State (8× chain), Ghost Rider, Hazard Dancer
  (12 close calls), Triple Signal (three daily clears in a row) and System Stylist.
- **Save schema v1** — settings, per-difficulty unlock/completion/stars/best
  scores, aggregate stats, achievements, daily history, fastest ghosts, wallet and
  owned cosmetics, with defensive validation against corrupt or older payloads.
- **Result cards** — export a 1080×1080 PNG summary, copy the seed link, or race
  the stored ghost directly from the completion screen.

### Presentation & accessibility
- Dark neon HUD, animated canvas board, particle bursts, floating score popups,
  star reveal and modal transitions.
- **Responsive layout** from 1440 px desktop down to small phones, with a touch
  D-pad plus swipe gestures on the board.
- **Gamepad support** — D-pad or left stick to move, Start to pause, Y for a hint
  and Back to mute. Toggle it in Settings.
- **Colorblind hazard mode** swaps red/green danger colours for amber/blue and adds
  extra hazard patterns.
- **Reduced motion** setting (and `prefers-reduced-motion`) trims animation and
  particles; optional motion trail with theme-matched cosmetics.
- Keyboard-navigable menus and dialogs, visible focus rings, ARIA labels and live
  region announcements for toasts/results.
- **Synthesized audio only** (Web Audio API): ambient music loop and SFX are
  generated at runtime and start only after a user gesture. Music/SFX toggles,
  master and music volume, and `M` to mute.

---

## Controls

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| Move | Arrow keys / `WASD` | D-pad or swipe on the board | D-pad / left stick |
| Pause / resume | `P` or `Esc` | Pause button | Start |
| Hint | `H` | Hint button | Y |
| Mute audio | `M` | — | Back |
| Menus | `Tab` / `Shift+Tab`, `Enter`, `Space`, `Esc` | Tap | — |

Movement is grid-based with smooth interpolation. Holding a direction keeps
walking while the corridor is clear; walls block instantly and never let the
player clip through corners.

---

## Difficulty

| | Easy | Normal | Hard | Expert |
| --- | --- | --- | --- | --- |
| Time scale | 1.30× | 1.00× | 0.90× | 0.78× |
| Trap count | 0.55× | 1.00× | 1.35× | 1.75× |
| Laser count | 0.50× | 1.00× | 1.30× | 1.65× |
| Collapse count | 0.60× | 1.00× | 1.30× | 1.60× |
| Sentinels | −1 | ±0 | +1 | +2 |
| Hunters | −1 | ±0 | ±0 | +1 |
| Hearts | 4 | 3 | 2 | 1 |
| Hints | 3 | 2 | 1 | 1 |
| Score scale | 0.85× | 1.00× | 1.30× | 1.60× |
| Trap time penalty | 4 s | 5 s | 5 s | 6 s |

Each difficulty tracks its own unlocks, completions, stars and best scores.

---

## Project structure

```
maze-escape-adventure/
├── index.html                 # App shell: screens, modals, HUD, icon sprite
├── server.mjs                 # Zero-dependency static server (PORT env, port fallback)
├── package.json               # start / dev / test / test:browser scripts
├── src/
│   ├── css/
│   │   ├── base.css           # Tokens, layout, buttons, modals, accessibility
│   │   ├── menu.css           # Menu, level select, achievements, daily card
│   │   └── game.css           # HUD, canvas shell, touch controls, pause/results
│   └── js/
│       ├── main.js            # Bootstrap: save → audio → input → game → UI, debug hook
│       ├── config.js          # Difficulties, power-ups, achievements, objectives, tuning
│       ├── core/
│       │   ├── utils.js       # clamp, lerp, easing, DOM + formatting helpers
│       │   ├── rng.js         # mulberry32, hashing, seed helpers
│       │   ├── storage.js     # Schema v1 defaults, validation, SaveManager
│       │   ├── engine.js      # requestAnimationFrame GameLoop with clamped dt
│       │   ├── audio.js       # Web Audio synthesis (music + SFX), unlock/mute/volumes
│       │   └── input.js       # Keyboard, touch and gamepad direction stack + swipe parsing
│       ├── maze/
│       │   └── generator.js   # Carving, braiding, BFS, population, hazards, validation
│       ├── game/
│       │   ├── levels.js      # 12 campaign sectors + daily spec builder
│       │   ├── player.js      # GridMover: interpolation, collision intent, arrival events
│       │   ├── renderer.js    # Canvas renderer: static board + themes, hazards, ghost, HUD fx
│       │   ├── scoring.js     # Stars, objective checks, combo multiplier, score breakdown
│       │   ├── ghost.js       # Ghost path recording, compression, sampling and validation
│       │   ├── share.js       # Seed-link encode/decode + 1080px result-card PNG export
│       │   ├── progress.js    # Unlocks, records, totals, achievements, ghosts, daily helpers
│       │   └── game.js        # Run state, timer, movement, hazards, combo, ghost, results
│       └── ui/
│           └── ui.js          # Screens, modals, HUD binding, shop, results and share flow
└── tests/
    ├── maze.test.mjs          # Generation, solvability, braiding, BFS, population, traps
    ├── player.test.mjs        # Interpolation, large dt, snap/cancel, duration clamp
    ├── scoring.test.mjs       # Stars, objectives, score breakdown, formatting
    ├── progress.test.mjs      # Unlocks, records, difficulties, totals, daily, achievements, save
    ├── features.test.mjs      # Ghost, combo, hazards, seed links, sanitisation
    └── browser-smoke.mjs      # Playwright end-to-end QA (desktop + mobile)
```

### How a run flows

1. `buildLevelSpec()` merges the sector definition with difficulty tuning and a seed.
2. `generateWorld()` carves the maze, places start/exit/keys/coins/power-ups/vaults,
   spikes, sentinels, laser gates, collapsing plates and hunters, then runs
   `validateWorld()` (connectivity, counts, paths).
3. `Game` starts the countdown, owns the player, effects, combo chain, hazards,
   ghost playback and scoring.
4. `Renderer` draws a cached static board plus themed per-frame entities/particles.
5. On escape or failure, `progress.js` awards stars/score/credits, updates unlocks,
   achievements, fastest ghosts and daily history, then the UI presents results,
   seed links, result cards and next steps.

---

## Testing

```bash
npm test           # 33 unit/integration tests (Node's built-in runner)
npm run test:browser   # 67 Playwright checks in real Chromium (desktop + iPhone)
```

The browser suite boots its own server, then verifies:

- menu → help/settings/daily/achievements/shop/level-select navigation
- settings toggles apply and survive a reload
- audio unlocks after a gesture
- keyboard movement, wall collision, key pickup and sealed-exit behaviour
- hint charges reveal a route and are consumed
- pause freezes and resume restores the countdown
- completion modal, star award, credits, seed line, ghost recording and next-sector unlock
- race-ghost replay of the stored fastest path with the combo/ghost HUD
- cosmetics shop rendering, purchase deduction and trail equip
- seed-link encode, same-tab hash load, exact shared-maze rebuild and unranked handling
- timeout game-over copy and return to menu
- daily challenge date tagging and byte-identical maze replay
- localStorage persistence of scores, unlocks, achievements, wallet and cosmetics
- reset-progress confirmation wiping unlocks, records and achievements
- mobile touch D-pad, swipe movement, pause and layout bounds (no horizontal overflow)
- zero console/page errors on desktop and mobile

Screenshots are regenerated in `tests/screenshots/` on every browser run.

---

## Run & build

There is **no build step** — the browser loads ES modules directly.

```bash
npm start                 # serves on 8080 (or the next free port)
PORT=3000 npm start       # choose a base port (PowerShell: $env:PORT=3000; npm start)
```

Any static file server works as long as it serves `.js` as JavaScript and keeps
`index.html` at the root. Opening `index.html` via `file://` will not work because
ES modules require HTTP.

`npm run test:browser` requires the Playwright Chromium download:

```bash
npx playwright install chromium
```

---

## Limitations & notes

- No server-side leaderboards; all records are local to the browser profile.
- Shared seed links open **unranked** runs by design: they never overwrite campaign
  bests, unlocks, achievements, ghosts or credits. The daily mode remains ranked.
- The daily challenge is seeded by calendar date, so changing the system clock
  changes the puzzle.
- Audio is fully synthesized (no asset files). Some browsers require a first click
  or keypress before sound starts — by design.
- The game targets evergreen Chromium, Firefox and Safari (iOS 15+). The renderer
  uses its own `roundRect` helper, so no recent-engine-only canvas API is required.
- Headless/software-rendered browsers can drop below 60 fps; the simulation
  clamps frame deltas so the timer stays close to real time, but a heavily
  throttled tab may pause rendering.
- Saves are keyed as `neon-labyrinth.save.v1`; clearing site data resets progress.
  The Settings dialog also offers **Reset all progress**.
