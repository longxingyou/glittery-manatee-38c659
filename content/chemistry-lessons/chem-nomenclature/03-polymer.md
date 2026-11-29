---
title: 03 高分子与化工常用命名（IUPAC Purple Book）
tags:
  - 化学命名法
  - IUPAC
  - 高分子化学
  - PurpleBook
  - 化工基础
created: 2026-11-25
---

# 03 高分子与化工常用命名（IUPAC Purple Book）

> [!info] 权威依据
> 本节依据 IUPAC *Compendium of Polymer Terminology and Nomenclature: IUPAC Recommendations 2008*（简称 **Purple Book**）及 *A Brief Guide to Polymer Nomenclature*（*Pure Appl. Chem.* **2012**, 84(10), 2167–2169，[QMUL 官方网页版](https://iupac.qmul.ac.uk/BriefGuide/polymer.html)）。

---

## 一、为什么化工学生必须懂“两套”高分子命名法？

在化工生产、文献与教材中，同一种塑料常常有两个甚至三个名字。例如聚氯乙烯（PVC）：
- **工厂与教材口头称呼**：`poly(vinyl chloride)`（来自单体 `vinyl chloride`）
- **严谨结构系统名**：`poly(1-chloroethylene)`（描述聚合物主链的真实重复单元）
- **工业标准缩写**：`PVC`（ISO 1043 / ASTM D1600）

IUPAC 明确规定了两种互补的系统命名法：**来源命名法（Source-based）** 与 **结构命名法（Structure-based）**。

---

## 二、来源命名法（Source-based Nomenclature）

核心思想：**`poly` + 实际聚合所用的单体名称**。

### 1. 括号使用规则（极易忽略的规范细节）
- **单体名称为单个词且不含空格/数字/修饰词**：**不加括号**。
  - 乙烯 $\ce{CH2=CH2}$ (`ethene` / `ethylene`) $\to$ `polyethene` 或 `polyethylene`
  - 苯乙烯 (`styrene`) $\to$ `polystyrene`
  - 丙烯腈 (`acrylonitrile`) $\to$ `polyacrylonitrile`
- **单体名称包含两个及以上单词、空格、数字位次或标点**：**必须加圆括号**！
  - 氯乙烯 (`vinyl chloride`) $\to$ **`poly(vinyl chloride)`**（不能写成 polyvinyl chloride，虽然日常常见，但 IUPAC 要求加括号以消除歧义）
  - 甲基丙烯酸甲酯 (`methyl methacrylate`) $\to$ **`poly(methyl methacrylate)`**（PMMA，有机玻璃）
  - 四氟乙烯 (`tetrafluoroethylene`) $\to$ `polytetrafluoroethylene`（单词，可不加括号，PTFE/特氟龙）
  - 环氧乙烷 (`ethylene oxide`) $\to$ **`poly(ethylene oxide)`**（PEO）

> [!tip] 缩聚物怎么用来源法？
> 当聚合需要两种单体（如己二酸 + 己二胺合成尼龙-6,6）时，使用连接词 `-alt-`（交替）或直接加双括号：
> `poly(adipic acid-alt-hexamethylenediamine)` 或结构名 `poly(iminohexamethyleneiminoadipoyl)`。

---

## 三、结构命名法（Structure-based Nomenclature）

核心思想：不问怎么合成出来的，只看大分子主链上的**首选结构重复单元（CRU, Constitutional Repeating Unit）**，写成 **`poly(CRU)`**。

### 确定 CRU 的三步法（化工大一掌握到单链即可）
1. **找出最小重复单元**：把长链切出最短的重复片段，如 $\ce{-[CH2-CH(Cl)]_n-}$。
2. **确定书写方向与优先级**：
   - 杂环 > 杂链（$\ce{-O- > -S- > -NH-}$）> 碳环 > 碳链；
   - 碳链上取代基取**最低位次**：$\ce{-CH(Cl)-CH2-}$ 编号为 `1-chloroethylene`（Cl 在 1 位），而不是 `2-chloroethylene`。
3. **套上 `poly(...)`**：得到严格无歧义的结构名。

### 常见工业聚合物的“来源名 vs 结构名 vs 传统名”对照

| 工业缩写 | 中文名 | 重复单元结构 | 来源命名（Source-based） | 结构命名（Structure-based / CRU） |
| :---: | :--- | :---: | :--- | :--- |
| **PE** | 聚乙烯 | $\ce{-(CH2-CH2)_n-}$ | `polyethylene` / `polyethene` | **`poly(methylene)`** |
| **PP** | 聚丙烯 | $\ce{-[CH2-CH(CH3)]_n-}$ | `polypropylene` / `polypropene` | **`poly(1-methylethylene)`** |
| **PVC** | 聚氯乙烯 | $\ce{-[CH2-CH(Cl)]_n-}$ | `poly(vinyl chloride)` | **`poly(1-chloroethylene)`** |
| **PS** | 聚苯乙烯 | $\ce{-[CH2-CH(C6H5)]_n-}$ | `polystyrene` | **`poly(1-phenylethylene)`** |
| **PTFE** | 聚四氟乙烯 | $\ce{-(CF2-CF2)_n-}$ | `polytetrafluoroethylene` | **`poly(difluoromethylene)`** |
| **PMMA** | 聚甲基丙烯酸甲酯 | $\ce{-[CH2-C(CH3)(COOCH3)]_n-}$ | `poly(methyl methacrylate)` | **`poly[1-(methoxycarbonyl)-1-methylethylene]`** |
| **PEO / PEG** | 聚环氧乙烷 / 聚乙二醇 | $\ce{-(O-CH2-CH2)_n-}$ | `poly(ethylene oxide)` | **`poly(oxyethylene)`** |
| **PET** | 聚对苯二甲酸乙二醇酯 | $\ce{-(O-CH2-CH2-O-CO-C6H4-CO)_n-}$ | `poly(ethylene terephthalate)`* | **`poly(oxyethyleneoxyterephthaloyl)`** |
| **PA 6** | 尼龙-6 / 聚己内酰胺 | $\ce{-[NH-(CH2)5-CO]_n-}$ | `poly(ε-caprolactam)` | **`poly[imino(1-oxohexane-1,6-diyl)]`** |

> [!note] 为什么 PE 的结构名是 `poly(methylene)`？
> 因为 $\ce{-CH2-CH2-CH2-CH2-}$ 的**最小**重复单元其实只有一个亚甲基 $\ce{-CH2-}$（`methylene`）！同理，PTFE 的最小重复单元是 $\ce{-CF2-}$（`difluoromethylene`）。这是结构命名法最经典的一道概念题。

---

## 四、共聚物（Copolymers）连接词规范

当高分子由两种或以上单体（A 和 B）共聚而成时，IUPAC 用斜体连接词（connective）表达链段排列方式：

| 英文连接词 | 含义 | 链段示意 | 中文译法 | 实例 |
| :---: | :--- | :---: | :--- | :--- |
| **`-co-`** | 未指明序列的共聚物 | 未知/一般 | ……共聚物 | `poly(styrene-co-acrylonitrile)`（SAN 树脂） |
| **`-stat-`** | 统计共聚物（遵循统计动力学规律） | 统计分布 | ……统计共聚物 | `poly(styrene-stat-butadiene)` |
| **`-ran-`** | 无规共聚物（Bernoulli 独立随机） | $\text{-A-A-B-A-B-B-B-A-}$ | ……无规共聚物 | `poly[ethene-ran-(vinyl acetate)]`（EVA） |
| **`-alt-`** | 交替共聚物 | $\text{-A-B-A-B-A-B-}$ | ……交替共聚物 | `poly[styrene-alt-(maleic anhydride)]` |
| **`-block-`** | 嵌段共聚物（长段拼接） | $\text{-A-A-A-A-B-B-B-B-}$ | ……嵌段共聚物 | `polystyrene-block-polybutadiene-block-polystyrene`（SBS 热塑性弹性体） |
| **`-graft-`** | 接枝共聚物（A 为主链，B 为支链） | 主链 A 挂接支链 B | ……接枝共聚物 | `polybutadiene-graft-polystyrene`（HIPS 高抗冲聚苯乙烯） |

> [!tip] 区分 `block` / `graft` 与 `co` 的书写差异
> - `-co-`, `-stat-`, `-ran-`, `-alt-`, **`-per-`**（周期共聚物 `periodic`）把单体包在**同一个** `poly(...)` 括号内：`poly(A-co-B)`。
> - `-block-` 和 `-graft-` 是先各自写 `polyA` 和 `polyB`，再连接：`polyA-block-polyB`（接枝共聚物总是把**主链写在前面**，支链写在后面）。

### 非线性拓扑结构、共混物与端基命名（IUPAC Brief Guide 2012 精要）
高分子加工与改性中，除了线性均聚/共聚物，还会频繁遇到**交联网络、星形/梳形拓扑、共混物（Blends）与端基修饰**：

| 结构类型 | IUPAC 斜体修饰符 | 位置（前缀 P / 连接词 C） | 官方命名实例 |
| :--- | :---: | :---: | :--- |
| **支化聚合物** | *`branch`-* | P | *branch*-poly[(1,4-divinylbenzene)-*stat*-styrene] |
| **星形聚合物** | *`star`-* | P | *star*-polyisoprene |
| **环状聚合物** | *`cyclo`-* | P | *cyclo*-polystyrene-*graft*-polyethylene |
| **梳形聚合物** | *`-comb-`* | C | polystyrene-*comb*-polyisoprene |
| **交联网络（热固性树脂）** | *`net`-* | P / C | *net*-poly(phenol-*co*-formaldehyde)（交联酚醛树脂） |
| **聚合物共混物（合金）** | *`-blend-`* | C | poly(3-hexylthiophene)-*blend*-polystyrene |
| **互穿聚合物网络（IPN）** | *`-ipn-`* / *`-sipn-`* | C | (*net*-polystyrene)-*ipn*-[*net*-poly(methyl acrylate)] |

- **端基命名（$\alpha$- 与 $\omega$-）**：在聚合物名称前用 $\alpha$-（起始端）和 $\omega$-（终止端）标明端基，如 `α-chloro-ω-hydroxy-polystyrene`、`α-methyl-ω-hydroxy-poly[oxirane-co-(methyloxirane)]`。
- **无机与硅氧烷高分子**：同样可套用结构命名法，如聚二甲基硅氧烷（PDMS）$\ce{-[O-Si(CH3)2]_n-}$ 的结构名为 `poly[oxy(dimethylsilanediyl)]`。
- **关键规范术语提醒**：IUPAC 明确区分 **polymer**（宏观聚合物物质）与 **macromolecule**（单个大分子）；摩尔质量分布宽度现行规范名称为**分散度（dispersity，符号斜体 $Đ = M_{\text{w}} / M_{\text{n}}$）**，不再推荐使用旧称 `polydispersity index (PDI)`。

---

## 五、化工高频高分子缩写与俗名速览

大一化工导论、化工原理实验与材料课中最高频的塑料/纤维/橡胶缩写（遵循 ISO 1043）：

| 缩写 | 英文全称 | 中文通用名 | 主要化工用途 |
| :---: | :--- | :--- | :--- |
| **HDPE / LDPE** | High- / Low-Density Polyethylene | 高/低密度聚乙烯 | 化工储罐、管材、包装薄膜 |
| **PP** | Polypropylene | 聚丙烯 | 耐腐蚀化工管道、泵壳、编织袋 |
| **PVC** | Poly(vinyl chloride) | 聚氯乙烯 | 给排水管、防腐板材（UPVC/CPVC） |
| **PTFE** | Polytetrafluoroethylene | 聚四氟乙烯（特氟龙） | 强酸强碱反应釜内衬、密封垫片、磁力搅拌子 |
| **ABS** | Acrylonitrile–Butadiene–Styrene | 丙烯腈-丁二烯-苯乙烯三元共聚物 | 工程塑料外壳、耐冲击管件 |
| **PC** | Polycarbonate | 聚碳酸酯 | 透明防护罩、仪器视镜 |
| **PET** | Poly(ethylene terephthalate) | 聚对苯二甲酸乙二醇酯（涤纶） | 饮料瓶、化纤、薄膜 |
| **PA 66** | Polyamide 6,6（Nylon 6,6） | 聚己二酰己二胺（尼龙-66） | 工程齿轮、轴承、高强纤维（两个 6 分别指己二胺 6 碳、己二酸 6 碳） |
| **PU / PUR** | Polyurethane | 聚氨酯 | 保温泡沫、涂料、弹性体 |
| **PDMS** | Polydimethylsiloxane | 聚二甲基硅氧烷（硅油/硅橡胶） | 导热硅油、消泡剂、微流控芯片 |

---

## 相关链接
- 上一章：[02 有机化学命名法](/chem-nomenclature/organic)
- 下一章：[04 分析与前沿材料](/chem-nomenclature/analytical)
- 中国体系：[08 中国化学命名法](/chem-nomenclature/china)
- 返回总览：[返回总览](/chem-nomenclature)
