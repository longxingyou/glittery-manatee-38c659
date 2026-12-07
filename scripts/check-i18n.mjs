/**
 * i18n 自检：
 * 1) 三语 key 集合完全一致；
 * 2) 同一 key 的 {占位符} 在三种语言中一致；
 * 3) 同一语言内没有跨文件重复 key；
 * 4) 输出疑似未被源码引用的 key（动态拼接可能有误报）。
 *
 * 用法：node scripts/check-i18n.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const msgDir = path.join(root, 'src/lib/i18n-messages')
const langs = ['zh', 'en', 'ru']

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const messageFiles = walk(msgDir)
const perLang = Object.fromEntries(langs.map((l) => [l, new Map()]))
const placeholders = Object.fromEntries(langs.map((l) => [l, new Map()]))

for (const file of messageFiles) {
  const text = fs.readFileSync(file, 'utf8')
  for (const lang of langs) {
    const marker = `const ${lang} = {`
    const start = text.indexOf(marker)
    if (start < 0) continue
    const end = text.indexOf('\n}', start)
    if (end < 0) continue
    const body = text.slice(start + marker.length, end)
    for (const line of body.split(/\r?\n/)) {
      const m = /^\s{2}'([^']+)':\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/.exec(line)
      if (!m) continue
      const key = m[1]
      const value = m[2] ?? m[3] ?? ''
      if (perLang[lang].has(key)) {
        console.error(`[duplicate] ${lang} ${key} (${path.relative(root, file)} and ${perLang[lang].get(key).file})`)
        process.exitCode = 1
      }
      perLang[lang].set(key, { file: path.relative(root, file), value })
      const vars = [...value.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',')
      placeholders[lang].set(key, vars)
    }
  }
}

const base = perLang.zh
for (const lang of langs) {
  const missing = [...base.keys()].filter((k) => !perLang[lang].has(k))
  const extra = [...perLang[lang].keys()].filter((k) => !base.has(k))
  if (missing.length || extra.length) {
    console.error(`[parity] ${lang}: missing ${missing.length}, extra ${extra.length}`)
    console.error(' missing sample:', missing.slice(0, 20))
    console.error(' extra sample:', extra.slice(0, 20))
    process.exitCode = 1
  }
  for (const [key, vars] of placeholders.zh) {
    if (placeholders[lang].get(key) !== vars) {
      console.error(`[placeholder] ${lang} ${key}: zh={${vars}} ${lang}={${placeholders[lang].get(key)}}`)
      process.exitCode = 1
    }
  }
}

// 疑似未使用：精确字面量或模板前缀匹配
const sourceFiles = []
for (const dir of [path.join(root, 'src'), path.join(root, 'worker')]) {
  for (const file of walk(dir)) {
    if (!file.includes('i18n-messages')) sourceFiles.push(file)
  }
}
const source = sourceFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
const templatePrefixes = [...source.matchAll(/`([^`]*\$\{[^`]*)`/g)]
  .map((m) => m[1].slice(0, m[1].indexOf('${')))
  .filter(Boolean)

const unused = []
for (const key of base.keys()) {
  const literal = source.includes(`'${key}'`) || source.includes(`"${key}"`) || source.includes('`' + key + '`')
  const templated = templatePrefixes.some((p) => key.startsWith(p))
  if (!literal && !templated) unused.push(key)
}

console.log(`i18n keys: ${base.size} × ${langs.length} = ${base.size * langs.length}`)
console.log(`files: ${messageFiles.length}`)
console.log(`suspected unused: ${unused.length} (dynamic templates may be false positives)`)
if (unused.length) console.log(unused.slice(0, 60).join('\n'))
