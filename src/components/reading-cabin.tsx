import '@/lib/i18n-messages/domains/cabin'
import * as React from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CornerDownLeft,
  Download,
  FileText,
  Folder,
  Globe2,
  Play,
  Sparkles,
} from 'lucide-react'

import { CabinCat3D } from '@/components/cabin-cat-3d'
import { CabinCatPixel } from '@/components/cabin-cat-pixel'
import { CabinHack } from '@/components/cabin-hack'
import { CabinLifePanel } from '@/components/cabin-life-panel'
import { CabinRunner } from '@/components/cabin-runner'
import { PdfViewer } from '@/components/pdf-viewer'
import {
  applyFortuneBuff,
  brewTea,
  feedMiso,
  loadCabinLife,
  patMiso,
  pinNote,
  recordLoafRun,
  saveCabinLife,
  settleCabinLife,
  upgradeCabinLife,
  type CabinLifeActionResult,
  type CabinLifeState,
  type CabinLifeUpgradeKey,
} from '@/lib/cabin-life'
import { useT } from '@/lib/i18n'
import { publicServerFns } from '@/components/public-fns'
import { collectionsToGroups, mergeStaticPosts, type CollectionLike } from '@/lib/series'
import { pullAndMergeUserState, saveLocalState } from '@/lib/user-state-client'
import { formatBytes, type PostData } from '@/lib/utils'

/**
 * 后台彩蛋：终端阅读小屋（/admin/cabin）。
 *
 * 视觉参考了 ranger / btop / neofetch / tmux / VS Code 集成终端：
 * 左侧资源树、主面板、底部命令输入、状态栏，以及一只会走动、
 * 打盹、被摸会冒爱心的 ASCII 桌宠猫 miso。
 *
 * 所有数据仍然来自真实合集；便签、环境音与猫的心情只留在当前设备。
 */

type Phase = 'dawn' | 'day' | 'dusk' | 'night'
type Weather = 'clear' | 'rain' | 'snow'
type Tab = 'books' | 'library' | 'pet' | 'life' | 'fortune' | 'hack' | 'note'
type CatMood = 'idle' | 'walk' | 'sleep' | 'purr' | 'owo' | 'poke' | 'cry' | 'sad'


type CabinBook = {
  id: string
  name: string
  description?: string | null
  posts: PostData[]
  hue: number
}

type OpenLibraryVideo = {
  num: string
  title: string
  size?: string
  url: string
  vtt?: string
  filename?: string
}

// 开放资料库：与公开 /library 页共用同一套静态清单（运行时按需分片加载）。
type OpenLibraryCourse = {
  id: string
  category?: string
  name: string
  short?: string
  meta?: string
  videoCount: number
  file: string
}

type VideoManifest = {
  generatedAt: string
  stats: { courses: number; videos: number; materials: number; sizeLabel: string }
  courses: OpenLibraryCourse[]
}

type VideoCourseFile = { id: string; videos: OpenLibraryVideo[] }

type LibraryFolder = {
  id: number
  name: string
  count: number
  size: number
  sizeLabel: string
  file: string
  pdfs?: number
  notebooks?: number
  sites?: number
}

type LibraryIndex = {
  generatedAt?: string
  totals: {
    pdfs: number
    pdfSizeLabel: string
    notebooks: number
    notebookSizeLabel: string
    webSites: number
    webPages: number
  }
  categories: { id: number; name: string; count: number; sizeLabel: string; file: string }[]
  folders?: LibraryFolder[]
}

type LibraryFile = { t: string; p: string; s?: number; u: string }
type DirFile = LibraryFile & { k?: 'pdf' | 'notebook'; m?: number }
type FolderSite = { name: string; pages: number; sizeLabel?: string; previewUrl?: string }
// 目录节点：n 名称 / c 子树资料数 / s 子树字节 / f 本层文件数 / i 分片 id / d 子目录
type FolderNode = { n: string; c: number; s: number; f: number; i: number; d?: FolderNode[]; site?: FolderSite }
type FolderTree = { v: number; category: string; base: string; count: number; size: number; root: FolderNode }
type DirPayload = { v: number; path: string; files: DirFile[] }
type BookCollection = { name: string; files: LibraryFile[] }
type BooksPayload = { v: number; category: string; collections: BookCollection[] }
type NotebooksPayload = { v: number; files: LibraryFile[] }
type WebSite = {
  name: string
  dir: string
  category: string
  pages: number
  files: number
  size?: number
  sizeLabel: string
  entry: string
  previewUrl?: string
}
type WebPayload = { v: number; sites: WebSite[] }

type LibMode = 'videos' | 'books' | 'sites'
type LibReader = { kind: 'pdf' | 'notebook' | 'site'; title: string; url: string; size?: number }

const LIB_LIST_LIMIT = 300

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

// 搜索归一化：兼容带组合符的拉丁字母与俄语 ё/е，空格分词后逐词 AND 匹配。
function libTokens(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/\s+/)
    .filter(Boolean)
}

function libMatches(text: string, tokens: string[]) {
  if (tokens.length === 0) return true
  const folded = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
  return tokens.every((token) => folded.includes(token))
}

function libNodeAt(root: FolderNode, path: string[]) {
  let node = root
  for (const name of path) {
    const next = node.d?.find((child) => child.n === name)
    if (!next) break
    node = next
  }
  return node
}

const PHASES: Phase[] = ['dawn', 'day', 'dusk', 'night']
const WEATHERS: Weather[] = ['clear', 'rain', 'snow']
const NOTE_KEY = 'sg:cabin-note'
const TABS: Tab[] = ['books', 'library', 'pet', 'life', 'fortune', 'hack', 'note']

const COMMANDS = [
  'help', 'ls', 'open', 'books', 'library', 'fortune', 'weather', 'time',
  'lamp', 'sound', 'zen', 'note', 'pet', 'cat', 'feed', 'life', 'loaf', 'diary', 'pin',
  'hack', 'gate', 'owo', 'qwq', 'debug', 'game', 'nyan', 'matrix', 'sl', 'cowsay',
  'neofetch', 'clear', 'reset', 'whoami', 'sudo', 'exit',
  'pwd', 'cd', 'echo', 'date', 'uptime', 'uname', 'history',
  'rm', 'vim', 'vi', 'nvim', 'git', 'man', 'ping', 'curl', 'coffee', 'tea', 'top',
] as const

const SPIN_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

type PaletteEntry = { group: string; label: string; hint: string; run: () => void }

const BOOT_LINES = [
  'syntax-garden terminal v1.1.0 (cabin build)',
  'last login: today on ttys001',
  '$ cd ~/cabin',
  'mounting bookshelf ............ ok',
  'warming desk lamp ............. ok',
  'waking miso ................... zZz',
  '$ ./cabin --tui',
]

// 桌宠改用单行颜文字；不再用 ASCII 拼身体，避免头身比例和胡须误读。
// 3D 猫在宠页面单独渲染，这里只负责 TUI 里的小脸。
const CAT_FACE: Record<CatMood, string> = {
  idle: '(=^･ω･^=)',
  walk: '(=^･ω･^=)',
  sleep: '(=－ω－=)',
  purr: '(=^ω^=)',
  owo: '(=OωO=)',
  poke: '(=>ω<=)',
  cry: '(=；ω；=)',
  sad: '(=_=)',
}

const CRYSTAL = `      .-"""-.
     /  .-.  \\
    |  ( o )  |
     \\  '-'  /
      '-...-'`

// 摸猫时的气泡文案池：i18n key 列表，随机取一条（避免连点重复同一条）。
const CAT_LINE_KEYS = Array.from({ length: 14 }, (_, index) => `cabin.pet.line.${index + 1}`)
// 1.4 秒内连点 5 次会进入炸毛态。
const CAT_ANGRY_KEYS = Array.from({ length: 4 }, (_, index) => `cabin.pet.angry.${index + 1}`)

const NYAN_FRAMES = [
  `   /\\_/\\
  ( o.o )
  (  w  )
   > ^ <`,
  `   /\\_/\\
  ( -.- )
  (  w  )
   > ^ <`,
]

const TRAIN = `      ====        ________                ___________
  _D _|  |_______/        \\__I_I_____===__|_________|
   |(_)---  |   H\\________/ |   |        =|___ ___|
   |___|___|_|_H_|__|__|_|_|_H_|__|__|_|_|_|_|_|_|_|`

const MATRIX_GLYPHS = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ0123456789ABCDEF'
const MATRIX_COLUMNS = Array.from({ length: 22 }, (_, column) =>
  Array.from({ length: 22 }, (_, row) => MATRIX_GLYPHS[(column * 7 + row * 11) % MATRIX_GLYPHS.length]).join('\n'),
)

const SKY_STARS = Array.from({ length: 16 }, (_, index) => ({
  left: `${(index * 37 + 11) % 90 + 5}%`,
  top: `${(index * 53 + 7) % 56 + 8}%`,
  delay: `${(index % 5) * 0.5}s`,
}))

function phaseFromHour(hour: number): Phase {
  if (hour >= 5 && hour < 8) return 'dawn'
  if (hour >= 8 && hour < 17) return 'day'
  if (hour >= 17 && hour < 20) return 'dusk'
  return 'night'
}

function hashHue(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash) % 360
}

function formatDate(value: string) {
  return value.slice(0, 10)
}

// ── 猫的跨访客记忆：只留在当前设备（与小屋“小动作不外传”的设定一致） ──
const CAT_KEY = 'sg:cabin-cat'
type CatMemory = { pets: number; visits: number; first: string; seen: string; fed: string }

function localDayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 两个本地日期相差的天数；无法解析时返回 0。 */
function dayGap(from: string, to: string): number {
  const parse = (value: string) => {
    const [year, month, day] = value.split('-').map(Number)
    if (!year || !month || !day) return null
    return Date.UTC(year, month - 1, day)
  }
  const start = parse(from)
  const end = parse(to)
  if (start === null || end === null) return 0
  return Math.round((end - start) / 86_400_000)
}

function readCatMemory(): CatMemory {
  const empty: CatMemory = { pets: 0, visits: 0, first: '', seen: '', fed: '' }
  try {
    const parsed = JSON.parse(localStorage.getItem(CAT_KEY) || 'null') as Partial<CatMemory> | null
    if (!parsed || typeof parsed !== 'object') return empty
    return {
      pets: Number.isFinite(parsed.pets) ? Math.max(0, Math.floor(Number(parsed.pets))) : 0,
      visits: Number.isFinite(parsed.visits) ? Math.max(0, Math.floor(Number(parsed.visits))) : 0,
      first: typeof parsed.first === 'string' ? parsed.first : '',
      seen: typeof parsed.seen === 'string' ? parsed.seen : '',
      fed: typeof parsed.fed === 'string' ? parsed.fed : '',
    }
  } catch {
    return empty
  }
}

function writeCatMemory(memory: CatMemory): void {
  try {
    localStorage.setItem(CAT_KEY, JSON.stringify(memory))
  } catch {
    /* 隐私模式忽略 */
  }
}

export function ReadingCabin() {
  const t = useT()
  const [posts, setPosts] = React.useState<PostData[] | null>(null)
  const [collections, setCollections] = React.useState<CollectionLike[]>([])
  const [failed, setFailed] = React.useState(false)
  // 开放资料库（TUI 版）：与 /library 共用运行时清单，视频按课程分片加载。
  const [libraryQuery, setLibraryQuery] = React.useState('')
  const [libraryCourseId, setLibraryCourseId] = React.useState('')
  const [libraryVideo, setLibraryVideo] = React.useState<{ course: OpenLibraryCourse; video: OpenLibraryVideo } | null>(null)
  const [libMode, setLibMode] = React.useState<LibMode>('videos')
  const [libManifest, setLibManifest] = React.useState<VideoManifest | null>(null)
  const [libManifestError, setLibManifestError] = React.useState(false)
  const [libCourses, setLibCourses] = React.useState<Record<string, OpenLibraryVideo[]>>({})
  const [libIndex, setLibIndex] = React.useState<LibraryIndex | null>(null)
  const [libIndexError, setLibIndexError] = React.useState(false)
  const [libFolder, setLibFolder] = React.useState('')
  const [libTree, setLibTree] = React.useState<FolderTree | null>(null)
  const [libTreeError, setLibTreeError] = React.useState(false)
  const [libPath, setLibPath] = React.useState<string[]>([])
  const [libDir, setLibDir] = React.useState<DirPayload | null>(null)
  const [libDirError, setLibDirError] = React.useState(false)
  const [libDirLimit, setLibDirLimit] = React.useState(LIB_LIST_LIMIT)
  const [libBooks, setLibBooks] = React.useState<BooksPayload | null>(null)
  const [libBooksError, setLibBooksError] = React.useState(false)
  const [libNotebooks, setLibNotebooks] = React.useState<NotebooksPayload | null>(null)
  const [libWeb, setLibWeb] = React.useState<WebPayload | null>(null)
  const [libWebError, setLibWebError] = React.useState(false)
  const [libReader, setLibReader] = React.useState<LibReader | null>(null)
  const [libRetry, setLibRetry] = React.useState(0)

  // 初值固定为夜晚：服务端 UTC 与访客本地时区不同，挂载后再校正。
  const [phase, setPhase] = React.useState<Phase>('night')
  const [weather, setWeather] = React.useState<Weather>('clear')
  const [lamp, setLamp] = React.useState(true)

  const [sound, setSound] = React.useState(false)

  // 默认落在桌宠页：3D 猫是这一页的重点，避免访客找不到。
  const [tab, setTab] = React.useState<Tab>('pet')
  const [selected, setSelected] = React.useState(0)
  const [out, setOut] = React.useState<string[]>([])

  const [fortune, setFortune] = React.useState<PostData | null>(null)
  const [rolling, setRolling] = React.useState(false)
  const [typedTitle, setTypedTitle] = React.useState('')
  const [spinFrame, setSpinFrame] = React.useState(0)
  const [fish, setFish] = React.useState<{ id: number; x: number } | null>(null)

  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const [paletteQuery, setPaletteQuery] = React.useState('')
  const [paletteIndex, setPaletteIndex] = React.useState(0)
  const [stickyMod, setStickyMod] = React.useState<'none' | 'ctrl' | 'alt'>('none')
  const [zen, setZen] = React.useState(false)
  const [gameOpen, setGameOpen] = React.useState(false)
  const [pulse, setPulse] = React.useState(false)
  const [face, setFace] = React.useState<CatMood | null>(null)
  const [debug, setDebug] = React.useState(false)
  const [vimMode, setVimMode] = React.useState(false)
  const [glitch, setGlitch] = React.useState(false)
  const [nyan, setNyan] = React.useState(false)
  const [nyanFrame, setNyanFrame] = React.useState(0)
  const [matrix, setMatrix] = React.useState(false)
  const [train, setTrain] = React.useState(false)

  const [note, setNote] = React.useState('')
  const [noteSaved, setNoteSaved] = React.useState(false)

  const [bootStep, setBootStep] = React.useState(0)
  const [bootDone, setBootDone] = React.useState(false)

  const [input, setInput] = React.useState('')
  const [history, setHistory] = React.useState<string[]>([])
  const [histIndex, setHistIndex] = React.useState(-1)
  const [clock, setClock] = React.useState('--:--')

  const [catMood, setCatMood] = React.useState<CatMood>('idle')
  const [catView, setCatView] = React.useState<'pixel' | '3d'>('pixel')
  const [teaSignal, setTeaSignal] = React.useState(0)
  const [catX, setCatX] = React.useState(62)
  const [catBlink, setCatBlink] = React.useState(false)
  const [purring, setPurring] = React.useState(false)
  const [petCount, setPetCount] = React.useState(0)
  const [bubble, setBubble] = React.useState('')
  const [hearts, setHearts] = React.useState<{ id: number; dx: number }[]>([])
  const [catVisits, setCatVisits] = React.useState(1)
  const [catFedToday, setCatFedToday] = React.useState(false)
  const [catReady, setCatReady] = React.useState(false)

  const [life, setLife] = React.useState<CabinLifeState | null>(null)
  const [lifeEventId, setLifeEventId] = React.useState<string | null>(null)
  const [lifeNotice, setLifeNotice] = React.useState('')
  const [hackCompleted, setHackCompleted] = React.useState(false)

  const inputRef = React.useRef<HTMLInputElement>(null)
  const noteRef = React.useRef<HTMLTextAreaElement>(null)
  const gutterRef = React.useRef<HTMLDivElement>(null)
  const paletteRef = React.useRef<HTMLInputElement>(null)
  const paletteListRef = React.useRef<HTMLDivElement>(null)
  const saveTimer = React.useRef(0)
  const fortuneTimer = React.useRef(0)
  const petTimer = React.useRef(0)
  const bubbleTimer = React.useRef(0)
  const heartSeq = React.useRef(0)
  const heartTimers = React.useRef<number[]>([])
  const audioRef = React.useRef<{ ctx: AudioContext; master: GainNode } | null>(null)
  const pulseTimer = React.useRef(0)
  const faceTimer = React.useRef(0)
  const touchStart = React.useRef<{ x: number; y: number } | null>(null)
  const lastActivity = React.useRef(Date.now())
  const lastCatLine = React.useRef(-1)
  const libBookPending = React.useRef(new Set<string>())
  const libNotesPending = React.useRef(false)
  const libCoursePending = React.useRef(new Set<string>())
  const pokeCount = React.useRef(0)
  const pokeAt = React.useRef(0)
  const nyanTimer = React.useRef(0)
  const trainTimer = React.useRef(0)
  const catMemory = React.useRef<CatMemory>({ pets: 0, visits: 0, first: '', seen: '', fed: '' })
  const catLoaded = React.useRef(false)
  const greetRef = React.useRef('')
  const lifeRef = React.useRef<CabinLifeState | null>(null)
  const lifeLoaded = React.useRef(false)
  const lifeNoticeTimer = React.useRef(0)
  const todayKey = localDayKey()

  const load = React.useCallback(async () => {
    setFailed(false)
    setPosts(null)
    try {
      const [cached, staticPosts, publicCollections] = await Promise.all([
        publicServerFns.publishedPostsFn(),
        publicServerFns.staticPostsFn(),
        publicServerFns.publicCollectionsFn(),
      ])
      setPosts(mergeStaticPosts(cached, staticPosts))
      setCollections(publicCollections)
    } catch {
      setFailed(true)
      setPosts([])
    }
  }, [])

  React.useEffect(() => { void load() }, [load])

  React.useEffect(() => {
    setPhase(phaseFromHour(new Date().getHours()))
  }, [])

  React.useEffect(() => {
    try { setNote(localStorage.getItem(NOTE_KEY) ?? '') } catch { /* 隐私模式忽略 */ }
    // 登录后按账号合并便签：服务端更新则覆盖本地；本地更新则推上去。
    let alive = true
    void pullAndMergeUserState([NOTE_KEY]).then((res) => {
      if (!alive || !res.applied.includes(NOTE_KEY)) return
      // 用户可能已经开始输入：只在焦点不在输入框时覆盖，避免吞掉正在敲的内容。
      const active = document.activeElement
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) return
      try { setNote(localStorage.getItem(NOTE_KEY) ?? '') } catch { /* ignore */ }
    })
    return () => { alive = false }
  }, [])

  // 读取猫的记忆：亲密度、来访次数、投喂日期。首次进入会记下“第一次见面”，
  // 之后按离开时长决定问候语（隔天 / 一周 / 很久没来）。
  React.useEffect(() => {
    if (catLoaded.current) return
    catLoaded.current = true
    const today = localDayKey()
    const stored = readCatMemory()
    const gap = stored.seen ? dayGap(stored.seen, today) : -1
    if (!stored.first) greetRef.current = 'cabin.pet.memory.new'
    else if (gap > 7) greetRef.current = 'cabin.pet.memory.long'
    else if (gap >= 1) greetRef.current = 'cabin.pet.memory.back'
    else if (stored.fed && dayGap(stored.fed, today) >= 2) greetRef.current = 'cabin.pet.memory.hungry'
    const next: CatMemory = {
      pets: stored.pets,
      visits: stored.visits + 1,
      first: stored.first || today,
      seen: today,
      fed: stored.fed,
    }
    catMemory.current = next
    writeCatMemory(next)
    setPetCount(next.pets)
    setCatVisits(next.visits)
    setCatFedToday(stored.fed === today)
    setCatReady(true)
  }, [])

  // 抚摸次数变化时落盘，刷新后心情与呼噜值不会归零。
  React.useEffect(() => {
    if (!catReady) return
    const memory = catMemory.current
    if (memory.pets === petCount) return
    memory.pets = petCount
    writeCatMemory(memory)
  }, [catReady, petCount])

  // 离开页面时更新“最后来访”，下次回来据此决定问候。
  React.useEffect(() => {
    if (!catReady) return
    return () => {
      const memory = catMemory.current
      memory.seen = localDayKey()
      writeCatMemory(memory)
    }
  }, [catReady])

  // 《miso 的小屋》：读取本地生活状态并结算离线（最多 8 小时，不扣好感）。
  React.useEffect(() => {
    if (lifeLoaded.current) return
    lifeLoaded.current = true
    const now = Date.now()
    const stored = loadCabinLife(null, now)
    const settled = settleCabinLife(stored, now, {
      phase: phaseFromHour(new Date(now).getHours()),
      weather: 'clear',
    })
    lifeRef.current = settled.state
    setLife(settled.state)
    saveCabinLife(settled.state)
    if (settled.returnedEventId) setLifeEventId(settled.returnedEventId)
  }, [])

  React.useEffect(() => {
    const tick = () => {
      const now = new Date()
      setClock(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)
    }
    tick()
    const id = window.setInterval(tick, 20000)
    return () => window.clearInterval(id)
  }, [])

  // 启动动画：逐行敲出登录信息；任意按键或点击可跳过。
  React.useEffect(() => {
    if (bootDone) return
    if (bootStep >= BOOT_LINES.length) {
      const id = window.setTimeout(() => setBootDone(true), 420)
      return () => window.clearTimeout(id)
    }
    const id = window.setTimeout(() => setBootStep((value) => value + 1), 260)
    return () => window.clearTimeout(id)
  }, [bootStep, bootDone])

  React.useEffect(() => {
    if (bootDone) return
    const skip = () => setBootDone(true)
    window.addEventListener('keydown', skip)
    return () => window.removeEventListener('keydown', skip)
  }, [bootDone])

  React.useEffect(() => {
    if (!bootDone) return
    const id = window.setTimeout(() => focusPromptIfDesktop(), 80)
    return () => window.clearTimeout(id)
  }, [bootDone])

  // 回访问候：等启动动画结束后再说，避免被 BOOT_LINES 盖掉。
  React.useEffect(() => {
    if (!bootDone || !greetRef.current) return
    const key = greetRef.current
    greetRef.current = ''
    setBubble(t(key))
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
    bubbleTimer.current = window.setTimeout(() => setBubble(''), 5200)
  }, [bootDone, t])

  React.useEffect(() => {
    if (tab !== 'note') return
    const id = window.setTimeout(() => noteRef.current?.focus(), 80)
    return () => window.clearTimeout(id)
  }, [tab])

  React.useEffect(() => {
    if (!bootDone) return
    const id = window.setInterval(() => {
      if (Date.now() - lastActivity.current > 30000) {
        setCatMood('sleep')
        return
      }
      setCatMood((current) => {
        if (current === 'purr') return current
        const pool: CatMood[] = ['idle', 'walk', 'idle', 'walk']
        return pool[Math.floor(Math.random() * pool.length)] ?? 'idle'
      })
      setCatX(20 + Math.random() * 58)
    }, 6800)
    return () => window.clearInterval(id)
  }, [bootDone])

  // 切换面板时给一点「换场景」的闪烁感。
  React.useEffect(() => {
    setGlitch(true)
    const id = window.setTimeout(() => setGlitch(false), 180)
    return () => window.clearTimeout(id)
  }, [tab])

  // 像桌宠一样：离开窗口会难过，回来后恢复。
  React.useEffect(() => {
    const onBlur = () => {
      if (faceTimer.current) window.clearTimeout(faceTimer.current)
      setFace('sad')
      setBubble(t('cabin.pet.leave'))
      if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
      bubbleTimer.current = window.setTimeout(() => setBubble(''), 4000)
    }
    const onFocus = () => {
      setFace((current) => (current === 'sad' ? null : current))
      setBubble('')
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [t])

  React.useEffect(() => {
    const id = window.setInterval(() => {
      setCatBlink(true)
      window.setTimeout(() => setCatBlink(false), 160)
    }, 4800)
    return () => window.clearInterval(id)
  }, [])

  // 彩虹猫的 2 帧交替。
  React.useEffect(() => {
    if (!nyan) return
    const id = window.setInterval(() => setNyanFrame((value) => (value + 1) % NYAN_FRAMES.length), 140)
    return () => window.clearInterval(id)
  }, [nyan])

  // 书架装载时的盲文 spinner，让等待也像终端在跑。
  React.useEffect(() => {
    if (posts !== null) return
    const id = window.setInterval(() => setSpinFrame((value) => (value + 1) % SPIN_FRAMES.length), 90)
    return () => window.clearInterval(id)
  }, [posts])

  // 占卜结果逐字敲出；减弱动效时直接给完整标题。
  React.useEffect(() => {
    if (!fortune) { setTypedTitle(''); return }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTypedTitle(fortune.title)
      return
    }
    setTypedTitle('')
    let index = 0
    const timer = window.setInterval(() => {
      index += 2
      setTypedTitle(fortune.title.slice(0, index))
      if (index >= fortune.title.length) window.clearInterval(timer)
    }, 22)
    return () => window.clearInterval(timer)
  }, [fortune])

  // 喂鱼：猫先走过去，再低头吃掉。
  React.useEffect(() => {
    if (!fish) return
    setCatX(Math.max(12, Math.min(82, fish.x - 4)))
    setCatMood('walk')
    const arrive = window.setTimeout(() => {
      setCatMood('purr')
      setPetCount((value) => value + 1)
      const memory = catMemory.current
      memory.fed = localDayKey()
      writeCatMemory(memory)
      setCatFedToday(true)
      setBubble(t('cabin.pet.nom'))
    }, 2300)
    const settle = window.setTimeout(() => {
      setFish(null)
      setCatMood('idle')
      setBubble('')
    }, 4200)
    return () => {
      window.clearTimeout(arrive)
      window.clearTimeout(settle)
    }
  }, [fish, t])

  // 命令面板：打开时聚焦搜索框，移动选项时保持可见。
  React.useEffect(() => {
    if (!paletteOpen) return
    const id = window.setTimeout(() => paletteRef.current?.focus(), 40)
    return () => window.clearTimeout(id)
  }, [paletteOpen])

  React.useEffect(() => {
    if (!paletteOpen) return
    paletteListRef.current?.querySelector<HTMLElement>('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [paletteOpen, paletteIndex, paletteQuery])

  // 全屏专注时锁住站点页面的滚动，退出后恢复。
  React.useEffect(() => {
    if (!zen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [zen])

  // 全局快捷键：⌘/Ctrl+K 命令面板，Alt+1..4 切面板，Esc 关闭浮层 / 退出全屏。
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // 焦点在输入框时把 Esc 留给输入框自己处理（清空内容）。
        const target = event.target
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
        if (vimMode) { setVimMode(false); return }
        if (libraryVideo) { setLibraryVideo(null); return }
        if (libReader) { setLibReader(null); return }
        if (zen) { setZen(false); return }
        setLibraryVideo(null)
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((value) => !value)
        setPaletteQuery('')
        setPaletteIndex(0)
        return
      }
      if (event.altKey && !event.metaKey && !event.ctrlKey && ['1', '2', '3', '4', '5'].includes(event.key)) {
        event.preventDefault()
        const next = TABS[Number(event.key) - 1]
        if (next) setTab(next)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [libraryVideo, libReader, zen, vimMode])

  React.useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    if (fortuneTimer.current) window.clearTimeout(fortuneTimer.current)
    if (petTimer.current) window.clearTimeout(petTimer.current)
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
    if (pulseTimer.current) window.clearTimeout(pulseTimer.current)
    if (faceTimer.current) window.clearTimeout(faceTimer.current)
    if (nyanTimer.current) window.clearTimeout(nyanTimer.current)
    if (trainTimer.current) window.clearTimeout(trainTimer.current)
    for (const id of heartTimers.current) window.clearTimeout(id)
    const audio = audioRef.current
    audioRef.current = null
    if (audio) void audio.ctx.close().catch(() => { /* 已关闭 */ })
  }, [])

  // ── 开放资料库：与公开 /library 共用清单，按需加载分片 ──
  React.useEffect(() => {
    if (libManifest || libManifestError) return
    let alive = true
    fetchJson<VideoManifest>(`/library/videos/index.json?t=${Date.now()}`)
      .then((data) => { if (alive) setLibManifest(data) })
      .catch(() => { if (alive) setLibManifestError(true) })
    return () => { alive = false }
  }, [libManifest, libManifestError, libRetry])

  React.useEffect(() => {
    if (tab !== 'library' || libIndex || libIndexError) return
    let alive = true
    fetchJson<LibraryIndex>(`/library/index.json?v=2&t=${Date.now()}`)
      .then((data) => { if (alive) setLibIndex(data) })
      .catch(() => { if (alive) setLibIndexError(true) })
    return () => { alive = false }
  }, [tab, libIndex, libIndexError, libRetry])

  React.useEffect(() => {
    if (tab !== 'library' || libWeb || libWebError) return
    let alive = true
    fetchJson<WebPayload>('/library/web.json')
      .then((data) => { if (alive) setLibWeb(data) })
      .catch(() => { if (alive) setLibWebError(true) })
    return () => { alive = false }
  }, [tab, libWeb, libWebError, libRetry])

  const libFolders = libIndex?.folders ?? []
  const libActiveFolder = libFolders.find((folder) => String(folder.id) === libFolder)
    ?? libFolders.find((folder) => folder.count > 0)
    ?? libFolders[0]
  const libCoursesList = libManifest?.courses ?? []
  const libActiveCourse = libCoursesList.find((course) => course.id === libraryCourseId) ?? libCoursesList[0]
  const libQueryTokens = React.useMemo(() => libTokens(libraryQuery), [libraryQuery])

  // 当前课程的集数分片
  React.useEffect(() => {
    if (tab !== 'library' || libMode !== 'videos' || !libManifest || !libActiveCourse || libManifestError) return
    if (libCourses[libActiveCourse.id] || libCoursePending.current.has(libActiveCourse.id)) return
    libCoursePending.current.add(libActiveCourse.id)
    let alive = true
    fetchJson<VideoCourseFile>(
      `/library/videos/${libActiveCourse.file}?v=${encodeURIComponent(libManifest.generatedAt)}`,
    )
      .then((data) => {
        if (alive) setLibCourses((prev) => ({ ...prev, [libActiveCourse.id]: data.videos }))
      })
      .catch(() => { if (alive) setLibManifestError(true) })
      .finally(() => libCoursePending.current.delete(libActiveCourse.id))
    return () => { alive = false }
  }, [tab, libMode, libManifest, libActiveCourse, libCourses, libManifestError])

  // 搜索视频时补齐其余课程分片
  React.useEffect(() => {
    if (tab !== 'library' || libMode !== 'videos' || !libManifest || libManifestError) return
    if (libQueryTokens.length === 0) return
    for (const course of libManifest.courses) {
      if (libCourses[course.id] || libCoursePending.current.has(course.id)) continue
      libCoursePending.current.add(course.id)
      void fetchJson<VideoCourseFile>(
        `/library/videos/${course.file}?v=${encodeURIComponent(libManifest.generatedAt)}`,
      )
        .then((data) => setLibCourses((prev) => ({ ...prev, [course.id]: data.videos })))
        .catch(() => setLibManifestError(true))
        .finally(() => libCoursePending.current.delete(course.id))
    }
  }, [tab, libMode, libManifest, libQueryTokens, libCourses, libManifestError])

  // 电子书分类目录树
  React.useEffect(() => {
    if (tab !== 'library' || libMode !== 'books' || !libActiveFolder || libTree || libTreeError) return
    let alive = true
    fetchJson<FolderTree>(
      `/library/${libActiveFolder.file}?v=${encodeURIComponent(libIndex?.generatedAt ?? '2')}`,
    )
      .then((data) => { if (alive) setLibTree(data) })
      .catch(() => { if (alive) setLibTreeError(true) })
    return () => { alive = false }
  }, [tab, libMode, libActiveFolder, libTree, libTreeError, libIndex])

  const libNode = libTree ? libNodeAt(libTree.root, libPath) : null

  // 当前目录的文件分片
  React.useEffect(() => {
    if (!libTree || !libNode || libNode.f === 0) { setLibDir(null); return }
    if (libDirError) return
    let alive = true
    setLibDir(null)
    fetchJson<DirPayload>(
      `/library/${libTree.base}/${libNode.i}.json?v=${encodeURIComponent(libIndex?.generatedAt ?? '2')}`,
    )
      .then((data) => { if (alive) setLibDir(data) })
      .catch(() => { if (alive) setLibDirError(true) })
    return () => { alive = false }
  }, [libTree, libNode, libIndex, libDirError])

  React.useEffect(() => { setLibDirLimit(LIB_LIST_LIMIT) }, [libPath, libTree])

  // 电子书搜索：只加载体量最小的当前分类 + 笔记清单
  React.useEffect(() => {
    if (tab !== 'library' || libMode !== 'books' || libQueryTokens.length === 0 || !libIndex) return
    const category = libIndex.categories.find((item) => item.name === libActiveFolder?.name)
    if (category && libBooks?.category !== category.name && !libBooksError && !libBookPending.current.has(category.name)) {
      libBookPending.current.add(category.name)
      setLibBooksError(false)
      void fetchJson<BooksPayload>(
        `/library/${category.file}?v=${encodeURIComponent(libIndex.generatedAt ?? '2')}`,
      )
        .then((data) => setLibBooks(data))
        .catch(() => setLibBooksError(true))
        .finally(() => libBookPending.current.delete(category.name))
    }
    if (!libNotebooks && !libNotesPending.current) {
      libNotesPending.current = true
      void fetchJson<NotebooksPayload>('/library/notebooks.json')
        .then((data) => setLibNotebooks(data))
        .catch(() => { /* 笔记清单可选 */ })
    }
  }, [tab, libMode, libQueryTokens, libIndex, libActiveFolder, libBooks, libBooksError, libNotebooks])

  const libVideoResults = React.useMemo(() => {
    if (!libActiveCourse) return []
    if (libQueryTokens.length === 0) {
      return (libCourses[libActiveCourse.id] ?? []).map((video) => ({ course: libActiveCourse, video }))
    }
    const out: { course: OpenLibraryCourse; video: OpenLibraryVideo }[] = []
    for (const course of libCoursesList) {
      for (const video of libCourses[course.id] ?? []) {
        if (libMatches(`${video.num} ${video.title} ${course.name} ${course.short ?? ''}`, libQueryTokens)) {
          out.push({ course, video })
          if (out.length >= LIB_LIST_LIMIT) break
        }
      }
      if (out.length >= LIB_LIST_LIMIT) break
    }
    return out
  }, [libActiveCourse, libCourses, libCoursesList, libQueryTokens])

  const libVideoLoading = libQueryTokens.length > 0
    && Boolean(libManifest)
    && !libManifestError
    && libCoursesList.some((course) => !libCourses[course.id])

  const libCurrentNode = libTree ? libNodeAt(libTree.root, libPath) : null
  const libChildDirs = libCurrentNode?.d ?? []
  const libDirFiles = libDir?.files ?? []

  const libBookCategory = libIndex?.categories.find((item) => item.name === libActiveFolder?.name)

  const libBookResults = React.useMemo(() => {
    if (libQueryTokens.length === 0) return []
    const scoped = libActiveFolder?.name
    const out: { file: LibraryFile; meta: string; kind: 'pdf' | 'notebook' | 'site' }[] = []
    for (const collection of libBooks?.collections ?? []) {
      for (const file of collection.files) {
        if (!libMatches(`${file.t} ${file.p} ${collection.name}`, libQueryTokens)) continue
        out.push({ file, meta: collection.name, kind: 'pdf' })
        if (out.length >= LIB_LIST_LIMIT) break
      }
      if (out.length >= LIB_LIST_LIMIT) break
    }
    for (const file of libNotebooks?.files ?? []) {
      if (scoped && !file.p.startsWith(`${scoped}/`)) continue
      if (!libMatches(`${file.t} ${file.p}`, libQueryTokens)) continue
      out.push({ file, meta: file.p.split('/').slice(1, -1).join('/'), kind: 'notebook' })
      if (out.length >= LIB_LIST_LIMIT) break
    }
    for (const site of libWeb?.sites ?? []) {
      if (scoped && site.category !== scoped) continue
      if (!libMatches(`${site.name} ${site.dir}`, libQueryTokens)) continue
      out.push({
        file: { t: site.name, p: site.dir, s: site.size, u: site.previewUrl ?? '' },
        meta: site.category,
        kind: 'site',
      })
      if (out.length >= LIB_LIST_LIMIT) break
    }
    return out
  }, [libQueryTokens, libBooks, libNotebooks, libWeb, libActiveFolder])

  const libSiteResults = React.useMemo(() => {
    const sites = libWeb?.sites ?? []
    if (libQueryTokens.length === 0) return sites
    return sites.filter((site) => libMatches(`${site.name} ${site.category} ${site.dir}`, libQueryTokens))
  }, [libWeb, libQueryTokens])

  const chooseLibMode = (mode: LibMode) => {
    setLibMode(mode)
    setLibraryQuery('')
  }
  const chooseLibFolder = (id: string) => {
    setLibFolder(id)
    setLibTree(null)
    setLibTreeError(false)
    setLibDirError(false)
    setLibPath([])
    setLibDir(null)
    setLibBooks(null)
    setLibBooksError(false)
  }
  const openLibFile = (file: LibraryFile, kind: LibReader['kind']) => {
    if (!file.u) return
    setLibReader({ kind, title: file.t, url: file.u, size: file.s })
  }

  const books = React.useMemo<CabinBook[]>(() => {
    if (!posts) return []
    const explicit = collectionsToGroups(collections, posts)
    if (explicit.length > 0) {
      return explicit.slice(0, 8).map((group) => ({
        id: group.slug,
        name: group.name,
        description: group.description,
        posts: group.posts,
        hue: hashHue(group.name),
      }))
    }
    // 没有显式合集时，用文章分类临时充当书架；未分类放最后。
    const uncategorized = t('cabin.uncategorized')
    const byCategory = new Map<string, PostData[]>()
    for (const post of posts) {
      const categories = post.categories.length > 0 ? post.categories : [uncategorized]
      for (const category of categories) {
        const list = byCategory.get(category) ?? []
        list.push(post)
        byCategory.set(category, list)
      }
    }
    return [...byCategory.entries()]
      .sort((a, b) => {
        const aMisc = a[0] === uncategorized ? 1 : 0
        const bMisc = b[0] === uncategorized ? 1 : 0
        return aMisc - bMisc || b[1].length - a[1].length
      })
      .slice(0, 8)
      .map(([name, list]) => ({ id: name, name, posts: list, hue: hashHue(name) }))
  }, [posts, collections, t])

  const selectedIndex = books.length === 0 ? 0 : Math.min(selected, books.length - 1)
  const selectedBook = books[selectedIndex] ?? null

  const cyclePhase = () => {
    setPhase((current) => PHASES[(PHASES.indexOf(current) + 1) % PHASES.length] ?? 'night')
  }
  const cycleWeather = () => {
    setWeather((current) => WEATHERS[(WEATHERS.indexOf(current) + 1) % WEATHERS.length] ?? 'clear')
  }

  const rollFortune = () => {
    if (!posts || posts.length === 0) return
    setTab('fortune')
    if (fortuneTimer.current) window.clearTimeout(fortuneTimer.current)
    setFortune(null)
    setRolling(true)
    fortuneTimer.current = window.setTimeout(() => {
      const picked = posts[Math.floor(Math.random() * posts.length)] ?? null
      setFortune(picked)
      setRolling(false)
      if (picked && lifeRef.current) {
        const current = lifeRef.current
        const next = applyFortuneBuff(current, picked.slug, Date.now())
        if (next !== current) {
          lifeRef.current = next
          setLife(next)
          saveCabinLife(next)
        }
      }
    }, 620)
  }

  // 随机取一条猫猫台词，并避开上一次刚说过的那条。
  const pickCatLine = (keys: readonly string[]) => {
    let index = Math.floor(Math.random() * keys.length)
    if (keys.length > 1 && index === lastCatLine.current) index = (index + 1) % keys.length
    lastCatLine.current = index
    return t(keys[index] ?? keys[0] ?? '')
  }

  // ── 《miso 的小屋》日常层：所有变更走纯函数，再写回 localStorage ──
  const commitLife = React.useCallback((next: CabinLifeState) => {
    lifeRef.current = next
    setLife(next)
    saveCabinLife(next)
  }, [])

  const flashLifeNotice = React.useCallback((message: string) => {
    setLifeNotice(message)
    if (lifeNoticeTimer.current) window.clearTimeout(lifeNoticeTimer.current)
    lifeNoticeTimer.current = window.setTimeout(() => setLifeNotice(''), 4200)
  }, [])

  const lifeReason = React.useCallback((reason?: string) => t(`cabin.life.reason.${reason ?? 'already'}`), [t])

  const doFeed = (): CabinLifeActionResult => {
    const now = Date.now()
    const current = lifeRef.current ?? loadCabinLife(null, now)
    const result = feedMiso(current, now)
    if (!result.ok) {
      flashLifeNotice(lifeReason(result.reason))
      return result
    }
    commitLife(result.state)
    const today = localDayKey(new Date(now))
    const memory = catMemory.current
    if (memory.fed !== today) {
      memory.fed = today
      writeCatMemory(memory)
    }
    setCatFedToday(true)
    setFish({ id: now, x: 18 + Math.random() * 64 })
    setBubble(t('cabin.pet.nom'))
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
    bubbleTimer.current = window.setTimeout(() => setBubble(''), 1900)
    flashLifeNotice(t('cabin.life.notice.fed'))
    return result
  }

  const doTea = (): CabinLifeActionResult => {
    const now = Date.now()
    const current = lifeRef.current ?? loadCabinLife(null, now)
    const result = brewTea(current, now)
    if (!result.ok) {
      flashLifeNotice(lifeReason(result.reason))
      return result
    }
    commitLife(result.state)
    setTeaSignal((value) => value + 1)
    setBubble(t('cabin.pet.line.4'))
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
    bubbleTimer.current = window.setTimeout(() => setBubble(''), 1900)
    flashLifeNotice(t('cabin.life.notice.tea'))
    return result
  }

  const doPinNote = (): CabinLifeActionResult => {
    const now = Date.now()
    const current = lifeRef.current ?? loadCabinLife(null, now)
    const result = pinNote(current, note, now)
    if (!result.ok) {
      flashLifeNotice(lifeReason(result.reason))
      return result
    }
    commitLife(result.state)
    saveLocalState(NOTE_KEY, note)
    setNoteSaved(true)
    flashLifeNotice(t('cabin.life.notice.note'))
    return result
  }

  const doUpgrade = (key: CabinLifeUpgradeKey): CabinLifeActionResult => {
    const now = Date.now()
    const current = lifeRef.current ?? loadCabinLife(null, now)
    const result = upgradeCabinLife(current, key, now)
    if (!result.ok) {
      flashLifeNotice(lifeReason(result.reason))
      return result
    }
    commitLife(result.state)
    flashLifeNotice(t('cabin.life.notice.upgrade', {
      name: t(`cabin.life.upgrade.${key}`),
      level: result.state.upgrades[key],
    }))
    return result
  }

  const handleRunnerFinish = React.useCallback((score: number, fishCaught: number) => {
    const current = lifeRef.current ?? loadCabinLife()
    const result = recordLoafRun(current, score, Date.now(), fishCaught)
    commitLife(result.state)
    if (result.total > 0) {
      const parts = (['fish', 'tea', 'paper'] as const)
        .filter((key) => result.gained[key] > 0)
        .map((key) => `${result.gained[key]} ${t(`cabin.life.res.${key}`)}`)
        .join(' · ')
      flashLifeNotice(t('cabin.life.notice.loaf', { n: result.total, detail: parts }))
      setOut([`loaf run: score ${score}${fishCaught > 0 ? ` · fish ${fishCaught}` : ''} · +${parts}`])
    }
  }, [commitLife, flashLifeNotice, t])

  const selectCatView = (view: 'pixel' | '3d') => {
    setCatView(view)
    try { window.localStorage.setItem('sg.cabin.cat.view', view) } catch { /* 隐私模式忽略 */ }
  }

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem('sg.cabin.cat.view')
      if (saved === 'pixel' || saved === '3d') setCatView(saved)
    } catch { /* 隐私模式忽略 */ }
  }, [])

  const toggleCatNap = () => {
    const fallingAsleep = catMood !== 'sleep'
    setCatMood(fallingAsleep ? 'sleep' : 'idle')
    setFace(null)
    if (fallingAsleep) {
      setPurring(false)
      if (petTimer.current) window.clearTimeout(petTimer.current)
    }
  }

  const hoverCat = (hovering: boolean) => {
    if (hovering) {
      if (!purring && face !== 'cry' && face !== 'sad') setFace('owo')
    } else if (face === 'owo') {
      setFace(null)
    }
  }

  const petCat = () => {
    const now = Date.now()
    lastActivity.current = now
    const currentLife = lifeRef.current
    if (currentLife) {
      const patted = patMiso(currentLife, now)
      if (patted !== currentLife) commitLife(patted)
    }
    setFace(null)
    if (now - pokeAt.current < 1400) pokeCount.current += 1
    else pokeCount.current = 1
    pokeAt.current = now
    if (pokeCount.current >= 5) {
      pokeCount.current = 0
      setPurring(false)
      setCatMood('idle')
      setFace('cry')
      setBubble(pickCatLine(CAT_ANGRY_KEYS))
      buzz([10, 30, 10])
      if (petTimer.current) window.clearTimeout(petTimer.current)
      if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
      bubbleTimer.current = window.setTimeout(() => setBubble(''), 2200)
      if (faceTimer.current) window.clearTimeout(faceTimer.current)
      faceTimer.current = window.setTimeout(() => setFace(null), 2200)
      return
    }
    buzz(16)
    setFace('poke')
    if (faceTimer.current) window.clearTimeout(faceTimer.current)
    faceTimer.current = window.setTimeout(() => setFace(null), 520)
    setPurring(true)
    setCatMood('purr')
    setPetCount((value) => value + 1)
    setBubble(pickCatLine(CAT_LINE_KEYS))
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
    bubbleTimer.current = window.setTimeout(() => setBubble(''), 1900)
    const batch = [0, 1, 2].map(() => {
      const id = ++heartSeq.current
      const dx = (Math.random() * 2 - 1) * 22
      heartTimers.current.push(window.setTimeout(() => {
        setHearts((current) => current.filter((heart) => heart.id !== id))
      }, 1100))
      return { id, dx }
    })
    setHearts((current) => [...current.slice(-6), ...batch])
    if (petTimer.current) window.clearTimeout(petTimer.current)
    petTimer.current = window.setTimeout(() => {
      setPurring(false)
      setCatMood('idle')
    }, 2400)
  }

  const saveNote = React.useCallback((value: string) => {
    // 本地立即生效，1.5s 防抖后按账号同步到其他设备。
    saveLocalState(NOTE_KEY, value)
    setNoteSaved(true)
  }, [])

  const updateNote = (value: string) => {
    setNote(value)
    setNoteSaved(false)
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => saveNote(value), 400)
  }

  // ── 环境音：WebAudio 生成的低频风声 + 轻垫音，必须在用户手势里启动 ──
  const toggleSound = async () => {
    const audio = audioRef.current
    if (sound && audio) {
      audio.master.gain.cancelScheduledValues(audio.ctx.currentTime)
      audio.master.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.12)
      setSound(false)
      return
    }
    try {
      let current = audioRef.current
      if (!current) {
        const Ctor = window.AudioContext
        if (!Ctor) return
        const ctx = new Ctor()
        const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate)
        const data = buffer.getChannelData(0)
        let last = 0
        for (let i = 0; i < data.length; i += 1) {
          last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02
          data[i] = last * 3.2
        }
        const noise = ctx.createBufferSource()
        noise.buffer = buffer
        noise.loop = true
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = 480
        filter.Q.value = 0.7
        const noiseGain = ctx.createGain()
        noiseGain.gain.value = 0.3
        noise.connect(filter)
        filter.connect(noiseGain)

        const padGain = ctx.createGain()
        padGain.gain.value = 0.05
        const oscillatorA = ctx.createOscillator()
        oscillatorA.type = 'sine'
        oscillatorA.frequency.value = 110
        const oscillatorB = ctx.createOscillator()
        oscillatorB.type = 'sine'
        oscillatorB.frequency.value = 164.81
        oscillatorA.connect(padGain)
        oscillatorB.connect(padGain)

        const master = ctx.createGain()
        master.gain.value = 0
        noiseGain.connect(master)
        padGain.connect(master)
        master.connect(ctx.destination)

        noise.start()
        oscillatorA.start()
        oscillatorB.start()
        current = { ctx, master }
        audioRef.current = current
      }
      await current.ctx.resume()
      current.master.gain.cancelScheduledValues(current.ctx.currentTime)
      current.master.gain.setTargetAtTime(0.14, current.ctx.currentTime, 0.4)
      setSound(true)
    } catch {
      setSound(false)
    }
  }

  // ── 终端手感：震动、边框闪一下、光标移动与命令补全 ──
  const buzz = (duration: number | number[] = 8) => {
    try { navigator.vibrate?.(duration) } catch { /* 设备不支持震动 */ }
  }

  const sendPulse = () => {
    setPulse(true)
    if (pulseTimer.current) window.clearTimeout(pulseTimer.current)
    pulseTimer.current = window.setTimeout(() => setPulse(false), 220)
  }

  const historyStep = (direction: -1 | 1) => {
    inputRef.current?.focus()
    if (history.length === 0) return
    if (direction < 0) {
      const next = histIndex < 0 ? history.length - 1 : Math.max(0, histIndex - 1)
      setHistIndex(next)
      setInput(history[next] ?? '')
      return
    }
    if (histIndex < 0) return
    const next = histIndex + 1
    if (next >= history.length) {
      setHistIndex(-1)
      setInput('')
    } else {
      setHistIndex(next)
      setInput(history[next] ?? '')
    }
  }

  const completeCommand = () => {
    const prefix = input.trim()
    const hit = COMMANDS.find((command) => command.startsWith(prefix) && command !== prefix)
    if (hit) {
      setInput(`${hit} `)
      inputRef.current?.focus()
    }
  }

  const insertAtCursor = (text: string) => {
    const element = inputRef.current
    if (!element) {
      setInput(input + text)
      return
    }
    const start = element.selectionStart ?? input.length
    const end = element.selectionEnd ?? start
    const next = input.slice(0, start) + text + input.slice(end)
    setInput(next)
    window.requestAnimationFrame(() => {
      element.focus()
      const caret = start + text.length
      element.setSelectionRange(caret, caret)
    })
  }

  const nudgeCaret = (delta: number) => {
    const element = inputRef.current
    if (!element) return
    element.focus()
    const caret = Math.max(0, Math.min(input.length, (element.selectionStart ?? input.length) + delta))
    element.setSelectionRange(caret, caret)
  }

  const moveCaret = (edge: 'home' | 'end') => {
    const element = inputRef.current
    if (!element) return
    element.focus()
    const caret = edge === 'home' ? 0 : input.length
    element.setSelectionRange(caret, caret)
  }

  // 触屏设备不主动聚焦命令输入框；已有焦点时顺手收起软键盘。
  const focusPromptIfDesktop = () => {
    if (window.matchMedia?.('(pointer: fine)').matches) {
      inputRef.current?.focus()
      return
    }
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body) active.blur()
  }

  const focusPrompt = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('a,button,input,textarea,select')) return
    focusPromptIfDesktop()
  }

  // 左右滑动切换面板，像终端软件里滑动切换会话。
  const onTermTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    if (touch) touchStart.current = { x: touch.clientX, y: touch.clientY }
  }

  const onTermTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    if (!touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return
    const index = TABS.indexOf(tab)
    const next = dx < 0
      ? (index + 1) % TABS.length
      : (index - 1 + TABS.length) % TABS.length
    const target = TABS[next]
    if (target) {
      setTab(target)
      buzz(6)
    }
  }

  const runCommand = (raw: string) => {
    const line = raw.trim()
    if (!line) return
    lastActivity.current = Date.now()
    setFace((current) => (current === 'sad' ? null : current))
    buzz(6)
    sendPulse()
    setHistory((current) => [...current, line].slice(-50))
    setHistIndex(-1)
    setInput('')
    const parts = line.split(/\s+/)
    const cmd = (parts[0] ?? '').toLowerCase()
    const arg = parts.slice(1).join(' ').toLowerCase()
    const say = (...lines: string[]) => setOut(lines.slice(0, 16))

    // vim 彩蛋：进入后只能用 :q! / :wq / :q 或 Esc 离开，其他输入都是经典的 E37。
    if (vimMode) {
      if (line === ':q!' || line === ':wq' || line === ':q') {
        setVimMode(false)
        say('~ back to the cabin.')
      } else {
        say('E37: No write since last change (add ! to override)')
      }
      focusPromptIfDesktop()
      return
    }

    switch (cmd) {
      case 'help':
        say(
          'commands:',
          '  ls ................ list collections',
          '  open <n|name> ...... open a collection',
          '  fortune ............ let the crystal ball pick',
          '  pet | cat .......... pet miso',
          '  cat --faces ........ kaomoji moods',
          '  game ............... loaf run mini-game',
          '  feed ............... give miso a fish (daily life)',
          '  life | loaf ........ miso daily life & resources',
          '  diary .............. recent miso diary',
          '  pin ................ pin today note (1 paper)',
          '  hack | gate ........ hack the cabin puzzle',
          '  note [text] ........ scratchpad / append',
          '  weather|time|lamp|sound  toggle ambience',
          '  nyan|matrix|sl|cowsay .... linux classics',
          '  vim|git|rm|man|ping  classic traps',
          '  library ............ open the OSCA shelf',
          '  neofetch ........... system info',
          '  ⌘K ................. command palette',
        )
        break
      case 'ls': {
        if (books.length === 0) { say('no collections found.'); break }
        say(...books.map((book, index) => `  ${String(index + 1).padStart(2, '0')}  ${book.name}  ·  ${book.posts.length} posts`))
        break
      }
      case 'open': {
        if (books.length === 0) { say('no collections found.'); break }
        const index = Number(arg)
        const hit = Number.isFinite(index) && index > 0
          ? books[index - 1]
          : books.find((book) => book.name.toLowerCase().includes(arg) || book.id.toLowerCase().includes(arg))
        if (!hit) { say(`open: '${arg}' not found. try ls.`); break }
        setSelected(books.indexOf(hit))
        setTab('books')
        say(`open ${hit.name} — ${hit.posts.length} posts`)
        break
      }
      case 'books':
        setTab('books')
        say('switched to books.')
        break
      case 'library':
      case 'lib':
        setTab('library')
        say('opened ~/cabin/library')
        break
      case 'fortune':
        rollFortune()
        say('$ fortune --from ~/cabin/books')
        break
      case 'life':
      case 'loaf': {
        setTab('life')
        const current = lifeRef.current
        if (!current) { say('loading ~/cabin/miso-life ...'); break }
        say(
          `miso life: fish ${current.counters.fish} · tea ${current.counters.tea} · paper ${current.counters.paper} · bond ${current.counters.affection}%`,
          `today: feed ${current.daily.fedDay === todayKey ? 'done' : 'todo'} · tea ${current.daily.teaDay === todayKey ? 'done' : 'todo'} · note ${current.daily.noteDay === todayKey ? 'done' : 'todo'}`,
        )
        break
      }
      case 'diary': {
        setTab('life')
        const current = lifeRef.current
        if (!current || current.diary.length === 0) { say('miso diary is empty.'); break }
        say(...current.diary.slice(-8).reverse().map((entry) => `  ${entry.day}  ${t(`cabin.life.event.${entry.eventId}`)}`))
        break
      }
      case 'pin': {
        const result = doPinNote()
        if (result.ok) say('note pinned on the board. miso will step on it tomorrow.')
        else say(`pin: ${lifeReason(result.reason)}`)
        break
      }
      case 'hack':
      case 'gate':
        setTab('hack')
        say(hackCompleted ? 'opened ~/cabin/gate — access already granted.' : 'connecting to ~/cabin/gate ...')
        break
      case 'weather': {
        if (WEATHERS.includes(arg as Weather)) {
          setWeather(arg as Weather)
          say(`weather set to ${arg}.`)
        } else {
          cycleWeather()
          say('weather cycled. use: weather clear|rain|snow')
        }
        break
      }
      case 'time': {
        if (PHASES.includes(arg as Phase)) {
          setPhase(arg as Phase)
          say(`time set to ${arg}.`)
        } else {
          cyclePhase()
          say('time cycled. use: time dawn|day|dusk|night')
        }
        break
      }
      case 'lamp':
        setLamp((value) => !value)
        say(`lamp ${lamp ? 'off' : 'on'}.`)
        break

      case 'sound':
        void toggleSound()
        say(`ambience ${sound ? 'off' : 'on'}.`)
        break
      case 'zen':
      case 'full':
      case 'panorama':
        setZen((value) => !value)
        say(`focus mode ${zen ? 'off' : 'on'}.`)
        break
      case 'owo':
      case 'qwq':
        setFace('owo')
        setBubble('OwO')
        buzz(10)
        say('OwO')
        if (faceTimer.current) window.clearTimeout(faceTimer.current)
        faceTimer.current = window.setTimeout(() => setFace(null), 1600)
        if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
        bubbleTimer.current = window.setTimeout(() => setBubble(''), 1600)
        break
      case 'debug':
        setDebug((value) => !value)
        say(`debug ${debug ? 'off' : 'on'}.`)
        break
      case 'game':
        setGameOpen(true)
        say('loading ~/cabin/loaf-run ...')
        break
      case 'nyan':
        if (nyan) {
          setNyan(false)
          say('nyan cat went home.')
          break
        }
        setNyan(true)
        setNyanFrame(0)
        setFace('owo')
        setBubble('nyaaaa!')
        buzz([8, 20, 8])
        say('nyan nyan nyan nyan nyan')
        if (faceTimer.current) window.clearTimeout(faceTimer.current)
        faceTimer.current = window.setTimeout(() => setFace(null), 1800)
        if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current)
        bubbleTimer.current = window.setTimeout(() => setBubble(''), 1800)
        if (nyanTimer.current) window.clearTimeout(nyanTimer.current)
        nyanTimer.current = window.setTimeout(() => setNyan(false), 12000)
        break
      case 'matrix':
        setMatrix((value) => !value)
        say(`matrix ${matrix ? 'off' : 'on'}.`)
        break
      case 'sl':
        setTrain(true)
        say('sl: you probably meant ls. the train is already late.')
        if (trainTimer.current) window.clearTimeout(trainTimer.current)
        trainTimer.current = window.setTimeout(() => setTrain(false), 6000)
        break
      case 'cowsay': {
        const text = parts.slice(1).join(' ') || 'moo. type help if you are lost.'
        const bar = '_'.repeat(Math.min(text.length, 40) + 2)
        say(
          ` ${bar}`,
          `< ${text} >`,
          ` ${'-'.repeat(Math.min(text.length, 40) + 2)}`,
          '        \\   ^__^',
          '         \\  (oo)\\_______',
          '            (__)\\       )\\/\\',
          '                ||----w |',
          '                ||     ||',
        )
        break
      }
      case 'note':
        if (arg) {
          const next = note ? `${note}\n${parts.slice(1).join(' ')}` : parts.slice(1).join(' ')
          updateNote(next)
          setTab('note')
          say('note appended.')
        } else {
          setTab('note')
          say('opened ~/cabin/notes/today.md')
        }
        break
      case 'pet':
      case 'cat':
        if (parts[1] === '--faces') {
          say('idle  (=^･ω･^=)\nsleep (=－ω－=)\npurr  (=^ω^=)\nowo   (=OωO=)\ncry   (=；ω；=)')
          break
        }
        petCat()
        say('miso purrs.')
        break
      case 'feed': {
        const result = doFeed()
        if (result.ok) say('dropped a fish on the floor. miso approves.')
        else say(`feed: ${lifeReason(result.reason)}`)
        break
      }
      case 'neofetch':
        say(
          '   /\\_/\\    visitor@syntax-garden',
          '  ( o.o )   OS      Syntax Garden / Workers',
          '   > ^ <    shell   miso-sh 1.1',
          `  /|   |\\   books   ${books.length} collections`,
          `             posts   ${posts?.length ?? 0}`,
          `             mood    ${purring ? 'purring' : catMood}`,
        )
        break
      case 'pwd':
        say('/home/visitor/cabin')
        break
      case 'cd':
        say(arg && arg !== '~' && arg !== '/home/visitor/cabin'
          ? `cd: no such file or directory: ${parts.slice(1).join(' ')}`
          : 'you are already home.')
        break
      case 'echo':
        say(parts.slice(1).join(' '))
        break
      case 'date':
        say(new Date().toString())
        break
      case 'uptime': {
        const first = catMemory.current.first
        const days = first ? Math.max(1, dayGap(first, localDayKey()) + 1) : 1
        say(`up ${days} days, 1 cat, load average: 0.00, 0.01, 0.42`)
        break
      }
      case 'uname':
        say(`MisoOS cabin 1.1 miso-sh ${arg.includes('-a') ? 'x86_64 PawPC' : 'x86_64'}`)
        break
      case 'history':
        say(...(history.length > 0
          ? history.slice(-12).map((item, index) => `  ${String(index + 1).padStart(2, '0')}  ${item}`)
          : ['no history yet.']))
        break
      case 'rm':
        if (arg.includes('/') || /(^|\s)-[rf]{1,2}(\s|$)/.test(arg)) {
          say('rm: refusing to remove that.', 'the cabin is read-only, and miso is watching.')
        } else {
          say(`rm: ${parts.slice(1).join(' ') || 'nothing'}: permission denied. this is a museum.`)
        }
        break
      case 'vim':
      case 'vi':
      case 'nvim':
        setVimMode(true)
        say('~ entered vim. good luck leaving.', '  :q!  or  Esc')
        break
      case 'git': {
        const sub = parts[1] ?? 'status'
        if (sub === 'status') {
          say('On branch main', 'nothing to commit, working tree clean (miso is napping).')
        } else if (sub === 'log') {
          say('* 9f2c1a7 feat(cabin): wake the cat', '* 3b8d0e1 fix(loaf): stop eating the keyboard', '* 42a0c0d docs: add more fish')
        } else if (sub === 'commit') {
          say('[main 7c1a9e2] your feelings', ' 1 file changed: your heart. 1 insertion(+), 0 deletions(-)')
        } else if (sub === 'push') {
          say('Everything up-to-date. the cat refuses to be pushed.')
        } else if (sub === 'pull') {
          say('Already up to date. the fish is still on the floor.')
        } else {
          say(`git: '${sub}' is not a git command. see 'git --help'.`)
        }
        break
      }
      case 'man': {
        const page = parts[1]
        if (!page) {
          say('What manual page do you want?')
        } else if (page === 'miso' || page === 'cat') {
          say(
            'MISO(1)                 Cabin Manual                MISO(1)',
            '',
            'NAME',
            '       miso - a cat loaf with admin privileges',
            '',
            'OPTIONS',
            '       pet      receive purrs',
            '       feed     deploy exactly one fish',
            '       sleep    do not disturb',
          )
        } else {
          say(`No manual entry for ${page}`)
        }
        break
      }
      case 'ping':
        say(
          `PING ${parts.slice(1).join(' ') || 'miso'} (127.0.0.1): 56 data bytes`,
          '64 bytes from miso: icmp_seq=0 ttl=64 time=0.42 ms',
          '64 bytes from miso: icmp_seq=1 ttl=64 time=0.37 ms',
          '1 cat transmitted, 1 purred, 0.0% packet loss',
        )
        break
      case 'curl':
        say(`curl: (6) Could not resolve host: ${parts.slice(1).join(' ') || 'internet'}`, 'the cabin has no windows.')
        break
      case 'coffee':
        say("HTTP 418 I'm a teapot. try 'tea'.")
        break
      case 'tea': {
        const result = doTea()
        if (result.ok) say('brewing… miso approves.')
        else say(`tea: ${lifeReason(result.reason)}`)
        break
      }
      case 'top':
        say('PID   USER      %CPU  COMMAND', '1     visitor   12.0  reading', '42    miso      99.0  sleeping')
        break
      case 'clear':
        setOut([])
        break
      case 'reset':
        setTab('books')
        setSelected(0)
        setOut(['view reset.'])
        break
      case 'whoami':
        say(hackCompleted
          ? 'visitor@admin-preview — keeper of the cabin. (cabin gate verified)'
          : 'visitor@admin-preview — keeper of the cabin.')
        break
      case 'sudo': {
        const rest = parts.slice(1).join(' ').toLowerCase()
        if (rest === 'make me a sandwich') {
          say('okay.')
        } else if (rest.includes('rm -rf')) {
          say('your wish is my command.', '...just kidding. the cat needs this room.')
        } else {
          say('visitor is not in the sudoers file.', 'this incident has been reported to miso.')
        }
        break
      }
      case 'exit':
        say('nice try. the cat is staying.')
        break
      default:
        say(`command not found: ${cmd}`, 'type help to see what lives here.')
    }
    focusPromptIfDesktop()
  }

  const onPromptKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // 粘滞修饰键：CTRL / ALT 点亮后，下一个按键按终端快捷键处理。
    if (stickyMod !== 'none') {
      const key = event.key.toLowerCase()
      let consumed = false
      if (stickyMod === 'ctrl') {
        if (key === 'k') {
          event.preventDefault()
          setPaletteOpen(true)
          setPaletteQuery('')
          setPaletteIndex(0)
          consumed = true
        } else if (key === 'u' || key === 'c') {
          event.preventDefault()
          setInput('')
          consumed = true
        } else if (key === 'l') {
          event.preventDefault()
          setOut([])
          consumed = true
        }
      } else if (stickyMod === 'alt' && ['1', '2', '3', '4', '5'].includes(key)) {
        event.preventDefault()
        const target = TABS[Number(key) - 1]
        if (target) setTab(target)
        consumed = true
      }
      setStickyMod('none')
      if (consumed) return
    }
    if (event.key === 'Escape') { setInput(''); setVimMode(false); return }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'u') {
      event.preventDefault()
      setInput('')
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      completeCommand()
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      historyStep(-1)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      historyStep(1)
    }
  }

  const activeMood: CatMood = face ?? (purring ? 'purr' : catMood)
  const catFace = activeMood === 'idle' && catBlink ? '(=－ω－=)' : CAT_FACE[activeMood]
  const petEmoji = activeMood === 'sleep' ? 'zZ'
    : activeMood === 'purr' ? '♥'
      : activeMood === 'poke' ? '!'
        : activeMood === 'cry' ? '; ;'
          : ''
  const purrLevel = Math.min(100, 18 + petCount * 11)
  const moodLevel = Math.min(100, 52 + petCount * 6)
  const catLevel = 1 + Math.floor(petCount / 8)
  const noteLines = Math.max(note.split('\n').length, 12)
  const ghost = input && !input.includes(' ')
    ? COMMANDS.find((command) => command.startsWith(input.trim()) && command !== input.trim())
    : undefined
  const fortuneTodayBuff = life?.daily.fortuneBuff?.day === todayKey ? life.daily.fortuneBuff.kind : null
  const teaBuffActive = life?.daily.teaDay === todayKey

  const paletteEntries: PaletteEntry[] = [
    { group: 'view', label: 'books', hint: '0', run: () => setTab('books') },
    { group: 'view', label: 'library', hint: '1', run: () => setTab('library') },
    { group: 'view', label: 'pet miso', hint: '2', run: () => setTab('pet') },
    { group: 'view', label: 'miso life', hint: '3', run: () => setTab('life') },
    { group: 'view', label: 'fortune', hint: '4', run: () => rollFortune() },
    { group: 'view', label: 'hack the cabin', hint: '5', run: () => setTab('hack') },
    { group: 'view', label: 'note', hint: '6', run: () => setTab('note') },
    { group: 'action', label: 'ls', hint: 'list collections', run: () => runCommand('ls') },
    { group: 'action', label: 'open 1', hint: 'first collection', run: () => runCommand('open 1') },
    { group: 'action', label: 'fortune', hint: 'draw a post', run: () => runCommand('fortune') },
    { group: 'action', label: 'pet', hint: 'pet miso', run: () => runCommand('pet') },
    { group: 'action', label: 'feed', hint: 'give miso a fish', run: () => runCommand('feed') },
    { group: 'action', label: 'tea', hint: 'brew tea (daily buff)', run: () => runCommand('tea') },
    { group: 'action', label: 'pin note', hint: 'pin today note', run: () => runCommand('pin') },
    { group: 'action', label: 'diary', hint: 'miso diary', run: () => runCommand('diary') },
    { group: 'action', label: 'hack', hint: 'cabin gate puzzle', run: () => runCommand('hack') },
    { group: 'action', label: 'owo', hint: 'say hi to miso', run: () => runCommand('owo') },
    { group: 'action', label: 'debug', hint: 'inspect state', run: () => runCommand('debug') },
    { group: 'fun', label: 'loaf run', hint: 'mini-game', run: () => runCommand('game') },
    { group: 'fun', label: 'nyan cat', hint: 'rainbow cat', run: () => runCommand('nyan') },
    { group: 'fun', label: 'matrix', hint: 'digital rain', run: () => runCommand('matrix') },
    { group: 'fun', label: 'sl', hint: 'a train passes', run: () => runCommand('sl') },
    { group: 'fun', label: 'cowsay', hint: 'wisdom from a cow', run: () => runCommand('cowsay') },
    { group: 'fun', label: 'vim', hint: 'do not enter', run: () => runCommand('vim') },
    { group: 'fun', label: 'git status', hint: 'clean tree', run: () => runCommand('git status') },
    { group: 'fun', label: 'rm -rf /', hint: 'please do not', run: () => runCommand('rm -rf /') },
    { group: 'fun', label: 'man miso', hint: 'cat manual', run: () => runCommand('man miso') },
    { group: 'fun', label: 'ping miso', hint: '0% loss', run: () => runCommand('ping miso') },
    { group: 'action', label: 'note', hint: 'scratchpad', run: () => runCommand('note') },
    { group: 'action', label: 'neofetch', hint: 'system info', run: () => runCommand('neofetch') },
    { group: 'action', label: 'weather', hint: 'cycle', run: () => runCommand('weather') },
    { group: 'action', label: 'time', hint: 'cycle', run: () => runCommand('time') },
    { group: 'action', label: 'lamp', hint: 'toggle', run: () => runCommand('lamp') },

    { group: 'action', label: 'sound', hint: 'toggle', run: () => runCommand('sound') },
    { group: 'action', label: 'zen', hint: 'focus mode', run: () => runCommand('zen') },
    { group: 'action', label: 'reset', hint: 'reset view', run: () => runCommand('reset') },
    ...books.map((book, index) => ({
      group: 'collection',
      label: book.name,
      hint: `open ${index + 1}`,
      run: () => {
        setSelected(index)
        setTab('books')
        setOut([`open ${book.name} — ${book.posts.length} posts`])
      },
    })),
  ]
  const paletteMatches = paletteQuery.trim()
    ? paletteEntries.filter((entry) => `${entry.group} ${entry.label} ${entry.hint}`.toLowerCase().includes(paletteQuery.trim().toLowerCase()))
    : paletteEntries
  const activePaletteIndex = Math.min(paletteIndex, Math.max(0, paletteMatches.length - 1))

  const closePalette = () => {
    setPaletteOpen(false)
    setPaletteQuery('')
    setPaletteIndex(0)
    window.setTimeout(() => focusPromptIfDesktop(), 40)
  }

  const choosePalette = (entry: PaletteEntry) => {
    setPaletteOpen(false)
    setPaletteQuery('')
    setPaletteIndex(0)
    entry.run()
  }

  const onPaletteKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); closePalette(); return }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setPaletteIndex(paletteMatches.length === 0 ? 0 : (activePaletteIndex + 1) % paletteMatches.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setPaletteIndex(paletteMatches.length === 0 ? 0 : (activePaletteIndex - 1 + paletteMatches.length) % paletteMatches.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const entry = paletteMatches[activePaletteIndex]
      if (entry) choosePalette(entry)
    }
  }

  return (
    <div className={`cabin-page cabin-tui phase-${phase}${lamp ? '' : ' lamp-off'}${zen ? ' zen' : ''}${debug ? ' debug' : ''}${nyan ? ' nyan-on' : ''}${pulse ? ' is-pulse' : ''}${paletteOpen ? ' palette-open' : ''}`}>
      <header className="cabin-head">
        <div>
          <span className="cabin-badge"><Sparkles size={12} />{t('cabin.badge')}</span>
          <h1>{t('cabin.title')}</h1>
          <p>{t('cabin.intro')}</p>
        </div>
      </header>

      <div
        className="cabin-term"
        role="region"
        aria-label={t('cabin.room.aria')}
      >
        <div className="cabin-term-bar">
          <span className="cabin-term-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="cabin-term-title">visitor@syntax-garden: ~/cabin</span>
          <span className="cabin-term-actions">
            <button
              type="button"
              className="cabin-term-kbd"
              onClick={() => { setPaletteOpen(true); setPaletteQuery(''); setPaletteIndex(0) }}
              aria-label={t('cabin.tui.palette.open')}
              title={t('cabin.tui.palette.open')}
            >
              <span aria-hidden="true">⌘</span>K
            </button>
            <button
              type="button"
              className="cabin-term-kbd"
              onClick={() => setZen((value) => !value)}
              aria-label={t('cabin.tui.zen')}
              title={t('cabin.tui.zen')}
            >
              {zen ? '⤡' : '⛶'}
            </button>
          </span>
          <span className="cabin-term-chip">bash</span>
        </div>

        <div className="cabin-term-tabs" role="tablist" aria-label={t('cabin.toolbar')}>
          {TABS.map((item, index) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={`cabin-term-tab${tab === item ? ' is-active' : ''}`}
              onClick={() => { setTab(item); focusPromptIfDesktop() }}
            >
              <span className="cabin-term-tab-index">{index}</span>
              {t(`cabin.tui.${item}`)}
              {item === 'pet' && <span className="cabin-term-tab-3d">3D</span>}
              {item === 'note' && note && <span className="cabin-term-tab-dirty">*</span>}
            </button>
          ))}
          <span className="cabin-term-tab-fill" />
          <span className="cabin-term-tab-clock" aria-hidden="true">{clock}</span>
        </div>

        {!bootDone ? (
          <div className="cabin-term-boot" onClick={() => setBootDone(true)} role="presentation">
            <div className="cabin-term-boot-lines" aria-live="polite">
              {BOOT_LINES.slice(0, bootStep + 1).map((line) => (
                <p key={line} className={line.startsWith('$') ? 'is-cmd' : ''}>{line}</p>
              ))}
              <span className="cabin-term-caret is-boot" aria-hidden="true">▊</span>
            </div>
            <button type="button" className="cabin-term-skip" onClick={() => setBootDone(true)}>skip</button>
          </div>
        ) : (
          <div
            className="cabin-term-body"
            onMouseDown={focusPrompt}
            onTouchStart={onTermTouchStart}
            onTouchEnd={onTermTouchEnd}
          >
            <aside className="cabin-term-rail" aria-label={t('cabin.tui.explorer')}>
              <div className="cabin-rail-head">{t('cabin.tui.explorer')}</div>
              <div className="cabin-rail-tree">
                <div className="cabin-rail-root">▾ CABIN</div>
                <button
                  type="button"
                  className={`cabin-rail-item${tab === 'library' ? ' is-active' : ''}`}
                  onClick={() => { setTab('library'); focusPromptIfDesktop() }}
                >
                  <span className="cabin-rail-glyph">▸</span>
                  <span className="cabin-rail-name">library/</span>
                  <span className="cabin-rail-count">{libManifest?.stats.videos ?? 0}</span>
                </button>
                {books.map((book, index) => (
                  <button
                    key={book.id}
                    type="button"
                    className={`cabin-rail-item${tab === 'books' && index === selectedIndex ? ' is-active' : ''}`}
                    onClick={() => { setSelected(index); setTab('books'); focusPromptIfDesktop() }}
                  >
                    <span className="cabin-rail-glyph" style={{ color: `hsl(${book.hue} 62% 64%)` }}>▸</span>
                    <span className="cabin-rail-name">{book.name}</span>
                    <span className="cabin-rail-count">{book.posts.length}</span>
                  </button>
                ))}
                {books.length === 0 && <p className="cabin-rail-empty">{posts === null ? t('cabin.loading') : t('cabin.empty')}</p>}

                <div className="cabin-rail-root">▾ SYSTEM</div>
                <button type="button" className={`cabin-rail-item is-toggle${lamp ? ' on' : ''}`} onClick={() => setLamp((value) => !value)}>
                  <span className="cabin-rail-box">{lamp ? '■' : '□'}</span>
                  <span className="cabin-rail-name">{t('cabin.lamp.short')}</span>
                  <span className="cabin-rail-count">{lamp ? 'on' : 'off'}</span>
                </button>
                <button type="button" className={`cabin-rail-item is-toggle${sound ? ' on' : ''}`} onClick={() => void toggleSound()}>
                  <span className="cabin-rail-box">{sound ? '■' : '□'}</span>
                  <span className="cabin-rail-name">{t('cabin.tui.sound')}</span>
                  <span className="cabin-rail-count">{sound ? 'on' : 'off'}</span>
                </button>
                <button type="button" className="cabin-rail-item is-toggle" onClick={cyclePhase}>
                  <span className="cabin-rail-box">◐</span>
                  <span className="cabin-rail-name">{t('cabin.tui.time')}</span>
                  <span className="cabin-rail-count">{t(`cabin.phase.${phase}`)}</span>
                </button>
                <button type="button" className="cabin-rail-item is-toggle" onClick={cycleWeather}>
                  <span className="cabin-rail-box">☂</span>
                  <span className="cabin-rail-name">{t('cabin.tui.weather')}</span>
                  <span className="cabin-rail-count">{t(`cabin.weather.${weather}`)}</span>
                </button>

                <div className="cabin-rail-root">▾ FUN</div>
                <button
                  type="button"
                  className={`cabin-rail-item${tab === 'life' ? ' is-active' : ''}`}
                  onClick={() => { setTab('life'); focusPromptIfDesktop() }}
                >
                  <span className="cabin-rail-glyph">▸</span>
                  <span className="cabin-rail-name">miso life</span>
                  <span className="cabin-rail-count">{life ? `${life.counters.affection}%` : '—'}</span>
                </button>
                <button
                  type="button"
                  className={`cabin-rail-item${tab === 'hack' ? ' is-active' : ''}`}
                  onClick={() => { setTab('hack'); focusPromptIfDesktop() }}
                >
                  <span className="cabin-rail-glyph">▸</span>
                  <span className="cabin-rail-name">hack gate</span>
                  <span className="cabin-rail-count">{hackCompleted ? 'ok' : 'lock'}</span>
                </button>
                <button type="button" className="cabin-rail-item is-toggle" onClick={() => runCommand('game')}>
                  <span className="cabin-rail-box">▶</span>
                  <span className="cabin-rail-name">loaf run</span>
                  <span className="cabin-rail-count">game</span>
                </button>
                <button type="button" className={`cabin-rail-item is-toggle${nyan ? ' on' : ''}`} onClick={() => runCommand('nyan')}>
                  <span className="cabin-rail-box">{nyan ? '■' : '□'}</span>
                  <span className="cabin-rail-name">nyan cat</span>
                  <span className="cabin-rail-count">{nyan ? 'on' : 'off'}</span>
                </button>
                <button type="button" className={`cabin-rail-item is-toggle${matrix ? ' on' : ''}`} onClick={() => runCommand('matrix')}>
                  <span className="cabin-rail-box">{matrix ? '■' : '□'}</span>
                  <span className="cabin-rail-name">matrix</span>
                  <span className="cabin-rail-count">{matrix ? 'on' : 'off'}</span>
                </button>
                <button type="button" className="cabin-rail-item is-toggle" onClick={() => runCommand('sl')}>
                  <span className="cabin-rail-box">▸</span>
                  <span className="cabin-rail-name">sl</span>
                  <span className="cabin-rail-count">train</span>
                </button>
              </div>

              <div className={`cabin-term-sky phase-${phase} weather-${weather}`} aria-hidden="true">
                <span className="cabin-sky-label">{t(`cabin.phase.${phase}`)} · {t(`cabin.weather.${weather}`)}</span>
                {weather === 'clear' && (phase === 'night' || phase === 'dusk') && SKY_STARS.map((star, index) => (
                  <i key={index} className="cabin-sky-star" style={{ left: star.left, top: star.top, animationDelay: star.delay }} />
                ))}
                {weather === 'clear' && phase !== 'night' && phase !== 'dusk' && (
                  <span className={`cabin-sky-sun${phase === 'dawn' ? ' is-low' : ''}`} />
                )}
                {weather !== 'clear' && Array.from({ length: 18 }, (_, index) => (
                  <i
                    key={index}
                    className="cabin-sky-drop"
                    style={{
                      left: `${(index * 29 + 7) % 94 + 3}%`,
                      animationDelay: `${(index % 6) * 0.17}s`,
                      animationDuration: `${0.9 + (index % 4) * 0.15}s`,
                    }}
                  >
                    {weather === 'snow' ? '·' : '|'}
                  </i>
                ))}
                {lamp && <span className="cabin-sky-lamp" />}
              </div>
            </aside>

            <section key={tab} className="cabin-term-main" role="tabpanel" aria-label={t(`cabin.tui.${tab}`)}>
              {tab === 'books' && (
                <div className="cabin-term-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">~/cabin/books/{selectedBook?.id ?? ''}</span>
                    <span className="cabin-pane-meta">
                      {failed ? t('cabin.fail') : posts === null ? t('cabin.loading') : t('cabin.posts', { n: selectedBook?.posts.length ?? 0 })}
                    </span>
                  </div>
                  <div className="cabin-pane-cols">
                    <div className="cabin-pane-list">
                      {posts === null && (
                        <p className="cabin-pane-empty is-loading">
                          <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('cabin.loading')}
                        </p>
                      )}
                      {books.map((book, index) => (
                        <button
                          key={book.id}
                          type="button"
                          className={`cabin-book-row${index === selectedIndex ? ' is-active' : ''}`}
                          onClick={() => { setSelected(index); focusPromptIfDesktop() }}
                        >
                          <span className="cabin-book-idx">{String(index + 1).padStart(2, '0')}</span>
                          <span className="cabin-book-dot" style={{ background: `hsl(${book.hue} 62% 60%)` }} />
                          <span className="cabin-book-title">{book.name}</span>
                          <span className="cabin-book-count">{book.posts.length}</span>
                        </button>
                      ))}
                      {posts !== null && books.length === 0 && !failed && (
                        <p className="cabin-pane-empty">{t('cabin.empty')}</p>
                      )}
                      {failed && (
                        <button type="button" className="cabin-term-link" onClick={() => void load()}>{t('cabin.retry')}</button>
                      )}
                    </div>

                    <div className="cabin-pane-preview">
                      {selectedBook ? (
                        <>
                          <div className="cabin-preview-head">
                            <span className="cabin-preview-name">▸ {selectedBook.name}</span>
                            {selectedBook.description && <span className="cabin-preview-desc">{selectedBook.description}</span>}
                          </div>
                          <ul className="cabin-post-list">
                            {selectedBook.posts.map((post) => (
                              <li key={post.slug}>
                                <Link to="/posts/$slug" params={{ slug: post.slug }}>
                                  <span className="cabin-post-mark">↳</span>
                                  <span className="cabin-post-title">{post.title}</span>
                                  <span className="cabin-post-date">{formatDate(post.date)}</span>
                                  <ArrowUpRight size={11} />
                                </Link>
                              </li>
                            ))}
                          </ul>
                          <div className="cabin-readme">
                            <span># ~/cabin/README.md</span>
                            <p>{t('cabin.tui.readme')}</p>
                          </div>
                        </>
                      ) : (
                        <p className="cabin-pane-empty">
                          {posts === null
                            ? <><span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('cabin.loading')}</>
                            : t('cabin.empty')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'library' && (
                <div className="cabin-term-pane cabin-library-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">~/cabin/library</span>
                    <span className="cabin-pane-meta">
                      {libMode === 'videos'
                        ? libManifest
                          ? t('lib.stats', {
                            courses: libManifest.stats.courses,
                            videos: libManifest.stats.videos,
                            size: libManifest.stats.sizeLabel,
                          })
                          : t('lib.books.loading')
                        : libMode === 'books'
                          ? libIndex
                            ? t('lib.stats.more', {
                              pdfs: libIndex.totals.pdfs,
                              size: libIndex.totals.pdfSizeLabel,
                              sites: libIndex.totals.webSites,
                              notes: libIndex.totals.notebooks,
                            })
                            : t('lib.books.loading')
                          : libIndex
                            ? t('lib.sites.sub', {
                              n: libIndex.totals.webSites,
                              pages: libIndex.totals.webPages,
                            })
                            : t('lib.books.loading')}
                    </span>
                  </div>

                  <div className="cabin-lib-modes" role="tablist" aria-label={t('cabin.toolbar')}>
                    {(['videos', 'books', 'sites'] as LibMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="tab"
                        aria-selected={libMode === mode}
                        className={libMode === mode ? 'is-active' : ''}
                        onClick={() => chooseLibMode(mode)}
                      >
                        <span aria-hidden="true">[</span>
                        {t(`lib.tab.${mode}`)}
                        <span aria-hidden="true">]</span>
                      </button>
                    ))}
                    <span className="cabin-lib-mode-fill" />
                    <span className="cabin-library-static">{t('cabin.tui.library.static')}</span>
                  </div>

                  <div className="cabin-library-toolbar">
                    <input
                      value={libraryQuery}
                      onChange={(event) => setLibraryQuery(event.target.value)}
                      placeholder={libMode === 'videos'
                        ? t('lib.search')
                        : libMode === 'books'
                          ? t('lib.books.search')
                          : t('lib.sites.search')}
                      aria-label={t('cabin.tui.library.search')}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {libMode === 'videos' && (
                      <select
                        value={libActiveCourse?.id ?? ''}
                        onChange={(event) => { setLibraryCourseId(event.target.value); setLibraryQuery('') }}
                        aria-label={t('cabin.tui.library.course')}
                      >
                        {libCoursesList.map((course) => (
                          <option key={course.id} value={course.id}>
                            {course.short ?? course.name} ({course.videoCount})
                          </option>
                        ))}
                      </select>
                    )}
                    {libMode === 'books' && (
                      <select
                        value={libActiveFolder ? String(libActiveFolder.id) : ''}
                        onChange={(event) => chooseLibFolder(event.target.value)}
                        aria-label={t('lib.category')}
                      >
                        {libFolders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.name} ({folder.count})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {libMode === 'videos' && (
                    <div className="cabin-library-body">
                      {!libManifest && !libManifestError && (
                        <p className="cabin-pane-empty is-loading">
                          <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('lib.books.loading')}
                        </p>
                      )}
                      {libManifestError && !libManifest && (
                        <p className="cabin-pane-empty">
                          {t('lib.books.fail')}{' '}
                          <button
                            type="button"
                            className="cabin-term-link"
                            onClick={() => { setLibManifestError(false); setLibRetry((n) => n + 1) }}
                          >{t('lib.retry')}</button>
                        </p>
                      )}
                      {libManifest && libQueryTokens.length > 0 && libVideoLoading && (
                        <p className="cabin-library-limit">{t('lib.search.global')}</p>
                      )}
                      {libManifest && libManifestError && (
                        <p className="cabin-library-limit">
                          {t('lib.search.partial')}{' '}
                          <button
                            type="button"
                            className="cabin-term-link"
                            onClick={() => setLibManifestError(false)}
                          >{t('lib.retry')}</button>
                        </p>
                      )}
                      <ul className="cabin-library-list">
                        {libVideoResults.map(({ course, video }) => (
                          <li key={`${course.id}-${video.num}`}>
                            <button type="button" className="cabin-library-row" onClick={() => setLibraryVideo({ course, video })}>
                              <span className="cabin-library-num">{video.num}</span>
                              <span className="cabin-library-main">
                                <span className="cabin-library-title">{video.title}</span>
                                <span className="cabin-library-meta">
                                  {libQueryTokens.length > 0 ? `${course.short ?? course.name} · ` : ''}
                                  {video.vtt ? 'VTT' : (video.filename ?? '')}
                                </span>
                              </span>
                              <span className="cabin-library-size">{video.size ?? ''}</span>
                              <span className="cabin-library-play"><Play size={11} /> {t('cabin.tui.library.play')}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {libManifest && !libVideoLoading && libVideoResults.length === 0 && (
                        <p className="cabin-pane-empty">{libQueryTokens.length > 0 ? t('lib.empty') : t('cabin.tui.library.empty')}</p>
                      )}
                      {libVideoResults.length >= LIB_LIST_LIMIT && (
                        <p className="cabin-library-limit">{t('lib.limit')}</p>
                      )}
                    </div>
                  )}

                  {libMode === 'books' && (
                    <>
                      <nav className="cabin-lib-crumbs" aria-label={t('lib.books.category')}>
                        <button
                          type="button"
                          className={libPath.length === 0 ? 'is-active' : ''}
                          onClick={() => setLibPath([])}
                        >
                          <Folder size={10} />
                          <span>{libActiveFolder?.name ?? 'library'}</span>
                        </button>
                        {libPath.map((name, index) => (
                          <React.Fragment key={`${name}-${index}`}>
                            <ChevronRight size={9} className="cabin-lib-crumb-sep" />
                            <button
                              type="button"
                              className={index === libPath.length - 1 ? 'is-active' : ''}
                              onClick={() => setLibPath(libPath.slice(0, index + 1))}
                            >
                              <span>{name}</span>
                            </button>
                          </React.Fragment>
                        ))}
                      </nav>
                      <div className="cabin-library-body">
                        {!libIndex && !libIndexError && (
                          <p className="cabin-pane-empty is-loading">
                            <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('lib.books.loading')}
                          </p>
                        )}
                        {libIndexError && !libIndex && (
                          <p className="cabin-pane-empty">
                            {t('lib.books.fail')}{' '}
                            <button
                              type="button"
                              className="cabin-term-link"
                              onClick={() => { setLibIndexError(false); setLibRetry((n) => n + 1) }}
                            >{t('lib.retry')}</button>
                          </p>
                        )}

                        {libIndex && libQueryTokens.length > 0 && (
                          <>
                            {libBookResults.length === 0 && !libBooks && libBookCategory && !libBooksError && (
                              <p className="cabin-library-limit">{t('lib.search.global')}</p>
                            )}
                            {libBooksError && (
                              <p className="cabin-library-limit">
                                {t('lib.search.partial')}{' '}
                                <button
                                  type="button"
                                  className="cabin-term-link"
                                  onClick={() => setLibBooksError(false)}
                                >{t('lib.retry')}</button>
                              </p>
                            )}
                            <ul className="cabin-library-list">
                              {libBookResults.map(({ file, meta, kind }) => (
                                <li key={`${kind}-${file.p}`}>
                                  <button
                                    type="button"
                                    className={`cabin-library-row${file.u ? '' : ' is-muted'}`}
                                    disabled={!file.u}
                                    onClick={() => openLibFile(file, kind)}
                                  >
                                    <span className="cabin-library-num">
                                      {kind === 'pdf' ? <FileText size={12} /> : kind === 'notebook' ? <BookOpen size={12} /> : <Globe2 size={12} />}
                                    </span>
                                    <span className="cabin-library-main">
                                      <span className="cabin-library-title">{file.t}</span>
                                      <span className="cabin-library-meta">{meta}</span>
                                    </span>
                                    <span className="cabin-library-size">{file.s ? formatBytes(file.s) : ''}</span>
                                    <span className="cabin-library-play">
                                      {kind === 'site' ? <ArrowUpRight size={11} /> : <BookOpen size={11} />}
                                      {kind === 'site' ? t('lib.reader.newtab') : t('cabin.tui.library.open')}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                            {libBookResults.length === 0 && !(libBookCategory && !libBooks && !libBooksError) && (
                              <p className="cabin-pane-empty">{t('lib.books.empty')}</p>
                            )}
                            {libBookResults.length >= LIB_LIST_LIMIT && (
                              <p className="cabin-library-limit">{t('lib.limit')}</p>
                            )}
                          </>
                        )}

                        {libIndex && libQueryTokens.length === 0 && (
                          <>
                            {libTreeError && !libTree && (
                              <p className="cabin-pane-empty">
                                {t('lib.books.fail')}{' '}
                                <button
                                  type="button"
                                  className="cabin-term-link"
                                  onClick={() => { setLibTreeError(false); setLibTree(null) }}
                                >{t('lib.retry')}</button>
                              </p>
                            )}
                            {!libTree && !libTreeError && (
                              <p className="cabin-pane-empty is-loading">
                                <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('lib.books.loading')}
                              </p>
                            )}
                            {libTree && libCurrentNode && (
                              <>
                                {libCurrentNode.site && (
                                  <ul className="cabin-library-list">
                                    <li>
                                      <button
                                        type="button"
                                        className={`cabin-library-row${libCurrentNode.site.previewUrl ? '' : ' is-muted'}`}
                                        disabled={!libCurrentNode.site.previewUrl}
                                        onClick={() => {
                                          const site = libCurrentNode.site
                                          if (site?.previewUrl) {
                                            setLibReader({ kind: 'site', title: site.name, url: site.previewUrl })
                                          }
                                        }}
                                      >
                                        <span className="cabin-library-num"><Globe2 size={12} /></span>
                                        <span className="cabin-library-main">
                                          <span className="cabin-library-title">{libCurrentNode.site.name}</span>
                                          <span className="cabin-library-meta">
                                            {t('lib.folder.site')} · {t('lib.sites.pages', { n: libCurrentNode.site.pages })}
                                          </span>
                                        </span>
                                        <span className="cabin-library-size">{libCurrentNode.site.sizeLabel ?? ''}</span>
                                        <span className="cabin-library-play"><ArrowUpRight size={11} /> {t('lib.reader.newtab')}</span>
                                      </button>
                                    </li>
                                  </ul>
                                )}

                                {libChildDirs.length > 0 && (
                                  <ul className="cabin-library-list">
                                    {libChildDirs.map((dir) => (
                                      <li key={dir.i}>
                                        <button
                                          type="button"
                                          className="cabin-library-row"
                                          onClick={() => setLibPath((prev) => [...prev, dir.n])}
                                        >
                                          <span className="cabin-library-num"><Folder size={12} /></span>
                                          <span className="cabin-library-main">
                                            <span className="cabin-library-title">{dir.n}</span>
                                            <span className="cabin-library-meta">{t('lib.folder.items', { n: dir.c })}</span>
                                          </span>
                                          <span className="cabin-library-size">{dir.s ? formatBytes(dir.s) : ''}</span>
                                          <span className="cabin-library-play"><ChevronRight size={11} /> cd</span>
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                )}

                                {libCurrentNode.f > 0 && (
                                  libDirError ? (
                                    <p className="cabin-pane-empty">
                                      {t('lib.books.fail')}{' '}
                                      <button
                                        type="button"
                                        className="cabin-term-link"
                                        onClick={() => { setLibDirError(false); setLibDir(null) }}
                                      >{t('lib.retry')}</button>
                                    </p>
                                  ) : !libDir ? (
                                    <p className="cabin-pane-empty is-loading">
                                      <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('lib.books.loading')}
                                    </p>
                                  ) : (
                                    <>
                                      <ul className="cabin-library-list">
                                        {libDirFiles.slice(0, libDirLimit).map((file) => (
                                          <li key={file.p}>
                                            <button
                                              type="button"
                                              className="cabin-library-row"
                                              onClick={() => openLibFile(file, file.k === 'notebook' ? 'notebook' : 'pdf')}
                                            >
                                              <span className="cabin-library-num">
                                                {file.k === 'notebook' ? <BookOpen size={12} /> : <FileText size={12} />}
                                              </span>
                                              <span className="cabin-library-main">
                                                <span className="cabin-library-title">{file.t}</span>
                                                <span className="cabin-library-meta">{file.p.split('/').slice(-2).join('/')}</span>
                                              </span>
                                              <span className="cabin-library-size">{file.s ? formatBytes(file.s) : ''}</span>
                                              <span className="cabin-library-play">
                                                <BookOpen size={11} />
                                                {t('cabin.tui.library.open')}
                                              </span>
                                            </button>
                                          </li>
                                        ))}
                                      </ul>
                                      {libDirFiles.length > libDirLimit && (
                                        <button
                                          type="button"
                                          className="cabin-library-limit is-action"
                                          onClick={() => setLibDirLimit((n) => n + LIB_LIST_LIMIT)}
                                        >
                                          {t('lib.books.more', { n: libDirFiles.length - libDirLimit })}
                                        </button>
                                      )}
                                    </>
                                  )
                                )}

                                {!libCurrentNode.site && libChildDirs.length === 0 && libCurrentNode.f === 0 && (
                                  <p className="cabin-pane-empty">{t('lib.folder.empty')}</p>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  )}

                  {libMode === 'sites' && (
                    <div className="cabin-library-body">
                      {!libWeb && !libWebError && (
                        <p className="cabin-pane-empty is-loading">
                          <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('lib.books.loading')}
                        </p>
                      )}
                      {libWebError && !libWeb && (
                        <p className="cabin-pane-empty">
                          {t('lib.books.fail')}{' '}
                          <button
                            type="button"
                            className="cabin-term-link"
                            onClick={() => { setLibWebError(false); setLibRetry((n) => n + 1) }}
                          >{t('lib.retry')}</button>
                        </p>
                      )}
                      {libWeb && libSiteResults.length === 0 && (
                        <p className="cabin-pane-empty">{t('lib.sites.empty')}</p>
                      )}
                      <ul className="cabin-library-list">
                        {libSiteResults.map((site) => (
                          <li key={site.dir}>
                            <button
                              type="button"
                              className={`cabin-library-row${site.previewUrl ? '' : ' is-muted'}`}
                              disabled={!site.previewUrl}
                              onClick={() => {
                                if (site.previewUrl) {
                                  setLibReader({ kind: 'site', title: site.name, url: site.previewUrl })
                                }
                              }}
                            >
                              <span className="cabin-library-num"><Globe2 size={12} /></span>
                              <span className="cabin-library-main">
                                <span className="cabin-library-title">{site.name}</span>
                                <span className="cabin-library-meta">
                                  {site.category}
                                  {site.previewUrl ? '' : ` · ${t('lib.sites.pending')}`}
                                </span>
                              </span>
                              <span className="cabin-library-size">
                                {t('lib.sites.pages', { n: site.pages })} · {site.sizeLabel}
                              </span>
                              <span className="cabin-library-play"><ArrowUpRight size={11} /> web</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {tab === 'pet' && (
                <div className="cabin-term-pane cabin-pet-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">~/cabin/pet/miso</span>
                    <span className="cabin-pane-meta cabin-cat-view">
                      <button
                        type="button"
                        className={catView === 'pixel' ? 'is-active' : ''}
                        aria-pressed={catView === 'pixel'}
                        onClick={() => selectCatView('pixel')}
                      >
                        {t('cabin.tui.pet.view.pixel')}
                      </button>
                      <button
                        type="button"
                        className={catView === '3d' ? 'is-active' : ''}
                        aria-pressed={catView === '3d'}
                        onClick={() => selectCatView('3d')}
                      >
                        {t('cabin.tui.pet.view.3d')}
                      </button>
                      <span className="cabin-cat-view-mood">{activeMood}</span>
                    </span>
                  </div>
                  <div className="cabin-pet-stage">
                    {catView === 'pixel' ? (
                      <CabinCatPixel
                        mood={activeMood}
                        bubble={bubble}
                        fish={fish}
                        teaSignal={teaSignal}
                        onPet={petCat}
                        onHover={hoverCat}
                      />
                    ) : (
                      <CabinCat3D mood={activeMood} bubble={bubble} onPet={petCat} />
                    )}
                    <div className="cabin-pet-side">
                      <div className="cabin-meter">
                        <span className="cabin-meter-label">{t('cabin.tui.pet.mood')}</span>
                        <span className="cabin-meter-bar"><i style={{ width: `${moodLevel}%` }} /></span>
                        <span className="cabin-meter-value">{moodLevel}%</span>
                      </div>
                      <div className="cabin-meter">
                        <span className="cabin-meter-label">{t('cabin.tui.pet.purr')}</span>
                        <span className="cabin-meter-bar is-pink"><i style={{ width: `${purrLevel}%` }} /></span>
                        <span className="cabin-meter-value">{purrLevel}%</span>
                      </div>
                      <p className="cabin-pet-hint">{t('cabin.tui.pet.hint')}</p>
                      <p className="cabin-pet-memory">
                        {t('cabin.pet.memory.visits', { n: catVisits })} · {t('cabin.pet.memory.level', { n: catLevel })}
                        {catFedToday ? ` · ${t('cabin.pet.memory.fed')}` : ''}
                      </p>
                      <div className="cabin-pet-actions">
                        <button type="button" onClick={petCat}>{t('cabin.cat')}</button>
                        <button type="button" onClick={toggleCatNap}>
                          {catMood === 'sleep' ? t('cabin.tui.pet.wake') : t('cabin.tui.pet.nap')}
                        </button>
                        <button type="button" onClick={() => doFeed()}>{t('cabin.pet.quick.feed')}</button>
                        <button type="button" onClick={() => doTea()}>{t('cabin.pet.quick.tea')}</button>
                      </div>
                      {hackCompleted && (
                        <p className="cabin-pet-memory">{t('cabin.hack.reward')}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'life' && (
                life ? (
                  <CabinLifePanel
                    state={life}
                    today={todayKey}
                    lastEventId={lifeEventId}
                    notice={lifeNotice}
                    noteText={note}
                    onFeed={() => { doFeed(); focusPromptIfDesktop() }}
                    onTea={() => { doTea(); focusPromptIfDesktop() }}
                    onPinNote={() => { doPinNote(); focusPromptIfDesktop() }}
                    onPet={petCat}
                    onUpgrade={(key) => { doUpgrade(key); focusPromptIfDesktop() }}
                    onOpenNote={() => { setTab('note'); focusPromptIfDesktop() }}
                  />
                ) : (
                  <div className="cabin-term-pane">
                    <div className="cabin-pane-head">
                      <span className="cabin-pane-path">~/cabin/miso-life</span>
                    </div>
                    <p className="cabin-pane-empty is-loading">
                      <span className="cabin-braille" aria-hidden="true">{SPIN_FRAMES[spinFrame]}</span> {t('cabin.life.loading')}
                    </p>
                  </div>
                )
              )}

              {tab === 'hack' && (
                <div className="cabin-term-pane cabin-hack-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">~/cabin/gate</span>
                    <span className="cabin-pane-meta">{hackCompleted ? t('cabin.hack.meta.done') : t('cabin.hack.meta')}</span>
                  </div>
                  <CabinHack onCompletedChange={setHackCompleted} />
                </div>
              )}

              {tab === 'fortune' && (
                <div className="cabin-term-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">$ fortune --from ~/cabin/books</span>
                    <span className="cabin-pane-meta">{t('cabin.fortune.label')}</span>
                  </div>
                  <div className="cabin-fortune-output">
                    {rolling ? (
                      <p className="cabin-fortune-loading">shuffling <span className="cabin-dots">···</span></p>
                    ) : fortune ? (
                      <>
                        <p className="cabin-fortune-quote">
                          “{typedTitle}”
                          {typedTitle.length < fortune.title.length && <span className="cabin-term-caret is-inline" aria-hidden="true" />}
                        </p>
                        <p className="cabin-fortune-meta">
                          {fortune.categories.join(' / ') || 'notes'} · {formatDate(fortune.date)} · {fortune.readingTime} min
                        </p>
                        <p className="cabin-fortune-summary">{fortune.summary}</p>
                        {fortuneTodayBuff && (
                          <p className="cabin-fortune-buff">
                            {t('cabin.fortune.buff', { buff: t(`cabin.life.buff.${fortuneTodayBuff}`) })}
                          </p>
                        )}
                        <div className="cabin-fortune-actions">
                          <Link to="/posts/$slug" params={{ slug: fortune.slug }}>
                            open post <ArrowUpRight size={11} />
                          </Link>
                          <button type="button" onClick={rollFortune}>{t('cabin.again')}</button>
                        </div>
                      </>
                    ) : (
                      <div className="cabin-fortune-empty">
                        <pre aria-hidden="true">{CRYSTAL}</pre>
                        <button type="button" onClick={rollFortune}>{t('cabin.fortune')}</button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'note' && (
                <div className="cabin-term-pane">
                  <div className="cabin-pane-head">
                    <span className="cabin-pane-path">~/cabin/notes/today.md</span>
                    <span className="cabin-pane-meta">{noteSaved ? t('cabin.note.saved') : t('cabin.note.hint')}</span>
                  </div>
                  <div className="cabin-note-editor">
                    <div ref={gutterRef} className="cabin-note-gutter" aria-hidden="true">
                      {Array.from({ length: noteLines }, (_, index) => <span key={index}>{index + 1}</span>)}
                    </div>
                    <textarea
                      ref={noteRef}
                      value={note}
                      placeholder={t('cabin.note.ph')}
                      aria-label={t('cabin.note.title')}
                      spellCheck={false}
                      onChange={(event) => updateNote(event.target.value)}
                      onScroll={(event) => {
                        if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop
                      }}
                    />
                  </div>
                  <div className="cabin-note-bar">
                    <span>{note.length} chars</span>
                    <button type="button" onClick={() => saveNote(note)} aria-label={t('cabin.note.saved')}>:w</button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        <div className="cabin-term-status">
          <span className="cabin-status-mode">NORMAL</span>
          <button type="button" className="cabin-status-btn" onClick={() => { setTab('books'); setSelected(0) }}>main*</button>
          <span className="cabin-status-optional">0 problems</span>
          <span className="cabin-status-optional">UTF-8</span>
          <span className="cabin-status-optional">LF</span>
          <span className="cabin-status-spacer" />
          <button type="button" className="cabin-status-btn" onClick={() => setTab('pet')} title={t('cabin.tui.pet.hint')}>miso</button>
          <button type="button" className="cabin-status-btn is-cat" onClick={petCat} aria-label={t('cabin.cat')}>
            <span className="cabin-status-face" aria-hidden="true">{catFace}</span>
            <span className="cabin-status-mood">miso: {activeMood}</span>
          </button>
          <button type="button" className="cabin-status-btn" onClick={cyclePhase} aria-label={t('cabin.phase.next')}>{clock}</button>
        </div>

        <div className={`cabin-term-prompt${vimMode ? ' is-vim' : ''}`}>
          {out.length > 0 && (
            <div className="cabin-term-out" aria-live="polite">
              {out.map((line, index) => (
                <p key={`${line}-${index}`} className={line.startsWith('command not found') ? 'is-error' : ''}>{line}</p>
              ))}
            </div>
          )}
          <form
            className="cabin-term-form"
            onSubmit={(event) => { event.preventDefault(); runCommand(input) }}
          >
            <span className="cabin-term-user">visitor@syntax-garden</span>
            <span className="cabin-term-colon">:</span>
            <span className="cabin-term-path">~/cabin</span>
            {stickyMod !== 'none' && (
              <span className="cabin-term-mod" aria-label={stickyMod}>{stickyMod === 'ctrl' ? '^' : '⌥'}</span>
            )}
            <span className="cabin-term-dollar">$</span>
            <input
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onPromptKeyDown}
              placeholder={vimMode ? '-- INSERT --  :q!  or  Esc' : t('cabin.tui.prompt')}
              aria-label={t('cabin.tui.prompt')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <button type="submit" className="cabin-term-run" aria-label="run">
              <CornerDownLeft size={12} />
            </button>
          </form>
          <div className="cabin-term-chips">
            {['ls', 'fortune', 'pet', 'feed', 'life', 'hack', 'nyan', 'note', 'weather', 'help'].map((command) => (
              <button
                key={command}
                type="button"
                onClick={() => { runCommand(command); focusPromptIfDesktop() }}
              >
                {command}
              </button>
            ))}
            {ghost
              ? <span className="cabin-term-hint is-ghost">↹ {ghost}</span>
              : <span className="cabin-term-hint">{t('cabin.hint')}</span>}
          </div>
          <div className="cabin-keybar" aria-label={t('cabin.tui.keys')}>
            <button
              type="button"
              className={stickyMod === 'ctrl' ? 'is-armed' : ''}
              aria-pressed={stickyMod === 'ctrl'}
              onClick={() => { setStickyMod((value) => (value === 'ctrl' ? 'none' : 'ctrl')); inputRef.current?.focus() }}
            >
              CTRL
            </button>
            <button
              type="button"
              className={stickyMod === 'alt' ? 'is-armed' : ''}
              aria-pressed={stickyMod === 'alt'}
              onClick={() => { setStickyMod((value) => (value === 'alt' ? 'none' : 'alt')); inputRef.current?.focus() }}
            >
              ALT
            </button>
            <button type="button" onClick={() => { setInput(''); inputRef.current?.focus() }}>ESC</button>
            <button type="button" onClick={() => { completeCommand(); inputRef.current?.focus() }}>TAB</button>
            <span className="cabin-keybar-sep" />
            <button type="button" onClick={() => historyStep(-1)} aria-label="history up">↑</button>
            <button type="button" onClick={() => historyStep(1)} aria-label="history down">↓</button>
            <button type="button" onClick={() => nudgeCaret(-1)} aria-label="caret left">←</button>
            <button type="button" onClick={() => nudgeCaret(1)} aria-label="caret right">→</button>
            <button type="button" onClick={() => moveCaret('home')}>HOME</button>
            <button type="button" onClick={() => moveCaret('end')}>END</button>
            <span className="cabin-keybar-sep" />
            {['/', '-', '|', '~'].map((symbol) => (
              <button key={symbol} type="button" className="is-symbol" onClick={() => insertAtCursor(symbol)}>{symbol}</button>
            ))}
            <span className="cabin-keybar-sep" />
            <button type="button" onClick={() => { setPaletteOpen(true); setPaletteQuery(''); setPaletteIndex(0) }}>⌘K</button>
            <button type="button" onClick={() => setZen((value) => !value)}>{zen ? '⤡' : '⛶'}</button>
          </div>
        </div>

        {fish && (
          <span className="cabin-fish" style={{ left: `${fish.x}%` }} aria-hidden="true"><i>°</i>&gt;&lt;&gt;</span>
        )}

        {matrix && (
          <div className="cabin-matrix" aria-hidden="true">
            {MATRIX_COLUMNS.map((column, index) => (
              <span
                key={index}
                style={{
                  left: `${(index * 4.4 + 2) % 98}%`,
                  animationDelay: `-${(index % 8) * 0.55}s`,
                  animationDuration: `${4 + (index % 5)}s`,
                }}
              >
                {column}
              </span>
            ))}
          </div>
        )}

        {nyan && (
          <div className="cabin-nyan" aria-hidden="true">
            <div className="cabin-nyan-track">
              <span className="cabin-nyan-rainbow" />
              <pre className="cabin-nyan-cat">{NYAN_FRAMES[nyanFrame]}</pre>
              <span className="cabin-nyan-star">★</span>
            </div>
          </div>
        )}

        {train && <pre className="cabin-train" aria-hidden="true">{TRAIN}</pre>}

        {glitch && <span className="cabin-glitch" aria-hidden="true" />}

        {debug && (
          <div className="cabin-debug" role="status">
            <div className="cabin-debug-head">
              <span>DEBUG</span>
              <button type="button" onClick={() => setDebug(false)} aria-label="close debug">×</button>
            </div>
            <dl>
              <div><dt>tab</dt><dd>{tab}</dd></div>
              <div><dt>scene</dt><dd>{phase} · {weather}</dd></div>
              <div><dt>books</dt><dd>{books.length} · {posts?.length ?? 0} posts</dd></div>
              <div><dt>cat</dt><dd>{activeMood} @ {Math.round(catX)}%</dd></div>

              <div><dt>mod</dt><dd>{stickyMod}</dd></div>
              <div><dt>zen</dt><dd>{zen ? 'on' : 'off'}</dd></div>
              <div><dt>palette</dt><dd>{paletteMatches.length} items</dd></div>
            </dl>
          </div>
        )}

        {gameOpen && (
          <CabinRunner
            onClose={() => setGameOpen(false)}
            onFinish={handleRunnerFinish}
            teaBuff={teaBuffActive}
          />
        )}

        {libraryVideo && (
          <div className="cabin-video-backdrop" onClick={() => setLibraryVideo(null)} role="presentation">
            <div
              className="cabin-video"
              role="dialog"
              aria-modal="true"
              aria-label={libraryVideo.video.title}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="cabin-video-head">
                <span>{libraryVideo.course.short ?? libraryVideo.course.name} · {libraryVideo.video.num}</span>
                <button type="button" onClick={() => setLibraryVideo(null)} aria-label={t('cabin.tui.library.close')}>×</button>
              </div>
              <video
                key={libraryVideo.video.url}
                controls
                autoPlay
                playsInline
                preload="metadata"
                crossOrigin="anonymous"
                src={libraryVideo.video.url}
              >
                {libraryVideo.video.vtt && (
                  <track kind="subtitles" src={libraryVideo.video.vtt} srcLang="en" label="English" />
                )}
              </video>
              <div className="cabin-video-foot">
                <span>{libraryVideo.video.title}</span>
                <a href={libraryVideo.video.url} target="_blank" rel="noreferrer">
                  {t('cabin.tui.library.direct')} <ArrowUpRight size={10} />
                </a>
              </div>
            </div>
          </div>
        )}

        {libReader && (
          <div className="cabin-video-backdrop" onClick={() => setLibReader(null)} role="presentation">
            <div
              className="cabin-video cabin-reader"
              role="dialog"
              aria-modal="true"
              aria-label={libReader.title}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="cabin-video-head">
                <span>{libReader.title}</span>
                <span className="cabin-reader-actions">
                  {libReader.kind !== 'site' && (
                    <a href={libReader.url} download target="_blank" rel="noreferrer" className="cabin-reader-link" title={t('lib.download')}>
                      <Download size={11} />
                      <span className="cabin-reader-label">{t('lib.download')}</span>
                    </a>
                  )}
                  <a href={libReader.url} target="_blank" rel="noreferrer" className="cabin-reader-link" title={t('lib.reader.newtab')}>
                    <ArrowUpRight size={11} />
                    <span className="cabin-reader-label">{t('lib.reader.newtab')}</span>
                  </a>
                  <button type="button" onClick={() => setLibReader(null)} aria-label={t('lib.reader.close')}>×</button>
                </span>
              </div>
              <div className="cabin-reader-body">
                {libReader.kind === 'pdf' ? (
                  <PdfViewer url={libReader.url} filename={libReader.title} size={libReader.size} />
                ) : (
                  <iframe
                    src={libReader.url}
                    title={libReader.title}
                    loading="lazy"
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {paletteOpen && (
          <div className="cabin-palette-backdrop" onClick={closePalette} role="presentation">
            <div
              className="cabin-palette"
              role="dialog"
              aria-modal="true"
              aria-label={t('cabin.tui.palette')}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="cabin-palette-input">
                <span className="cabin-palette-prompt" aria-hidden="true">›</span>
                <input
                  ref={paletteRef}
                  value={paletteQuery}
                  onChange={(event) => { setPaletteQuery(event.target.value); setPaletteIndex(0) }}
                  onKeyDown={onPaletteKeyDown}
                  placeholder={t('cabin.tui.palette.ph')}
                  aria-label={t('cabin.tui.palette.ph')}
                  autoComplete="off"
                  spellCheck={false}
                />
                <kbd>esc</kbd>
              </div>
              <div ref={paletteListRef} className="cabin-palette-list">
                {paletteMatches.map((entry, index) => (
                  <button
                    key={`${entry.group}-${entry.label}-${entry.hint}`}
                    type="button"
                    className={`cabin-palette-item${index === activePaletteIndex ? ' is-active' : ''}`}
                    onMouseEnter={() => setPaletteIndex(index)}
                    onClick={() => choosePalette(entry)}
                  >
                    <span className="cabin-palette-group">{entry.group}</span>
                    <span className="cabin-palette-label">{entry.label}</span>
                    <span className="cabin-palette-hint">{entry.hint}</span>
                  </button>
                ))}
                {paletteMatches.length === 0 && <p className="cabin-palette-empty">no matches. esc to close.</p>}
              </div>
              <div className="cabin-palette-foot">
                <span>↑↓ move</span>
                <span>⏎ run</span>
                <span>esc close</span>
              </div>
            </div>
          </div>
        )}

        {tab !== 'pet' && tab !== 'life' && tab !== 'hack' && (
          <div className="cabin-pet-layer" aria-hidden={false}>
            <button
              type="button"
              className={`cabin-pet-cat mood-${activeMood}`}
              style={{ left: `${catX}%` }}
              onClick={petCat}
              onDoubleClick={() => { setTab('pet'); focusPromptIfDesktop() }}
              onMouseEnter={() => { if (!purring && face !== 'cry' && face !== 'sad') setFace('owo') }}
              onMouseLeave={() => { if (face === 'owo') setFace(null) }}
              aria-label={t('cabin.cat')}
              title={t('cabin.tui.pet.hint')}
            >
              <span className="cabin-pet-shadow" aria-hidden="true">▁▁▁▁▁</span>
              <span className="cabin-pet-face" aria-hidden="true">{catFace}</span>
              {petEmoji && (
                <span className={`cabin-pet-emoji mood-${activeMood}`} aria-hidden="true">{petEmoji}</span>
              )}
              {bubble && <span className="cabin-pet-bubble" aria-live="polite">{bubble}</span>}
              {hearts.map((heart) => (
                <span key={heart.id} className="cabin-pet-heart" style={{ left: `calc(50% + ${heart.dx}px)` }} aria-hidden="true">♥</span>
              ))}
            </button>
          </div>
        )}
      </div>

      <p className="cabin-footnote">
        <Sparkles size={12} />
        {t('cabin.footnote')}
      </p>
    </div>
  )
}
