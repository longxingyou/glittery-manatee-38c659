# 订阅源与 RSS（可直接导入）

> 目的：把"每天刷"变成"每周扫一眼"。下面 11 个源全部实测可解析（2026-11-28）。
> 附带 `订阅源.opml`，可直接导入 Feedly / Inoreader / Thunderbird。

---

## 一、俄语源（4）

| 名称 | RSS | 语言 | 内容 | 频率 |
|---|---|---|---|---|
| 【必用】Элементы | https://elementy.ru/rss/news | 俄 | 科学新闻，化学/材料常出现 | 每日多条 |
| 【必用】N+1 | https://nplus1.ru/rss | 俄 | 科学新闻，更新快 | 每日多条 |
| 【好用】Наука и жизнь | https://nkj.ru/rss/ | 俄 | 老牌科普杂志 | 每周 |
| 【好用】ChemPort | https://www.chemport.ru/rss.xml | 俄 | 化学门户资讯（**编码 cp1251**） | 不定期 |

> 注意：`hij.ru`（Химия и жизнь）、`postnauka.org`、`arzamas.academy` 目前没有可用 RSS；
> 想追这三个，用 Telegram 频道或 VK 群代替。

---

## 二、英文源（7）

| 名称 | RSS | 内容 | 频率 |
|---|---|---|---|
| 【必用】ScienceDaily · Chemistry | https://www.sciencedaily.com/rss/matter_energy/chemistry.xml | 化学研究新闻 | 每日 |
| 【必用】ScienceDaily · Materials | https://www.sciencedaily.com/rss/matter_energy/materials_science.xml | 材料科学新闻（对口聚合物） | 每日 |
| 【好用】Phys.org | https://phys.org/rss-feed/ | 综合科学新闻 | 每日多条 |
| 【好用】Quanta | https://www.quantamagazine.org/feed/ | 深度长文 | 每周 |
| 【好用】Knowable | https://knowablemagazine.org/rss | 年度深度报道 | 每周 |
| 【备选】Nature | https://www.nature.com/nature.rss | 顶刊目录 | 每周 |
| 【备选】Science News | https://www.science.org/rss/news_current.xml | 科学新闻 | 每日 |

---

## 三、怎么导入（3 分钟）

### Feedly（免费版够用）
1. 打开 https://feedly.com/ → 用 Google 账号登录；
2. 左侧 `+ Add Content` → `Import OPML` → 选 `订阅源.opml`；
3. 建两个文件夹：`俄语` / `英文`，把源拖进去。

### Inoreader（免费版 150 源）
1. https://www.inoreader.com/ → `Settings → Import/Export → Import`；
2. 选 OPML，勾选 "Import into folder"。

### 本地阅读器（不想登录账号）
- Windows：**Fluent Reader**（https://hyliu.me/fluent-reader/，免费开源）或 **Raven Reader**；
- 跨平台：**Thunderbird**（https://www.thunderbird.net/，免费）→ 新建"新闻与博客"账户 → 导入 OPML。

---

## 四、每周怎么用（20 分钟）

1. 周一早上扫标题，只点开 3 篇与课程相关的；
2. 俄语源点开 1 篇，查生词存进 Anki；
3. 英文源点开 1 篇，看摘要 + 一张图表；
4. 有价值的存 Obsidian，标 `#素材`。

> 不要追求"读完"。订阅的作用是保持领域语感和选题嗅觉。

---

## 五、可选：中文源怎么订

果壳、知识分子、X-MOL 都没有官方 RSS。想订可以用 RSSHub（https://rsshub.app/，自建更稳），
或用它们的邮件订阅/公众号。公共实例常失效，不建议依赖。

---

## 六、v2 增补：化学 / 材料 / 聚合物（均已实测）

| 名称 | RSS | 内容 |
|---|---|---|
| arXiv cond-mat.soft | https://rss.arxiv.org/rss/cond-mat.soft | 软物质/高分子预印本（每日，偶有空日） |
| arXiv physics.chem-ph | https://rss.arxiv.org/rss/physics.chem-ph | 化学物理论文 |
| arXiv cond-mat.mtrl-sci | https://rss.arxiv.org/rss/cond-mat.mtrl-sci | 材料科学论文 |
| Nature Materials | https://www.nature.com/nmat.rss | 材料顶刊目录 |
| Nature Chemistry | https://www.nature.com/nchem.rss | 化学顶刊目录 |
| Nature Reviews Materials | https://www.nature.com/natrevmats.rss | 综述 |
| PlasticsToday | https://www.plasticstoday.com/rss.xml | 塑料加工行业新闻（对口） |
| Plastics Engineering (SPE) | https://www.plasticsengineering.org/rss | 美国塑料工程师协会刊物 |

> C&EN 与 Chemistry World 的 RSS 返回空内容或 202，无法稳定解析，未列入 OPML。
