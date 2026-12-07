/**
 * 「什么打败什么」判定/提示缓存的唯一版本来源。
 *
 * 服务端 DO 缓存键与浏览器判定缓存都从这里派生；改动判定逻辑时只改这一个常量，
 * 避免过去「服务端升了、客户端没升」造成的新旧判定混用。
 */
export const BEATS_CACHE_VERSION = '1.10'

/** 服务端 DO 缓存键前缀（例：p1.10） */
export const BEATS_SERVER_CACHE_TAG = `p${BEATS_CACHE_VERSION}`

/** 浏览器判定缓存 localStorage 键（例：sg-beats-verdicts-v1.10） */
export const BEATS_VERDICT_STORAGE_KEY = `sg-beats-verdicts-v${BEATS_CACHE_VERSION}`
