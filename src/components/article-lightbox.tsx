import { X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@/lib/i18n'

export type LightboxImage = {
  src: string
  alt: string
  caption?: string
}

const MIN_SCALE = 1
const MAX_SCALE = 6
const DOUBLE_TAP_SCALE = 2.5

type Transform = { scale: number; tx: number; ty: number }

const IDENTITY: Transform = { scale: 1, tx: 0, ty: 0 }

function clampScale(value: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))
}

/** 以视口中某点为不动点缩放：p 为该点相对视口中心的偏移。 */
function zoomAround(current: Transform, nextScale: number, p: { x: number; y: number }): Transform {
  const scale = clampScale(nextScale)
  if (scale === 1) return IDENTITY
  const ratio = scale / current.scale
  return {
    scale,
    tx: p.x - (p.x - current.tx) * ratio,
    ty: p.y - (p.y - current.ty) * ratio,
  }
}

/**
 * 文章正文图片灯箱：滚轮/双指缩放、拖拽平移、双击放大、ESC 关闭。
 * 只在正文 figure.markdown-image 内委托打开，避免影响头像、图标等小图。
 */
export function useArticleImageLightbox(containerRef: RefObject<HTMLElement | null>) {
  const [image, setImage] = useState<LightboxImage | null>(null)

  useEffect(() => {
    const root = containerRef.current
    if (!root) return
    const onClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement)) return
      if (!target.closest('figure.markdown-image')) return
      if (target.closest('.mermaid-source')) return
      event.preventDefault()
      const figure = target.closest('figure')
      const caption = figure?.querySelector('figcaption')?.textContent?.trim() || ''
      setImage({
        src: target.currentSrc || target.src,
        alt: target.alt || caption,
        caption: caption || undefined,
      })
    }
    // capture 阶段拦截，避免图片外层链接先跳走
    root.addEventListener('click', onClick, true)
    return () => root.removeEventListener('click', onClick, true)
  }, [containerRef])

  const close = useCallback(() => setImage(null), [])
  return { image, close }
}

export function ArticleImageLightbox({ image, onClose }: { image: LightboxImage | null; onClose: () => void }) {
  const t = useT()
  const [transform, setTransform] = useState<Transform>(IDENTITY)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<{
    startDist: number
    startMid: { x: number; y: number }
    startTransform: Transform
  } | null>(null)
  const panRef = useRef<{ x: number; y: number; startTx: number; startTy: number } | null>(null)

  const open = Boolean(image)

  useEffect(() => {
    if (!open) return
    setTransform(IDENTITY)
    closeButtonRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, onClose])

  if (!open || !image || typeof document === 'undefined') return null

  const viewportCenter = () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  const pointFromEvent = (event: { clientX: number; clientY: number }) => {
    const center = viewportCenter()
    return { x: event.clientX - center.x, y: event.clientY - center.y }
  }

  const handleWheel = (event: ReactWheelEvent) => {
    event.stopPropagation()
    const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18
    setTransform((current) => zoomAround(current, current.scale * factor, pointFromEvent(event)))
  }

  const handleDoubleClick = (event: ReactMouseEvent) => {
    event.preventDefault()
    setTransform((current) =>
      current.scale > 1 ? IDENTITY : zoomAround(current, DOUBLE_TAP_SCALE, pointFromEvent(event)),
    )
  }

  const handlePointerDown = (event: ReactPointerEvent) => {
    // 点在关闭按钮上时不进入手势逻辑
    if ((event.target as HTMLElement).closest('button')) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const pointers = [...pointersRef.current.values()]
    let capture = false
    if (pointers.length === 2) {
      const [a, b] = pointers
      if (!a || !b) return
      gestureRef.current = {
        startDist: Math.hypot(a.x - b.x, a.y - b.y),
        startMid: pointFromEvent({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }),
        startTransform: transform,
      }
      panRef.current = null
      capture = true
    } else if (pointers.length === 1 && transform.scale > 1) {
      panRef.current = {
        x: event.clientX,
        y: event.clientY,
        startTx: transform.tx,
        startTy: transform.ty,
      }
      capture = true
    }
    // 未缩放时不捕获，保证遮罩单击关闭仍然可用
    if (capture) {
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    }
  }

  const handlePointerMove = (event: ReactPointerEvent) => {
    if (!pointersRef.current.has(event.pointerId)) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const pointers = [...pointersRef.current.values()]

    const gesture = gestureRef.current
    if (pointers.length === 2 && gesture) {
      const [a, b] = pointers
      if (!a || !b) return
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      if (gesture.startDist > 0) {
        const nextScale = gesture.startTransform.scale * (dist / gesture.startDist)
        setTransform(zoomAround(gesture.startTransform, nextScale, gesture.startMid))
      }
      return
    }

    const pan = panRef.current
    if (pointers.length === 1 && pan) {
      setTransform((current) => ({
        scale: current.scale,
        tx: pan.startTx + (event.clientX - pan.x),
        ty: pan.startTy + (event.clientY - pan.y),
      }))
    }
  }

  const handlePointerEnd = (event: ReactPointerEvent) => {
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) gestureRef.current = null
    if (pointersRef.current.size === 0) panRef.current = null
  }

  const zoomed = transform.scale > 1

  return createPortal(
    <div
      className="article-lightbox no-print"
      role="dialog"
      aria-modal="true"
      aria-label={t('post.image.aria')}
      style={{ touchAction: 'none' }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="article-lightbox-backdrop"
        aria-label={t('post.image.close')}
        onClick={onClose}
      />
      <img
        src={image.src}
        alt={image.alt}
        draggable={false}
        className={zoomed ? 'zoomed' : ''}
        style={{
          transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
          transition: pointersRef.current.size > 0 ? 'none' : 'transform 180ms ease-out',
        }}
      />
      {image.caption ? <p className="article-lightbox-caption">{image.caption}</p> : null}
      <button
        ref={closeButtonRef}
        type="button"
        className="article-lightbox-close"
        aria-label={t('post.image.close')}
        onClick={onClose}
      >
        <X size={19} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  )
}
