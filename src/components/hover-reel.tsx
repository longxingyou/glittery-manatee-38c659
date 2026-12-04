import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getRenderSettings } from '@/lib/render-tier'

export type ReelMedia = {
  kind: 'image' | 'video'
  src: string
  alt?: string
}

/**
 * 附件列表的「悬停胶片」：桌面精细指针悬停图片/视频时，
 * 在指针旁浮出一块会轻微摆动的小预览。触摸设备和 reduced-motion 不启用。
 *
 * 交互思路参考 reel.js，但代码、视觉和实现均为原创，不复制其源码。
 */
export function HoverReel({
  media,
  className = '',
  children,
}: {
  media: ReelMedia | null
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ x: 0, y: 0, rotate: 0 })
  const lastX = useRef(0)
  const failed = useRef(false)

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    addEventListener('scroll', close, { passive: true })
    return () => removeEventListener('scroll', close)
  }, [open])

  const enabled = () => !!media
    && !failed.current
    // 低端机/省流模式不自动播放视频，图片预览仍保留
    && (media.kind !== 'video' || getRenderSettings().allowVideoReel)
    && matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches

  const place = (event: ReactPointerEvent<HTMLLIElement>) => {
    const width = 300
    const height = 200
    const gap = 18
    let x = event.clientX + gap
    if (x + width > innerWidth - 8) x = event.clientX - width - gap
    const y = Math.max(8, Math.min(innerHeight - height - 8, event.clientY - height / 2))
    const rotate = Math.max(-3.5, Math.min(3.5, (event.clientX - lastX.current) * 0.18))
    lastX.current = event.clientX
    setPos({ x, y, rotate })
  }

  return (
    <>
      <li
        className={className}
        onPointerEnter={(event) => {
          if (!enabled()) return
          lastX.current = event.clientX
          place(event)
          setOpen(true)
        }}
        onPointerMove={(event) => {
          if (!open) return
          place(event)
        }}
        onPointerLeave={() => setOpen(false)}
        onPointerDown={() => setOpen(false)}
      >
        {children}
      </li>
      {open && media && typeof document !== 'undefined' && createPortal(
        <div
          className="hover-reel"
          style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0) rotate(${pos.rotate}deg)` }}
          aria-hidden="true"
        >
          {media.kind === 'image' ? (
            <img
              src={media.src}
              alt=""
              loading="lazy"
              onError={() => { failed.current = true; setOpen(false) }}
            />
          ) : (
            <video
              src={media.src}
              muted
              autoPlay
              loop
              playsInline
              onError={() => { failed.current = true; setOpen(false) }}
            />
          )}
          {media.alt && <span>{media.alt}</span>}
        </div>,
        document.body,
      )}
    </>
  )
}
