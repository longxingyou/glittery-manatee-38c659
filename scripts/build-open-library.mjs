/**
 * 从本地「开放资料库」的两个直链总表 HTML 生成 content/open-library.json。
 *
 * 用法：node scripts/build-open-library.mjs
 * 默认读取 D:/作业/学习资源/开放资料库；可用 OPEN_LIBRARY_ROOT 覆盖。
 *
 * 生成的是静态清单，视频/讲义链接本身就是长期静态直链，不再经过 Worker
 * 预签名。以后课程有增减，重新跑一次本脚本即可。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.OPEN_LIBRARY_ROOT || 'D:/作业/学习资源/开放资料库'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(HERE, '../content/open-library.json')
const VIDEO_DIR = path.resolve(HERE, '../public/library/videos')

function readCourses(fileName) {
  const full = path.join(ROOT, fileName)
  const html = fs.readFileSync(full, 'utf8')
  const line = html.split(/\r?\n/).find((value) => value.includes('const COURSES ='))
  if (!line) throw new Error(`${fileName}: 没找到 const COURSES`)
  const start = line.indexOf('const COURSES =') + 'const COURSES ='.length
  const end = line.lastIndexOf('];')
  if (end < start) throw new Error(`${fileName}: COURSES 结构不完整`)
  return JSON.parse(line.slice(start, end + 1))
}

function sizeBytes(label) {
  const match = /([\d.]+)\s*(GB|MB|KB)/i.exec(label || '')
  if (!match) return 0
  const value = Number(match[1])
  const unit = match[2].toUpperCase()
  return Math.round(value * (unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : 1024))
}

const course = readCourses('公开课与俄语视频_直链总表.html')
const mit = readCourses('MIT_OCW_视频直链总表.html')

const courses = [
  ...course.map((item) => ({
    ...item,
    source: 'course',
    category: item.category || '俄语与数学公开课',
  })),
  ...mit.map((item) => ({
    ...item,
    source: 'mit',
    category: 'MIT OCW',
    short: item.name,
    meta: `${item.videos.length} 集 · MIT OpenCourseWare`,
  })),
]

let videos = 0
let materials = 0
let bytes = 0
for (const item of courses) {
  videos += item.videos?.length ?? 0
  materials += item.materials?.length ?? 0
  for (const video of item.videos ?? []) bytes += sizeBytes(video.size)
  for (const material of item.materials ?? []) bytes += sizeBytes(material.size)
}

const payload = {
  generatedAt: new Date().toISOString(),
  sources: {
    course: 'https://fgws3-ocloud.ihep.ac.cn/22058-course/index.html',
    mit: 'https://fgws3-ocloud.ihep.ac.cn/22058-mit/index.html',
  },
  stats: {
    courses: courses.length,
    videos,
    materials,
    sizeLabel: `${(bytes / 1024 ** 3).toFixed(2)} GB`,
  },
  courses,
}

fs.writeFileSync(OUT, JSON.stringify(payload))

// 前端按课程分片加载：首屏只取课程清单与当前课程的视频，避免把 470 KB 数据塞进 JS 包
fs.rmSync(VIDEO_DIR, { recursive: true, force: true })
fs.mkdirSync(VIDEO_DIR, { recursive: true })
const manifest = {
  generatedAt: payload.generatedAt,
  stats: payload.stats,
  courses: courses.map((item, index) => ({
    id: item.id,
    category: item.category,
    name: item.name,
    short: item.short,
    meta: item.meta,
    videoCount: item.videos?.length ?? 0,
    file: `${index + 1}.json`,
  })),
}
fs.writeFileSync(path.join(VIDEO_DIR, 'index.json'), JSON.stringify(manifest))
courses.forEach((item, index) => {
  fs.writeFileSync(
    path.join(VIDEO_DIR, `${index + 1}.json`),
    JSON.stringify({ id: item.id, videos: item.videos ?? [] }),
  )
})
console.log(`[open-library] ${courses.length} 门课 / ${videos} 集 / ${materials} 份讲义 → ${OUT}`)
console.log(`[open-library] 视频分片 → ${VIDEO_DIR}（清单 ${manifest.courses.length} 门）`)
