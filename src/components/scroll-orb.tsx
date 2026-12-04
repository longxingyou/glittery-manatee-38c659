import { useEffect, useRef, type RefObject } from 'react'
import { useT } from '@/lib/i18n'
import { getRenderSettings } from '@/lib/render-tier'

/**
 * 原创「墨点滚动球」：文章页右侧的阅读进度 companion。
 *
 * 设计目标：
 * - 视觉贴合 VS Code 工作台：细轨道、等宽百分比、低饱和墨点、没有卡通 3D 球。
 * - 桌面端可拖拽/甩动；手机端退化为顶部 2–3px 进度线，不拦截触摸滚动。
 * - 尊重 prefers-reduced-motion；页面不可滚动时自动隐藏。
 * - 全部 Canvas 2D 自绘，无第三方依赖，不复制任何 meodai 站点代码。
 */
export function ScrollOrb({ targetRef }: { targetRef?: RefObject<HTMLDivElement | null> }) {
  const t = useT()
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const barWrapRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    // 断言后仍保留运行时判空；嵌套闭包里 TS 不会保留 narrowing
    const wrap = wrapRef.current!
    const canvas = canvasRef.current!
    const tip = tipRef.current!
    const barWrap = barWrapRef.current!
    const bar = barRef.current!
    if (!wrap || !canvas || !tip || !barWrap || !bar) return
    const ctx = canvas.getContext('2d')!
    if (!ctx) return

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const interactiveMq = matchMedia('(hover: hover) and (pointer: fine) and (min-width: 621px)')
    const themeMq = matchMedia('(prefers-color-scheme: dark)')

    let interactive = interactiveMq.matches
    let visible = false
    let target = readProgress()
    let current = target
    let velocity = 0
    let dragging = false
    let pointerId = -1
    let lastPointerY = 0
    let lastPointerTime = 0
    let pointerVelocity = 0
    let momentum = 0
    let raf = 0
    let momentumRaf = 0
    let lastFrame = 0
    let lastPercent = -1
    let colors = readColors()
    const trail: { y: number; at: number }[] = []
    let lastTrailY = Number.NaN

    function readColors() {
      const style = getComputedStyle(document.documentElement)
      const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
      return {
        accent: get('--accent', '#2dd4bf'),
        accent2: get('--accent-2', get('--accent', '#2dd4bf')),
        line: get('--line', 'rgba(148, 163, 184, .35)'),
        panel: get('--panel', '#111827'),
      }
    }

    function pageMaxScroll() {
      return Math.max(0, document.documentElement.scrollHeight - innerHeight)
    }

    /**
     * 阅读进度只算文章正文，不算附件、上下篇、评论。
     * 0% = 正文顶部到达视口顶部；100% = 正文底部到达视口底部。
     * 这样在评论区/附件区滚动时进度保持 100%，符合“文章读完了”的直觉。
     */
    function articleMetrics() {
      const element = targetRef?.current
      if (!element) {
        const max = pageMaxScroll()
        return { start: 0, end: max }
      }
      const rect = element.getBoundingClientRect()
      const top = rect.top + scrollY
      const bottom = rect.bottom + scrollY
      return { start: top, end: Math.max(top, bottom - innerHeight) }
    }

    function readProgress() {
      const { start, end } = articleMetrics()
      const span = end - start
      if (span <= 0) return scrollY >= end ? 1 : 0
      return Math.min(1, Math.max(0, (scrollY - start) / span))
    }

    function scrollToProgress(value: number) {
      const { start, end } = articleMetrics()
      const top = start + Math.min(1, Math.max(0, value)) * Math.max(0, end - start)
      scrollTo({ top: Math.min(top, pageMaxScroll()), behavior: 'auto' })
    }

    function updateBar() {
      bar.style.transform = `scaleX(${readProgress().toFixed(4)})`
    }

    function syncA11y() {
      const reachable = interactive && visible
      canvas.tabIndex = reachable ? 0 : -1
      wrap.setAttribute('aria-hidden', reachable ? 'false' : 'true')
    }

    function updateVisibility() {
      const element = targetRef?.current
      const shouldShow = element
        ? element.getBoundingClientRect().height > innerHeight * 0.8
        : pageMaxScroll() > 240
      if (shouldShow === visible) return
      visible = shouldShow
      wrap.classList.toggle('visible', visible && interactive)
      barWrap.classList.toggle('visible', visible && !interactive)
      syncA11y()
    }

    function wake() {
      if (raf || !interactive || !visible) return
      lastFrame = 0
      raf = requestAnimationFrame(tick)
    }

    function fitCanvas() {
      // 中低端机把 DPR 压到 1.5 / 1：墨点是 6px 的小图形，降采样肉眼几乎无感
      const dpr = Math.min(devicePixelRatio || 1, getRenderSettings().maxDpr)
      const width = canvas.clientWidth || 30
      const height = canvas.clientHeight || 320
      const pixelWidth = Math.round(width * dpr)
      const pixelHeight = Math.round(height * dpr)
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      return { width, height }
    }

    function draw(now: number) {
      if (!visible || !interactive) return
      const { width, height } = fitCanvas()
      const pad = 12
      const x = width / 2
      const top = pad
      const bottom = height - pad
      const y = top + current * (bottom - top)

      ctx.clearRect(0, 0, width, height)

      // 轨道与四分之一刻度：像编辑器的滚动条轨道，而不是游戏 UI
      ctx.strokeStyle = colors.line
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x + 0.5, top)
      ctx.lineTo(x + 0.5, bottom)
      ctx.stroke()
      for (const at of [0.25, 0.5, 0.75]) {
        const ty = top + at * (bottom - top)
        ctx.beginPath()
        ctx.moveTo(x - 3, ty)
        ctx.lineTo(x + 3, ty)
        ctx.stroke()
      }

      // 已读进度：从顶部到墨点的细线
      const progressGradient = ctx.createLinearGradient(0, top, 0, bottom)
      progressGradient.addColorStop(0, colors.accent2)
      progressGradient.addColorStop(1, colors.accent)
      ctx.strokeStyle = progressGradient
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(x + 0.5, top)
      ctx.lineTo(x + 0.5, Math.max(top, y))
      ctx.stroke()

      // 墨迹拖尾：短、淡、不是粒子爆炸。
      // 只有墨点真正移动时才落点：静止时持续 push 会让动画永远停不下来。
      if (!reduced) {
        if (Number.isNaN(lastTrailY) || Math.abs(y - lastTrailY) > 0.4) {
          trail.push({ y, at: now })
          lastTrailY = y
        }
        while (trail.length > 0 && now - trail[0].at > 520) trail.shift()
        for (const point of trail) {
          const age = (now - point.at) / 520
          if (age >= 1) continue
          ctx.globalAlpha = (1 - age) * 0.16
          ctx.fillStyle = colors.accent
          ctx.beginPath()
          ctx.arc(x, point.y, 5.2 * (1 - age) + 1, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 1
      }

      // 墨点：中心暗、边缘亮，带一点编辑器选中色的辉光
      const radius = dragging ? 8.2 : 6.6
      const orb = ctx.createRadialGradient(x - 2.2, y - 2.4, 0.5, x, y, radius)
      orb.addColorStop(0, '#ffffff')
      orb.addColorStop(0.32, colors.accent)
      orb.addColorStop(1, colors.accent2)
      ctx.save()
      ctx.shadowColor = colors.accent
      ctx.shadowBlur = dragging ? 18 : 11
      ctx.fillStyle = orb
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      ctx.strokeStyle = 'rgba(0,0,0,.28)'
      ctx.lineWidth = 0.8
      ctx.beginPath()
      ctx.arc(x, y, radius - 0.4, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = 'rgba(255,255,255,.55)'
      ctx.beginPath()
      ctx.arc(x - 2.1, y - 2.2, 1.3, 0, Math.PI * 2)
      ctx.fill()

      // 等宽百分比提示，位置跟随墨点
      tip.style.top = `${y}px`
      const percent = Math.round(current * 100)
      if (percent !== lastPercent) {
        lastPercent = percent
        tip.textContent = `${percent}%`
        canvas.setAttribute('aria-valuenow', String(percent))
      }
    }

    function tick(now: number) {
      raf = 0
      // 隐藏/切到手机布局时停掉循环并丢掉未消散的轨迹，
      // 否则 draw 提前 return，轨迹永远不会被清理
      if (!visible || !interactive) {
        trail.length = 0
        lastTrailY = Number.NaN
        return
      }
      const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 1 / 30) : 1 / 60
      lastFrame = now
      if (!dragging) {
        if (reduced) {
          current = target
          velocity = 0
        } else {
          velocity += (target - current) * 120 * dt
          velocity *= Math.exp(-18 * dt)
          current += velocity * dt
          if (Math.abs(target - current) < 0.0005 && Math.abs(velocity) < 0.0005) {
            current = target
            velocity = 0
          }
        }
      }
      draw(now)
      // 轨迹还在就继续调度：最后一帧必须重绘到“没有墨迹”，
      // 否则快速连点时旧墨迹会冻结在画布上
      if (dragging || trail.length > 0 || Math.abs(target - current) > 0.0005 || Math.abs(velocity) > 0.0005) {
        raf = requestAnimationFrame(tick)
      }
    }

    function progressFromEvent(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      const pad = 12
      return Math.min(1, Math.max(0, (event.clientY - rect.top - pad) / Math.max(1, rect.height - pad * 2)))
    }

    function cancelMomentum() {
      if (momentumRaf) cancelAnimationFrame(momentumRaf)
      momentumRaf = 0
      momentum = 0
    }

    function fling(speed: number) {
      if (reduced) return
      momentum = Math.max(-38, Math.min(38, speed * 12))
      const step = () => {
        momentumRaf = 0
        if (!momentum) return
        const before = scrollY
        const limit = articleMetrics().end
        const targetY = Math.min(scrollY + momentum, Math.max(limit, scrollY))
        scrollTo({ top: targetY, behavior: 'auto' })
        if (scrollY === before) {
          momentum = 0
          return
        }
        momentum *= 0.92
        target = readProgress()
        wake()
        if (Math.abs(momentum) > 0.4) momentumRaf = requestAnimationFrame(step)
      }
      momentumRaf = requestAnimationFrame(step)
    }

    function onPointerDown(event: PointerEvent) {
      if (!interactive || (event.pointerType === 'mouse' && event.button !== 0)) return
      event.preventDefault()
      cancelMomentum()
      dragging = true
      pointerId = event.pointerId
      canvas.setPointerCapture(pointerId)
      wrap.classList.add('dragging')
      const value = progressFromEvent(event)
      target = value
      current = value
      scrollToProgress(value)
      lastPointerY = event.clientY
      lastPointerTime = performance.now()
      pointerVelocity = 0
      wake()
    }

    function onPointerMove(event: PointerEvent) {
      if (!dragging || event.pointerId !== pointerId) return
      event.preventDefault()
      const value = progressFromEvent(event)
      target = value
      current = value
      scrollToProgress(value)
      const now = performance.now()
      const dt = now - lastPointerTime
      if (dt > 0) {
        const speed = (event.clientY - lastPointerY) / dt
        pointerVelocity = pointerVelocity * 0.72 + speed * 0.28
        lastPointerY = event.clientY
        lastPointerTime = now
      }
      wake()
    }

    function endDrag() {
      if (!dragging) return
      dragging = false
      wrap.classList.remove('dragging')
      if (pointerId >= 0 && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
      pointerId = -1
      if (Math.abs(pointerVelocity) > 0.25) fling(pointerVelocity)
      pointerVelocity = 0
      wake()
    }

    function onKeyDown(event: KeyboardEvent) {
      if (!interactive) return
      let delta = 0
      if (event.key === 'ArrowDown') delta = 0.04
      else if (event.key === 'ArrowUp') delta = -0.04
      else if (event.key === 'PageDown') delta = 0.2
      else if (event.key === 'PageUp') delta = -0.2
      else if (event.key === 'Home') delta = -1
      else if (event.key === 'End') delta = 1
      else return
      event.preventDefault()
      cancelMomentum()
      target = Math.min(1, Math.max(0, target + delta))
      scrollToProgress(target)
      wake()
    }

    function onScroll() {
      if (!dragging) target = readProgress()
      updateBar()
      updateVisibility()
      if (interactive) wake()
    }

    function syncInteraction() {
      interactive = interactiveMq.matches
      syncA11y()
      updateVisibility()
      if (!interactive) {
        wrap.classList.remove('visible')
        barWrap.classList.toggle('visible', visible)
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        trail.length = 0
        lastTrailY = Number.NaN
      } else {
        barWrap.classList.remove('visible')
        wrap.classList.toggle('visible', visible)
        wake()
      }
    }

    function onResize() {
      updateBar()
      updateVisibility()
      if (interactive) wake()
    }

    const themeObserver = new MutationObserver(() => {
      colors = readColors()
      if (interactive) wake()
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const sizeObserver = new ResizeObserver(onResize)
    sizeObserver.observe(document.body)
    if (targetRef?.current) sizeObserver.observe(targetRef.current)

    addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', onResize)
    interactiveMq.addEventListener('change', syncInteraction)
    themeMq.addEventListener('change', () => {
      colors = readColors()
      if (interactive) wake()
    })
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    canvas.addEventListener('keydown', onKeyDown)

    updateBar()
    updateVisibility()
    syncInteraction()

    return () => {
      removeEventListener('scroll', onScroll)
      removeEventListener('resize', onResize)
      interactiveMq.removeEventListener('change', syncInteraction)
      themeObserver.disconnect()
      sizeObserver.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', endDrag)
      canvas.removeEventListener('pointercancel', endDrag)
      canvas.removeEventListener('keydown', onKeyDown)
      if (raf) cancelAnimationFrame(raf)
      cancelMomentum()
    }
  }, [])

  return (
    <>
      <div ref={wrapRef} className="scroll-orb no-print" aria-hidden="false">
        <canvas
          ref={canvasRef}
          role="slider"
          tabIndex={0}
          aria-label={t('post.orb.label')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          title={t('post.orb.hint')}
        />
        <span ref={tipRef} className="scroll-orb-tip" aria-hidden="true">0%</span>
      </div>
      <div ref={barWrapRef} className="scroll-orb-bar no-print" aria-hidden="true">
        <span ref={barRef} />
      </div>
    </>
  )
}
