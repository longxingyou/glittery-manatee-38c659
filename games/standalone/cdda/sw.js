// CDDA 离线缓存：版本目录 /v/* 下的 wasm/data/语言包按内容哈希永久缓存，
// 入口 html 与 manifest 走网络优先并回退缓存，使首次完整加载后断网也能再次启动。
const CACHE = 'sg-cdda-v1'
const SHELL = ['./index.html', './manifest.json']

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .catch(() => undefined),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

async function cacheFirst(request, cacheKey) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(cacheKey)
  if (hit) return hit
  const res = await fetch(request)
  if (res && res.ok) {
    cache.put(cacheKey, res.clone()).catch(() => undefined)
  }
  return res
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE)
  try {
    const res = await fetch(request)
    if (res && res.ok) {
      cache.put(request, res.clone()).catch(() => undefined)
    }
    return res
  } catch (err) {
    const hit = await cache.match(request)
    if (hit) return hit
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html')
      if (shell) return shell
    }
    throw err
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.includes('/v/')) {
    // 去掉重试参数，版本目录本身就是内容哈希地址。
    const cacheKey = new Request(url.origin + url.pathname)
    event.respondWith(cacheFirst(request, cacheKey))
    return
  }

  event.respondWith(networkFirst(request))
})
