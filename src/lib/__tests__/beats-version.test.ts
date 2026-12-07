import { describe, expect, it } from 'vitest'

import {
  BEATS_CACHE_VERSION,
  BEATS_SERVER_CACHE_TAG,
  BEATS_VERDICT_STORAGE_KEY,
} from '../beats-version'

describe('缓存版本单一来源', () => {
  it('服务端与浏览器缓存键来自同一个版本号', () => {
    expect(BEATS_SERVER_CACHE_TAG).toBe(`p${BEATS_CACHE_VERSION}`)
    expect(BEATS_VERDICT_STORAGE_KEY).toBe(`sg-beats-verdicts-v${BEATS_CACHE_VERSION}`)
    expect(BEATS_VERDICT_STORAGE_KEY).toContain(BEATS_CACHE_VERSION)
  })
})
