import { Link } from '@tanstack/react-router'
import { ArrowRight, FlaskConical, Languages, Microscope } from 'lucide-react'
import { LESSONS } from '../lib/lessons'

// ──────────────────────────────────────────────
// 化学命名法专题首页（/chem-nomenclature）。
// 内容与阅读页复用课程体系（content/chemistry-lessons/chem-nomenclature/*.md），
// 但入口独立于课程中心：这里按「IUPAC 主线 → 中外体系 → 横向速查」组织，
// 并给出交互实验室入口。
// ──────────────────────────────────────────────
interface Chapter {
  slug: string
  title: string
  hint: string
}

const toChapter = (id: string): Chapter | null => {
  const les = LESSONS.find((m) => m.id === id)
  if (!les) return null
  return { slug: id.replace(/^cn-/, ''), title: les.title, hint: les.hint }
}

const pick = (ids: string[]): Chapter[] => ids.map(toChapter).filter((c): c is Chapter => !!c)

const IUPAC = pick(['cn-inorganic', 'cn-organic', 'cn-polymer', 'cn-analytical', 'cn-biochem', 'cn-informatics', 'cn-stereo'])
const LOCAL = pick(['cn-china', 'cn-russia'])
const QUICK = pick(['cn-trilingual'])

const STEPS = [
  { n: '01', t: '先立骨架', d: '读 01 无机，吃透 Table VI 元素顺序、含氧酸后缀阶梯与配合物加合命名。' },
  { n: '02', t: '再练流水线', d: '读 02 有机，把「主特性基团 → 母体 → 编号 → 前缀 → 立体」走成固定动作。' },
  { n: '03', t: '补工程语境', d: '读 03 高分子与 04 分析物化，建立塑料、电池、钙钛矿等名称与结构的对应。' },
  { n: '04', t: '换成中文与俄文', d: '读 08 / 09，对照双语规则差异，再用 10 的三语速查表固化记忆。' },
]

function ChapterCard({ ch }: { ch: Chapter }) {
  return (
    <Link to="/chem-nomenclature/$slug" params={{ slug: ch.slug }} className="chem-card">
      <div className="chem-card-title">{ch.title}</div>
      <p className="chem-card-hint">{ch.hint}</p>
      <ArrowRight size={14} className="chem-card-arrow" />
    </Link>
  )
}

export function ChemNomenclatureIndex() {
  const overview = toChapter('cn-overview')

  return (
    <div className="chem-hub">
      <header className="chem-hero">
        <div className="chem-hero-kicker">CHEMICAL NOMENCLATURE</div>
        <h1>化学命名法完全指南</h1>
        <p>
          面向大一化工与高分子材料方向。以 IUPAC 现行英语标准为主线，横向打通中国化学会（CCS 2017）与
          俄罗斯 ИЮПАК 俄语体系，并配一套可交互的命名实验室。
        </p>
        <div className="chem-hero-actions">
          {overview && (
            <Link to="/chem-nomenclature/$slug" params={{ slug: 'overview' }} className="chem-btn chem-btn-primary">
              <FlaskConical size={15} />
              从总览开始
            </Link>
          )}
          <Link to="/chem-lab" className="chem-btn">
            <Microscope size={15} />
            交互实验室
          </Link>
        </div>
      </header>

      <section className="chem-section">
        <h2 className="chem-section-title">学习路线</h2>
        <ol className="chem-steps">
          {STEPS.map((s) => (
            <li key={s.n} className="chem-step">
              <span className="chem-step-n">{s.n}</span>
              <div>
                <strong>{s.t}</strong>
                <p>{s.d}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="chem-section">
        <h2 className="chem-section-title">
          IUPAC 国际通用体系
          <span className="chem-section-sub">红皮书 / 蓝皮书 / 紫皮书 / 绿皮书</span>
        </h2>
        <div className="chem-grid">
          {IUPAC.map((ch) => <ChapterCard key={ch.slug} ch={ch} />)}
        </div>
      </section>

      <section className="chem-section">
        <h2 className="chem-section-title">
          中国与俄罗斯本土体系
          <span className="chem-section-sub">CCS 2017 · ГОСТ</span>
        </h2>
        <div className="chem-grid">
          {LOCAL.map((ch) => <ChapterCard key={ch.slug} ch={ch} />)}
        </div>
      </section>

      <section className="chem-section">
        <h2 className="chem-section-title">
          横向速查
          <span className="chem-section-sub">英 · 中 · 俄 三语对照</span>
        </h2>
        <div className="chem-grid">
          {QUICK.map((ch) => <ChapterCard key={ch.slug} ch={ch} />)}
        </div>
        <Link to="/chem-lab" className="chem-wide-card">
          <Languages size={18} />
          <div>
            <strong>化学命名法交互实验室</strong>
            <p>
              盐类配平 · 配合物 3D 模型 · 官能团判定 · 立体化学可视化 · 三语卡片背诵 · CAS / SMILES / InChI 解析
            </p>
          </div>
          <ArrowRight size={16} />
        </Link>
      </section>
    </div>
  )
}
