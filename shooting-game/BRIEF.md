# Modernized Flash-style Top-Down Zombie Shooter

Reference: the classic New "Boxhead" arena zombie shooter. Build a NEW version that
honors the original and is dramatically better in graphics, code quality, and features.

## Deliverable
A SINGLE self-contained file: `shooting-game/index.html` — all CSS and JS inline,
NO external libraries, NO network requests. Must run by opening the file in a
modern browser (Chrome/Edge/Firefox).

## Core gameplay (top-down arena shooter)
- Player moves with WASD / arrow keys.
- Aim with the mouse; click (hold) to fire toward the cursor.
- Arena is a bounded top-down room with a floor texture, walls, and obstacles.
- Waves of enemies spawn and attack the player. Enemy types: slow tank, standard
  zombie, fast runner, and a tougher boss every N waves.
- Health, ammo, and score. Player dies on health 0 -> game-over screen.

## Weapons & features
- At least 3 weapons: pistol (infinite), shotgun (spread), SMG (fast), and a
  charge/rocket secondary. Weapon pickups appear on the arena.
- Weapon switching (keys 1/2/3 or scroll wheel).
- Ammo pickups and health pickups.
- Score popups, kill counter, wave counter, combo multiplier for quick kills.

## Graphics (modern, better than Flash)
- Canvas2D rendering with a game loop using delta-time (requestAnimationFrame).
- Particle effects: muzzle flash, shell casings, blood/gore, ground decals.
- Screen shake on hit/explosions, hit-flash on enemies.
- Dynamic lighting vignette + flashlight cone in the aiming direction.
- Health/ammo HUD at top, wave banner, menu + pause overlay. Polished dark UI.

## Code quality
- Clean architecture: separate systems (Player, Enemies, Bullets, Particles,
  Pickups, Audio, Spawner, Game state). Use classes/modules, small functions.
- Fixed timestep or delta-normalized movement so it runs the same at any framerate.
- Object pooling for bullets/particles (performance).
- Use requestAnimationFrame; pause on document hidden.

## Audio (procedural, via WebAudio — no external files)
- Shooting, reload, enemy hit, enemy death, pickup, wave start, player hurt,
  and a simple background hum. All synthesized with WebAudio oscillators/noise.

## Extras
- High score persisted to localStorage; show "best" on menu.
- Start menu with title, "Play" button, controls legend.
- Graceful handling of window resize.
