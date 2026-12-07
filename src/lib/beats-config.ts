/**
 * 裁判配置解析：后台「设置」优先，env 兜底。
 * 只被服务端路由引用；DO 内没有后台设置缓存，直接走 configFromEnv。
 */

import * as dbApi from '../../db/index.js'
import { getEnv } from './server-env.js'
import { asProtocol, type JudgeConfig } from './beats-judge.js'

export async function resolveJudgeConfig(): Promise<JudgeConfig> {
  const env = getEnv()
  const fromEnv: JudgeConfig = {
    provider: asProtocol(env.BEATS_LLM_PROVIDER),
    baseUrl: (env.BEATS_LLM_BASE_URL || '').trim(),
    model: (env.BEATS_LLM_MODEL || '').trim(),
    apiKey: (env.BEATS_LLM_API_KEY || '').trim(),
    search: false,
    searchEngines: '',
  }
  try {
    const db = await dbApi.getBeatsLlmConfig()
    if (db.apiKey) {
      return {
        provider: db.provider,
        baseUrl: db.baseUrl || fromEnv.baseUrl,
        model: db.model || fromEnv.model,
        apiKey: db.apiKey,
        search: db.search,
        searchEngines: db.searchEngines,
      }
    }
    return { ...fromEnv, search: db.search, searchEngines: db.searchEngines }
  } catch {
    return fromEnv
  }
}
