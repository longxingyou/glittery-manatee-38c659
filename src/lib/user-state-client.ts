/**
 * 用户本地状态的「本地优先」同步客户端。
 *
 * 与 /api/user-state 配合：
 * - 本地写入立即生效（localStorage），同时记录本地时间戳；
 * - 打开页面时按 key 拉取服务端版本，服务端更新则覆盖本地，本地更新则推上去；
 * - 保存后 1.5s 防抖上传；离线/失败不阻塞，下次同步按时间戳自动补推。
 *
 * 仅同步浏览器 localStorage 与本站同源的键；不做 4 位配对码（本站已有账号体系）。
 */
const TS_PREFIX = 'sg:user-state:ts:'
const KEY_RE = /^[a-z0-9][a-z0-9:._-]{0,63}$/i
const PUSH_DEBOUNCE_MS = 1_500

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const dirty = new Set<string>()
let flushBound = false

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined'
}

function isValidKey(key: string): boolean {
  return KEY_RE.test(key)
}

export function readLocalState(key: string): string | null {
  if (!isBrowser() || !isValidKey(key)) return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function localStateTs(key: string): number {
  if (!isBrowser() || !isValidKey(key)) return 0
  try {
    const n = Number(localStorage.getItem(`${TS_PREFIX}${key}`) || 0)
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

function setLocalTs(key: string, ts: number): void {
  try {
    localStorage.setItem(`${TS_PREFIX}${key}`, String(ts))
  } catch {
    /* 隐私模式忽略 */
  }
}

export function writeLocalState(key: string, value: string, ts = Date.now()): void {
  if (!isBrowser() || !isValidKey(key)) return
  try {
    localStorage.setItem(key, value)
    setLocalTs(key, ts)
  } catch {
    /* 隐私模式忽略 */
  }
}

async function pushKeys(keys: string[], keepalive = false): Promise<boolean> {
  if (!isBrowser() || keys.length === 0) return false
  const items = keys.map((key) => ({
    key,
    value: readLocalState(key) ?? '',
    updatedAt: localStateTs(key) || Date.now(),
  }))
  try {
    const res = await fetch('/api/user-state', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
      keepalive,
      signal: keepalive ? undefined : AbortSignal.timeout(8_000),
    })
    return res.ok
  } catch {
    return false
  }
}

function flushDirty(keepalive = false): void {
  if (dirty.size === 0) return
  const keys = Array.from(dirty)
  dirty.clear()
  void pushKeys(keys, keepalive).then((ok) => {
    if (!ok) for (const key of keys) dirty.add(key)
  })
}

function bindFlush(): void {
  if (flushBound || !isBrowser()) return
  flushBound = true
  window.addEventListener('online', () => flushDirty())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushDirty(true)
  })
}

/** 本地保存 + 防抖上云。适合文本框、错题本等高频编辑入口。 */
export function saveLocalState(key: string, value: string): void {
  if (!isBrowser() || !isValidKey(key)) return
  writeLocalState(key, value, Date.now())
  dirty.add(key)
  bindFlush()
  const existing = timers.get(key)
  if (existing) clearTimeout(existing)
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key)
      flushDirty()
    }, PUSH_DEBOUNCE_MS),
  )
}

export interface PullResult {
  ok: boolean
  /** 服务端版本更新、已覆盖到本地的 key。 */
  applied: string[]
  /** 本地版本更新、已推送到服务端的 key。 */
  pushed: string[]
}

/**
 * 拉取并合并指定 key。
 * 冲突规则：updatedAt 较新者胜；相同时间戳保留本地。
 */
export async function pullAndMergeUserState(
  keys: string[],
  opts?: { signal?: AbortSignal },
): Promise<PullResult> {
  const valid = keys.filter(isValidKey)
  if (!isBrowser() || valid.length === 0) return { ok: true, applied: [], pushed: [] }
  try {
    const res = await fetch(`/api/user-state?keys=${encodeURIComponent(valid.join(','))}`, {
      credentials: 'same-origin',
      signal: opts?.signal ?? AbortSignal.timeout(8_000),
    })
    if (!res.ok) return { ok: false, applied: [], pushed: [] }
    const data = (await res.json()) as {
      items?: Array<{ key: string; value: string; updatedAt: string }>
    }
    const serverMap = new Map((data.items || []).map((row) => [row.key, row]))
    const applied: string[] = []
    const toPush: string[] = []
    for (const key of valid) {
      const server = serverMap.get(key)
      const serverTs = server ? Date.parse(server.updatedAt) || 0 : 0
      const localTs = localStateTs(key)
      const localValue = readLocalState(key)

      // 首次同步（本地还没有时间戳）：
      // - 本地有内容 → 视为当前设备的最新状态，补一个时间戳后推上去，避免被旧服务端值覆盖；
      // - 本地为空 → 采用服务端值。
      if (localTs === 0) {
        if (localValue !== null && localValue !== '') {
          setLocalTs(key, Date.now())
          toPush.push(key)
        } else if (server) {
          writeLocalState(key, server.value, serverTs)
          applied.push(key)
        }
        continue
      }

      if (server && serverTs > localTs) {
        if (localValue !== server.value) {
          writeLocalState(key, server.value, serverTs)
          applied.push(key)
        } else {
          setLocalTs(key, serverTs)
        }
      } else if (localTs > serverTs) {
        toPush.push(key)
      }
    }
    let pushed: string[] = []
    if (toPush.length > 0 && (await pushKeys(toPush))) pushed = toPush
    return { ok: true, applied, pushed }
  } catch {
    return { ok: false, applied: [], pushed: [] }
  }
}
