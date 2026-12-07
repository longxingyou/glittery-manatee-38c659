/**
 * 分享链与 URL 参数：只在浏览器调用。
 */

import { MAX_CHAIN } from './beats-types'

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function encodeChain(chain: string[]): string {
  try {
    return toBase64Url(JSON.stringify(chain.map((w) => String(w).slice(0, 500)).slice(0, MAX_CHAIN)))
  } catch {
    return ''
  }
}

export function decodeChain(raw: string): string[] | null {
  const text = fromBase64Url(raw)
  if (!text) return null
  try {
    const arr = JSON.parse(text) as unknown
    if (!Array.isArray(arr) || arr.length === 0 || arr.length > MAX_CHAIN) return null
    return arr.map((w) => String(w).slice(0, 500)).filter(Boolean)
  } catch {
    return null
  }
}

export function shareUrlFor(chain: string[], room?: string): string {
  const base = typeof location !== 'undefined'
    ? `${location.origin}/play/beats`
    : '/play/beats'
  const params = new URLSearchParams()
  if (room) params.set('room', room)
  else if (chain.length > 1) params.set('c', encodeChain(chain))
  const q = params.toString()
  return q ? `${base}?${q}` : base
}

/** 观战链接：同一房间码 + spectate=1 */
export function roomSpectateUrl(code: string): string {
  const base = typeof location !== 'undefined' ? `${location.origin}/play/beats` : '/play/beats'
  const params = new URLSearchParams({ room: code, spectate: '1' })
  return `${base}?${params.toString()}`
}

/** 读 URL 的 ?c= 与 ?room=（仅在浏览器调用） */
export function readUrlParams(): { chain: string[] | null; room: string | null } {
  if (typeof location === 'undefined') return { chain: null, room: null }
  const p = new URLSearchParams(location.search)
  const raw = p.get('c')
  const room = (p.get('room') || '').trim().toUpperCase()
  return {
    chain: raw ? decodeChain(raw) : null,
    room: /^[A-Z0-9]{4}$/.test(room) ? room : null,
  }
}

/** 把分享链接写进地址栏（不刷新），便于用户复制 */
export function syncUrl(room?: string): void {
  if (typeof history === 'undefined') return
  const params = new URLSearchParams(location.search)
  if (room) {
    params.set('room', room)
    params.delete('c')
  } else {
    params.delete('room')
  }
  const q = params.toString()
  history.replaceState(null, '', q ? `${location.pathname}?${q}` : location.pathname)
}
