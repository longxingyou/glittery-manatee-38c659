---
title: 01 无机化学命名法（IUPAC Red Book 2005）
tags:
  - 化学命名法
  - IUPAC
  - 无机化学
  - RedBook
  - 配位化合物
created: 2026-11-25
---

# 01 国际通用无机化学命名法（IUPAC Red Book 2005）

> [!info] 权威依据
> 本节严格依据 IUPAC *Nomenclature of Inorganic Chemistry: IUPAC Recommendations 2005*（简称 **Red Book 2005**）及 *Brief Guide to the Nomenclature of Inorganic Chemistry*（*Pure Appl. Chem.* **2015**, 87(9–10), 1039–1049，[QMUL 官方网页版](https://iupac.qmul.ac.uk/BriefGuide/inorganic.html)）。

---

## 一、IUPAC 无机命名的三大体系

在大学无机与化工学习中，看到一个化学式，首先要判断它适用哪一套命名体系：

| 体系名称 | 英文 | 适用对象 | 核心思想 | 典型例子 |
| :--- | :--- | :--- | :--- | :--- |
| **组成命名法** | Compositional (Stoichiometric) | 单质、二元化合物、常见离子盐、加合物 | 只交代“有什么元素/离子、各有多少个”，不表达键连方式 | $\ce{FeCl3}$: iron trichloride / iron(III) chloride |
| **加合命名法** | Additive | **配位化合物**、多核团簇、含氧酸（系统名）、金属有机 | 把分子看作“**中心原子 + 周围配体**”拼装而成，清晰表达连接方式 | $\ce{[Co(NH3)5(H2O)]Cl3}$: pentaammineaquacobalt(III) chloride |
| **取代命名法** | Substitutive | 13–17 族非金属氢化物衍生物（如硅烷、膦、硼烷等） | 与有机化学同源：母体氢化物（如 $\ce{SiH4}$ silane）上的 H 被取代 | $\ce{SiHCl3}$: trichlorosilane |

> [!tip] 大一化工最常用的是前两种
> 普通盐、氧化物、二元物用**组成命名法**；配合物、催化剂前驱体用**加合命名法**；含氧酸既要会传统名（如 sulfuric acid），也要看懂现代加合名（如 dihydroxidodioxidosulfur）。

---

## 二、组成命名法（Compositional Nomenclature）

### 1. 同核实体与简单离子（Homoatomic Entities）

- **单质分子**：乘数词头 + 元素名。例如 $\ce{O2}$ = dioxygen，$\ce{O3}$ = trioxygen（俗名 ozone），$\ce{S8}$ = octasulfur，$\ce{P4}$ = tetraphosphorus。
- **简单阳离子**：元素名 + 圆括号电荷数（Ewens–Bassett 电荷数，**数字在前、符号在后**）或氧化数（Stock 罗马数字）。
  - $\ce{Na+}$：`sodium(1+)` 或简写 `sodium`
  - $\ce{Fe^{2+}}$：`iron(2+)` 或 `iron(II)`（旧俗名 ferrous，**IUPAC 已不推荐**）
  - $\ce{Fe^{3+}}$：`iron(3+)` 或 `iron(III)`（旧俗名 ferric）
  - $\ce{Hg2^{2+}}$：`dimercury(2+)`（注意不是 mercury(I) 单原子，而是双聚阳离子！）
- **简单阴离子**：去掉元素英文词尾（如 `-en, -ine, -ium, -ogen, -on, -orus, -um, -ur, -ygen`），改为 **`-ide`**。
  - $\ce{Cl-}$：`chloride(1-)` 或 `chloride`
  - $\ce{O^{2-}}$：`oxide(2-)` 或 `oxide`；$\ce{O2^{2-}}$：`dioxide(2-)` 或 `peroxide`；$\ce{O2-}$：`dioxide(1-)` 或 `superoxide`
  - $\ce{S^{2-}}$：`sulfide`（**注意：IUPAC 统一拼写为 `sulfur` / `sulfate` / `sulfide`，不再用英式旧拼写 `sulphur`**）
  - $\ce{N3-}$：`trinitride(1-)` 或 `azide`（叠氮离子）；$\ce{N^{3-}}$：`nitride`（氮离子）
  - $\ce{I3-}$：`triiodide(1-)`

### 2. 二元化合物的排序规则：Table VI“蛇形元素顺序”

二元化合物 $\ce{A_xB_y}$ 命名时，**“电正性”元素在前，“电负性”元素在后并改 `-ide` 词尾**，中间留一个空格。

但像 $\ce{OF2}$、$\ce{Cl2O}$、$\ce{NH3}$、$\ce{BN}$ 这样两个非金属结合时，谁算“电负性”？IUPAC 2005 Red Book **不再直接用泡林电负性表**（因为不同电负性标度存在分歧），而是规定了统一的 **Table VI 蛇形顺序**：

```
从 F 出发（最“电负性”）→ 沿着 17 族向下 (F, Cl, Br, I, At)
→ 16 族 (O, S, Se, Te, Po) → [插队：H 位于 15 族与 16 族之间！]
→ 15 族 (N, P, As, Sb, Bi) → 14 族 (C, Si, Ge, Sn, Pb)
→ 13 族 (B, Al, Ga, In, Tl) → 12~3 族过渡金属 → 2 族 → 1 族 → 18 族 (He~Rn)
```

> [!warning] 两个高频“反直觉”考点
> 1. **氧与卤素**：按蛇形图，17 族（$\ce{F, Cl, Br, I}$）排在 16 族（$\ce{O}$）之前，即 **$\ce{Cl, Br, I}$ 比 $\ce{O}$ 更“靠右”**！因此：
>    - $\ce{OF2}$：`oxygen difluoride`（氟在后）
>    - $\ce{Cl2O}$ 写成 $\ce{OCl2}$：`oxygen dichloride`（氯在后，而不是 chlorine oxide！）
>    - $\ce{ClO2}$ 写成 $\ce{O2Cl}$：`chlorine dioxide`（作为传统可接受名仍广泛使用，但严格按 Table VI 组成式把 O 放前面）
> 2. **氢的位置**：$\ce{H}$ 位于 16 族和 15 族之间。所以 $\ce{H2O}$ 中 H 在前（电正），$\ce{NH3}$、$\ce{CH4}$ 中 H 在后（电负，如 $\ce{PH3}$ = `phosphane` 或 `phosphorus trihydride`）。

### 3. 乘数词头（Multiplicative Prefixes）与元音省略

| 数量 | 简单实体（Simple） | 复杂实体（Complicated，含数字/词头/括号） |
| :---: | :--- | :--- |
| 1 | `mono-`（首位通常省略） | — |
| 2 | `di-` | `bis(...)` |
| 3 | `tri-` | `tris(...)` |
| 4 | `tetra-` | `tetrakis(...)` |
| 5 | `penta-` | `pentakis(...)` |
| 6 | `hexa-` | `hexakis(...)` |
| 7 | `hepta-` | `heptakis(...)` |
| 8 | `octa-` | `octakis(...)` |
| 9 | `nona-` | `nonakis(...)` |
| 10 | `deca-` | `decakis(...)` |
| 12 | `dodeca-` | `dodecakis(...)` |

> [!important] Red Book 2005 关键细节
> 1. **禁止混淆二聚与双份**：
>    - $\ce{Ca3(PO4)2}$：`tricalcium bis(phosphate)`（不能写 diphosphate，因为 `diphosphate` 是焦磷酸根 $\ce{P2O7^{4-}}$！）
>    - $\ce{Ca2P2O7}$：`dicalcium diphosphate`
>    - 含 3 个 $\ce{I-}$ 时写 `tris(iodide)`，以区别于三碘离子 $\ce{I3-}$（`triiodide(1-)`）。
> 2. **一般不省略元音**：`tetraaqua`（不省 a）、`pentaoxide`（不省 a，注：传统习惯仍可见 pentoxide，但 2005 规则推荐保留元音），**唯一公认保留的元音省略特例是 `monoxide`**（而非 monooxide）。

### 4. 常见盐、水合物与加合物

- **基本语序**：**阳离子在前，阴离子在后**（若有多种阳离子或阴离子，各自按英文字母顺序排列）。
  - $\ce{KMgF3}$：`magnesium potassium trifluoride`（m 在 p 前）
  - $\ce{NaHCO3}$：`sodium hydrogencarbonate`（推荐，词连写）或 `sodium bicarbonate`（俗名）
- **无氧酸的气态 vs 水溶液区分（普通化学高频考点！）**：
  - 同一化学式在**纯气态**和**水溶液**下的英文命名完全不同：
    - $\ce{HCl(g)}$：`hydrogen chloride`（氯化氢） $\longrightarrow$ $\ce{HCl(aq)}$：**`hydrochloric acid`**（盐酸）
    - $\ce{HF(g)}$：`hydrogen fluoride` $\longrightarrow$ $\ce{HF(aq)}$：**`hydrofluoric acid`**（氢氟酸）
    - $\ce{H2S(g)}$：`hydrogen sulfide` $\longrightarrow$ $\ce{H2S(aq)}$：**`hydrosulfuric acid`**（氢硫酸）
- **水合物与加合物**：
  - 水合物可用 `hydrate`：$\ce{MgSO4.7H2O}$ = `magnesium sulfate heptahydrate` 或 `magnesium sulfate—water (1/7)`；半水合物用 **`hemi-`**（如熟石膏 $\ce{CaSO4.1/2H2O}$ = `calcium sulfate hemihydrate`，对比二水石膏 $\ce{CaSO4.2H2O}$ `dihydrate`）。
  - 通用加合物用长破折号 `—`（不加空格）连接中性组分，末尾加括号比例：
    - $\ce{CdSO4.6NH3}$：`cadmium sulfate—ammonia (1/6)`
    - $\ce{KAl(SO4)2.12H2O}$：`aluminium potassium bis(sulfate)—water (1/12)`（注意 IUPAC 拼写为 `aluminium`、`caesium`、`sulfur`）。

---

## 三、含氧酸及其酸根的系统命名规律

化工中无机酸和盐极其高频。英语中“**酸的后缀 → 盐（酸根）的后缀**”有一一对应关系：

| 氧化态档位（以氯为例） | 含氧酸化学式 | 英文酸名 | 规律（酸） | 酸根离子 | 英文酸根名 | 规律（盐/酸根） |
| :---: | :---: | :--- | :--- | :---: | :--- | :--- |
| 最高（+7） | $\ce{HClO4}$ | **per**chlor**ic** acid | `per- ... -ic acid` | $\ce{ClO4-}$ | **per**chlor**ate** | `per- ... -ate` |
| 较高/标准（+5） | $\ce{HClO3}$ | chlor**ic** acid | `... -ic acid` | $\ce{ClO3-}$ | chlor**ate** | `... -ate` |
| 较低（+3） | $\ce{HClO2}$ | chlor**ous** acid | `... -ous acid` | $\ce{ClO2-}$ | chlor**ite** | `... -ite` |
| 最低（+1） | $\ce{HClO}$ | **hypo**chlor**ous** acid | `hypo- ... -ous acid` | $\ce{ClO-}$ | **hypo**chlor**ite** | `hypo- ... -ite` |
| 无氧酸（-1） | $\ce{HCl(aq)}$ | **hydro**chlor**ic** acid | `hydro- ... -ic acid` | $\ce{Cl-}$ | chlor**ide** | `... -ide` |

> [!tip] 超级记忆口诀（大一必背）
> **“-ic 变 -ate，-ous 变 -ite，无氧 hydro-ic 变 -ide”**
> 顺口溜：*I **ate** something **ic**ky, and it made me feel **ite**y (or **ous**).*

### 常见含氧酸与化工常用酸根速记

- **硫族**：$\ce{H2SO4}$ sulfuric acid ($\ce{SO4^{2-}}$ sulfate) / $\ce{H2SO3}$ sulfurous acid ($\ce{SO3^{2-}}$ sulfite) / $\ce{S2O3^{2-}}$ thiosulfate（硫代硫酸根，`thio-` = 硫代氧）/ $\ce{S2O7^{2-}}$ disulfate（焦硫酸根）/ $\ce{S2O8^{2-}}$ peroxodisulfate（过二硫酸根）。
- **氮族**：$\ce{HNO3}$ nitric acid ($\ce{NO3-}$ nitrate) / $\ce{HNO2}$ nitrous acid ($\ce{NO2-}$ nitrite)。
- **磷族**：$\ce{H3PO4}$ phosphoric acid ($\ce{PO4^{3-}}$ phosphate) / $\ce{H3PO3}$ phosphonic acid（俗称 phosphorous acid，注意它是二元酸 $\ce{HPO(OH)2}$！）/ $\ce{H3PO2}$ phosphinic acid（次磷酸，一元酸 $\ce{H2PO(OH)}$）。
- **碳与过渡金属**：$\ce{H2CO3}$ carbonic acid ($\ce{CO3^{2-}}$ carbonate) / $\ce{CrO4^{2-}}$ chromate / $\ce{Cr2O7^{2-}}$ dichromate / $\ce{MnO4-}$ permanganate。

> [!note] 了解即可：含氧酸的 IUPAC 现代加合名（Red Book 2005）
> 为了避免“偏/正/焦”歧义，Red Book 2005 引入了把含氧酸当配合物命名的**加合名**（酸氢作氢氧配体 `hydroxido`，端基氧作 `oxido`）：
> - $\ce{H2SO4} = \ce{SO2(OH)2}$ → `dihydroxidodioxidosulfur`
> - $\ce{H3PO4} = \ce{PO(OH)3}$ → `trihydroxidooxidophosphorus`
> - $\ce{H2SO4}$ 的氢命名法（hydrogen name）为 `dihydrogen(tetraoxidosulfate)`。
> 考试与工程中 `sulfuric acid` / `phosphoric acid` 仍完全合法且最常用，但阅读 2005 后的国际论文或数据库时需能认出加合名。

---

## 四、配位化合物与加合命名法（Additive Nomenclature）

配位化学是大学无机化学和均相催化（化工核心方向）的重点。按 Red Book 2005，命名一个配合物就像**搭积木**：

### 1. 拼装总公式（由左到右，整段连写无空格）

$$\text{[\text{立体描述符}-]} + \text{配体按英文字母排序（含乘数词头）} + \text{中心原子（若配离子带负电则改 \texttt{-ate}）} + \text{(氧化数或电荷数)}$$

如果是配盐，依旧遵循**阳离子 + 空格 + 阴离子**：
- 配阳离子 + 简单阴离子：$\ce{[Co(NH3)5(H2O)]Cl3}$ → `pentaammineaquacobalt(III) chloride`
- 简单阳离子 + 配阴离子：$\ce{K4[Fe(CN)6]}$ → `potassium hexacyanidoferrate(II)` 或 `potassium hexacyanidoferrate(4-)`

### 2. 配体命名规则（2005 重大更新！）

#### (a) 四大特殊中性配体（死记！）
| 配体 | 配体英文名 | 易错点提醒 |
| :---: | :--- | :--- |
| $\ce{H2O}$ | **`aqua`** | 旧教材写作 aquo，现统一为 `aqua` |
| $\ce{NH3}$ | **`ammine`** | **双写 m**！区别于有机胺 `amine`（单 m） |
| $\ce{CO}$ | **`carbonyl`** | 通过 C 配位 |
| $\ce{NO}$ | **`nitrosyl`** | 通过 N 配位 |

其余中性分子直接用原名，复杂配体加圆括号：如 `ethane-1,2-diamine`（缩写 `en`）、`pyridine`（`py`）、`triphenylphosphane`（$\ce{PPh3}$）。

#### (b) 阴离子配体统一改 **`-o`** 词尾（2005 新规！）
Red Book 2005 取消了旧版中卤素/氧/氰直接改 `-o`（chloro, oxo, cyano）的例外，**所有 `-ide / -ite / -ate` 阴离子一律将词尾 `-e` 改为 `-o`**，即 **`-ido / -ito / -ato`**：

| 阴离子 | 原阴离子名 | **Red Book 2005 规范配体名** | 旧版常见写法（文献仍常见） |
| :---: | :--- | :--- | :--- |
| $\ce{F- / Cl- / Br- / I-}$ | fluoride / chloride / ... | **`fluorido` / `chlorido` / `bromido` / `iodido`** | fluoro / chloro / bromo / iodo |
| $\ce{O^{2-}}$ | oxide | **`oxido`** | oxo |
| $\ce{OH-}$ | hydroxide | **`hydroxido`** | hydroxo |
| $\ce{CN-}$ | cyanide | **`cyanido`** | cyano |
| $\ce{H-}$ | hydride | **`hydrido`** | hydrido |
| $\ce{SO4^{2-}}$ | sulfate | **`sulfato`** | sulfato |
| $\ce{NO2-}$ | nitrite | **`nitrito-}\kappa N\text{` / `nitrito-}\kappa O\text{`** | nitro / nitrito |
| $\ce{SCN-}$ | thiocyanate | **`thiocyanato-}\kappa S\text{` / `thiocyanato-}\kappa N\text{`** | thiocyanato / isothiocyanato |
| $\ce{C2O4^{2-}}$ | oxalate | **`oxalato`** | oxalato |

### 3. 排序与括号嵌套

1. **配体排序**：在**名称**中，所有配体**不分带电还是中性，一律按配体本身名称的英文字母顺序排列**，乘数词头（`di-, tri-, bis-, tris-`）**不参与**字母排序！
   - 例：$\ce{[Co(NH3)5Cl]Cl2}$：`ammine` (a) 在 `chlorido` (c) 之前 → `pentaamminechloridocobalt(III) chloride`（注意 `penta` 的 p 不参与排序）。
   - 例：$\ce{[Pt(NH3)2Cl2]}$：`diamminedichloridoplatinum(II)`。
2. **化学式书写顺序**（注意与名称不同！）：在化学式 `[...]` 中，**中心原子排最前**，其后配体按**化学式/缩写的字母顺序**排列（不再区分阴离子和中性分子，这是 2005 Red Book 对 1990 版的修改，例如 $\ce{[CoCl(NH3)5]^{2+}}$ 中 `Cl` 在 `NH3` 前）。
3. **括号嵌套顺序**（由内向外）：`( )` → `[ ( ) ]` → `{ [ ( ) ] }`。

### 4. 配阴离子的中心金属拉丁词根（`-ate`）

当整个配离子带负电荷时，中心金属词尾改 `-ate`；以下 6 种常见金属必须用**拉丁词根**：

| 元素 | 阳/中性名 | 配阴离子名（`-ate`） | 拉丁原词 |
| :---: | :--- | :--- | :--- |
| $\ce{Fe}$ | iron | **`ferrate`** | *ferrum* |
| $\ce{Cu}$ | copper | **`cuprate`** | *cuprum* |
| $\ce{Ag}$ | silver | **`argentate`** | *argentum* |
| $\ce{Au}$ | gold | **`aurate`** | *aurum* |
| $\ce{Sn}$ | tin | **`stannate`** | *stannum* |
| $\ce{Pb}$ | lead | **`plumbate`** | *plumbum* |

> [!note] 其余常见金属直接去词尾加 `-ate`
> $\ce{Al}$ → `aluminate`，$\ce{Cr}$ → `chromate`，$\ce{Co}$ → `cobaltate`，$\ce{Ni}$ → `nickelate`，$\ce{Zn}$ → `zincate`，$\ce{Pt}$ → `platinate`，$\ce{Mn}$ → `manganate`。

### 5. 进阶连接符号：$\kappa$（卡帕）、$\eta$（伊塔）、$\mu$（缪）

在化工催化（如金属有机催化剂）和配位化学中，经常遇到这三个希腊字母：

- **$\kappa$ 约定（Kappa convention，指定配位原子）**：用于两可配体或多齿配体，标明哪个非相邻原子与中心金属成键。
  - $\ce{[Co(NH3)5(NO2)]^{2+}}$（通过 N 配位）：`pentaammine(nitrito-κN)cobalt(2+)`
  - $\ce{[Co(NH3)5(ONO)]^{2+}}$（通过 O 配位）：`pentaammine(nitrito-κO)cobalt(2+)`
- **$\eta$ 约定（Eta / Hapticity，哈普托数/配位齿数）**：用于**连续相邻原子**（通常是 $\pi$ 体系）同时与金属配位，上标数字表示连续配位原子数。
  - 二茂铁 $\ce{[Fe(\eta^5-C5H5)2]}$：`bis(η⁵-cyclopentadienyl)iron`（俗名 `ferrocene`）
  - 蔡斯盐阴离子 $\ce{[PtCl3(\eta^2-C2H4)]-}$：`trichlorido(η²-ethene)platinate(1-)`
- **$\mu$ 约定（Mu，桥联配体）**：表示该配体同时桥联两个或多个金属中心（桥联数大于 2 时写上标 $\mu_3$ 等）。
  - $\ce{[(NH3)5Co-OH-Co(NH3)5]^{5+}}$：`μ-hydroxido-bis[pentaamminecobalt](5+)`

---

## 五、实战演练（自查）

> [!example]- 点击展开 7 道典型练习与解析
> 1. **$\ce{Fe2(SO4)3}$**
>    - 解析：$\ce{Fe}$ 为 +3 价，硫酸根为 `sulfate`。
>    - 答案：`iron(III) sulfate` 或 `diiron tris(sulfate)`。
> 2. **$\ce{NaClO}$**
>    - 解析：次氯酸 $\ce{HClO}$ (`hypochlorous acid`) 的钠盐，`-ous` → `-ite`。
>    - 答案：`sodium hypochlorite`（系统加合名：`sodium chloridooxygenate(1-)`）。
> 3. **$\ce{[Cr(H2O)4Cl2]Cl.2H2O}$**
>    - 解析：配体为 4 个 `aqua`、2 个 `chlorido`，字母序 a 在 c 前；内界总电荷 +1，故 $\ce{Cr}$ 为 +3；外界 1 个 `chloride` 和 2 个结晶水。
>    - 答案：`tetraaquadichloridochromium(III) chloride dihydrate`。
> 4. **$\ce{K3[Fe(C2O4)3]}$**
>    - 解析：配体为草酸根 `oxalato`，3 个复杂/多原子配体用 `tris(oxalato)`；配离子带 3- 电荷，铁用拉丁词根 `ferrate`，氧化数 +3。
>    - 答案：`potassium tris(oxalato)ferrate(III)` 或 `tripotassium tris(oxalato)ferrate(3-)`。
> 5. **$\ce{cis-[Pt(NH3)2Cl2]}$**（抗癌药顺铂）
>    - 解析：中性配合物，氨 `ammine` (a) 在氯 `chlorido` (c) 前，顺式立体描述符 `cis-`（斜体）置于最前。
>    - 答案：*cis*-diamminedichloridoplatinum(II)。
> 6. **$\ce{[CoCl2(en)2]+}$**（含双齿配体 `en` 的配离子）
>    - 解析：`en` 全称 `ethane-1,2-diamine`（或通用名 `ethylenediamine`），因名称本身含乘数词头 `di`，2 个配体必须用 **`bis(...)`** 且加括号；字母序 `chlorido` (c) 在 `ethane-1,2-diamine` (e) 之前；独立配离子末尾可加 `ion`。
>    - 答案：`dichloridobis(ethane-1,2-diamine)cobalt(III) ion`（经典教材亦常见 `dichlorobis(ethylenediamine)cobalt(III) ion`）。
> 7. **$\ce{[Pt(NH3)4][PtCl4]}$**（双配离子盐：马格努斯绿盐）
>    - 解析：先阳配离子 $\ce{[Pt(NH3)4]^{2+}}$，再空格，后阴配离子 $\ce{[PtCl4]^{2-}}$（金属改 `-ate`）。
>    - 答案：`tetraammineplatinum(II) tetrachloridoplatinate(II)`。

---

## 相关链接
- 返回总览：[返回总览](/chem-nomenclature)
- 下一章：[02 有机化学命名法](/chem-nomenclature/organic)
- 动手练习：[化学命名法交互实验室（无机模块）](/chem-lab#inorganic)
