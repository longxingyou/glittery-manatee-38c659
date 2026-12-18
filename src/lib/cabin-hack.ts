/**
 * 《黑进小屋》规则递进型密码谜题：纯函数引擎与本地状态。
 *
 * 规则、文案按语言分套；这里只放确定性的校验逻辑与可持久化的关卡状态，
 * 不依赖 React / DOM / 网络，便于在 node 环境做单元测试。
 */

export type HackLang = 'zh' | 'en' | 'ru'

export type HackRuleId =
  | 'len'
  | 'site'
  | 'digit'
  | 'palindrome'
  | 'multiple4'
  | 'miso'
  | 'cabin'
  | 'door'
  | 'order'
  | 'symbol'
  | 'seed'
  | 'ending'

export const HACK_RULE_IDS: HackRuleId[] = [
  'len', 'site', 'digit', 'palindrome', 'multiple4', 'miso',
  'cabin', 'door', 'order', 'symbol', 'seed', 'ending',
]

export const HACK_INPUT_MAX = 300
export const CABIN_HACK_STORAGE_KEY = 'sg.cabin.hack.v1'

type HackPack = {
  siteWords: string[]
  catWords: string[]
  cabinWords: string[]
  cabinExample: string
}

const PACKS: Record<HackLang, HackPack> = {
  zh: {
    siteWords: ['小屋', 'syntax', 'garden', 'cabin', 'miso'],
    catWords: ['猫'],
    cabinWords: ['鱼干'],
    cabinExample: '鱼干',
  },
  en: {
    siteWords: ['cabin', 'syntax', 'garden', 'miso'],
    catWords: ['cat'],
    cabinWords: ['fish'],
    cabinExample: 'fish',
  },
  ru: {
    siteWords: ['дом', 'домик', 'cabin', 'syntax', 'garden', 'miso'],
    catWords: ['кот', 'кошк'],
    cabinWords: ['рыб'],
    cabinExample: 'рыба',
  },
}

function hasForbiddenCat(norm: string, lang: HackLang): boolean {
  if (lang === 'zh') return norm.includes('猫')
  if (lang === 'en') return /\bcats?\b/.test(norm)
  // 俄语只匹配「кот」词族与「кошка」，避免误伤 который 之类普通单词。
  return /(?:^|[^а-яё])(?:кот(?:а|у|ом|е|ы|ов|ам|ами|ах|ик|ика|ику|иком)?|кошк[а-яё]*)(?=[^а-яё]|$)/.test(norm)
}

export type HackContext = {
  lang: HackLang
  value: string
  trimmed: string
  norm: string
  chars: string[]
  lowerChars: string[]
}

export type HackRule = {
  id: HackRuleId
  check: (ctx: HackContext) => boolean
}

export type HackRuleResult = {
  id: HackRuleId
  index: number
  satisfied: boolean
  visible: boolean
}

export type HackEvaluation = {
  results: HackRuleResult[]
  solvedCount: number
  visibleCount: number
  total: number
  complete: boolean
  currentRuleId: HackRuleId | null
}

export function normalizeHackLang(lang: string | undefined | null): HackLang {
  return lang === 'en' || lang === 'ru' ? lang : 'zh'
}

export function buildHackContext(value: string, lang: HackLang): HackContext {
  const trimmed = value.trim()
  const chars = Array.from(trimmed)
  return {
    lang,
    value,
    trimmed,
    norm: trimmed.toLowerCase(),
    chars,
    lowerChars: chars.map((ch) => ch.toLowerCase()),
  }
}

/** 规则必须按顺序解锁：前面全满足时下一条才出现，完成时 12 条全亮。 */
export function createHackRules(lang: HackLang): HackRule[] {
  const pack = PACKS[lang]
  const hasTwin = (ctx: HackContext) => {
    for (let i = 0; i < ctx.lowerChars.length - 1; i++) {
      const a = ctx.lowerChars[i]
      if (a && a.trim() && a === ctx.lowerChars[i + 1]) return true
    }
    return false
  }
  const hasThreePalindrome = (ctx: HackContext) => {
    for (let i = 0; i < ctx.lowerChars.length - 2; i++) {
      const a = ctx.lowerChars[i]
      if (a && a.trim() && a === ctx.lowerChars[i + 2]) return true
    }
    return false
  }
  const firstCabinIndex = (ctx: HackContext) => {
    let best = -1
    for (const word of pack.cabinWords) {
      const index = ctx.norm.indexOf(word)
      if (index >= 0 && (best < 0 || index < best)) best = index
    }
    return best
  }
  return [
    { id: 'len', check: (ctx) => ctx.chars.length >= 8 },
    { id: 'site', check: (ctx) => pack.siteWords.some((word) => ctx.norm.includes(word)) },
    { id: 'digit', check: (ctx) => /\d/.test(ctx.value) },
    { id: 'palindrome', check: (ctx) => hasTwin(ctx) || hasThreePalindrome(ctx) },
    { id: 'multiple4', check: (ctx) => ctx.chars.length > 0 && ctx.chars.length % 4 === 0 },
    {
      id: 'miso',
      check: (ctx) => ctx.norm.includes('miso') && !hasForbiddenCat(ctx.norm, lang),
    },
    { id: 'cabin', check: (ctx) => firstCabinIndex(ctx) >= 0 },
    { id: 'door', check: (ctx) => ctx.norm.includes('42') },
    {
      id: 'order',
      check: (ctx) => {
        const mi = ctx.norm.indexOf('miso')
        const cabinIndex = firstCabinIndex(ctx)
        return mi >= 0 && cabinIndex >= 0 && mi < cabinIndex
      },
    },
    {
      id: 'symbol',
      check: (ctx) => {
        for (let i = 0; i < ctx.lowerChars.length - 2; i++) {
          const a = ctx.lowerChars[i]
          if (a && a === ctx.lowerChars[i + 1] && a === ctx.lowerChars[i + 2]) return false
        }
        return /[!#$%&*+\-_=/?@]/.test(ctx.value)
      },
    },
    { id: 'seed', check: (ctx) => ctx.norm.includes('loaf') },
    {
      id: 'ending',
      check: (ctx) => {
        const last = ctx.trimmed.slice(-1)
        return last === '!' || last === '?'
      },
    },
  ]
}

export function evaluateHack(value: string, lang: HackLang): HackEvaluation {
  const rules = createHackRules(lang)
  const ctx = buildHackContext(value, lang)
  const satisfied = rules.map((rule) => rule.check(ctx))
  let solvedCount = 0
  while (solvedCount < satisfied.length && satisfied[solvedCount]) solvedCount++
  const complete = solvedCount === rules.length
  const visibleCount = complete ? rules.length : Math.min(rules.length, solvedCount + 1)
  const results: HackRuleResult[] = rules.map((rule, index) => ({
    id: rule.id,
    index,
    satisfied: Boolean(satisfied[index]),
    visible: index < visibleCount,
  }))
  return {
    results,
    solvedCount,
    visibleCount,
    total: rules.length,
    complete,
    currentRuleId: complete ? null : (rules[solvedCount]?.id ?? null),
  }
}

export type CabinHackState = {
  version: 1
  lang: HackLang
  value: string
  startedAt: number | null
  completedAt: number | null
}

export function createHackState(lang: HackLang): CabinHackState {
  return { version: 1, lang, value: '', startedAt: null, completedAt: null }
}

type ReadableStorage = Pick<Storage, 'getItem'>

export function readHackState(
  langInput: HackLang | string,
  storage?: ReadableStorage | null,
  now = Date.now(),
): CabinHackState {
  const lang = normalizeHackLang(langInput)
  const fresh = createHackState(lang)
  let store: ReadableStorage | null = storage ?? null
  if (!store && typeof window !== 'undefined') {
    try { store = window.localStorage } catch { store = null }
  }
  if (!store) return fresh
  try {
    const raw = store.getItem(CABIN_HACK_STORAGE_KEY)
    if (!raw) return fresh
    const parsed = JSON.parse(raw) as Partial<CabinHackState> | null
    if (!parsed || parsed.version !== 1 || normalizeHackLang(parsed.lang) !== lang) return fresh
    const value = typeof parsed.value === 'string' ? parsed.value.slice(0, HACK_INPUT_MAX) : ''
    const evaluation = evaluateHack(value, lang)
    const startedAt = typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) ? parsed.startedAt : null
    const completedAt = typeof parsed.completedAt === 'number' && Number.isFinite(parsed.completedAt) ? parsed.completedAt : null
    return {
      version: 1,
      lang,
      value,
      startedAt,
      // 完成标记只认“确实已通关”的状态，避免脏数据提前发放回执。
      completedAt: evaluation.complete ? (completedAt ?? now) : null,
    }
  } catch {
    return fresh
  }
}

type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>

export function writeHackState(state: CabinHackState, storage?: WritableStorage | null): void {
  let store: WritableStorage | null = storage ?? null
  if (!store && typeof window !== 'undefined') {
    try { store = window.localStorage } catch { store = null }
  }
  if (!store) return
  try {
    store.setItem(CABIN_HACK_STORAGE_KEY, JSON.stringify({
      version: 1,
      lang: state.lang,
      value: state.value.slice(0, HACK_INPUT_MAX),
      startedAt: state.startedAt,
      completedAt: state.completedAt,
    }))
  } catch { /* 隐私模式或配额不足时忽略 */ }
}

export function clearHackState(lang: HackLang, storage?: WritableStorage | null): CabinHackState {
  const fresh = createHackState(lang)
  writeHackState(fresh, storage)
  return fresh
}

export function hackPackExample(lang: HackLang): { site: string; cabin: string } {
  const pack = PACKS[lang]
  return { site: pack.siteWords[0] ?? 'miso', cabin: pack.cabinExample }
}
