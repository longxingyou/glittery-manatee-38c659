#!/usr/bin/env bash
# 编译 Brogue CE 稳定版为 WebAssembly 独立站。
# 用法：TAG=v1.16 [EMSDK=/path/to/emsdk] [SRC_DIR=/path/to/BrogueCE] [OUT_DIR=...] bash games/scripts/build-brogue.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TAG="${TAG:-${1:-}}"
if [ -z "$TAG" ]; then
  TAG="$(node "$ROOT/games/scripts/release-info.mjs" brogue | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tag))')"
fi

if ! command -v emcc >/dev/null 2>&1; then
  if [ -n "${EMSDK:-}" ] && [ -f "$EMSDK/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$EMSDK/emsdk_env.sh" >/dev/null
  fi
fi
command -v emcc >/dev/null 2>&1 || { echo "emcc not found; install emsdk 3.1.51 and source emsdk_env.sh" >&2; exit 1; }

BUILD_ROOT="$ROOT/games/.build/brogue"
STAGE="$BUILD_ROOT/stage"
OUT_DIR="${OUT_DIR:-$ROOT/games/.build/site/brogue}"
rm -rf "$STAGE"
mkdir -p "$STAGE" "$BUILD_ROOT"

SRC_DIR="${SRC_DIR:-}"
if [ -z "$SRC_DIR" ]; then
  SRC_ROOT="$ROOT/games/.build/src"
  mkdir -p "$SRC_ROOT"
  ARCHIVE="$SRC_ROOT/brogue-$TAG.tar.gz"
  if [ ! -f "$ARCHIVE" ]; then
    curl -fL --retry 3 -o "$ARCHIVE" "https://github.com/BrogueCE/BrogueCE/archive/refs/tags/$TAG.tar.gz"
  fi
  SRC_DIR="$SRC_ROOT/brogue-$TAG"
  if [ ! -d "$SRC_DIR" ]; then
    mkdir -p "$SRC_DIR"
    tar -xzf "$ARCHIVE" --strip-components=1 -C "$SRC_DIR"
  fi
fi

node "$ROOT/games/scripts/release-info.mjs" brogue "$TAG" > "$STAGE/meta.json"

cd "$SRC_DIR"
# 浏览器版由宿主页统一接管全屏：Emscripten 下 SDL_GetCurrentDisplayMode 可能返回 0 尺寸，
# 导致 Brogue 在启动时误触发 SDL_WINDOW_FULLSCREEN_DESKTOP，把整个 canvas 送进浏览器全屏并盖住宿主 UI。
python3 - <<'PY'
from pathlib import Path
p = Path('src/platform/tiles.c')
s = p.read_text()
if 'SG_WEB_NO_SDL_FULLSCREEN' not in s:
    old = "    // go to fullscreen mode if the window is as big as the screen\n    if (width >= mode.w && height >= mode.h) fullScreen = true;"
    new = (
        "    // SG_WEB_NO_SDL_FULLSCREEN: the host page owns fullscreen; Emscripten display mode can report zero\n"
        "#ifdef __EMSCRIPTEN__\n"
        "    fullScreen = false;\n"
        "#else\n"
        "    if (width >= mode.w && height >= mode.h) fullScreen = true;\n"
        "#endif"
    )
    assert old in s, 'Brogue tiles.c fullscreen pattern changed in this release'
    s = s.replace(old, new, 1)
    old2 = (
        "    if (fullScreen) {\n"
        "        if (!(SDL_GetWindowFlags(Win) & SDL_WINDOW_FULLSCREEN_DESKTOP)) {\n"
        "            // switch to fullscreen mode\n"
        "            if (SDL_SetWindowFullscreen(Win, SDL_WINDOW_FULLSCREEN_DESKTOP) < 0) sdlfatal(__FILE__, __LINE__);\n"
        "        }\n"
        "    } else {\n"
    )
    new2 = (
        "#ifndef __EMSCRIPTEN__\n"
        "    if (fullScreen) {\n"
        "        if (!(SDL_GetWindowFlags(Win) & SDL_WINDOW_FULLSCREEN_DESKTOP)) {\n"
        "            // switch to fullscreen mode\n"
        "            if (SDL_SetWindowFullscreen(Win, SDL_WINDOW_FULLSCREEN_DESKTOP) < 0) sdlfatal(__FILE__, __LINE__);\n"
        "        }\n"
        "    } else\n"
        "#endif\n"
        "    {\n"
    )
    assert old2 in s, 'Brogue tiles.c fullscreen block changed in this release'
    s = s.replace(old2, new2, 1)
    p.write_text(s)
    print('Patched Brogue web fullscreen handling')
PY

emcc -O2 -Isrc/brogue -Isrc/platform -Isrc/variants -std=c99 \
  -DBROGUE_SDL -DDATADIR=. -DBROGUE_EXTRA_VERSION='""' \
  src/brogue/*.c src/variants/*.c \
  src/platform/main.c src/platform/platformdependent.c src/platform/null-platform.c \
  src/platform/sdl2-platform.c src/platform/tiles.c external/cJSON/cJSON.c \
  -sUSE_SDL=2 -sUSE_SDL_IMAGE=2 -sSDL2_IMAGE_FORMATS='["png"]' \
  -sASYNCIFY -sASYNCIFY_STACK_SIZE=262144 -sSTACK_SIZE=2097152 \
  -sALLOW_MEMORY_GROWTH=1 -sFORCE_FILESYSTEM=1 -sEXIT_RUNTIME=0 -sENVIRONMENT=web \
  -sEXPORTED_RUNTIME_METHODS='["FS","IDBFS"]' -lidbfs.js \
  --preload-file bin/assets@/assets --preload-file bin/keymap.txt@/keymap.txt \
  -o "$STAGE/brogue.js"

cp LICENSE.txt "$STAGE/LICENSE.txt"
if [ -f bin/assets/LICENSE.txt ]; then cp bin/assets/LICENSE.txt "$STAGE/TILES-LICENSE.txt"; fi

cat > "$STAGE/files.json" <<'JSON'
{
  "files": [
    { "name": "brogue.js", "role": "entry" },
    { "name": "brogue.wasm", "role": "wasm" },
    { "name": "brogue.data", "role": "data" }
  ],
  "licenses": [
    { "name": "LICENSE.txt", "label": "Brogue CE source license (AGPL-3.0-or-later)", "path": "LICENSE.txt" },
    { "name": "TILES-LICENSE.txt", "label": "Brogue tiles license", "path": "TILES-LICENSE.txt" }
  ]
}
JSON

node "$ROOT/games/scripts/package.mjs" --game brogue --stage "$STAGE" --out "$OUT_DIR"
