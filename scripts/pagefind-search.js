/**
 * 课程站站内搜索入口（由 deploy-library-sites.mjs 注入到每个 HTML 页面）。
 * 右下角浮动按钮 → 弹层 → 懒加载 /pagefind/pagefind-ui.js。
 * 索引与查询全部在浏览器本地完成，不经过任何后端。
 */
(() => {
  if (window.__sgPagefindBooted) return
  window.__sgPagefindBooted = true

  const BUTTON_ID = 'sg-pf-button'
  const MODAL_ID = 'sg-pf-modal'
  const STYLE_ID = 'sg-pf-style'
  let modal = null
  let searchHost = null
  let uiLoaded = false
  let loadPromise = null
  let lastFocus = null
  let prevOverflow = ''
  let baseEl = null
  let prevBaseHref = null

  const STYLE = `
#${BUTTON_ID}{position:fixed;right:18px;bottom:18px;z-index:2147483000;display:flex;align-items:center;gap:8px;
  padding:10px 16px;border:1px solid rgba(255,255,255,.18);border-radius:999px;background:#1f6feb;color:#fff;
  font:600 13px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.28);
  cursor:pointer;transition:filter .15s ease,transform .15s ease}
#${BUTTON_ID}:hover{filter:brightness(1.08);transform:translateY(-1px)}
#${BUTTON_ID} svg{width:15px;height:15px;flex:none}
#${MODAL_ID}{position:fixed;inset:0;z-index:2147483001;display:none}
#${MODAL_ID}.sg-pf-open{display:block}
.sg-pf-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.55)}
.sg-pf-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(760px,calc(100vw - 32px));
  max-height:min(82vh,760px);display:flex;flex-direction:column;background:#fff;color:#1f2328;
  border-radius:12px;box-shadow:0 24px 64px rgba(0,0,0,.4);overflow:hidden}
.sg-pf-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;
  border-bottom:1px solid #e5e7eb;font:600 14px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.sg-pf-head button{border:0;background:none;color:#57606a;font-size:22px;line-height:1;padding:0 4px;cursor:pointer}
.sg-pf-head button:hover{color:#1f2328}
.sg-pf-body{flex:1 1 auto;min-height:0;overflow:auto;padding:4px 10px 10px}
.sg-pf-foot{padding:8px 16px;border-top:1px solid #eee;font:11px/1.4 system-ui,sans-serif;color:#8b949e}
.sg-pf-loading,.sg-pf-error{padding:28px 16px;text-align:center;font:13px/1.5 system-ui,sans-serif;color:#57606a}
.sg-pf-body .pagefind-ui{--pagefind-ui-primary:#1f6feb;--pagefind-ui-font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
@media (prefers-color-scheme: dark){
  .sg-pf-panel{background:#161b22;color:#e6edf3}
  .sg-pf-head{border-bottom-color:#30363d}
  .sg-pf-head button{color:#8b949e}
  .sg-pf-head button:hover{color:#e6edf3}
  .sg-pf-foot{border-top-color:#30363d;color:#8b949e}
  .sg-pf-body .pagefind-ui{--pagefind-ui-background:#161b22;--pagefind-ui-text:#e6edf3;
    --pagefind-ui-border:#30363d;--pagefind-ui-tag:#21262d}
}
@media (max-width:640px){
  #${BUTTON_ID}{right:12px;bottom:12px;padding:9px 14px;font-size:12px}
  .sg-pf-panel{width:calc(100vw - 16px);max-height:88vh}
}
`

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = STYLE
    document.head.appendChild(style)
  }

  function loadUi() {
    if (loadPromise) return loadPromise
    loadPromise = new Promise((resolve, reject) => {
      // 用 location.origin 拼绝对地址，忽略课程站可能存在的 <base href>
      const css = document.createElement('link')
      css.rel = 'stylesheet'
      css.href = `${location.origin}/pagefind/pagefind-ui.css`
      document.head.appendChild(css)
      const script = document.createElement('script')
      script.src = `${location.origin}/pagefind/pagefind-ui.js`
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('pagefind ui failed to load'))
      document.head.appendChild(script)
    })
    return loadPromise
  }

  function createButton() {
    if (document.getElementById(BUTTON_ID)) return
    const button = document.createElement('button')
    button.id = BUTTON_ID
    button.type = 'button'
    button.setAttribute('aria-label', '搜索本站 / Search this site')
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" '
      + 'stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle>'
      + '<path d="m20 20-3.6-3.6"></path></svg><span>搜索 / Search</span>'
    button.addEventListener('click', () => { void open() })
    document.body.appendChild(button)
  }

  function buildModal() {
    modal = document.createElement('div')
    modal.id = MODAL_ID
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    modal.setAttribute('aria-label', '站内搜索 / Site search')
    modal.innerHTML = `
      <div class="sg-pf-backdrop" data-sg-pf-close></div>
      <div class="sg-pf-panel">
        <div class="sg-pf-head">
          <span>搜索本站 / Search this site</span>
          <button type="button" data-sg-pf-close aria-label="关闭 / Close">×</button>
        </div>
        <div class="sg-pf-body"><div id="sg-pf-search"></div></div>
        <div class="sg-pf-foot">由 Pagefind 提供，索引在浏览器本地检索</div>
      </div>`
    modal.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-sg-pf-close]')) close()
    })
    document.body.appendChild(modal)
    searchHost = modal.querySelector('#sg-pf-search')
  }

  async function open() {
    injectStyle()
    if (!modal) buildModal()
    lastFocus = document.activeElement
    prevOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    // 个别镜像站用 <base href> 指向原站；临时摘掉，确保 /pagefind 请求落在当前域
    baseEl = document.querySelector('base[href]')
    if (baseEl) {
      prevBaseHref = baseEl.getAttribute('href')
      baseEl.removeAttribute('href')
    }
    modal.classList.add('sg-pf-open')
    if (!uiLoaded) {
      searchHost.innerHTML = '<p class="sg-pf-loading">正在加载搜索索引… / Loading search…</p>'
      try {
        await loadUi()
        searchHost.innerHTML = ''
        // Pagefind UI 自带输入框、结果与分页
        new window.PagefindUI({
          element: searchHost,
          // 显式指定 bundle 根，避免课程站的 <base href> 干扰元数据请求
          bundlePath: `${location.origin}/pagefind/`,
          showSubResults: true,
          showImages: false,
          translations: {
            placeholder: '搜索课程内容 / Search this site…',
            zero_results: '没有找到 “[SEARCH_TERM]” / No results for “[SEARCH_TERM]”',
          },
        })
        uiLoaded = true
        // 结果链接按 location.origin 跳转，避免 <base href> 把站内链接带到外站
        searchHost.addEventListener('click', (event) => {
          const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
          if (!anchor) return
          const href = anchor.getAttribute('href')
          if (href && href.startsWith('/') && !href.startsWith('//')) {
            event.preventDefault()
            location.href = location.origin + href
          }
        })
      } catch {
        searchHost.innerHTML = '<p class="sg-pf-error">搜索加载失败，请刷新重试 / Failed to load search.</p>'
        return
      }
    }
    window.setTimeout(() => {
      const input = searchHost.querySelector('input')
      if (input) {
        input.focus()
        input.select()
      }
    }, 60)
  }

  function close() {
    if (!modal || !modal.classList.contains('sg-pf-open')) return
    modal.classList.remove('sg-pf-open')
    document.documentElement.style.overflow = prevOverflow
    if (baseEl && prevBaseHref != null) {
      baseEl.setAttribute('href', prevBaseHref)
      baseEl = null
      prevBaseHref = null
    }
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus()
  }

  document.addEventListener('keydown', (event) => {
    if (!modal || !modal.classList.contains('sg-pf-open')) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(modal.querySelectorAll(
      'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.getClientRects().length > 0)
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })

  function boot() {
    injectStyle()
    createButton()
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
