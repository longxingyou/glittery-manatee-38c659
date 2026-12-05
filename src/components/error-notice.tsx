import { AlertTriangle } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { useT } from '@/lib/i18n'

/**
 * 统一错误提示：把「发生了什么」与「下一步做什么」放在一起。
 * - message 是具体原因（来自 API 或本地校验）；
 * - hint 可选，用于补充排查方向；
 * - onRetry 存在时显示重试按钮，调用方负责重新执行同一动作。
 */
export function ErrorNotice({
  message,
  hint,
  onRetry,
  retryDisabled = false,
  style,
  children,
}: {
  message: ReactNode
  hint?: ReactNode
  onRetry?: () => void
  retryDisabled?: boolean
  style?: CSSProperties
  children?: ReactNode
}) {
  const t = useT()
  return (
    <div className="banner error error-notice" role="alert" style={style}>
      <AlertTriangle size={15} aria-hidden="true" />
      <div className="error-notice-text">{message}</div>
      {hint ? <div className="error-notice-hint">{hint}</div> : null}
      {children}
      {onRetry ? (
        <button type="button" onClick={onRetry} disabled={retryDisabled}>
          {t('error.retry')}
        </button>
      ) : null}
    </div>
  )
}
