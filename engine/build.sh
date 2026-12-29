#!/bin/sh
# Build doomgeneric to WebAssembly for the browser.
set -eu

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/vendor/doomgeneric/doomgeneric"
OUT="$ROOT/engine"
PLATFORM="$ROOT/engine/doomgeneric_web.c"

if ! command -v emcc >/dev/null 2>&1; then
  echo "emcc not found. Source the Emscripten SDK first." >&2
  exit 1
fi

cd "$SRC"

SRCS="
dummy.c am_map.c doomdef.c doomstat.c dstrings.c d_event.c d_items.c d_iwad.c
d_loop.c d_main.c d_mode.c d_net.c f_finale.c f_wipe.c g_game.c hu_lib.c
hu_stuff.c info.c i_cdmus.c i_endoom.c i_joystick.c i_scale.c i_sound.c
i_system.c i_timer.c memio.c m_argv.c m_bbox.c m_cheat.c m_config.c
m_controls.c m_fixed.c m_menu.c m_misc.c m_random.c p_ceilng.c p_doors.c
p_enemy.c p_floor.c p_inter.c p_lights.c p_map.c p_maputl.c p_mobj.c
p_plats.c p_pspr.c p_saveg.c p_setup.c p_sight.c p_spec.c p_switch.c
p_telept.c p_tick.c p_user.c r_bsp.c r_data.c r_draw.c r_main.c r_plane.c
r_segs.c r_sky.c r_things.c sha1.c sounds.c statdump.c st_lib.c st_stuff.c
s_sound.c tables.c v_video.c wi_stuff.c w_checksum.c w_file.c w_main.c
w_wad.c z_zone.c w_file_stdc.c i_input.c i_video.c doomgeneric.c
"

# shellcheck disable=SC2086
emcc -O2 \
  -DNORMALUNIX -D_DEFAULT_SOURCE -DFEATURE_SOUND \
  -DDOOMGENERIC_RESX=320 -DDOOMGENERIC_RESY=200 \
  -I. -I"$ROOT/engine/shim" \
  $SRCS "$PLATFORM" \
  -o "$OUT/doom.js" \
  -s WASM=1 \
  -s MODULARIZE=1 \
  -s EXPORT_NAME=createDoomModule \
  -s ENVIRONMENT=web \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=67108864 \
  -s STACK_SIZE=1048576 \
  -s FORCE_FILESYSTEM=1 \
  -s EXIT_RUNTIME=0 \
  -s NO_EXIT_RUNTIME=1 \
  -s EXPORTED_FUNCTIONS="['_main','_doomgeneric_Tick','_dg_key','_dg_menu_active','_malloc','_free']" \
  -s EXPORTED_RUNTIME_METHODS="['FS','HEAPU8','ccall','addRunDependency','removeRunDependency']" \
  -lidbfs.js

echo "Built $OUT/doom.js and $OUT/doom.wasm"
ls -l "$OUT/doom.js" "$OUT/doom.wasm"
