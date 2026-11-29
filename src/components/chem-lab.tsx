import { Link, useLocation } from '@tanstack/react-router'
import { ExternalLink, ChevronLeft } from 'lucide-react'

// ──────────────────────────────────────────────
// 交互实验室外壳（/chem-lab）。
// 实验文件是 255KB 的单文件 HTML（public/labs/chem-nomenclature-lab.html），
// 内含四模块与内联脚本，直接以同源 iframe 承载：保留站内导航，
// 又不把这份自包含工具拆进 React 组件图。域名内 #inorganic / #organic /
// #trilingual / #extra 锚点由 effect 转交给 iframe，实现深链直达。
// ──────────────────────────────────────────────
// Cloudflare Assets 的 html_handling 会把 /labs/xxx 映射到 xxx.html，
// 带 .html 的路径反而 404 —— 站内统一用无扩展名形式。
const LAB_SRC = '/labs/chem-nomenclature-lab'

export function ChemLab() {
  // 路由 hash（#inorganic / #organic / #trilingual / #extra）直接转交给 iframe，
  // 让文档里的深链（如「实验室 #organic 模块」）可以直达对应实验。
  const { hash } = useLocation()
  const src = hash ? `${LAB_SRC}${hash.startsWith('#') ? hash : `#${hash}`}` : LAB_SRC

  return (
    <div className="chem-lab-wrap">
      <div className="chem-lab-bar">
        <Link to="/chem-nomenclature" className="chem-lab-back">
          <ChevronLeft size={14} />
          化学命名法
        </Link>
        <span className="chem-lab-title">交互实验室</span>
        <a href={LAB_SRC} target="_blank" rel="noreferrer" className="chem-lab-open">
          <ExternalLink size={14} />
          新窗口打开
        </a>
      </div>
      <iframe
        src={src}
        title="化学命名法交互实验室"
        className="chem-lab-frame"
        loading="eager"
      />
    </div>
  )
}
