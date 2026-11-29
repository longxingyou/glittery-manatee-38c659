---
title: 化学命名法完全指南（大一化工向）
tags:
  - 化学命名法
  - IUPAC
  - 无机化学
  - 有机化学
  - 化工基础
created: 2026-11-25
---

# 化学命名法完全指南（大一化工向）

> [!abstract] 本系列文章定位
> 本指南面向具备高中化学基础的大一化工、高分子材料及聚合物加工相关专业学生。以 **国际纯粹与应用化学联合会（IUPAC）** 现行权威英语标准为核心主线，同时系统梳理 **中国化学会（CCS 2017）** 与 **俄罗斯（ИЮПАК 俄语体系 + ГОСТ 聚合物工业命名）**，并配套交互式 HTML 工具，帮助你打通英、中、俄三语化学与高分子专业表达。

---

## 一、系列文章与工具导航

### 1. 国际通用英语命名法（IUPAC 核心）
1. [01 无机化学命名法（Red Book 2005 & Brief Guide 2015）](/chem-nomenclature/inorganic)
   - 元素顺序（Table VI 蛇形图）、二元化合物与离子命名
   - 含氧酸及其酸根的系统规律（`-ic / -ous / per- / hypo-` 与 `-ate / -ite`）
   - 配位化合物与加合命名法（`aqua / ammine / -ido / -ito / -ato`、$\kappa/\eta/\mu$ 标记）
2. [02 有机化学命名法（Blue Book 2013 & Brief Guide 2020）](/chem-nomenclature/organic)
   - 取代命名法七步流程、特性基团优先次序表（后缀 vs 前缀）
   - 母体氢化物（链烃、环烃、桥环、螺环、Hantzsch–Widman 杂环）
   - 2013 蓝皮书重大变革（最长链优先于重键、PIN 优选名、保留名）与立体化学（$R/S, E/Z$）
3. [03 高分子与化工常用命名（Purple Book & Brief Guide 2012）](/chem-nomenclature/polymer)
   - 来源命名法（Source-based）vs 结构命名法（Structure-based / CRU）
   - 共聚物连接词（`-co-`, `-stat-`, `-ran-`, `-alt-`, `-block-`, `-graft-`）与化工缩写（PE/PP/PVC/PET/PA/ABS）
4. [04 分析、物化与前沿材料常见命名速览（Green / Orange Book & 六大前沿材料）](/chem-nomenclature/analytical)
   - 分析与仪器分析高频试剂（EDTA / 指示剂 / 缓冲液 / 色谱与 NMR 溶剂 / GPC、DSC、TGA 等表征缩写）
   - 物理化学标准态（$p^\ominus = 100\text{ kPa}$）、电化学原电池图式（`|`、`||`、SHE/SCE）与电解质锂盐
   - 六大前沿化学材料：二维材料（石墨烯/TMDs/h-BN/MXene）、钙钛矿（`MAPbI₃/FAPbI₃`）、锂电正极与固态电解质（`NCM811/LFP/LLZO`）、导电与智能高分子（`PEDOT:PSS/Nafion/PLGA/PNIPAM`）、量子点/分子筛/超导（`CdSe/ZnS`、`ZSM-5`、`YBCO`）、MOF/COF
5. [05 生物化学与进阶有机命名（IUBMB & Blue Book 进阶）](/chem-nomenclature/biochem)
   - 20 种标准氨基酸（三字母/单字母编码与多肽 N 端→C 端命名）、糖类（$\alpha/\beta$、D/L、吡喃/呋喃糖）、脂质（$\Delta/\omega$ 简写）、核酸与酶 7 大类 EC 编号
   - 稠环芳烃固定编号（萘、蒽、菲、苯并[*a*]芘）、自由基/碳正负离子、同位素标记 `()` vs `[]`、轴手性（$R_a/S_a$）与螺旋手性（$P/M$）
6. [06 化学信息学标识符与化工安全命名（SMILES・BigSMILES・InChI・GHS）](/chem-nomenclature/informatics)
   - CAS 号校验位算法、SMILES 线性编码 6 规则、高分子随机链 **BigSMILES**（`{[$]...[$]}`、`[<][>]`）、IUPAC **InChI / InChIKey**（27 位唯一指纹）
   - **GHS** 9 大象形图与 H/P 代码、**NFPA 704** 四色安全菱形（`0–4` 分级与 `W̶ / OX / SA`）、SDS 16 章节与 UN 编号
   - 化工高频功能体系缩写：离子液体（`[BMIM][PF₆]`、`[EMIM][TFSI]`）、表面活性剂（`SDS/CTAB/Tween/Pluronic`）与常用溶剂（`DCM/THF/DMF/DMSO/NMP`）
7. [07 立体化学表示法与构型命名专题（楔虚・费歇尔・纽曼・哈沃斯）](/chem-nomenclature/stereo)
   - CIP 重键展开速查表、楔虚图 $R/S$（含“4号在纸面实线一次对调反号法”）
   - 费歇尔投影式（横前竖后、$R/S$、D/L、*meso*-酒石酸、赤/苏式）、纽曼投影式 Klyne–Prelog 构象命名（*sp/sc/ac/ap*）与转费歇尔方法
   - 环己烷椅式（*a/e* 键与 *cis/trans*）、哈沃斯透视图（$\alpha/\beta$-D-糖）与伪手性中心（小写 $r/s$）

### 2. 中国与俄罗斯本土体系
8. [02 中国化学命名法（CCS 2017 有机新规 & 无机原则）](/chem-nomenclature/china)
   - 113–118 号新元素中文定名（$\text{Nh}$ 鿭、$\text{Mc}$ 镆、$\text{Ts}$ 鿬、$\text{Og}$ 鿫）与无机含氧酸/配合物中文规则
   - 《有机化合物命名原则 2017》相较 1980 版的六大颠覆性改动（英文字母序替代次序规则、位次紧邻基团、叉基/亚基/爪基区分）
9. [03 俄罗斯化学命名法（ИЮПАК 俄语体系）](/chem-nomenclature/russia)
   - 俄语无机酸后缀（`-ная / -истая / -оватая / -оватистая`）与“阴离子在前、阳离子第二格在后”语序
   - 俄语配合物命名与有机命名中**西里尔字母顺序**导致的英俄差异（如 `метил` 排在 `этил` 前）
   - 俄语化工高频俗名与聚合物加工 ГОСТ 缩写对照（重点：`ПЭВД = LDPE`、`ПЭНД = HDPE`、Фторопласт-4、Лавсан 等）

### 3. 横向速查与交互工具
10. [04 英中俄化学命名速查对照表](/chem-nomenclature/trilingual)
    - 常见元素、含氧酸/盐、配体、有机官能团、化工溶剂与单体、聚合物缩写的六合一三语速查
11. **交互式 HTML 教学工具（单文件完整版，零外链可直接部署或 iframe 嵌入）**：
   - [化学命名法交互实验室.html](/chem-lab) — 集成了全部四大模块（支持 URL 锚点直达 `#inorganic`、`#organic`、`#trilingual`、`#extra`）：
     - `#inorganic`：31 阳离子 × 41 阴离子盐/半水合物配平、18 金属 × 24 配体配合物 3D 实时模型（含 `cis/trans/fac/mer`、螯合弧）、Cl/S/N/P 含氧酸阶梯、Table VI 交互蛇形图
     - `#organic`：9 个经典分子 SVG 联动拆解、**5 合 1 立体化学可视化实验室（楔虚・费歇尔・纽曼旋转・椅式翻转・哈沃斯）**、24 类官能团判定器、22 种取代基英/俄排序模拟器
     - `#trilingual`：36 张英中俄卡片库（含遮罩背诵模式）+ 24 题分专题自测与错题重练
     - `#extra`：CAS 号校验位验证器、SMILES / BigSMILES / InChI 语法解剖器、20 种氨基酸与多肽 N→C 翻译器、NFPA 704 四色安全菱形模拟器、化工缩写速查表

---

## 二、大一化工学生的学习路线建议

> [!tip] 为什么要优先吃透国际英语命名（IUPAC）？
> 1. **化工专业文献与数据库**：PubChem、Reaxys、SciFinder、NIST Chemistry WebBook、SDS（安全技术说明书）全部以英文 IUPAC 名称、CAS 号与 InChIKey 为基准。
> 2. **中文 2017 新规已全面向英文 IUPAC 靠拢**：例如中文现在也按**英文取代基字母顺序**排布取代基，学通英文规则后中文规则几乎水到渠成。
> 3. **工程交流与俄语文献**：国内许多经典化工工艺教材、催化与冶金文献有苏联/俄罗斯学术渊源，了解俄语命名与 GOST 缩写能帮你快速读懂俄文手册。

**推荐阅读顺序：**
1. 先读 **01 无机化学命名法**，重点突破“含氧酸根后缀”和“配合物加合命名”，配合交互工具 `#inorganic` 边拼边记；
2. 再读 **02 有机化学命名法**，边看边打开交互工具 `#organic` 熟悉“主特性基团→母体→编号→前缀→立体化学”的固定流水线；
3. 浏览 **03 高分子** 与 **04 分析/物化/前沿材料**，建立化工塑料、电池、钙钛矿、二维材料名称与结构的对应关系；
4. 进阶阅读 **05 生物化学/进阶有机** 与 **06 化学信息学/安全命名**，并在 `#extra` 中实操 CAS 校验、BigSMILES 解剖与 NFPA 704 菱形；
5. 阅读 **中国（CCS 2017）** 与 **俄罗斯（ИЮПАК）** 专题，最后在 `#trilingual` 完成 24 题分专题自测与错题复盘。

---

## 三、权威信源总目（References）

| 体系 | 权威文献 / 标准 | 出版机构与年份 | 官方链接 |
| :--- | :--- | :--- | :--- |
| 国际无机 | *Nomenclature of Inorganic Chemistry: IUPAC Recommendations 2005* (**Red Book**) | IUPAC / RSC, 2005 | [IUPAC Red Book](https://iupac.org/what-we-do/books/redbook/) |
| 国际无机简版 | *Brief Guide to the Nomenclature of Inorganic Chemistry* (*Pure Appl. Chem.* 87(9–10), 1039–1049) | IUPAC, 2015 | [QMUL Web版](https://iupac.qmul.ac.uk/BriefGuide/inorganic.html) |
| 国际有机 | *Nomenclature of Organic Chemistry: IUPAC Recommendations and Preferred Names 2013* (**Blue Book**) | IUPAC / RSC, 2013 | [IUPAC Blue Book](https://iupac.org/what-we-do/books/bluebook/) |
| 国际有机简版 | *Brief Guide to the Nomenclature of Organic Chemistry* (*Pure Appl. Chem.* 92(3), 527–539) | IUPAC, 2020 | [QMUL Web版](https://iupac.qmul.ac.uk/BriefGuide/organic.html) |
| 国际高分子 | *A Brief Guide to Polymer Nomenclature* (*Pure Appl. Chem.* 84(10), 2167–2169; **Purple Book** 2008) | IUPAC, 2012 | [QMUL Web版](https://iupac.qmul.ac.uk/BriefGuide/polymer.html) |
| 国际物化 / 分析 | *Quantities, Units and Symbols in Physical Chemistry* (**Green Book**) & *Compendium of Terminology in Analytical Chemistry* (**Orange Book**, 4th ed.) | IUPAC / RSC, 2007 / 2023 | [IUPAC Color Books](https://iupac.org/what-we-do/books/color-books/) |
| 国际框架材料 | *Terminology of Metal–Organic Frameworks and Coordination Polymers* (*Pure Appl. Chem.* 85(8), 1715–1724) | IUPAC, 2013 | [IUPAC MOF 推荐](https://iupac.org/project/2009-012-2-200/) |
| 生物化学 | *IUPAC–IUBMB Joint Commission on Biochemical Nomenclature (JCBN)* & Enzyme Nomenclature (EC 1–7) | IUPAC / IUBMB | [QMUL IUBMB 官网](https://iupac.qmul.ac.uk/iubmb/) |
| 化学信息学 | **SMILES** (Weininger, 1988) · **BigSMILES** (Lin & Olsen, *ACS Cent. Sci.* 2019) · **IUPAC InChI** | ACS / IUPAC InChI Trust | [BigSMILES 原文](https://pubs.acs.org/acscii/article/5/9/1523/593732/BigSMILES-A-Structurally-Based-Line-Notation-for) / [InChI Trust](https://www.inchi-trust.org/) |
| 实验室安全法规 | **UN GHS** (Rev. 10) · **NFPA 704** · 中国国标 GB 30000 系列 / GB 15258 | UN / NFPA / SAC | [UN GHS 官网](https://unece.org/about-ghs) |
| 中国有机 | 《有机化合物命名原则 2017》 | 中国化学会 / 科学出版社, 2017 | [《大学化学》教学解读](https://www.dxhx.pku.edu.cn/article/2020/1000-8438/20200724.shtml) |
| 中国无机 | 《无机化学命名原则》（1980）及 113/115/117/118 号新元素中文定名公告 | 中国化学会 / 全国科技名词委, 2017 | [中国化学会公告](https://www.chemsoc.org.cn/notice/a1005.html) |
| 俄罗斯体系 | *Номенклатура ИЮПАК*（无机与有机俄语适应规范及高校标准教材，如 УрФУ 2019 讲义） | ИЮПАК / 俄罗斯高校教材 | [УрФУ 有机命名教材 PDF](https://elar.urfu.ru/bitstream/10995/78953/1/978-5-7996-2744-7_2019.pdf) |
