# Pocket Doom

> **Just a hobby project. I'm a regular guy tinkering with AI on my own and making my own things for fun.**

Play Freedoom in a phone or desktop browser. After the first visit the app, engine, and game data are cached for offline play.

## What is included

- Engine: doomgeneric (GPL-2.0), compiled to WebAssembly
- Game data: Freedoom Phase 1 0.13.0 (`freedoom1.wad`, BSD 3-clause)
- Optional local WAD picker. A chosen `.wad` stays in this browser only.

## Run locally

Serve this folder over HTTP, then open the page:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Rebuild the engine after changing `engine/doomgeneric_web.c` or the vendored source:

```sh
source /path/to/emsdk/emsdk_env.sh
sh engine/build.sh
```

## Controls

Touch: left stick moves and strafes, right stick turns, plus Fire, Use, Weapon, Map, and Menu. Menus use the on-screen pad.

Keyboard: WASD or arrows, Ctrl fire, Space use, Shift run, Alt strafe, Tab map, Esc menu, 1-7 weapons.

Gamepad, standard mapping: left stick move/strafe, right stick turn, right trigger fire, A use, X/Y weapon switch, B previous weapon, Start menu, Back/Select map. In menus, d-pad or left stick moves, A selects, B goes back.

## Hosting on a subpath

The page, manifest, and service worker use relative paths, so the same files work at a site root or under a subpath such as `https://bjincy.github.io/pocket-doom/`. Serve the folder so that `index.html` is the directory index. The service worker scope is that folder.

## Offline

The service worker precaches the app, WebAssembly engine, and Freedoom WAD. The status line reads “Ready for offline play” when that cache is in place. Save games are kept in IndexedDB on the device.
