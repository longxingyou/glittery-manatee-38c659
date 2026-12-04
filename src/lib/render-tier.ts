/**
 * 设备渲染分级（参考 portfolio-itom 的 PerformanceContext，按本站需要重写）。
 *
 * 目标：同一套交互在高端机保留完整效果，在中低端机主动降 DPR、
 * 关闭视频自动预览与空闲预取，避免“能跑但卡”。
 *
 * 判定顺序：省流/2G → 极低内存或核心数 → 触屏或中等配置 → 高端。
 * 结果在会话内缓存；devicePixelRatio 每次调用时实时读取，拖到副屏/缩放仍正确。
 */

export type RenderTier = 'high' | 'medium' | 'low'

export interface RenderSettings {
  tier: RenderTier
  /** canvas / WebGL 的 DPR 上限 */
  maxDpr: number
  /** 附件悬停预览是否允许自动播放视频 */
  allowVideoReel: boolean
  /** 是否允许空闲期预取重型预览器 */
  allowPrefetch: boolean
}

type ConnectionLike = { saveData?: boolean; effectiveType?: string }
type NavigatorLike = Navigator & { deviceMemory?: number; connection?: ConnectionLike }

export interface TierInputs {
  memory?: number
  cores?: number
  saveData?: boolean
  effectiveType?: string
  coarsePointer?: boolean
  viewportWidth?: number
}

/**
 * 纯函数分级，便于单测与回归。判定原则：
 * - 省流/2G/内存≤2GB 直接 LOW；
 * - 2 核但内存充足不直接判 LOW：Firefox 隐私模式常把核数报成 2，
 *   误判会让高配桌面失去全部动效，这里降为 MEDIUM；
 * - 触屏、3G、内存≤4GB、核数≤4、窄视口 → MEDIUM；
 * - 其余 HIGH。
 */
export function classifyRenderTier(inputs: TierInputs): RenderTier {
  const valid = (value: number | undefined) => Number.isFinite(value) && (value ?? 0) > 0
  const memory = valid(inputs.memory) ? inputs.memory! : 8
  const cores = valid(inputs.cores) ? inputs.cores! : 8
  const connection = inputs.effectiveType ?? ''
  const verySlow = inputs.saveData === true || connection === 'slow-2g' || connection === '2g'

  if (verySlow || memory <= 2 || (cores <= 2 && memory <= 4)) return 'low'
  if (
    inputs.coarsePointer
    || connection === '3g'
    || memory <= 4
    || cores <= 4
    || (inputs.viewportWidth ?? Number.POSITIVE_INFINITY) < 720
  ) return 'medium'
  return 'high'
}

let cachedTier: RenderTier | null = null

export function detectRenderTier(): RenderTier {
  if (cachedTier) return cachedTier
  if (typeof window === 'undefined') return 'high'

  const nav = navigator as NavigatorLike
  cachedTier = classifyRenderTier({
    memory: nav.deviceMemory,
    cores: nav.hardwareConcurrency,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
    coarsePointer: matchMedia('(pointer: coarse)').matches || matchMedia('(hover: none)').matches,
    viewportWidth: innerWidth,
  })
  return cachedTier
}

export function getRenderSettings(): RenderSettings {
  const tier = detectRenderTier()
  const nav = (typeof navigator === 'undefined' ? undefined : navigator) as NavigatorLike | undefined
  const saveData = !!nav?.connection?.saveData
  const slowish = nav?.connection?.effectiveType === '3g'
  return {
    tier,
    maxDpr: tier === 'low' ? 1 : tier === 'medium' ? 1.5 : 2,
    allowVideoReel: tier !== 'low' && !saveData,
    allowPrefetch: tier !== 'low' && !saveData && !slowish,
  }
}
