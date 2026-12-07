import '@/lib/i18n-messages/domains/video'
import * as React from 'react'
import {
  Captions,
  Check,
  Loader2,
  Maximize,
  Maximize2,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'

import { useT } from '@/lib/i18n'

// ──────────────────────────────────────────────
// 资料库视频播放器（交互参考 101movies 一类自绘播放器）：
// 覆盖式控制条、自动隐藏、悬停时间预览、倍速菜单、画中画、全屏与字幕开关。
// 不使用浏览器原生 controls：手机浏览器（尤其国产浏览器）点原生控件后会接管视频，
// 弹层关闭按钮被系统播放器盖住；部分浏览器也不渲染 <track> 字幕。
// 字幕轨设为 hidden，监听 cuechange 自行渲染。
// ──────────────────────────────────────────────

// 与央视图文播放器一致：0.5–2.0，另保留 0.75 便于慢速听课
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
// 首帧封面缓存（同一视频重复打开时不再重新抓取）
const posterCache = new Map<string, string>()
const HIDE_DELAY = 2600
const SKIP_SECONDS = 10
const CC_SIZES = ['sm', 'md', 'lg'] as const
const CC_BGS = ['none', 'box'] as const
const CC_COLORS = ['white', 'yellow', 'cyan'] as const
const DOUBLE_TAP_MS = 350
const LONG_PRESS_MS = 420

type CaptionSize = (typeof CC_SIZES)[number]
type CaptionBg = (typeof CC_BGS)[number]
type CaptionColor = (typeof CC_COLORS)[number]

function formatTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0:00'
  const total = Math.floor(value)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`
}

function rateLabel(rate: number) {
  return rate === 1 ? '1.0×' : `${rate}×`
}

/** 屏幕阅读器可读的时长（aria-valuetext）：不要用 0:11 这种冒号写法。
 *  Video.js / WAI-ARIA 实践都建议读成「1 分 11 秒」这类自然语言。 */
function spokenTime(value: number, t: (key: string) => string) {
  const total = Math.max(0, Math.round(value))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}${t('video.unit.hour')}`)
  if (minutes > 0) parts.push(`${minutes}${t('video.unit.minute')}`)
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}${t('video.unit.second')}`)
  return parts.join(' ')
}

// ── 本地记忆：续播进度按 src 存，音量 / 倍速 / 字幕偏好全局共用 ──
const POS_PREFIX = 'sg:video:pos:'
const PREF_KEY = 'sg:video:pref'
const SAVE_INTERVAL = 5000
const RESUME_MIN = 5
const RESUME_TAIL = 15
const RATE_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]

type VideoPref = {
  rate?: number
  volume?: number
  muted?: boolean
  cc?: boolean
  ccSize?: CaptionSize
  ccBg?: CaptionBg
  ccColor?: CaptionColor
  loop?: boolean
  autoNext?: boolean
}

function readPref(): VideoPref {
  try {
    const raw = localStorage.getItem(PREF_KEY)
    const parsed = raw ? JSON.parse(raw) as VideoPref : null
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

function writePref(patch: VideoPref) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...readPref(), ...patch })) } catch { /* 隐私模式忽略 */ }
}

function readPosition(src: string): { t: number; d: number } | null {
  try {
    const raw = localStorage.getItem(POS_PREFIX + src)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { t?: unknown; d?: unknown }
    const t = Number(parsed?.t)
    const d = Number(parsed?.d)
    if (!Number.isFinite(t) || t <= 0) return null
    return { t, d: Number.isFinite(d) ? d : 0 }
  } catch { return null }
}

function writePosition(src: string, t: number, d: number) {
  try { localStorage.setItem(POS_PREFIX + src, JSON.stringify({ t, d })) } catch { /* 忽略配额错误 */ }
}

function clearPosition(src: string) {
  try { localStorage.removeItem(POS_PREFIX + src) } catch { /* 忽略 */ }
}

type SubtitleCue = { start: number; end: number; text: string }

const VTT_TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/

function parseVttTime(raw: string) {
  const m = VTT_TIME.exec(raw.trim())
  if (!m) return null
  const ms = Number(m[4].padEnd(3, '0'))
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + ms / 1000
}

function decodeVttText(value: string) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&amp;/gi, '&')
}

/** 解析 WebVTT：忽略 NOTE/STYLE/REGION 与时间轴后的 cue 设置（align/line 等）。
 *  自行解析而不依赖 <track>：手机浏览器原生字幕是黑底大块，且旧 WebView 对文本轨支持不稳。 */
function parseVtt(source: string): SubtitleCue[] {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const cues: SubtitleCue[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const arrow = line.indexOf('-->')
    if (arrow < 0) { i += 1; continue }
    const start = parseVttTime(line.slice(0, arrow))
    const rest = line.slice(arrow + 3).trim()
    const end = parseVttTime(rest.split(/\s+/)[0] ?? '')
    i += 1
    const body: string[] = []
    while (i < lines.length && lines[i].trim() !== '') {
      body.push(lines[i])
      i += 1
    }
    if (start == null || end == null || end <= start) continue
    const text = decodeVttText(body.join('\n').replace(/<[^>]*>/g, '')).trim()
    if (text) cues.push({ start, end, text })
  }
  cues.sort((a, b) => a.start - b.start)
  return cues
}

export function LibraryVideoPlayer({
  src,
  vtt,
  title,
  onClose,
  onNext,
  nextTitle,
  autoPlay = false,
}: {
  src: string
  vtt?: string
  title: string
  onClose: () => void
  onNext?: () => void
  nextTitle?: string
  autoPlay?: boolean
}) {
  const t = useT()
  const shellRef = React.useRef<HTMLDivElement>(null)
  const videoRef = React.useRef<HTMLVideoElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const progressRef = React.useRef<HTMLDivElement>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)
  const hideTimer = React.useRef(0)
  const retryTimer = React.useRef(0)
  const stallTimer = React.useRef(0)
  const stallCount = React.useRef(0)
  const startedRef = React.useRef(false)
  const retryCount = React.useRef(0)
  const draggingRef = React.useRef(false)
  const dragTimeRef = React.useRef(0)
  const menuOpenRef = React.useRef(false)
  const resumedRef = React.useRef(false)
  const resumeRef = React.useRef<{ t: number; d: number } | null>(null)
  const lastSaveRef = React.useRef(0)
  const lastMediaRef = React.useRef(0)
  const lastProgressRef = React.useRef({ t: 0, d: 0 })
  const seekApiRef = React.useRef<{ to: (value: number) => void; by: (delta: number) => void }>({
    to: () => {},
    by: () => {},
  })
  // 手机双击快进/快退：延迟单击，等待可能的第二击
  const tapTimerRef = React.useRef(0)
  const lastTapRef = React.useRef({ t: 0, x: 0 })
  const chromeVisibleRef = React.useRef(true)
  // 屏幕阅读器播报（与 Video.js 的 status announcer 一致）
  const prevPlayingRef = React.useRef<boolean | null>(null)
  const seekAnnounceRef = React.useRef(0)
  const seekAnnounceTimer = React.useRef(0)
  // 手机长按 2 倍速
  const longPressTimerRef = React.useRef(0)
  const longPressActiveRef = React.useRef(false)
  const suppressTapRef = React.useRef(false)
  const rateBeforeBoostRef = React.useRef(1)

  const [playing, setPlaying] = React.useState(false)
  const [duration, setDuration] = React.useState(0)
  const [time, setTime] = React.useState(0)
  const [buffered, setBuffered] = React.useState(0)
  const [volume, setVolume] = React.useState(1)
  const [muted, setMuted] = React.useState(false)
  const [rate, setRate] = React.useState(1)
  const [expanded, setExpanded] = React.useState(false)
  const [ccOn, setCcOn] = React.useState(false)
  const [ccAvailable, setCcAvailable] = React.useState(false)
  const [ccFailed, setCcFailed] = React.useState(false)
  const [cues, setCues] = React.useState<SubtitleCue[]>([])
  const [vttRetry, setVttRetry] = React.useState(0)
  const [caption, setCaption] = React.useState('')
  const [dragTime, setDragTime] = React.useState<number | null>(null)
  const [hoverTime, setHoverTime] = React.useState<number | null>(null)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [buffering, setBuffering] = React.useState(true)
  const [failed, setFailed] = React.useState(false)
  const [videoReady, setVideoReady] = React.useState(false)
  const [aspect, setAspect] = React.useState<number | null>(null)
  // 手机端用 canvas 显示画面：可见的 <video> 会被 Vivo 等浏览器接管成原生播放器
  const [useCanvas, setUseCanvas] = React.useState(false)
  const [chromeVisible, setChromeVisible] = React.useState(true)
  const [pipSupported, setPipSupported] = React.useState(false)
  const [pipActive, setPipActive] = React.useState(false)
  const [resumeFrom, setResumeFrom] = React.useState<number | null>(null)
  const [ccSize, setCcSize] = React.useState<CaptionSize>('md')
  const [ccBg, setCcBg] = React.useState<CaptionBg>('none')
  const [ccColor, setCcColor] = React.useState<CaptionColor>('white')
  const [boostActive, setBoostActive] = React.useState(false)
  const [loop, setLoop] = React.useState(false)
  const [autoNext, setAutoNext] = React.useState(false)
  const [nextCountdown, setNextCountdown] = React.useState<number | null>(null)
  const [theater, setTheater] = React.useState(false)
  const [poster, setPoster] = React.useState<string | null>(null)
  const [helpOpen, setHelpOpen] = React.useState(false)
  const [slowLoad, setSlowLoad] = React.useState(false)
  const [announcement, setAnnouncement] = React.useState('')
  const [tapFlash, setTapFlash] = React.useState<{ side: 'back' | 'forward'; id: number } | null>(null)

  React.useEffect(() => { menuOpenRef.current = menuOpen }, [menuOpen])
  React.useEffect(() => { chromeVisibleRef.current = chromeVisible }, [chromeVisible])

  const announce = React.useCallback((message: string) => { setAnnouncement(message) }, [])

  // 键盘操作反馈：顶部小胶囊，1.5 秒自动消失，不挡画面
  const [osd, setOsd] = React.useState<{ text: string; seq: number } | null>(null)
  const osdTimer = React.useRef(0)
  const osdSeq = React.useRef(0)
  const showOsd = React.useCallback((text: string) => {
    if (!text) return
    osdSeq.current += 1
    setOsd({ text, seq: osdSeq.current })
    if (osdTimer.current) window.clearTimeout(osdTimer.current)
    osdTimer.current = window.setTimeout(() => setOsd(null), 1500)
  }, [])
  React.useEffect(() => () => {
    if (osdTimer.current) window.clearTimeout(osdTimer.current)
  }, [])

  // 播报播放/暂停状态（首次挂载不播报，避免打开就念一句）
  React.useEffect(() => {
    if (prevPlayingRef.current === null) { prevPlayingRef.current = playing; return }
    if (prevPlayingRef.current === playing) return
    prevPlayingRef.current = playing
    announce(playing ? t('video.playing') : t('video.paused'))
  }, [playing, t, announce])

  // PiP 只在支持的浏览器显示（iOS Safari 不支持元素级画中画）
  React.useEffect(() => {
    setPipSupported(
      typeof document !== 'undefined'
      && Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled)
      && typeof HTMLVideoElement !== 'undefined'
      && 'requestPictureInPicture' in HTMLVideoElement.prototype,
    )
  }, [])

  // 恢复上次的音量 / 静音 / 倍速；换集不重置（和主流播放器一致）
  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const pref = readPref()
    if (typeof pref.volume === 'number') video.volume = Math.max(0, Math.min(1, pref.volume))
    if (typeof pref.muted === 'boolean') video.muted = pref.muted
    if (typeof pref.rate === 'number' && pref.rate >= 0.25 && pref.rate <= 3) video.playbackRate = pref.rate
    if (pref.ccSize && CC_SIZES.includes(pref.ccSize)) setCcSize(pref.ccSize)
    if (pref.ccBg && CC_BGS.includes(pref.ccBg)) setCcBg(pref.ccBg)
    if (pref.ccColor && CC_COLORS.includes(pref.ccColor)) setCcColor(pref.ccColor)
    if (pref.loop) setLoop(true)
    if (pref.autoNext) setAutoNext(true)
    setVolume(video.volume)
    setMuted(video.muted)
    setRate(video.playbackRate)
  }, [])

  // 锁屏 / 通知栏媒体卡片：标题与播放状态
  React.useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    try {
      ms.metadata = typeof MediaMetadata === 'undefined' ? null : new MediaMetadata({ title })
    } catch { /* 旧浏览器忽略 */ }
    ms.playbackState = playing ? 'playing' : 'paused'
  }, [title, playing])

  // 媒体键 / 蓝牙耳机 / 锁屏控制：全部直接操作 video，避免闭包拿到旧状态
  React.useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { ms.setActionHandler(action, handler) } catch { /* 浏览器不支持该动作 */ }
    }
    set('play', () => { void videoRef.current?.play().catch(() => {}) })
    set('pause', () => { videoRef.current?.pause() })
    set('stop', () => { videoRef.current?.pause() })
    set('seekbackward', (details) => seekApiRef.current.by(-(details.seekOffset ?? SKIP_SECONDS)))
    set('seekforward', (details) => seekApiRef.current.by(details.seekOffset ?? SKIP_SECONDS))
    set('seekto', (details) => {
      if (typeof details.seekTime === 'number') seekApiRef.current.to(details.seekTime)
    })
    return () => {
      for (const action of ['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'seekto'] as MediaSessionAction[]) {
        set(action, null)
      }
    }
  }, [])

  // 读取当前集的续播位置（>=5 秒且不在结尾附近才续播）
  React.useEffect(() => {
    resumeRef.current = readPosition(src)
  }, [src])

  // 进度记忆：timeupdate 每 5 秒节流写入；暂停 / 关标签页 / 关闭播放器时强制保存
  React.useEffect(() => {
    const video = videoRef.current
    // 原生监听先于 React 的合成事件执行，不能读 lastProgressRef（此时还是上一次 timeupdate 的值），
    // 直接从元素取当前时间
    const save = (force: boolean, t?: number, d?: number) => {
      const el = videoRef.current
      const nextD = d ?? (el && Number.isFinite(el.duration) ? el.duration : 0)
      const nextT = t ?? (el?.currentTime ?? 0)
      if (nextD <= 1) return
      if (!force && Date.now() - lastSaveRef.current < SAVE_INTERVAL) return
      lastSaveRef.current = Date.now()
      if (nextT <= 1 || nextT >= nextD - 1) return
      writePosition(src, nextT, nextD)
    }
    const onTime = () => save(false)
    const onPause = () => save(true)
    // 暂停状态下拖动/点击进度条也会触发 seeked：立即记住新位置
    const onSeeked = () => save(true)
    video?.addEventListener('timeupdate', onTime)
    video?.addEventListener('pause', onPause)
    video?.addEventListener('seeked', onSeeked)
    window.addEventListener('pagehide', onPause)
    return () => {
      video?.removeEventListener('timeupdate', onTime)
      video?.removeEventListener('pause', onPause)
      video?.removeEventListener('seeked', onSeeked)
      window.removeEventListener('pagehide', onPause)
      // 卸载 / 换集时元素可能已切到新 src，回退到最后记录的值
      const { t, d } = lastProgressRef.current
      save(true, t, d)
    }
  }, [src])

  // 续播提示 8 秒后自动消失
  React.useEffect(() => {
    if (resumeFrom == null) return
    const timer = window.setTimeout(() => setResumeFrom(null), 8000)
    return () => window.clearTimeout(timer)
  }, [resumeFrom])

  // 双击快进/快退的视觉提示
  React.useEffect(() => {
    if (!tapFlash) return
    const timer = window.setTimeout(() => setTapFlash(null), 700)
    return () => window.clearTimeout(timer)
  }, [tapFlash])

  // 自动连播 / 下一集：拿到元数据后尝试自动播放（浏览器策略可能拦截，拦截时保留大播放键）
  React.useEffect(() => {
    if (!autoPlay || !videoReady) return
    const video = videoRef.current
    if (video && video.paused) void video.play().catch(() => {})
  }, [autoPlay, videoReady])

  // 元数据迟迟不来时给出「仍在加载 / 重试」，避免一直转圈没有出口
  React.useEffect(() => {
    if (videoReady) { setSlowLoad(false); return }
    const timer = window.setTimeout(() => setSlowLoad(true), 8000)
    return () => window.clearTimeout(timer)
  }, [src, videoReady])

  // 首帧封面：用独立的 crossOrigin 探针视频截一帧，避免污染主视频
  // （主视频不设 crossOrigin，CORS 头偶发缺失时仍能正常播放）
  React.useEffect(() => {
    const cached = posterCache.get(src)
    if (cached) { setPoster(cached); return }
    setPoster(null)
    let cancelled = false
    const probe = document.createElement('video')
    probe.crossOrigin = 'anonymous'
    probe.preload = 'metadata'
    probe.muted = true
    probe.playsInline = true
    probe.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none'
    document.body.appendChild(probe)
    let timer = 0
    const cleanup = () => {
      window.clearTimeout(timer)
      try { probe.pause() } catch { /* 忽略 */ }
      probe.removeAttribute('src')
      try { probe.load() } catch { /* 忽略 */ }
      probe.remove()
    }
    let attempts = 0
    const capture = () => {
      if (cancelled) return
      try {
        const width = probe.videoWidth
        const height = probe.videoHeight
        // seeked 后帧可能还没解码完成，短暂重试比直接放弃稳
        if (!width || !height || probe.readyState < 2) {
          if (attempts++ < 30) { window.setTimeout(capture, 250); return }
          cleanup()
          return
        }
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 720 / width)
        canvas.width = Math.max(1, Math.round(width * scale))
        canvas.height = Math.max(1, Math.round(height * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) { cleanup(); return }
        ctx.drawImage(probe, 0, 0, canvas.width, canvas.height)
        const data = canvas.toDataURL('image/jpeg', 0.72)
        posterCache.set(src, data)
        if (!cancelled) setPoster(data)
      } catch { /* 跨域或解码失败：静默放弃封面 */ }
      cleanup()
    }
    const seek = () => {
      if (cancelled) return
      const duration = probe.duration
      try {
        // 跳过片头可能存在的黑场，取 10% 处（最多 3 秒）
        if (Number.isFinite(duration) && duration > 4) probe.currentTime = Math.min(3, duration / 10)
        else capture()
      } catch { capture() }
    }
    probe.addEventListener('loadedmetadata', seek, { once: true })
    probe.addEventListener('seeked', capture, { once: true })
    probe.addEventListener('error', cleanup, { once: true })
    timer = window.setTimeout(cleanup, 20000)
    probe.src = src
    probe.load()
    return () => { cancelled = true; cleanup() }
  }, [src])

  React.useEffect(() => () => {
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current)
    if (seekAnnounceTimer.current) window.clearTimeout(seekAnnounceTimer.current)
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current)
  }, [])

  // 长按加速期间如果暂停/播完，恢复原倍速
  React.useEffect(() => {
    if (playing || !longPressActiveRef.current) return
    longPressActiveRef.current = false
    setBoostActive(false)
    const video = videoRef.current
    if (video) video.playbackRate = rateBeforeBoostRef.current
  }, [playing])

  const clearHideTimer = () => {
    if (hideTimer.current) {
      window.clearTimeout(hideTimer.current)
      hideTimer.current = 0
    }
  }

  // 播放中一段时间无操作自动隐藏控制条；暂停、拖动进度或打开菜单时保持可见
  const revealChrome = React.useCallback(() => {
    setChromeVisible(true)
    clearHideTimer()
    hideTimer.current = window.setTimeout(() => {
      const video = videoRef.current
      if (video && !video.paused && !draggingRef.current && !menuOpenRef.current) {
        setChromeVisible(false)
      }
    }, HIDE_DELAY)
  }, [])

  React.useEffect(() => {
    if (!playing) {
      clearHideTimer()
      setChromeVisible(true)
      return
    }
    revealChrome()
    return clearHideTimer
  }, [playing, revealChrome])

  React.useEffect(() => () => clearHideTimer(), [])

  // 点击菜单外或焦点移出菜单时关闭设置菜单（WAI-ARIA 弹出层惯例）
  React.useEffect(() => {
    if (!menuOpen) return
    const node = menuRef.current
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null
      if (next && menuRef.current?.contains(next)) return
      setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    node?.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      node?.removeEventListener('focusout', onFocusOut)
    }
  }, [menuOpen])

  React.useEffect(() => {
    // 用触屏/窄屏判断手机，不能只看宽度：手机横屏时宽度会超过 640
    const mq = window.matchMedia('(pointer: coarse), (max-width: 640px)')
    const update = () => setUseCanvas(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  // 手机：把 <video> 缩到 2px 只负责解码和声音，画面绘制到 canvas。
  // 可见的 <video> 在 Vivo 浏览器会被原生播放器接管，并且出现只显示顶部一条的合成 bug。
  React.useEffect(() => {
    if (!useCanvas) return
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    let stopped = false
    let last = 0
    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cw = Math.max(1, Math.round(rect.width * dpr))
      const ch = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, cw, ch)
      const vw = video.videoWidth
      const vh = video.videoHeight
      if (vw <= 0 || vh <= 0) return
      const scale = Math.min(cw / vw, ch / vh)
      const dw = vw * scale
      const dh = vh * scale
      try {
        ctx.drawImage(video, (cw - dw) / 2, (ch - dh) / 2, dw, dh)
      } catch { /* 跨域视频会标记 canvas，但绘制本身可用 */ }
    }
    const loop = (ts: number) => {
      if (stopped) return
      if (ts - last >= 33) {
        draw()
        last = ts
      }
      if (!video.paused && !video.ended) raf = window.requestAnimationFrame(loop)
    }
    const start = () => {
      window.cancelAnimationFrame(raf)
      last = 0
      raf = window.requestAnimationFrame(loop)
    }
    const once = () => draw()
    draw()
    video.addEventListener('play', start)
    video.addEventListener('loadeddata', once)
    video.addEventListener('seeked', once)
    video.addEventListener('timeupdate', once)
    window.addEventListener('resize', once)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(once) : null
    ro?.observe(canvas)
    if (!video.paused) start()
    return () => {
      stopped = true
      window.cancelAnimationFrame(raf)
      video.removeEventListener('play', start)
      video.removeEventListener('loadeddata', once)
      video.removeEventListener('seeked', once)
      video.removeEventListener('timeupdate', once)
      window.removeEventListener('resize', once)
      ro?.disconnect()
    }
  }, [useCanvas])

  // OSCA 的 VTT 首次请求失败率很高（抽样约七成，个别文件要 7–8 次才成功）。
  // 拉取后自行解析 cue，不用 <track>：既避免手机浏览器原生黑底字幕，
  // 也不依赖旧版 WebView / X5 对 textTracks 的支持。
  React.useEffect(() => {
    if (!vtt) {
      setCues([])
      setCcAvailable(false)
      setCcFailed(false)
      return
    }
    // 等视频先拿到元数据再拉字幕，避免和视频首段 Range 请求抢同一网关连接
    if (!videoReady) return
    const controller = new AbortController()
    const sleep = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms) })
    setCues([])
    setCcAvailable(false)
    setCcFailed(false)

    const tryLoad = async () => {
      try {
        const res = await fetch(vtt, { signal: controller.signal })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const parsed = parseVtt(await res.text())
        if (parsed.length === 0) throw new Error('Empty VTT')
        if (controller.signal.aborted) return true
        setCues(parsed)
        setCcAvailable(true)
        setCcFailed(false)
        // 记住用户是否关过字幕：默认开启，手动关闭后换集也保持关闭
        setCcOn(readPref().cc !== false)
        return true
      } catch {
        return false
      }
    }

    ;(async () => {
      // 先快速重试，覆盖网关的短时 500 抖动
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        if (controller.signal.aborted) return
        if (await tryLoad()) return
        if (controller.signal.aborted) return
        await sleep(attempt * 500)
      }
      if (controller.signal.aborted) return
      setCcFailed(true)
      // 快速重试失败后不放弃：每 10 秒慢速补拉，网关恢复后字幕自动出现
      while (!controller.signal.aborted) {
        await sleep(10000)
        if (controller.signal.aborted) return
        if (await tryLoad()) return
      }
    })()
    return () => controller.abort()
  }, [vtt, src, vttRetry, videoReady])

  // 字幕时间轴：timeupdate（约 4 Hz）与 seek/play/metadata 时同步当前 cue
  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (!ccOn || cues.length === 0) {
      setCaption('')
      return
    }
    const sync = () => {
      const now = video.currentTime || 0
      const text = cues
        .filter((cue) => cue.start <= now && cue.end > now)
        .map((cue) => cue.text)
        .join('\n')
      setCaption(text)
    }
    video.addEventListener('timeupdate', sync)
    video.addEventListener('seeked', sync)
    video.addEventListener('play', sync)
    video.addEventListener('loadedmetadata', sync)
    sync()
    return () => {
      video.removeEventListener('timeupdate', sync)
      video.removeEventListener('seeked', sync)
      video.removeEventListener('play', sync)
      video.removeEventListener('loadedmetadata', sync)
    }
  }, [ccOn, cues])

  // 换集时重置状态
  React.useEffect(() => {
    setTime(0)
    setDuration(0)
    setBuffered(0)
    setCaption('')
    setPlaying(false)
    setBuffering(Boolean(src))
    setFailed(false)
    setVideoReady(false)
    setAspect(null)
    setChromeVisible(true)
    setDragTime(null)
    setHoverTime(null)
    setMenuOpen(false)
    setResumeFrom(null)
    setSlowLoad(false)
    retryCount.current = 0
    stallCount.current = 0
    startedRef.current = false
    resumedRef.current = false
    lastSaveRef.current = 0
    lastProgressRef.current = { t: 0, d: 0 }
    // 水合可能晚于 loadedmetadata：挂载时若已就绪，主动补一次元数据处理（续播 / 字幕 / 时长）
    const video = videoRef.current
    if (video && video.readyState >= 1) handleMetadata()
    if (retryTimer.current) {
      window.clearTimeout(retryTimer.current)
      retryTimer.current = 0
    }
  }, [src])

  // 手机网络 / OSCA 网关偶发卡住：长时间拿不到元数据才重载一次。
  // 大盘 MP4（几百 MB）在慢网下取 moov 可能要十几秒，12 秒就重载反而会
  // 反复打断下载、看起来永远在加载，所以放宽到 20 秒且只自动重载一次。
  React.useEffect(() => {
    const arm = () => {
      if (stallTimer.current) window.clearTimeout(stallTimer.current)
      stallTimer.current = window.setTimeout(() => {
        const video = videoRef.current
        if (!video || video.readyState >= 1) return
        // 用户还没点播放时不判定失败（部分浏览器会延迟预加载）
        if (!startedRef.current) { arm(); return }
        if (stallCount.current >= 1) {
          setBuffering(false)
          setSlowLoad(true)
          return
        }
        stallCount.current += 1
        setBuffering(true)
        video.load()
        arm()
      }, 20000)
    }
    arm()
    return () => {
      if (stallTimer.current) window.clearTimeout(stallTimer.current)
    }
  }, [src])

  React.useEffect(() => {
    const onChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element }
      if (!doc.fullscreenElement && !doc.webkitFullscreenElement) setExpanded(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('webkitfullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('webkitfullscreenchange', onChange)
    }
  }, [])

  React.useEffect(() => () => {
    if (retryTimer.current) window.clearTimeout(retryTimer.current)
  }, [])

  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return
    startedRef.current = true
    revealChrome()
    if (video.paused) {
      if (video.ended) video.currentTime = 0
      video.play().catch(() => setPlaying(false))
    } else {
      video.pause()
    }
  }

  // 以 video 元素为唯一时间源：手机浏览器可能记忆上次进度，metadata 加载后必须回读
  const syncFromVideo = () => {
    const video = videoRef.current
    if (!video) return
    const nextDuration = Number.isFinite(video.duration) ? video.duration : 0
    setDuration(nextDuration)
    if (!draggingRef.current) setTime(video.currentTime || 0)
    setPlaying(!video.paused)
    setMuted(video.muted)
    setVolume(video.volume)
    setRate(video.playbackRate)
    // 部分国产 WebView 对 <video> 的 intrinsic 高度处理异常（只画出顶部一条画面），
    // 用视频真实宽高比撑开舞台，video 再绝对定位铺满。
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const next = video.videoWidth / video.videoHeight
      setAspect((prev) => (prev && Math.abs(prev - next) < 0.01 ? prev : next))
    }
    try {
      const ranges = video.buffered
      if (ranges.length > 0) setBuffered(ranges.end(ranges.length - 1))
    } catch { /* 忽略 buffered 读取失败 */ }
    lastProgressRef.current = { t: video.currentTime || 0, d: nextDuration }
    // 同步锁屏媒体卡片的播放进度，约 1 秒一次即可
    if (nextDuration > 0 && typeof navigator !== 'undefined' && navigator.mediaSession) {
      const now = Date.now()
      if (now - lastMediaRef.current >= 1000) {
        lastMediaRef.current = now
        try {
          navigator.mediaSession.setPositionState({
            duration: nextDuration,
            playbackRate: video.playbackRate,
            position: Math.min(video.currentTime || 0, nextDuration),
          })
        } catch { /* 部分浏览器不支持进度同步 */ }
      }
    }
  }

  // 元数据到达：说明网关这次没卡住，取消看门狗并允许加载字幕
  const handleMetadata = () => {
    retryCount.current = 0
    if (stallTimer.current) {
      window.clearTimeout(stallTimer.current)
      stallTimer.current = 0
    }
    setVideoReady(true)
    setBuffering(false)
    setFailed(false)
    // 续播只在首次拿到元数据时判断一次（看门狗 / 错误重载会再次触发 metadata）
    const video = videoRef.current
    if (video && !resumedRef.current) {
      resumedRef.current = true
      // 直接读 localStorage：水合晚于 loadedmetadata 时，[src] effect 可能还没跑
      const saved = resumeRef.current ?? readPosition(src)
      if (saved && saved.t > RESUME_MIN) {
        const duration = Number.isFinite(video.duration) ? video.duration : 0
        const target = duration > 0 ? Math.min(saved.t, Math.max(0, duration - 1)) : saved.t
        if (target > RESUME_MIN && (duration === 0 || target < duration - RESUME_TAIL)) {
          video.currentTime = target
          setResumeFrom(target)
        }
      }
    }
    syncFromVideo()
  }

  // OSCA 视频 Range 请求同样偶发 500：先自动重载 2 次，仍失败再提示
  const handleVideoError = () => {
    const video = videoRef.current
    if (!video) return
    if (retryCount.current < 2) {
      retryCount.current += 1
      setBuffering(true)
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = 0
        videoRef.current?.load()
      }, retryCount.current * 800)
      return
    }
    setBuffering(false)
    setFailed(true)
  }

  const retryPlayback = () => {
    const video = videoRef.current
    if (!video) return
    retryCount.current = 0
    setFailed(false)
    setSlowLoad(false)
    setBuffering(true)
    video.load()
    revealChrome()
  }

  // 拖动/连按方向键时合并播报，只念最终落点（参考 Video.js status announcer）
  const announceSeek = (value: number) => {
    if (typeof document !== 'undefined' && document.activeElement === progressRef.current) return
    seekAnnounceRef.current = value
    if (seekAnnounceTimer.current) window.clearTimeout(seekAnnounceTimer.current)
    seekAnnounceTimer.current = window.setTimeout(() => {
      seekAnnounceTimer.current = 0
      announce(t('video.seekTo', { time: formatTime(seekAnnounceRef.current) }))
    }, 450)
  }

  const seek = (value: number) => {
    const video = videoRef.current
    if (!video) return
    // 用元素自身时长兜底：媒体键 / 快捷键可能先于 React 状态更新到达
    const upper = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : value
    const target = Math.max(0, Math.min(upper, value))
    video.currentTime = target
    setTime(target)
    announceSeek(target)
  }

  const skip = (delta: number) => {
    const video = videoRef.current
    if (!video) return
    const base = video.currentTime || 0
    const upper = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : base + delta
    seek(Math.max(0, Math.min(upper, base + delta)))
    revealChrome()
  }

  const progressRatio = (clientX: number) => {
    const el = progressRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }

  const startSeek = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!duration) return
    event.preventDefault()
    event.stopPropagation()
    draggingRef.current = true
    clearHideTimer()
    setChromeVisible(true)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 忽略 */ }
    const target = progressRatio(event.clientX) * duration
    dragTimeRef.current = target
    setDragTime(target)
  }

  const moveSeek = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      // 桌面端悬停预览目标时间
      if (event.pointerType === 'mouse' && duration > 0) {
        setHoverTime(progressRatio(event.clientX) * duration)
      }
      return
    }
    event.preventDefault()
    const target = progressRatio(event.clientX) * duration
    dragTimeRef.current = target
    setDragTime(target)
  }

  const finishSeek = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const target = dragTimeRef.current
    const video = videoRef.current
    if (video && duration > 0) {
      video.currentTime = Math.max(0, Math.min(duration, target))
      setTime(video.currentTime)
      announceSeek(video.currentTime)
    }
    setDragTime(null)
    setHoverTime(null)
    revealChrome()
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch { /* 忽略 */ }
  }

  const setVolumeTo = (value: number) => {
    const video = videoRef.current
    if (!video) return
    const next = Math.max(0, Math.min(1, value))
    video.volume = next
    video.muted = next === 0
    setVolume(next)
    setMuted(next === 0)
    writePref({ volume: next, muted: next === 0 })
  }

  const nudgeVolume = (delta: number) => {
    const video = videoRef.current
    if (!video) return
    const next = Math.max(0, Math.min(1, Math.round((video.volume + delta) * 100) / 100))
    setVolumeTo(next)
    showOsd(next === 0 ? t('video.osd.muted') : t('video.osd.volume', { value: Math.round(next * 100) }))
    revealChrome()
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    if (video.muted || video.volume === 0) {
      video.muted = false
      if (video.volume === 0) video.volume = 0.6
      setVolume(video.volume)
      setMuted(false)
    } else {
      video.muted = true
      setMuted(true)
    }
    writePref({ muted: video.muted, volume: video.volume })
    revealChrome()
  }

  const changeRate = (next: number) => {
    const video = videoRef.current
    const clamped = Math.max(0.25, Math.min(3, next))
    if (video) video.playbackRate = clamped
    setRate(clamped)
    writePref({ rate: clamped })
    announce(`${t('video.speed')} ${rateLabel(clamped)}`)
    setMenuOpen(false)
    revealChrome()
  }

  // < / > 逐档调速（YouTube 同款），与菜单共用一套档位
  const stepRate = (direction: number) => {
    const current = videoRef.current?.playbackRate ?? rate
    const next = direction > 0
      ? RATE_STEPS.find((value) => value > current + 0.001)
      : [...RATE_STEPS].reverse().find((value) => value < current - 0.001)
    if (next != null) {
      changeRate(next)
      showOsd(t('video.osd.speed', { value: rateLabel(next) }))
    }
  }

  // , / . 逐帧步进（仅暂停时逐帧，播放中先暂停）
  const stepFrame = (direction: number) => {
    const video = videoRef.current
    if (!video) return
    if (!video.paused) video.pause()
    const duration = Number.isFinite(video.duration) ? video.duration : 0
    const next = Math.max(0, (video.currentTime || 0) + direction / 30)
    video.currentTime = duration > 0 ? Math.min(duration, next) : next
    setTime(video.currentTime)
    revealChrome()
  }

  const toggleCc = () => {
    // 拉取失败时点字幕键等于重试；成功后恢复开关
    if (!ccAvailable) {
      if (ccFailed) setVttRetry((value) => value + 1)
      return
    }
    const next = !ccOn
    setCcOn(next)
    writePref({ cc: next })
    announce(next ? t('video.ccOn') : t('video.ccOff'))
    revealChrome()
  }

  // 字幕大小 / 颜色 / 背景（CVAA、Section508 要求播放器提供字幕外观控制）
  const changeCcSize = (size: CaptionSize) => {
    setCcSize(size)
    writePref({ ccSize: size })
    announce(`${t('video.captionSize')} ${t(`video.size.${size}`)}`)
    revealChrome()
  }

  const changeCcBg = (bg: CaptionBg) => {
    setCcBg(bg)
    writePref({ ccBg: bg })
    announce(`${t('video.ccBg')} ${t(`video.bg.${bg}`)}`)
    revealChrome()
  }

  const changeCcColor = (color: CaptionColor) => {
    setCcColor(color)
    writePref({ ccColor: color })
    announce(`${t('video.captionColor')} ${t(`video.color.${color}`)}`)
    revealChrome()
  }

  // 单集循环（央视播放器同款）
  const toggleLoop = () => {
    const next = !loop
    setLoop(next)
    writePref({ loop: next })
    announce(next ? t('video.loopOn') : t('video.loopOff'))
    revealChrome()
  }

  React.useEffect(() => {
    if (videoRef.current) videoRef.current.loop = loop
  }, [loop, videoReady])

  // 自动播放下一集（央视播放器同款）：播完倒计时 5 秒后切换
  const toggleAutoNext = () => {
    const next = !autoNext
    setAutoNext(next)
    writePref({ autoNext: next })
    announce(next ? t('video.autoNextOn') : t('video.autoNextOff'))
    revealChrome()
  }

  const onNextRef = React.useRef(onNext)
  onNextRef.current = onNext

  const handleEnded = () => {
    clearPosition(src)
    setPlaying(false)
    syncFromVideo()
    if (autoNext && onNextRef.current) setNextCountdown(5)
  }

  React.useEffect(() => {
    if (nextCountdown == null) return
    if (nextCountdown <= 0) {
      setNextCountdown(null)
      onNextRef.current?.()
      return
    }
    const timer = window.setTimeout(() => {
      setNextCountdown((n) => (n == null ? null : n - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [nextCountdown])

  const toggleTheater = () => {
    setTheater((value) => !value)
    setMenuOpen(false)
    revealChrome()
  }

  // 手机长按 2 倍速（YouTube 触屏同款）：播放中长按临时加速，松开恢复
  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = 0
    }
  }

  const endLongPress = () => {
    clearLongPress()
    if (!longPressActiveRef.current) return
    longPressActiveRef.current = false
    setBoostActive(false)
    const video = videoRef.current
    if (video) video.playbackRate = rateBeforeBoostRef.current
  }

  const handleTapPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!useCanvas || event.pointerType === 'mouse') return
    const video = videoRef.current
    // 只在播放中加速；暂停时长按仍按普通点击处理
    if (!video || video.paused) return
    // 注意：这里不能重置 lastTapRef，否则第二击的 pointerdown 会清掉双击判定
    clearLongPress()
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = 0
      const current = videoRef.current
      if (!current || current.paused) return
      longPressActiveRef.current = true
      suppressTapRef.current = true
      lastTapRef.current = { t: 0, x: 0 }
      rateBeforeBoostRef.current = current.playbackRate
      current.playbackRate = 2
      setBoostActive(true)
      // 取消可能已排队的单击，避免松手时又暂停
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current)
        tapTimerRef.current = 0
      }
      try { navigator.vibrate?.(10) } catch { /* 部分浏览器不支持 */ }
    }, LONG_PRESS_MS)
  }

  const handleTapPointerUp = () => {
    clearLongPress()
    if (!longPressActiveRef.current) return
    endLongPress()
    announce(t('video.boostOff'))
  }

  // 手机双击左/右侧快退/快进（YouTube 同款），带一次性视觉提示
  const flashTap = (side: 'back' | 'forward') => {
    setTapFlash({ side, id: Date.now() })
  }

  const handleVideoTap = (event: React.MouseEvent<HTMLButtonElement>) => {
    // 长按加速结束时浏览器还会补发 click，吞掉它
    if (suppressTapRef.current) {
      suppressTapRef.current = false
      lastTapRef.current = { t: 0, x: 0 }
      return
    }
    // 桌面：单击立即播放/暂停
    if (!useCanvas) {
      if (!chromeVisible && playing) { revealChrome(); return }
      togglePlay()
      return
    }
    const now = Date.now()
    const last = lastTapRef.current
    const rect = shellRef.current?.getBoundingClientRect()
    const fraction = rect && rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5
    // 300ms 内、位置接近 → 双击：
    // 左 40% 后退 10 秒，右 40% 前进 10 秒，中间播放/暂停。
    // 单击只控制控制条显隐，绝不改播放状态 —— 这样单击/双击/长按三种响应面互不抢占。
    if (now - last.t < DOUBLE_TAP_MS && Math.abs(event.clientX - last.x) < 70) {
      lastTapRef.current = { t: 0, x: 0 }
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current)
        tapTimerRef.current = 0
      }
      setChromeVisible(true)
      clearHideTimer()
      if (fraction < 0.4) {
        skip(-SKIP_SECONDS)
        flashTap('back')
      } else if (fraction > 0.6) {
        skip(SKIP_SECONDS)
        flashTap('forward')
      } else {
        togglePlay()
      }
      revealChrome()
      return
    }
    lastTapRef.current = { t: now, x: event.clientX }
    // 控制条已隐藏：第一击立刻唤出
    if (!chromeVisibleRef.current) {
      revealChrome()
      return
    }
    // 控制条可见：等过双击窗口再收起，避免双击的第二击把控制条一起收掉
    clearHideTimer()
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current)
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = 0
      if (videoRef.current && !videoRef.current.paused) setChromeVisible(false)
    }, DOUBLE_TAP_MS)
  }

  // 续播提示里的「从头播放」
  const restartFromStart = () => {
    const video = videoRef.current
    setResumeFrom(null)
    clearPosition(src)
    if (!video) return
    video.currentTime = 0
    setTime(0)
    startedRef.current = true
    void video.play().catch(() => setPlaying(false))
    revealChrome()
  }

  const togglePip = async () => {
    const video = videoRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null
    const doc = document as Document & {
      pictureInPictureElement?: Element
      exitPictureInPicture?: () => Promise<void>
    }
    if (!video) return
    try {
      if (doc.pictureInPictureElement) await doc.exitPictureInPicture?.()
      else await video.requestPictureInPicture?.()
    } catch { /* 浏览器拒绝时保持原状 */ }
  }

  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const enter = () => { setPipActive(true); announce(t('video.pipOn')) }
    const leave = () => { setPipActive(false); announce(t('video.pipOff')) }
    video.addEventListener('enterpictureinpicture', enter)
    video.addEventListener('leavepictureinpicture', leave)
    return () => {
      video.removeEventListener('enterpictureinpicture', enter)
      video.removeEventListener('leavepictureinpicture', leave)
    }
  }, [t, announce])

  const toggleFullscreen = async () => {
    const shell = shellRef.current
    if (!shell) return
    const doc = document as Document & {
      webkitFullscreenElement?: Element
      webkitExitFullscreen?: () => Promise<void> | void
    }
    const element = shell as HTMLElement & { webkitRequestFullscreen?: () => void }
    if (expanded) {
      try {
        if (doc.fullscreenElement || doc.webkitFullscreenElement) {
          await (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.())
        }
      } catch { /* 忽略退出失败 */ }
      setExpanded(false)
      announce(t('video.fullscreenOff'))
      return
    }
    // 请求原生全屏以隐藏浏览器地址栏；视频本身已缩成 2px 用 canvas 显示，
    // 浏览器没有可接管的视频图层，不会再弹它自己的播放器控件。
    setExpanded(true)
    try {
      if (element.requestFullscreen) await element.requestFullscreen()
      else element.webkitRequestFullscreen?.()
    } catch { /* 不支持时保留 CSS 全屏兜底 */ }
    announce(t('video.fullscreenOn'))
    revealChrome()
  }

  const close = async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element
      webkitExitFullscreen?: () => Promise<void> | void
    }
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        await (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.())
      }
    } catch { /* 忽略退出失败 */ }
    onClose()
  }

  // 键盘监听挂在 document 上：资料库弹层打开时焦点常停在关闭按钮上，
  // 只监听播放器自身会导致 ? / 空格等快捷键时灵时不灵（全屏后焦点进入播放器才恢复）。
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('input,textarea,select,[contenteditable="true"]')) return

    if (event.key === 'Escape') {
      // 捕获阶段拦下，避免资料库弹层把同一次 Esc 也当成关闭指令
      event.stopPropagation()
      if (helpOpen) { setHelpOpen(false); return }
      if (menuOpen) { setMenuOpen(false); return }
      if (theater) { setTheater(false); return }
      void close()
      return
    }
    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
      event.preventDefault()
      event.stopPropagation()
      setMenuOpen(false)
      setHelpOpen((value) => !value)
      return
    }
    // 不抢浏览器自己的快捷键：Ctrl/⌘+F 查找、Ctrl+T 新标签、Ctrl+M 等
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (helpOpen || menuOpen) return

    const key = event.key
    const lower = key.toLowerCase()
    const video = videoRef.current
    // 按钮上的空格/回车交给按钮本身；进度条上的方向键交给 slider，
    // 其余按键无论焦点在哪都按播放器快捷键处理。
    if ((key === ' ' || key === 'Enter') && target?.closest('button,a')) return
    if (target?.closest('[role="slider"]') && (key.startsWith('Arrow') || key === 'Home' || key === 'End')) return

    const consume = () => { event.preventDefault(); event.stopPropagation() }

    // 数字 0–9 跳到对应百分比（与 YouTube 一致）
    if (/^[0-9]$/.test(key)) {
      consume()
      const target = (Number(key) / 10) * (video?.duration ?? 0)
      seek(target)
      showOsd(t('video.osd.jump', { time: formatTime(target) }))
      return
    }
    switch (key) {
      case ' ':
      case 'Enter':
        consume(); togglePlay(); return
      case 'ArrowLeft':
        consume(); skip(-5); showOsd(t('video.osd.back', { n: 5 })); return
      case 'ArrowRight':
        consume(); skip(5); showOsd(t('video.osd.forward', { n: 5 })); return
      case 'ArrowUp':
        consume(); nudgeVolume(0.05); return
      case 'ArrowDown':
        consume(); nudgeVolume(-0.05); return
      case 'Home':
        consume(); seek(0); showOsd(t('video.osd.start')); return
      case 'End':
        consume(); seek(video?.duration ?? 0); showOsd(t('video.osd.end')); return
      case ',':
        consume()
        if (event.shiftKey) stepRate(-1); else stepFrame(-1)
        return
      case '.':
        consume()
        // 部分键盘布局/输入法下 Shift+, . 仍上报 , .，这里一并兼容
        if (event.shiftKey) stepRate(1); else stepFrame(1)
        return
      case '<':
        consume(); stepRate(-1); return
      case '>':
        consume(); stepRate(1); return
      default:
        break
    }
    if (lower === 'k') { consume(); togglePlay() }
    else if (lower === 'j') { consume(); skip(-SKIP_SECONDS); showOsd(t('video.osd.back', { n: SKIP_SECONDS })) }
    else if (lower === 'l') { consume(); skip(SKIP_SECONDS); showOsd(t('video.osd.forward', { n: SKIP_SECONDS })) }
    else if (lower === 'c') {
      consume()
      if (!ccAvailable) showOsd(t('video.osd.ccUnavailable'))
      else {
        toggleCc()
        showOsd(ccOn ? t('video.osd.ccOff') : t('video.osd.ccOn'))
      }
    }
    else if (lower === 'm') {
      consume()
      toggleMute()
      showOsd(video?.muted ? t('video.osd.muted') : t('video.osd.unmuted'))
    }
    else if (lower === 'f') { consume(); void toggleFullscreen() }
    else if (lower === 't') { consume(); toggleTheater() }
    else if (lower === 'p' && pipSupported) { consume(); void togglePip() }
  }

  const keyHandlerRef = React.useRef(onKeyDown)
  keyHandlerRef.current = onKeyDown
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => keyHandlerRef.current(event)
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [])

  // 资料库弹层默认把焦点放在关闭按钮上；延后一拍交给播放器，
  // 这样打开视频后不点鼠标也能直接按空格 / ?。
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      shellRef.current?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  // 媒体键回调统一经 ref 取最新实现（effect 只挂一次）
  seekApiRef.current = { to: seek, by: skip }

  const displayTime = dragTime ?? time
  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0
  const bufferedPercent = duration > 0 ? Math.min(100, Math.max(0, (buffered / duration) * 100)) : 0
  const hoverPercent = duration > 0 && hoverTime != null ? (hoverTime / duration) * 100 : 0
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  // 快捷键表：与 onKeyDown 的实际行为一一对应，避免「说明写了但没实现」
  const helpGroups: Array<{ title: string; rows: Array<{ keys: string[]; label: string }> }> = [
    {
      title: t('video.help.group.play'),
      rows: [
        { keys: ['Space', 'K'], label: t('video.help.play') },
        { keys: ['J', 'L'], label: t('video.help.skip10') },
        { keys: ['←', '→'], label: t('video.help.skip5') },
        { keys: ['0–9'], label: t('video.help.percent') },
        { keys: ['Home', 'End'], label: t('video.help.homeend') },
        { keys: [',', '.'], label: t('video.help.frame') },
      ],
    },
    {
      title: t('video.help.group.sound'),
      rows: [
        { keys: ['↑', '↓'], label: t('video.help.vol') },
        { keys: ['M'], label: t('video.help.mute') },
      ],
    },
    {
      title: t('video.help.group.view'),
      rows: [
        { keys: ['C'], label: t('video.help.cc') },
        { keys: ['<', '>'], label: t('video.help.rate') },
        { keys: ['F'], label: t('video.help.fullscreen') },
        { keys: ['T'], label: t('video.help.theater') },
        ...(pipSupported ? [{ keys: ['P'], label: t('video.help.pip') }] : []),
      ],
    },
    {
      title: t('video.help.group.misc'),
      rows: [
        { keys: ['?'], label: t('video.help.help') },
        { keys: ['Esc'], label: t('video.help.esc') },
      ],
    },
  ]

  return (
    <div
      ref={shellRef}
      className={`sg-video${expanded ? ' is-expanded' : ''}${theater ? ' is-theater' : ''}`}
      data-cc-size={ccSize}
      data-cc-bg={ccBg}
      data-cc-color={ccColor}
      tabIndex={0}
      role="group"
      aria-label={title}
      onPointerUp={(event) => {
        // 鼠标点过按钮后释放焦点，避免之后按空格又去激活刚才那个按钮
        if (event.pointerType !== 'mouse') return
        const button = (event.target as Element).closest('button')
        button?.blur()
      }}
    >
      {/* 屏幕阅读器状态播报：播放/暂停、字幕、全屏、倍速、跳转落点 */}
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <div
        className={`sg-video-stage${chromeVisible ? '' : ' is-idle'}${dragTime != null ? ' is-dragging' : ''}`}
        style={aspect ? ({ aspectRatio: String(aspect), '--sg-ratio': String(aspect) } as React.CSSProperties) : undefined}
        onPointerMove={() => { if (menuOpen) return; revealChrome() }}
        // 鼠标移入立即唤出控制条：避免自动隐藏后要先点一下才看到按钮
        onPointerEnter={(event) => { if (event.pointerType === 'mouse') revealChrome() }}
      >
        <video
          ref={videoRef}
          className={`sg-video-el${useCanvas ? ' is-canvas-source' : ''}`}
          src={src}
          playsInline
          preload="metadata"
          // 不再需要 crossOrigin：字幕已改为自行解析，避免 CORS 头偶发缺失导致整段视频无法播放
          // 国产浏览器（X5/部分 WebView）兼容：强制内联 H5 播放，禁止接管全屏
          {...{
            'webkit-playsinline': 'true',
            'x5-playsinline': 'true',
            'x5-video-player-type': 'h5',
            'x5-video-player-fullscreen': 'false',
          }}
          onPlay={() => { setNextCountdown(null); syncFromVideo() }}
          onPause={syncFromVideo}
          onEnded={handleEnded}
          onTimeUpdate={syncFromVideo}
          onLoadedMetadata={handleMetadata}
          onLoadedData={handleMetadata}
          onDurationChange={syncFromVideo}
          onProgress={syncFromVideo}
          onSeeking={syncFromVideo}
          onSeeked={syncFromVideo}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => { setBuffering(false); syncFromVideo() }}
          onError={handleVideoError}
          onVolumeChange={syncFromVideo}
        />

        <canvas ref={canvasRef} className={`sg-video-canvas${useCanvas ? ' is-on' : ''}`} aria-hidden="true" />

        {/* 首帧封面：未开始播放时替代黑屏；开始播放后自动让位给画面 */}
        {poster && !playing && time < 0.05 && !failed && (
          <img className="sg-video-poster" src={poster} alt="" aria-hidden="true" draggable={false} />
        )}

        {/* 透明点击层：让点击落在按钮而不是 <video> 上，降低国产浏览器接管原生播放器的概率 */}
        <button
          type="button"
          className="sg-video-tap"
          onClick={handleVideoTap}
          onDoubleClick={() => { if (!useCanvas) void toggleFullscreen() }}
          onPointerDown={handleTapPointerDown}
          onPointerUp={handleTapPointerUp}
          onPointerCancel={handleTapPointerUp}
          // 触屏长按会弹系统菜单，必须拦掉，否则 2 倍速手势会被打断
          onContextMenu={(event) => { if (useCanvas) event.preventDefault() }}
          aria-label={useCanvas ? t('video.controls') : (playing ? t('video.pause') : t('video.play'))}
        />

        {/* 手机长按 2 倍速的提示 */}
        {boostActive && (
          <div className="sg-video-boost" aria-hidden="true">
            <span>2×</span>
            <small>{t('video.boost')}</small>
          </div>
        )}

        {/* 手机双击快退/快进的瞬时反馈 */}
        {tapFlash && (
          <div
            key={tapFlash.id}
            className={`sg-video-tapflash is-${tapFlash.side}`}
            aria-hidden="true"
          >
            {tapFlash.side === 'back' ? <RotateCcw size={20} /> : <RotateCw size={20} />}
            <span>{SKIP_SECONDS}s</span>
          </div>
        )}

        {failed && (
          <div className="sg-video-failed" role="alert">
            <span>{t('video.fail')}</span>
            <button type="button" onClick={retryPlayback}>
              {t('video.retry')}
            </button>
          </div>
        )}

        {buffering && <Loader2 className="sg-video-spinner spin" size={36} aria-label={t('video.loading')} />}

        {slowLoad && !videoReady && !failed && (
          <div className="sg-video-slow" role="status">
            <span>{t('video.slow')}</span>
            <button type="button" onClick={retryPlayback}>{t('video.retry')}</button>
          </div>
        )}

        {nextCountdown != null && onNext && !failed && (
          <div className="sg-video-next" role="dialog" aria-label={t('video.autoNext')}>
            <p>{t('video.nextIn', { n: nextCountdown })}</p>
            {nextTitle && <strong>{nextTitle}</strong>}
            <div className="sg-video-next-actions">
              <button type="button" onClick={() => { setNextCountdown(null); onNext() }}>{t('video.nextNow')}</button>
              <button type="button" onClick={() => setNextCountdown(null)}>{t('video.nextCancel')}</button>
            </div>
          </div>
        )}

        {!playing && (
          <button type="button" className="sg-video-bigplay" onClick={togglePlay} aria-label={t('video.play')}>
            <Play size={28} fill="currentColor" />
          </button>
        )}

        {resumeFrom != null && (
          <div className="sg-video-resume" role="status">
            <span>{t('video.resumed', { time: formatTime(resumeFrom) })}</span>
            <button type="button" onClick={restartFromStart}>{t('video.restart')}</button>
            <button
              type="button"
              className="sg-video-resume-x"
              onClick={() => setResumeFrom(null)}
              aria-label={t('video.dismiss')}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {ccOn && caption && (
          <div className={`sg-video-caption${chromeVisible ? ' is-raised' : ''}`}>{caption}</div>
        )}

        {/* 弹层头部已有关闭键；仅全屏时播放器自带关闭键，避免两个 × 叠在一起 */}
        {expanded && (
          <button type="button" className="sg-video-close" onClick={() => void close()} aria-label={t('video.close')}>
            <X size={18} />
          </button>
        )}

        <div className={`sg-video-chrome${chromeVisible ? ' is-visible' : ''}`}>
          <div className="sg-video-top">
            <span className="sg-video-title">{title}</span>
            {ccFailed && <span className="sg-video-note">{t('video.subtitleFail')}</span>}
          </div>

          <div className="sg-video-bottom">
            {ccFailed && <span className="sg-video-note sg-video-note-mobile">{t('video.subtitleFail')}</span>}
            <div
              ref={progressRef}
              className="sg-video-progress"
              role="slider"
              tabIndex={0}
              aria-label={t('video.progress')}
              aria-orientation="horizontal"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(displayTime)}
              aria-valuetext={`${spokenTime(displayTime, t)}${t('video.of')}${spokenTime(duration, t)}`}
              onPointerDown={startSeek}
              onPointerMove={moveSeek}
              onPointerUp={finishSeek}
              onPointerCancel={finishSeek}
              onPointerLeave={() => setHoverTime(null)}
              onKeyDown={(event) => {
                event.stopPropagation()
                const video = videoRef.current
                const key = event.key
                if (key === 'ArrowLeft' || key === 'ArrowDown') {
                  event.preventDefault()
                  skip(-5)
                } else if (key === 'ArrowRight' || key === 'ArrowUp') {
                  event.preventDefault()
                  skip(5)
                } else if (key === 'PageDown') {
                  event.preventDefault()
                  skip(-30)
                } else if (key === 'PageUp') {
                  event.preventDefault()
                  skip(30)
                } else if (key === 'Home') {
                  event.preventDefault()
                  seek(0)
                } else if (key === 'End') {
                  event.preventDefault()
                  seek(video?.duration ?? 0)
                } else if (/^[0-9]$/.test(key)) {
                  event.preventDefault()
                  seek((Number(key) / 10) * (video?.duration ?? 0))
                }
              }}
            >
              <span className="sg-video-rail">
                <span className="sg-video-buffer" style={{ width: `${bufferedPercent}%` }} />
                <span className="sg-video-fill" style={{ width: `${playedPercent}%` }} />
              </span>
              <span className="sg-video-thumb" style={{ left: `${playedPercent}%` }} />
              {hoverTime != null && (
                <span className="sg-video-tip" style={{ left: `${hoverPercent}%` }}>{formatTime(hoverTime)}</span>
              )}
            </div>

            <div className="sg-video-row">
              <button
                type="button"
                className="sg-video-btn"
                onClick={togglePlay}
                aria-label={playing ? t('video.pause') : t('video.play')}
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button type="button" className="sg-video-btn sg-video-skip" onClick={() => skip(-SKIP_SECONDS)} aria-label={t('video.back10')} title={t('video.back10')}>
                <RotateCcw size={17} />
              </button>
              <button type="button" className="sg-video-btn sg-video-skip" onClick={() => skip(SKIP_SECONDS)} aria-label={t('video.forward10')} title={t('video.forward10')}>
                <RotateCw size={17} />
              </button>

              <div className="sg-video-volume">
                <button
                  type="button"
                  className="sg-video-btn"
                  onClick={toggleMute}
                  aria-label={muted ? t('video.unmute') : t('video.mute')}
                >
                  <VolumeIcon size={18} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(event) => setVolumeTo(Number(event.target.value))}
                  aria-label={t('video.volume')}
                />
              </div>

              <span className="sg-video-time">
                {formatTime(displayTime)} / {formatTime(duration)}
              </span>
              <span className="sg-video-spacer" />

              {Boolean(vtt) && (
                <button
                  type="button"
                  className={`sg-video-btn${ccOn && ccAvailable ? ' is-on' : ''}`}
                  onClick={toggleCc}
                  aria-label={ccFailed ? t('video.subtitleFail') : t('video.captions')}
                  aria-pressed={ccOn && ccAvailable}
                  title={ccFailed ? t('video.subtitleFail') : t('video.captions')}
                >
                  <Captions size={19} />
                </button>
              )}

              <div className="sg-video-menu-wrap" ref={menuRef}>
                <button
                  type="button"
                  className={`sg-video-btn${menuOpen ? ' is-on' : ''}`}
                  onClick={() => { setMenuOpen((value) => !value); revealChrome() }}
                  aria-label={t('video.settings')}
                  aria-expanded={menuOpen}
                  aria-controls="sg-video-settings-menu"
                  title={t('video.settings')}
                >
                  <Settings2 size={18} />
                </button>
                {menuOpen && (
                  <div id="sg-video-settings-menu" className="sg-video-menu" role="menu" aria-label={t('video.settings')}>
                    <span className="sg-video-menu-title">{t('video.speed')}</span>
                    {RATES.map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={rate === value}
                        className={rate === value ? 'is-active' : ''}
                        onClick={() => changeRate(value)}
                      >
                        <span>{rateLabel(value)}</span>
                        {rate === value && <Check size={13} />}
                      </button>
                    ))}
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={loop}
                      className={loop ? 'is-active' : ''}
                      onClick={toggleLoop}
                    >
                      <span>{t('video.loop')}</span>
                      {loop && <Check size={13} />}
                    </button>
                    {onNext && (
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={autoNext}
                        className={autoNext ? 'is-active' : ''}
                        onClick={toggleAutoNext}
                      >
                        <span>{t('video.autoNext')}</span>
                        {autoNext && <Check size={13} />}
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMenuOpen(false); setHelpOpen(true) }}
                    >
                      <span>{t('video.shortcuts')}</span>
                      <kbd>?</kbd>
                    </button>
                    {Boolean(vtt) && (
                      <>
                        <span className="sg-video-menu-title">{t('video.captionSize')}</span>
                        {CC_SIZES.map((size) => (
                          <button
                            key={size}
                            type="button"
                            role="menuitemradio"
                            aria-checked={ccSize === size}
                            className={ccSize === size ? 'is-active' : ''}
                            onClick={() => changeCcSize(size)}
                          >
                            <span>{t(`video.size.${size}`)}</span>
                            {ccSize === size && <Check size={13} />}
                          </button>
                        ))}
                        <span className="sg-video-menu-title">{t('video.captionColor')}</span>
                        {CC_COLORS.map((color) => (
                          <button
                            key={color}
                            type="button"
                            role="menuitemradio"
                            aria-checked={ccColor === color}
                            className={ccColor === color ? 'is-active' : ''}
                            onClick={() => changeCcColor(color)}
                          >
                            <span>{t(`video.color.${color}`)}</span>
                            {ccColor === color && <Check size={13} />}
                          </button>
                        ))}
                        <span className="sg-video-menu-title">{t('video.ccBg')}</span>
                        {CC_BGS.map((bg) => (
                          <button
                            key={bg}
                            type="button"
                            role="menuitemradio"
                            aria-checked={ccBg === bg}
                            className={ccBg === bg ? 'is-active' : ''}
                            onClick={() => changeCcBg(bg)}
                          >
                            <span>{t(`video.bg.${bg}`)}</span>
                            {ccBg === bg && <Check size={13} />}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>

              {onNext && (
                <button
                  type="button"
                  className="sg-video-btn"
                  onClick={onNext}
                  aria-label={t('video.next')}
                  title={nextTitle ? `${t('video.next')}: ${nextTitle}` : t('video.next')}
                >
                  <SkipForward size={18} />
                </button>
              )}

              {pipSupported && (
                <button
                  type="button"
                  className={`sg-video-btn${pipActive ? ' is-on' : ''}`}
                  onClick={() => void togglePip()}
                  aria-label={t('video.pip')}
                  title={t('video.pip')}
                >
                  <PictureInPicture2 size={18} />
                </button>
              )}

              {!useCanvas && (
                <button
                  type="button"
                  className={`sg-video-btn${theater ? ' is-on' : ''}`}
                  onClick={toggleTheater}
                  aria-label={theater ? t('video.exitTheater') : t('video.theater')}
                  title={theater ? t('video.exitTheater') : t('video.theater')}
                >
                  <Maximize2 size={18} />
                </button>
              )}

              <button
                type="button"
                className="sg-video-btn"
                onClick={() => void toggleFullscreen()}
                aria-label={expanded ? t('video.exitFullscreen') : t('video.fullscreen')}
              >
                {expanded ? <Minimize size={18} /> : <Maximize size={18} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {osd && (
        <div key={osd.seq} className="sg-video-osd" aria-hidden="true">{osd.text}</div>
      )}

      {helpOpen && (
        <div
          className="sg-video-help"
          role="dialog"
          aria-modal="true"
          aria-label={t('video.help.title')}
          onClick={(event) => { event.stopPropagation(); setHelpOpen(false) }}
        >
          <div className="sg-video-help-panel" onClick={(event) => event.stopPropagation()}>
            <header>
              <div>
                <strong>{t('video.help.title')}</strong>
                <p>{t('video.help.subtitle')}</p>
              </div>
              <button
                type="button"
                className="sg-video-help-close"
                onClick={() => setHelpOpen(false)}
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </header>
            <div className="sg-video-help-groups">
              {helpGroups.map((group) => (
                <section key={group.title}>
                  <h3>{group.title}</h3>
                  <ul>
                    {group.rows.map((row) => (
                      <li key={row.label}>
                        <span className="sg-video-keys">
                          {row.keys.map((key) => <kbd key={key}>{key}</kbd>)}
                        </span>
                        <span>{row.label}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
