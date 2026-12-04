import { useEffect, useRef } from 'react'

/**
 * 标题栏 `{}` 品牌标记的原创小眼睛：桌面精细指针下跟随鼠标，
 * 触摸设备 / reduced-motion 下保持静止。只移动瞳孔，不改变按钮语义。
 */
export function BrandEyes({ size = 18 }: { size?: number }) {
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const fine = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    let frame = 0

    const reset = () => {
      svg.style.setProperty('--eye-x', '0px')
      svg.style.setProperty('--eye-y', '0px')
    }

    const move = (event: PointerEvent) => {
      if (!fine.matches || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const rect = svg.getBoundingClientRect()
        const dx = event.clientX - (rect.left + rect.width / 2)
        const dy = event.clientY - (rect.top + rect.height / 2)
        const limit = 0.9
        const x = Math.max(-limit, Math.min(limit, (dx / 140) * limit))
        const y = Math.max(-limit, Math.min(limit, (dy / 140) * limit))
        svg.style.setProperty('--eye-x', `${x.toFixed(2)}px`)
        svg.style.setProperty('--eye-y', `${y.toFixed(2)}px`)
      })
    }

    addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', reset)
    fine.addEventListener('change', reset)
    reset()
    return () => {
      removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', reset)
      fine.removeEventListener('change', reset)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <svg
      ref={ref}
      className="brand-eyes"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {/* 左右花括号 */}
      <path d="M9.2 3.8c-1.6 0-2.5.9-2.5 2.5v3c0 1.2-.7 2.1-2 2.7 1.3.6 2 1.5 2 2.7v3c0 1.6.9 2.5 2.5 2.5" />
      <path d="M14.8 3.8c1.6 0 2.5.9 2.5 2.5v3c0 1.2.7 2.1 2 2.7-1.3.6-2 1.5-2 2.7v3c0 1.6-.9 2.5-2.5 2.5" />
      {/* 瞳孔：只移动这一组 */}
      <g className="brand-eyes-pupils">
        <circle cx="9.9" cy="12" r="1.15" fill="currentColor" stroke="none" />
        <circle cx="14.1" cy="12" r="1.15" fill="currentColor" stroke="none" />
      </g>
    </svg>
  )
}
