import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

/**
 * 把超大的 cabin-cat4.glb 切成若干 gzip 分片，放进 public/ 交给 Workers 静态资源。
 *
 * Workers 静态资源单文件上限 25 MiB，但请求免费且不限量；模型 192.9 MiB 原文件
 * 放不进去。这里按 64 MiB 原始数据切片、各自 gzip（约 19 MiB/片），运行时由
 * cabin-cat-3d.tsx 并行拉取 → DecompressionStream('gzip') → 拼回一个 ArrayBuffer。
 *
 * 输出目录带内容哈希：public/models/cabin-cat4-parts/<hash>/，
 * 改完模型后重新运行本脚本，把打印出来的 MODEL_PACK 常量同步到组件里。
 */
const SRC = 'public/models/cabin-cat4.glb'
const OUT_ROOT = 'public/models/cabin-cat4-parts'
const RAW_CHUNK = 32 * 1024 * 1024
const LIMIT = 25 * 1024 * 1024

const buf = readFileSync(SRC)
const hash = createHash('sha256').update(buf).digest('hex').slice(0, 12)
const dir = join(OUT_ROOT, hash)
rmSync(OUT_ROOT, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

const parts = []
for (let offset = 0, index = 0; offset < buf.length; offset += RAW_CHUNK, index += 1) {
  const slice = buf.subarray(offset, Math.min(offset + RAW_CHUNK, buf.length))
  const gz = gzipSync(slice, { level: 6 })
  if (gz.length >= LIMIT) throw new Error(`part-${index} ${gz.length} bytes exceeds 25 MiB`)
  const file = `part-${index}.gz`
  writeFileSync(join(dir, file), gz)
  parts.push({ file, rawBytes: slice.length, gzBytes: gz.length })
}

writeFileSync(
  join(dir, 'manifest.json'),
  JSON.stringify({ version: hash, totalBytes: buf.length, parts }, null, 2),
)

const total = parts.reduce((sum, part) => sum + part.gzBytes, 0)
console.log(`raw ${(buf.length / 1048576).toFixed(1)} MiB → ${parts.length} parts, ${(total / 1048576).toFixed(1)} MiB gzip`)
console.log(`MODEL_PACK = '${OUT_ROOT}/${hash}'`)

// 目录名带哈希，组件里的常量必须同步，否则部署后引用的是不存在的旧目录。
const component = readFileSync('src/components/cabin-cat-3d.tsx', 'utf8')
if (!component.includes(`/models/cabin-cat4-parts/${hash}`)) {
  console.error(
    `\n[split-cat] MODEL_PACK 未更新：请把 src/components/cabin-cat-3d.tsx 的 MODEL_PACK 改成\n` +
      `  const MODEL_PACK = '/models/cabin-cat4-parts/${hash}'`,
  )
  process.exit(1)
}
