#!/usr/bin/env bash
# 编译 Cataclysm: Dark Days Ahead 上游稳定版为 WebAssembly 独立站。
# 用法：TAG=0.I-1 [EMSDK=/path/to/emsdk] [SRC_DIR=/path/to/Cataclysm-DDA] [OUT_DIR=...] [JOBS=3] [CDDA_LANGS="zh_CN ru"] bash games/scripts/build-cdda.sh
# 说明：CDDA_LANGS 控制额外打包的社区翻译（默认简体中文 + 俄语，需要 msgfmt/gettext）；
# 设为空字符串可跳过（例如只需要英文时）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TAG="${TAG:-${1:-}}"
if [ -z "$TAG" ]; then
  TAG="$(node "$ROOT/games/scripts/release-info.mjs" cdda | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tag))')"
fi

if ! command -v emcc >/dev/null 2>&1; then
  if [ -n "${EMSDK:-}" ] && [ -f "$EMSDK/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$EMSDK/emsdk_env.sh" >/dev/null
  fi
fi
command -v emcc >/dev/null 2>&1 || { echo "emcc not found; install emsdk 3.1.51 and source emsdk_env.sh" >&2; exit 1; }

EMSCRIPTEN_ROOT="$(dirname "$(command -v emcc)")"
FILE_PACKAGER="$EMSCRIPTEN_ROOT/tools/file_packager"
[ -x "$FILE_PACKAGER" ] || { echo "file_packager not found at $FILE_PACKAGER" >&2; exit 1; }

BUILD_ROOT="$ROOT/games/.build/cdda"
STAGE="$BUILD_ROOT/stage"
OUT_DIR="${OUT_DIR:-$ROOT/games/.build/site/cdda}"
rm -rf "$STAGE"
mkdir -p "$STAGE" "$BUILD_ROOT"

SRC_DIR="${SRC_DIR:-}"
if [ -z "$SRC_DIR" ]; then
  SRC_ROOT="$ROOT/games/.build/src"
  mkdir -p "$SRC_ROOT"
  ARCHIVE="$SRC_ROOT/cdda-$TAG.tar.gz"
  if [ ! -f "$ARCHIVE" ]; then
    curl -fL --retry 3 -o "$ARCHIVE" "https://github.com/CleverRaven/Cataclysm-DDA/archive/refs/tags/$TAG.tar.gz"
  fi
  SRC_DIR="$SRC_ROOT/cdda-$TAG"
  if [ ! -d "$SRC_DIR" ]; then
    mkdir -p "$SRC_DIR"
    tar -xzf "$ARCHIVE" --strip-components=1 -C "$SRC_DIR"
  fi
fi

node "$ROOT/games/scripts/release-info.mjs" cdda "$TAG" > "$STAGE/meta.json"

cd "$SRC_DIR"
# Web 兼容补丁：新建存档文件的长度为 0 时，Emscripten MEMFS 的 contents 为 null，
# mmap() 会抛出 TypeError 让游戏直接黑屏；像桌面版一样跳过 0 长度映射即可。
python3 - src/mmap_file.cpp <<'PY'
import sys
path = sys.argv[1]
with open(path, encoding='utf-8') as fh:
    src = fh.read()
if 'SG_SKIP_ZERO_MMAP' not in src:
    old = """        size_t file_size = buf.st_size;

        void *map_base = mmap("""
    new = """        size_t file_size = buf.st_size;
        // SG_SKIP_ZERO_MMAP: empty files have no contents in Emscripten MEMFS.
        if( file_size == 0 ) {
            return false;
        }

        void *map_base = mmap("""
    if old not in src:
        raise SystemExit('mmap_file.cpp patch target not found')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(src.replace(old, new, 1))
    print('Patched src/mmap_file.cpp for zero-length mmap')
PY
# Web 兼容补丁：Emscripten MEMFS 上的预加载文件不支持 mmap()，而语言包 .mo 通过
# TranslationDocument::mmap_file::map_file() 读取；映射失败时回退为整文件读入内存，
# 否则中文/俄语 .mo 会报 "unable to read the file" 并退回英文界面。
python3 - src/mmap_file.cpp <<'PY'
import sys
path = sys.argv[1]
with open(path, encoding='utf-8') as fh:
    src = fh.read()
if 'SG_EMMAP_FALLBACK' not in src:
    old = """    std::shared_ptr<file_impl> pimpl = std::make_shared<file_impl>( file_handle, writeable );
    if( !pimpl->map_view() && !writeable ) {
        return mapped_file;
    }"""
    new = """    std::shared_ptr<file_impl> pimpl = std::make_shared<file_impl>( file_handle, writeable );
    if( !pimpl->map_view() && !writeable ) {
#if defined( __EMSCRIPTEN__ )
        // SG_EMMAP_FALLBACK: Emscripten MEMFS cannot mmap preloaded files (e.g. translation .mo),
        // so read the whole file into memory instead.
        struct stat buf {};
        if( fstat( file_handle, &buf ) == 0 && buf.st_size > 0 ) {
            const size_t size = static_cast<size_t>( buf.st_size );
            std::shared_ptr<malloc_impl> mem = std::make_shared<malloc_impl>( size );
            if( mem->base() ) {
                char *dest = static_cast<char *>( mem->base() );
                size_t offset = 0;
                lseek( file_handle, 0, SEEK_SET );
                while( offset < size ) {
                    const ssize_t got = read( file_handle, dest + offset, size - offset );
                    if( got <= 0 ) {
                        break;
                    }
                    offset += static_cast<size_t>( got );
                }
                if( offset == size ) {
                    mapped_file = std::unique_ptr<mmap_file> { new mmap_file() };
                    mapped_file->pimpl = mem;
                    return mapped_file;
                }
            }
        }
#endif
        return mapped_file;
    }"""
    if old not in src:
        raise SystemExit('mmap_file.cpp fallback target not found')
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(src.replace(old, new, 1))
    print('Patched src/mmap_file.cpp for Emscripten read fallback')
PY
# Web 语言选择补丁：host 页面在 onRuntimeInitialized 里写入 /sg-lang，CDDA 优先读取它，
# 这样语言包无需全部预载，也能按浏览器语言或站点设置自动选择 zh_CN/ru/en。
python3 - src/system_locale.cpp <<'PY'
import sys
path = sys.argv[1]
with open(path, encoding='utf-8') as fh:
    src = fh.read()
if 'SG_WEB_LANG_FILE' not in src:
    if '#include <fstream>' not in src:
        src = src.replace('#include <cstring>\n', '#include <cstring>\n#include <fstream>\n', 1)
    old = """std::optional<std::string> Language()
{
#if defined(_WIN32)"""
    new = """std::optional<std::string> Language()
{
#if defined(__EMSCRIPTEN__)
    // SG_WEB_LANG_FILE: host page selects the language and writes /sg-lang before main().
    {
        std::ifstream lang_file( "/sg-lang" );
        std::string lang;
        if( std::getline( lang_file, lang ) && !lang.empty() ) {
            return lang;
        }
    }
#endif
#if defined(_WIN32)"""
    if old not in src:
        raise SystemExit('system_locale.cpp patch target not found')
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(src.replace(old, new, 1))
    print('Patched src/system_locale.cpp for host-selected language')
PY
JOBS="${JOBS:-$(nproc)}"
make -j"$JOBS" NATIVE=emscripten BACKTRACE=0 TILES=1 TESTS=0 RUNTESTS=0 RELEASE=1 \
  CCACHE="${CCACHE:-0}" LINTJSON=0 cataclysm-tiles.js

# 准备浏览器资源包（与上游 build-scripts/prepare-web.sh 保持一致）
rm -rf web_bundle
mkdir -p web_bundle/data
cp -R data/{core,font,fontdata.json,json,mods,names,raw,motd,credits,title} web_bundle/data/
cp -R gfx web_bundle/
find web_bundle -name '.DS_Store' -type f -delete

python3 - web_bundle <<'PY'
import json, os, shutil, sys
bundle = sys.argv[1]
mods = os.path.join(bundle, 'data', 'mods')
for name in os.listdir(mods):
    mod_dir = os.path.join(mods, name)
    info_path = os.path.join(mod_dir, 'modinfo.json')
    if not os.path.isfile(info_path):
        continue
    try:
        with open(info_path, encoding='utf-8') as fh:
            info = json.load(fh)
    except Exception:
        continue
    if any(isinstance(item, dict) and item.get('type') == 'MOD_INFO' and item.get('obsolete') for item in info):
        print('Excluding obsolete mod', name)
        shutil.rmtree(mod_dir, ignore_errors=True)
shutil.rmtree(os.path.join(mods, 'MA'), ignore_errors=True)
shutil.rmtree(os.path.join(bundle, 'gfx', 'Ultica_iso'), ignore_errors=True)
PY

# 语言包按需加载：上游随源码提供社区维护的 lang/po/*.po；编译成 gettext .mo 后
# 单独做 gzip 资源（不再塞进主 data 预加载包，避免所有玩家首启都下载中俄两份翻译）。
# 宿主页根据语言设置只下载对应语言，解压后写入 Emscripten FS 的
# /lang/mo/<lang>/LC_MESSAGES/cataclysm-dda.mo；英文不额外下载语言包。
# 翻译文本本身沿用上游许可证（代码 GPL-3.0 / 内容 CC-BY-SA-3.0），并随 LICENSE.txt 一同分发。
I18N_DIR="$BUILD_ROOT/i18n"
rm -rf "$I18N_DIR"
mkdir -p "$I18N_DIR"
CDDA_LANGS="${CDDA_LANGS-zh_CN ru}"
if [ -n "$CDDA_LANGS" ]; then
  command -v msgfmt >/dev/null 2>&1 || {
    echo "msgfmt not found; install gettext (Ubuntu/Debian: sudo apt-get install -y gettext) or set CDDA_LANGS='' to skip translations" >&2
    exit 1
  }
  for lang in $CDDA_LANGS; do
    po="lang/po/${lang}.po"
    [ -f "$po" ] || { echo "missing translation catalog: $po" >&2; exit 1; }
    mo_file="$I18N_DIR/${lang}.mo"
    # -f 与上游 lang/compile_mo.sh 一致：包含标记为 fuzzy 的译文
    msgfmt -f -o "$mo_file" "$po"
    python3 - "$mo_file" <<'PY'
import os, struct, sys
path = sys.argv[1]
data = open(path, 'rb').read()
if len(data) < 28 or data[:4] != b'\xde\x12\x04\x95':
    raise SystemExit(f'invalid gettext MO file: {path}')
count = struct.unpack_from('<I', data, 8)[0]
if count == 0:
    raise SystemExit(f'empty gettext MO file: {path}')
print(f'Compiled translation {path} ({len(data) / 1048576:.2f} MiB, {count} entries)')
PY
    lang_dir="$STAGE/lang/${lang}"
    mkdir -p "$lang_dir"
    gzip -9 -n -c "$mo_file" > "$lang_dir/cataclysm-dda.mo.gz"
    raw_size=$(wc -c < "$mo_file" | tr -d ' ')
    gz_size=$(wc -c < "$lang_dir/cataclysm-dda.mo.gz" | tr -d ' ')
    echo "Language pack $lang: raw=$raw_size gzip=$gz_size"
  done
fi

"$FILE_PACKAGER" cataclysm-tiles.data \
  --js-output=cataclysm-tiles.data.js \
  --no-node --preload "web_bundle@/" --lz4

cp cataclysm-tiles.js cataclysm-tiles.wasm cataclysm-tiles.data.js cataclysm-tiles.data "$STAGE/"
cp data/font/Terminus.ttf "$STAGE/Terminus.ttf"
cp LICENSE.txt "$STAGE/LICENSE.txt"

python3 - "$STAGE/files.json" "$I18N_DIR" $CDDA_LANGS <<'PY'
import json, os, sys

out_path = sys.argv[1]
i18n_dir = sys.argv[2]
languages = []
for lang in sys.argv[3:]:
    raw_path = os.path.join(i18n_dir, f'{lang}.mo')
    gz_rel = f'lang/{lang}/cataclysm-dda.mo.gz'
    languages.append({
        'lang': lang,
        'name': 'cataclysm-dda.mo.gz',
        'path': gz_rel,
        'rawSize': os.path.getsize(raw_path),
    })

spec = {
    'files': [
        { 'name': 'cataclysm-tiles.js', 'role': 'entry' },
        { 'name': 'cataclysm-tiles.data.js', 'role': 'dataLoader' },
        { 'name': 'cataclysm-tiles.wasm', 'role': 'wasm' },
        { 'name': 'cataclysm-tiles.data', 'role': 'data' },
        { 'name': 'Terminus.ttf', 'role': 'font' },
    ],
    'languages': languages,
    'licenses': [
        { 'name': 'LICENSE.txt', 'label': 'Cataclysm: DDA license (GPL-3.0 code / CC-BY-SA-3.0 content)', 'path': 'LICENSE.txt' },
    ],
}
with open(out_path, 'w', encoding='utf-8') as fh:
    json.dump(spec, fh, ensure_ascii=False, indent=2)
    fh.write('\n')
PY

node "$ROOT/games/scripts/package.mjs" --game cdda --stage "$STAGE" --out "$OUT_DIR"
