---
title: 02 有机化学命名法（IUPAC Blue Book 2013）
tags:
  - 化学命名法
  - IUPAC
  - 有机化学
  - BlueBook
  - PIN
created: 2026-11-25
---

# 02 国际通用有机化学命名法（IUPAC Blue Book 2013）

> [!info] 权威依据
> 本节严格依据 IUPAC *Nomenclature of Organic Chemistry: IUPAC Recommendations and Preferred Names 2013*（简称 **Blue Book 2013**）及 *Brief Guide to the Nomenclature of Organic Chemistry*（*Pure Appl. Chem.* **2020**, 92(3), 527–539，[QMUL 官方网页版](https://iupac.qmul.ac.uk/BriefGuide/organic.html)）。

---

## 一、有机系统命名的“解剖结构”

**取代命名法（Substitutive Nomenclature）**是有机化学最核心的命名方式。任意一个复杂的有机 IUPAC 名称都可以拆解为以下 5 个固定槽位：

$$\underbrace{\text{立体描述符}}_{\text{如 }(4S,5E)\text{-}} + \underbrace{\text{取代基前缀（按英文字母排序）}}_{\text{如 }4,6\text{-dichloro}} + \underbrace{\text{母体氢化物词根}}_{\text{如 hept}} + \underbrace{\text{不饱和度后缀}}_{\text{如 -5-en}} + \underbrace{\text{主特性基团后缀}}_{\text{如 -2-one}}$$

以 IUPAC 2020 Brief Guide 的经典示范分子为例：
**(4*S*,5*E*)-4,6-dichlorohept-5-en-2-one**
- `(4S,5E)-`：立体化学描述符（4 号碳手性为 *S*，5 号双键为 *E*）
- `4,6-dichloro`：位次 + 乘数词头 `di-` + 次要取代基 `chloro`
- `hept`：母体氢化物（7 碳链 `heptane` 去词尾）
- `-5-en`：5 位碳碳双键（`ene` 去尾 `e`）
- `-2-one`：主特性基团（2 位酮基）

> [!tip] 标点与格式铁律（论文写作必看）
> 1. **数字与数字之间**用逗号 `,`（无空格）：`2,4-dimethyl`
> 2. **数字与字母之间**用连字符 `-`：`hept-5-en-2-one`
> 3. **前缀与母体之间**无空格直接连写：`4-chlorobutanoic acid`（注意 `acid`、`ether` 等官能团类别词前有空格）
> 4. **括号嵌套顺序**（由内向外）：`( )` → `[ ( ) ]` → `{ [ ( ) ] }`
> 5. **元音省略规则**：当紧随其后的后缀以元音（`a, e, i, o, u, y`）开头时，省略母体词尾的 `e`（如 `butan-2-ol`，不是 butane-2-ol）；但后缀以辅音开头（如 `di-, tri-`）时保留 `e`（如 `butane-1,4-diol`、`propanedinitrile`）。

---

## 二、取代命名法七步标准流水线

1. **定主基团**：找出分子中优先级最高的特性基团（Principal Characteristic Group），它作为**唯一后缀**，其余所有特性基团一律降级为**前缀**。
2. **选母体**：在连接主特性基团的结构中，按优先规则选出最优先的**母体氢化物（Parent Hydride）**或**官能性母体**。
3. **编位次**：对母体原子编号，使优先级更高的结构特征获得**最低位次组（Lowest Locant Set）**。
4. **定不饱和度**：标出母体中的双键（`-en-`）和三键（`-yn-`）。
5. **排前缀**：将所有次要特性基团和烃基取代基按**英文字母顺序**排列。
6. **加乘数与位次**：相同基团合并加 `di-/tri-`（或复杂基团用 `bis-/tris-`），位次紧贴所修饰的基团前。
7. **标立体**：按 CIP 规则标注手性中心（$R/S$）与双键构型（$E/Z$），置于名称最前方。

---

## 三、特性基团优先次序表（Seniority Order）

> [!important] 牢记“碳碳双键/三键不是特性基团”
> 在 IUPAC 命名体系中，$\ce{C=C}$ 和 $\ce{C#C}$ 属于母体的**不饱和度**，不参与特性基团优先级排序。卤素（$\ce{-F, -Cl, -Br, -I}$）、硝基（$\ce{-NO2}$）、烷氧基（$\ce{-OR}$）、叠氮基（$\ce{-N3}$）**永远只能作前缀，永远不能作后缀**。

下表按优先级**从高到低**排列（依据 IUPAC Brief Guide 2020 Table 3 & Blue Book 2013 P-41）：

| 优先级 | 类别（Class） | 结构式* | 作主基团时的**后缀（Suffix）** | 降级时的**前缀（Prefix）** |
| :---: | :--- | :---: | :--- | :--- |
| 1 | 阳离子（Cations） | $\ce{-NH3+}$ 等 | `-ium` | `-onio` 等 |
| 2 | **羧酸**（Carboxylic acids） | $\ce{-(C)OOH}$ / $\ce{-COOH}$ | `-oic acid` / `-carboxylic acid` | `carboxy-` |
| 3 | **磺酸**（Sulfonic acids） | $\ce{-SO3H}$ | `-sulfonic acid` | `sulfo-` |
| 4 | **酯**（Esters） | $\ce{-(C)OOR}$ / $\ce{-COOR}$ | `(R) ...-oate` / `(R) ...-carboxylate` | `(R)oxycarbonyl-` |
| 5 | **酰卤**（Acid halides） | $\ce{-(C)OX}$ / $\ce{-COX}$ | `-oyl halide` / `-carbonyl halide` | `halocarbonyl-` |
| 6 | **酰胺**（Amides） | $\ce{-(C)ONH2}$ / $\ce{-CONH2}$ | `-amide` / `-carboxamide` | `carbamoyl-` |
| 7 | **腈**（Nitriles） | $\ce{-(C)#N}$ / $\ce{-C#N}$ | `-nitrile` / `-carbonitrile` | `cyano-` |
| 8 | **醛**（Aldehydes） | $\ce{-(C)HO}$ / $\ce{-CHO}$ | `-al` / `-carbaldehyde` | `oxo-`（链端）/ `formyl-`（环上/支链） |
| 9 | **酮**（Ketones） | $\ce{=O}$ | `-one` | `oxo-` |
| 10 | **醇 / 酚**（Alcohols / Phenols） | $\ce{-OH}$ | `-ol` | `hydroxy-` |
| 11 | **硫醇**（Thiols） | $\ce{-SH}$ | `-thiol` | **`sulfanyl-`**（2013 起弃用 `mercapto-`） |
| 12 | **胺**（Amines） | $\ce{-NH2}$ | `-amine` | `amino-` |
| 13 | **亚胺**（Imines） | $\ce{=NH}$ | `-imine` | `imino-` |
| — | *仅作前缀的基团* | $\ce{-OR, -SR, -X, -NO2}$ | *无后缀* | `(R)oxy-`, `(R)sulfanyl-`, `fluoro-/chloro-/bromo-/iodo-`, `nitro-` |

\*注：`-(C)` 表示该碳原子**计入母体链长**（如 $\ce{HOOC-CH2-CH2-COOH}$ = `butanedioic acid`）；`-C` 表示该碳原子**不计入母体**，常用于环上或含 3 个以上同种端基碳基团时（如 $\ce{HOOC-CH2-CH(COOH)-CH2-COOH}$ 不能把 3 个羧基都放进一条主链，故命名为 `propane-1,2,3-tricarboxylic acid`）。

> [!tip] 优先级记忆逻辑（不用死背！）
> 整体遵循**碳的氧化态由高到低**的化学直觉：
> **酸（+3）→ 酸衍生物（酯 > 酰卤 > 酰胺 > 腈，均为 +3）→ 醛（+1）> 酮（+2但位阻/端基次于醛）→ 醇/酚（+1，单键 O）> 硫醇（单键 S）→ 胺（单键 N）→ 醚/卤代/硝基（永作前缀）**。

---

## 四、母体氢化物（Parent Hydrides）与 Blue Book 2013 重大变革

### 1. 直链烷烃词根（Acyclic Parent Hydrides）

| 碳数 | 英文 | 碳数 | 英文 | 碳数 | 英文 |
| :---: | :--- | :---: | :--- | :---: | :--- |
| 1 | `methane` | 6 | `hexane` | 11 | `undecane` |
| 2 | `ethane` | 7 | `heptane` | 12 | `dodecane` |
| 3 | `propane` | 8 | `octane` | 16 | `hexadecane` |
| 4 | `butane` | 9 | `nonane` | 20 | **`icosane`**（2013 规范，不再写 eicosane） |
| 5 | `pentane` | 10 | `decane` | 22 | `docosane` |

### 2. Blue Book 2013 的四大“颠覆性更新”（与高中/旧大学教材对比！）

> [!warning] 大一学生最容易踩的 2013 新旧版差异！
> 很多国内旧版教材和题库仍沿用 1979/1993 规则，而国际期刊、PubChem、以及中国化学会《2017 版》均已切换到 **Blue Book 2013**。务必分清以下 4 点：

1. **选主链：长度永远优先于重键（Longest Chain > Unsaturation）**
   - **1979/1993 旧规**：先选含双键/三键最多的链，哪怕它比另一条链短。
   - **2013 新规（P-44.3）**：在包含主特性基团的前提下，**先选最长的碳链**！只有当两条候选链**长度相等**时，才比较重键总数（多者优先），再比较双键数（多者优先）。
   - **经典例子**：$\ce{CH2=CH-CH(CH2CH2CH3)-CH2CH2CH3}$
     - 旧规（选含双键的 5 碳链）：`3-propylpent-1-ene`
     - **2013 PIN（选最长的 7 碳链）**：**`4-ethenylheptane`**（或 `4-vinylheptane`）！
2. **环与链竞争：环永远优先于链（Rings > Chains）**
   - 当分子同时含环和链（且无更高优先级的主基团在链上）时，**2013 规则规定环优先作母体**，不论侧链有多长！
   - 例：$\ce{C6H5-(CH2)7CH3}$（正辛基苯）→ 2013 PIN 为 **`octylbenzene`**（旧规因侧链 8 碳 > 苯环 6 碳曾命名为 `1-phenyloctane`）。
3. **位次紧贴所修饰特征之前（Locants immediately before the feature）**
   - 2013 PIN 要求位次号写在 `-en-`、`-yn-`、`-ol` 等后缀紧前面：
   - 推荐：**`but-2-ene`**、**`propan-2-ol`**、**`hex-4-en-1-yn-3-ol`**（而不是旧式的 2-butene、2-propanol）。
4. **优选名称（PIN, Preferred IUPAC Name）与保留名（Retained Names）的分级**
   - 2013 首次为每个有机化合物确立唯一的 **PIN**（用于法规、专利和数据库），同时把传统俗名严格分类：
     - **保留作为 PIN 且允许完全取代**：`benzene`、`toluene`、`phenol`、`aniline`、`benzoic acid`、`benzaldehyde`、`acetic acid`、`formic acid`、`oxalic acid`、`acetone`、`urea`、`pyridine`、`furan`、`thiophene`、`pyrrole` 等。
     - **仅限通用命名（非 PIN），不再作为 PIN**：`styrene`（PIN：`ethenylbenzene`）、`chloroform`（PIN：`trichloromethane`）、`isobutane`（PIN：`2-methylpropane`）、`neopentane`（PIN：`2,2-dimethylpropane`）、`acetylene`（PIN：`ethyne`）、`ethylene`（PIN：`ethene`）、`acetophenone`（PIN：`1-phenylethan-1-one`）。

### 3. 环烃、桥环、螺环与杂环速览

- **单环烷烃**：`cyclo-` + 烷名（`cyclohexane`）。
- **取代苯与邻/间/对（*o-* / *m-* / *p-*）**：
  - 二取代苯在通用命名中常用 *ortho-*（*o-*，1,2-）、*meta-*（*m-*，1,3-）、*para-*（*p-*，1,4-），但 **2013 PIN 统一要求数字位次**（如 `1,4-dimethylbenzene` 优于 *p*-xylene）。
  - 经典保留名需注意官能性母体优先级：`benzoic acid`（苯甲酸）> `benzaldehyde`（苯甲醛）> `phenol`（苯酚）> `aniline`（苯胺）> `toluene`（甲苯）。
- **桥环（Bridged polycyclic）**：`bicyclo[a.b.c]alkane`（降序写三座桥的**不含桥头碳**的原子数）。
  - 编号从桥头碳 1 开始，先走**最长桥**→次长桥→最短桥。
  - 例：降冰片烷 = `bicyclo[2.2.1]heptane`。
- **螺环（Spiro polycyclic）**：`spiro[a.b]alkane`（**升序**写两个环不含螺原子的碳数！注意与桥环相反）。
  - 编号从**较小环**紧邻螺原子的碳开始，绕完小环经螺原子再绕大环。
  - 例：`spiro[4.5]decane`。
- **单环杂环（Hantzsch–Widman 系统，3–10 元环）**：
  - 杂原子“a”前缀按固定优先级排列：**$\ce{O}$ (`oxa-`) > $\ce{S}$ (`thia-`) > $\ce{N}$ (`aza-`) > $\ce{P}$ (`phospha-`) > $\ce{Si}$ (`sila-`) > $\ce{B}$ (`bora-`)**。
  - 环大小词干：3元 `-ir-`、4元 `-et-`、5元 `-ol-`、6元 `-in-` / `-ane`、7元 `-ep-`。
  - 例：环氧乙烷 = `oxirane`；四氢呋喃（THF）= `oxolane`；1,4-二氧六环 = `1,4-dioxane`；1,3-噻唑 = `1,3-thiazole`。

---

## 五、编号与字母排序的精准细节

### 1. 编号优先次序（由高到低）
1. 固定编号的母体（如稠环、特定杂环）保持其固有编号；
2. 杂原子（在杂环/置换命名中）位次最低；
3. **主特性基团**位次最低；
4. **重键（双键与三键合算）**位次组最低；若双键和三键对称且位次组完全相同，**双键优先**（如 `pent-1-en-4-yne`，双键拿 1 位）；
5. **所有取代基合算**的最低位次组（逐位比较第一差异点，**绝不是求位次之和**！例如 `2,7,8` 优于 `3,4,9`，因为第一位 `2 < 3`）；
6. 若上述全部相同，**按英文字母顺序排在前面的取代基**获得更小位次（如 `1-bromo-3-chloro` 优于 `3-bromo-1-chloro`）。

### 2. 英文字母排序规则（极易出错！）
- **不计入字母顺序的词头**：
  - 简单乘数词头：`di-, tri-, tetra-, penta-...`（`dimethyl` 按 **`m`** 排）
  - 斜体构型/结构前缀：*sec-*, *tert-*, *cis-*, *trans-*, *o-*, *m-*, *p-*, *N-*（*tert*-butyl 按 **`b`** 排，*sec*-butyl 按 **`b`** 排）
- **计入字母顺序的词头**：
  - 非斜体结构词头：**`iso-`**, **`neo-`**, **`cyclo-`**（`isopropyl` 按 **`i`** 排，`cyclohexyl` 按 **`c`** 排！）
  - **复杂取代基括号内的乘数词头**：`1,2-dimethylpropyl` 作为一个整体按 **`d`** 排！

---

## 六、立体化学描述符（CIP 规则：$R/S$ 与 $E/Z$）

Cahn–Ingold–Prelog（CIP）次序规则用于给手性中心和双键排序：
1. **原子序数越大，优先级越高**：$\ce{-I > -Br > -Cl > -SH > -F > -OH > -NH2 > -CH3 > -D > -H}$。
2. **第一层原子相同时，向外逐层比较**，先比较各原子连接的最大原子序数原子（如 $\ce{-CH2OH}$ 优先于 $\ce{-CH(CH3)2}$，因为 O > C）。
3. **重键视为连接多个虚拟等价原子**：$\ce{-CH=O}$ 视为连接 `(O, O, H)`；$\ce{-C#N}$ 视为连接 `(N, N, N)`；$\ce{-C6H5}$ 视为连接 `(C, C, C)`。
4. **判断 $R/S$**：将最低优先级基团（4 号）置于视线最远处，看 $1 \to 2 \to 3$ 的方向：顺时针为 ***R***（Rectus），逆时针为 ***S***（Sinister）。
5. **判断 $E/Z$**：比较双键两端各自的高优先级基团：在同侧为 ***Z***（德语 *Zusammen*，一起），在异侧为 ***E***（德语 *Entgegen*，相反）。

---

## 七、实战演练（含 2013 新规考点）

> [!example]- 点击展开 4 道经典有机命名拆解
> 1. **$\ce{HOCH2-CH2-CO-CH3}$**
>    - 主基团：酮（`-one`）优先级高于醇（`-ol`），故 `-OH` 降级为前缀 `hydroxy-`。
>    - 编号：从右端开始使酮基拿最小号（2 位），羟基在 4 位。
>    - PIN：**`4-hydroxybutan-2-one`**。
> 2. **$\ce{CH2=CH-CH2-C#CH}$**
>    - 主链 5 碳，从左数重键位次 `1,4`，从右数也是 `1,4`。位次组相同时双键优先拿 1 位。
>    - PIN：**`pent-1-en-4-yne`**。
> 3. **$\ce{CH3-CH(Br)-CH(Cl)-CH2-COOH}$**
>    - 主基团为羧酸，羧基碳固定为 1 号碳；3 位氯、4 位溴。
>    - 字母顺序：`bromo` (b) 在 `chloro` (c) 之前。
>    - PIN：**`4-bromo-3-chloropentanoic acid`**。
> 4. **$\ce{CH3CH2-CH(CH=CH2)-CH2CH2CH3}$**（2013 新规必考！）
>    - 最长链为 6 碳（己烷），3 位连乙烯基（`ethenyl`），不再选 5 碳烯链。
>    - PIN：**`3-ethenylhexane`**。

---

## 相关链接
- 上一章：[01 无机化学命名法](/chem-nomenclature/inorganic)
- 下一章：[03 高分子常用命名](/chem-nomenclature/polymer)
- 交互练习：[化学命名法交互实验室（有机模块）](/chem-lab#organic)
