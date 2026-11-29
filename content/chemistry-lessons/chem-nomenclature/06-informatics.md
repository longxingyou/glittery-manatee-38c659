---
title: 06 化学信息学标识符与化工安全命名（SMILES・InChI・GHS）
tags:
  - 化学命名法
  - 化学信息学
  - SMILES
  - BigSMILES
  - InChI
  - CAS号
  - GHS
  - NFPA704
  - 离子液体
  - 表面活性剂
created: 2026-11-25
---

# 06 化学信息学标识符与化工安全命名（SMILES・InChI・GHS）

> [!info] 为什么化工与化学专业学生必须学这一章？
> 在现代科研查库（PubChem、SciFinder、Reaxys）、机器学习/AI4Science 分子建模，以及真实进入实验室与化工厂阅读试剂瓶标签时，仅靠传统英文系统名远远不够。你会高频遇到三类“现代工程与数字语言”：
> 1. **机器可读标识符**（CAS 号、SMILES、BigSMILES、InChI/InChIKey）
> 2. **安全与法规编码**（GHS 象形图与 H/P 码、NFPA 704 四色菱形、SDS、UN 编号）
> 3. **化工高频功能体系缩写**（离子液体、表面活性剂、常规溶剂缩写）

---

## 一、化学信息学与现代数字标识符

### 1. CAS 登记号（CAS Registry Number, CAS RN）
由美国化学文摘社（Chemical Abstracts Service）分配，**每一种被收录的化学物质拥有全球唯一的数字身份证**，彻底绕开中/英/俄异名、俗名和旧名混乱。

- **格式**：由连字符分隔的三段数字，形如 `XXXXXXX-YY-Z`（第一段 2–7 位，第二段固定 2 位，第三段固定 1 位校验码）。
  - 常见示例：水 `7732-18-5`、乙醇 `64-17-5`、丙酮 `67-64-1`、苯 `71-43-2`、浓硫酸 `7664-93-9`、聚四氟乙烯 `9002-84-0`。
- **最后一位校验码 $Z$ 的精确算法**（可用于一眼识别手抄 CAS 号是否出错）：
  去掉连字符和最后一位校验码，将前面所有数字**从右向左**依次标号为 $d_1, d_2, d_3, \dots, d_n$，计算加权和再对 $10$ 取余：
  $$Z = \left(\sum_{i=1}^{n} i \cdot d_i\right) \bmod 10$$
  - **手算验证（水 `7732-18-5`）**：前面数字 `7, 7, 3, 2, 1, 8`，从右往左加权：
    $$8\times 1 + 1\times 2 + 2\times 3 + 3\times 4 + 7\times 5 + 7\times 6 = 8 + 2 + 6 + 12 + 35 + 42 = 105$$
    $$105 \bmod 10 = 5 \quad \checkmark$$

> [!tip] 注意
> CAS 号本身**不包含任何化学结构信息**，纯粹是按收录时间顺序分配的序列号；同分异构体、不同水合物、外消旋体与单一对映体往往拥有**不同的 CAS 号**。

---

### 2. SMILES（简化分子线性输入规范）
**SMILES**（Simplified Molecular-Input Line-Entry System，David Weininger 于 1988 年提出）是用**一行纯 ASCII 字符串**表示分子二维拓扑与立体结构的通用语言，几乎所有化学软件（ChemDraw、RDKit、PubChem、分子大模型）都原生支持。

**掌握 6 条规则，10 分钟就能读懂 95% 的 SMILES：**

| 规则 | 语法符号 | 示例（SMILES → 物质） | 说明 |
| :--- | :---: | :--- | :--- |
| **1. 原子与隐式氢** | `C, N, O, S, P, F, Cl, Br, I, B` | `CCO` → 乙醇 ($\ce{CH3CH2OH}$)<br>`N` → 氨 ($\ce{NH3}$) | 有机子集原子默认按常见化合价自动补足氢原子 |
| **2. 离子/非有机/同位素** | 方括号 `[...]` | `[Na+].[Cl-]` → 氯化钠<br>`[13CH4]` → $^{13}\text{C}$-甲烷 | 方括号内不自动补氢，需显式写出氢与电荷；`.` 表示非共价分离组分 |
| **3. 化学键** | 单键省略或 `-`<br>双键 `=`、三键 `#` | `C=C` → 乙烯<br>`C#N` → 氢氰酸 ($\ce{HCN}$) | 单键与芳香键通常省略 |
| **4. 支链** | 圆括号 `(...)` | `CC(C)C` → 异丁烷<br>`CC(=O)O` → 乙酸 | 括号内内容接在括号左侧紧邻的原子上，可嵌套 |
| **5. 成环（环闭合）** | 成对数字 `1, 2...` | `C1CCCCC1` → 环己烷<br>`C1=CC=CC=C1` → 苯 | 想象剪断环上的一根键，在断点两端的原子后标同一数字 |
| **6. 芳香性与立体化学** | 小写 `c, n, o, s`<br>`/` `\`（顺反）、`@`/`@@`（手性） | `c1ccccc1` → 苯；`c1ccncc1` → 吡啶<br>`F/C=C/F` → *trans*-1,2-二氟乙烯 | 芳香环原子小写；双键两侧斜杠同向为反式、反向为顺式；`@` 逆时针、`@@` 顺时针 |

> [!warning] SMILES 的核心局限：不唯一！
> 乙醇既可以写成 `CCO`，也可以写成 `OCC` 或 `C(O)C`，都是合法 SMILES。因此数据库检索时需要使用算法归一化后的 **Canonical SMILES**，或改用下文的 **InChI / InChIKey**。

---

### 3. BigSMILES（高分子随机链结构的线性表示法）
普通 SMILES 只能描述**确定结构的单个小分子**，而高分子（聚合物）是由不同链长、不同共聚序列和支化结构组成的**随机集合（Stochastic ensemble）**。
2019 年，MIT 的 Bradley Olsen 团队提出了 **BigSMILES**（*ACS Cent. Sci.* **2019**, 5(9), 1523–1531），成为高分子信息学与材料 AI 的事实标准。

- **核心语法**：用**花括号 `{ ... }`** 包裹聚合物随机重复段，用**成键描述符（Bonding Descriptors）**规定单体单元之间的连接方式：
  - **`[$]`（无方向连接，AA 型）**：任意两个 `$` 端可互相连接（允许头-头、尾-尾、头-尾），典型用于**烯烃加聚物**：
    - 聚乙烯（PE）：`{[$]CC[$]}`
    - 聚苯乙烯（PS）：`{[$]CC(c1ccccc1)[$]}`
    - 乙烯-丙烯无规共聚物（逗号分隔多种重复单元）：`{[$]CC[$], [$]CC(C)[$]}`
  - **`[<]` 与 `[>]`（有方向互补连接，AB 型）**：只能 `[<]` 与 `[>]` 配对相连，典型用于**严格头-尾缩聚物**（聚酯、聚酰胺）：
    - 尼龙-6（聚己内酰胺）：`{[>]C(=O)CCCCCN[<]}`
    - 聚对苯二甲酸乙二醇酯（PET，两种单体交替缩聚）：`{[>]C(=O)c1ccc(C(=O)[>])cc1, [<]OCCO[<]}`
  - **端基写法**：直接写在花括号外侧，如甲基封端聚乙烯 `C{[$]CC[$]}C`。

---

### 4. IUPAC InChI 与 InChIKey
**InChI**（International Chemical Identifier，国际化学标识符）是由 **IUPAC 与 NIST** 联合开发维护的**开源、全球唯一、分层结构化**的机器标识符。同一分子无论怎么画，生成的 Standard InChI（`InChI=1S/...`）完全相同。

- **分层解剖（以乙醇为例）**：
  ```text
  InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3
  ```
  - `1S`：第 1 版标准（Standard）InChI
  - `/C2H6O`：**分子式层**（按 Hill 系统排序）
  - `/c1-2-3`：**原子连接层**（1 号 C 连 2 号 C 连 3 号 O）
  - `/h3H,2H2,1H3`：**氢原子层**（3 号 O 带 1 个 H，2 号 C 带 2 个 H，1 号 C 带 3 个 H）
  - 复杂分子后面还会自动追加：`/q`（净电荷）、`/p`（质子化）、`/b`（双键顺反）、`/t /m /s`（手性立体）、`/i`（同位素）。

- **InChIKey（固定 27 位哈希指纹）**：
  由于大分子的 InChI 太长不便搜索引擎索引，IUPAC 将 InChI 做 SHA-256 哈希压缩为固定的 **14 + 10 + 1 = 27 字符**（连字符不计入 25 字母，总长 27）：
  ```text
  乙醇 InChIKey:  LFQSCWFLJHTTHZ-UHFFFAOYSA-N
                  └── 14位连接骨架 ─┘ └─10位立体/同位素─┘ └质子化位
  ```
  - **科研神技**：前 14 位相同说明两个物质**骨架连接完全一致**（互为立体异构体、同位素体或不同质子化态）；把 InChIKey 直接粘进 Google 或 PubChem，几乎零噪音精准定位文献！

#### 四大数字标识符横向对比

| 标识符 | 维护机构 | 人眼可读性 | 唯一性 | 适用对象 | 核心用途 |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **CAS 号** | 美国 CAS | 不可读结构 | 极高（人工登记） | 所有注册化学品/混合物 | 采购试剂、法规申报、SDS 检索 |
| **SMILES** | 社区/商业标准 | **高**（易手写） | 不唯一（需规范化） | 小分子、配体、药物 | 软件绘图、RDKit 脚本、分子 AI |
| **BigSMILES** | MIT Olsen 组 | 较高 | 需规范化 | **高分子与共聚物** | 聚合物数据库、高分子机器学习 |
| **InChI / InChIKey** | **IUPAC / NIST** | 中 / 不可读 | **绝对唯一** | 小分子、立体/同位素体 | 跨数据库精准查重、学术文献检索 |

---

## 二、化工实验室安全与法规命名体系

### 1. GHS 全球化学品统一分类与标签制度
**GHS**（Globally Harmonized System of Classification and Labelling of Chemicals）由联合国主导制定，中国强制国标 **GB 30000 系列**与 **GB 15258** 已全面对接。每个正规试剂瓶标签必须包含四大要素：

1. **信号词（Signal Word）**：只有两个，二选一：
   - **`Danger`（危险）**：用于较严重的危害类别；
   - **`Warning`（警告）**：用于相对较轻的危害类别。
2. **9 大红框菱形象形图（Pictograms）**：
   - 物理危险：爆炸炸弹（爆炸物/自反应物）、火焰（易燃）、圆圈上火焰（氧化性）、高压气瓶（加压气体）、腐蚀（金属腐蚀 & 皮肤/眼严重腐蚀）；
   - 健康危险：骷髅交叉骨（急性剧毒）、感叹号（皮肤/眼刺激、轻度毒性）、人体星爆（致癌、致畸、生殖毒性、靶器官毒性）；
   - 环境危险：死鱼枯树（水生环境危害）。
3. **H 代码（Hazard Statements，危险性说明）**：首位数字直接决定危险大类：
   - **`H2xx` 物理危险**：如 `H225` 高度易燃液体和蒸气、`H260` 遇水放出可自燃的易燃气体；
   - **`H3xx` 健康危险**：如 `H301` 吞咽会中毒、`H314` 造成严重皮肤灼伤和眼损伤、`H350` 可能致癌；
   - **`H4xx` 环境危险**：如 `H400` 对水生生物毒性极大。
4. **P 代码（Precautionary Statements，防范说明）**：首位数字对应操作环节：
   - `P1xx` 一般说明｜`P2xx` 预防措施（如 `P210` 远离热源/火花、`P280` 戴防护手套/护目镜）｜`P3xx` 应急响应（如 `P305+P351+P338` 如进入眼睛，用水小心冲洗几分钟）｜`P4xx` 安全储存｜`P5xx` 废弃处置。

---

### 2. NFPA 704 安全菱形（Fire Diamond）
由美国消防协会制定，广泛印在高校试剂瓶、实验台与化工厂储罐上，帮助消防与实验人员 **3 秒判断应急风险**。四个区域分别用 **0（无/极低）到 4（致命/极高）** 评分：

| 位置与颜色 | 评估维度 | 0 分示例 | 4 分（最高危险）含义 |
| :--- | :--- | :--- | :--- |
| **左侧 · 蓝色** | **健康危害（Health）** | 水、氯化钠 | 极短时间接触即可能致命（如 $\ce{HCN}$、$\ce{HF}$） |
| **上方 · 红色** | **易燃性（Flammability）** | 浓硫酸、水 | 闪点 $< 22.8\,^\circ\text{C}$ 且沸点 $< 37.8\,^\circ\text{C}$，常温极易燃（如乙醚、丙烷） |
| **右侧 · 黄色** | **不稳定性 / 反应活性（Instability）** | 乙醇、氯化钠 | 常温常压下极易自行爆轰或剧烈分解（如硝化甘油、苦味酸） |
| **下方 · 白色** | **特殊危害（Special）** | （空白） | NFPA 官方仅定义 3 个标准符号：<br>• **`W̶`**（带横线的 W）：**严禁用水灭火**（与水剧烈反应，如金属钠、浓硫酸）<br>• **`OX`**：强氧化剂（如高锰酸钾、双氧水）<br>• **`SA`**：简单窒息性气体（如 $\ce{N2, He, Ar}$）<br>*(注：`COR` 腐蚀、`ACID`、`ALK` 等为常见非标准民间扩展)* |

- **典型试剂 NFPA 704 速记**：
  - 乙醇（$\ce{C2H5OH}$）：蓝 `2` / 红 `3` / 黄 `0` / 白 空
  - 乙醚（$\ce{(C2H5)2O}$）：蓝 `1` / 红 `4` / 黄 `1` / 白 空
  - 浓硫酸（$\ce{H2SO4}$）：蓝 `3` / 红 `0` / 黄 `2` / 白 **`W̶`**
  - 金属钠（$\ce{Na}$）：蓝 `3` / 红 `3` / 黄 `2` / 白 **`W̶`**

---

### 3. SDS、UN 编号与 EC/REACH 编号
- **SDS（Safety Data Sheet，安全技术说明书，旧称 MSDS）**：国际标准固定为 **16 个章节**（第 1 章化学品标识 → 第 2 章危险性概述 → 第 4 章急救措施 → 第 5 章消防措施 → 第 7 章操作处置与储存 → 第 9 章理化特性等）。**做新实验前必看 SDS 第 2、4、7、8、9 章！**
- **UN 编号（United Nations Number）**：4 位数字，专用于**危险货物海陆空运输**（罐车车身常见橙色牌）：
  - 如 `UN 1170` 乙醇、`UN 1090` 丙酮、`UN 1830` 浓度 $>51\%$ 的硫酸、`UN 1005` 无水氨。
- **EC 号（EINECS / ELINCS）**：欧盟化学品注册码（格式 `XXX-XXX-X`），常见于进口试剂标签与 REACH 法规文件。

---

## 三、化工高频功能体系缩略语命名规律

### 1. 离子液体（Ionic Liquids, ILs）
室温附近呈液态的纯有机熔盐，绿化学、电化学与萃取分离核心介质。由于系统名极长，国际文献统一用 **`[阳离子缩写][阴离子缩写]`** 表示：

- **常见阳离子缩写**：
  - **`[CₙMIM]⁺`**：1-烷基-3-甲基咪唑鎓（`MIM` = methylimidazolium），最常考的两种：
    - **`[EMIM]⁺`**（`[C₂MIM]⁺`）：1-乙基-3-甲基咪唑鎓
    - **`[BMIM]⁺`**（`[C₄MIM]⁺`）：1-丁基-3-甲基咪唑鎓
  - **`[Py]⁺` / `[BPy]⁺`**：吡啶鎓 / $N$-丁基吡啶鎓
  - **`[N_{a,b,c,d}]⁺` / `[P_{a,b,c,d}]⁺`**：季铵 / 季鏻阳离子（下标数字为 4 条烷基链的碳数，如 `[N4444]⁺` = 四丁基铵）。
- **常见阴离子缩写**：
  - **`[BF₄]⁻`**：四氟硼酸根（`tetrafluoroborate`，通常亲水）
  - **`[PF₆]⁻`**：六氟磷酸根（`hexafluorophosphate`，通常疏水，遇水易慢水解出 $\ce{HF}$）
  - **`[TFSI]⁻`**（或 **`[NTf₂]⁻`**）：双(三氟甲磺酰)亚胺阴离子（`bis(trifluoromethanesulfonyl)imide`，电化学窗口极宽）
  - **`[OTf]⁻`**：三氟甲磺酸根（`triflate`）。
- **拼装实例**：`[BMIM][TFSI]` = `1-butyl-3-methylimidazolium bis(trifluoromethanesulfonyl)imide`。

---

### 2. 表面活性剂（Surfactants）
乳液聚合、日用化工、纳米材料形貌调控（软模板法）中几乎清一色使用商品简称或英文首字母缩写，按**亲水头基电性**分四类：

| 类型 | 常见简称 | 英文全称 / 结构核心 | 中文名与典型用途 |
| :--- | :--- | :--- | :--- |
| **阴离子型** | **`SDS`** (或 `SLS`) | Sodium Dodecyl Sulfate | 十二烷基硫酸钠（乳液聚合、PAGE 蛋白电泳、牙膏起泡剂） |
| | **`SDBS`** | Sodium Dodecylbenzenesulfonate | 十二烷基苯磺酸钠（工业与家用洗涤剂主力） |
| **阳离子型** | **`CTAB`** | Cetyltrimethylammonium Bromide | 十六烷基三甲基溴化铵（介孔 $\ce{SiO2}$ 与金纳米棒合成核心模板剂） |
| **非离子型** | **`Tween-20 / 80`** | Polysorbate 20 / 80（聚氧乙烯失水山梨醇脂肪酸酯） | 吐温-20/80（亲水型乳化剂，高 HLB 值） |
| | **`Span-80`** | Sorbitan Monooleate | 司盘-80（亲油型乳化剂，低 HLB 值，常与吐温复配） |
| | **`Triton X-100`** | Octylphenol ethoxylate | 曲拉通 X-100（细胞裂解、分散剂） |
| | **`P123` / `F127`** | Pluronic $\ce{PEO_x-PPO_y-PEO_x}$ 三嵌段共聚物 | 泊洛沙姆（SBA-15 等介孔材料结构导向剂、温敏胶束） |
| **两性离子型** | **`CAB`** / **Lecithin** | Cocamidopropyl Betaine / 磷脂酰胆碱 | 椰油酰胺丙基甜菜碱 / 卵磷脂（温和洗护、脂质体） |

---

### 3. 实验室极高频溶剂与辅助试剂缩写速查

| 缩写 | 英文全称 | 中文名 | 化学式 / 备注 |
| :---: | :--- | :--- | :--- |
| **`DCM`** | Dichloromethane | 二氯甲烷 | $\ce{CH2Cl2}$，低沸点常用萃取剂（密度大于水） |
| **`THF`** | Tetrahydrofuran | 四氢呋喃 | 环状醚，格氏试剂与聚合常用溶剂（久置易生过氧化物！） |
| **`DMF`** | *N,N*-Dimethylformamide | *N,N*-二甲基甲酰胺 | $\ce{HCON(CH3)2}$，强极性非质子溶剂（MOF 溶剂热合成最常用） |
| **`DMSO`** | Dimethyl sulfoxide | 二甲基亚砜 | $\ce{(CH3)2SO}$，万能强极性非质子溶剂（极易透皮吸收，注意防护） |
| **`NMP`** | *N*-Methyl-2-pyrrolidone | *N*-甲基吡咯烷酮 | 锂电池正极 PVDF 涂布与高端聚合物纺丝核心溶剂 |
| **`MeCN` / `ACN`** | Acetonitrile | 乙腈 | $\ce{CH3CN}$，HPLC 高效液相色谱流动相主力 |
| **`EtOAc` / `EA`** | Ethyl acetate | 乙酸乙酯 | $\ce{CH3COOC2H5}$，柱层析洗脱剂（常与石油醚 `PE` 复配） |
| **`TFA`** | Trifluoroacetic acid | 三氟乙酸 | $\ce{CF3COOH}$，强有机酸、多肽脱保护试剂 |
| **`TEA` / `Et₃N`** | Triethylamine | 三乙胺 | $\ce{(C2H5)3N}$，常用有机缚酸碱 |

---

## 参考与权威信源
- Weininger, D. *SMILES, a chemical language and information system. 1. Introduction to methodology and encoding rules*, *J. Chem. Inf. Comput. Sci.* **1988**, 28(1), 31–36.
- Lin, T.-S. et al. (Olsen Group, MIT), *BigSMILES: A Structurally-Based Line Notation for Describing Macromolecules*, *ACS Central Science* **2019**, 5(9), 1523–1531. [ACS原文](https://pubs.acs.org/acscii/article/5/9/1523/593732/BigSMILES-A-Structurally-Based-Line-Notation-for)
- IUPAC InChI Trust Official Technical Documentation: [inchi-trust.org](https://www.inchi-trust.org/)
- United Nations GHS (Rev. 10) & 中国国标 GB 30000 系列、GB 15258《化学品安全标签编写规定》
- NFPA 704: *Standard System for the Identification of the Hazards of Materials for Emergency Response*

## 相关链接
- 返回总览：[返回总览](/chem-nomenclature)
- 上一章（生物化学与进阶有机）：[05 生物化学与进阶有机](/chem-nomenclature/biochem)
- 动手交互实验室：[化学命名法交互实验室（信息学・生化・安全模块）](/chem-lab#extra)
