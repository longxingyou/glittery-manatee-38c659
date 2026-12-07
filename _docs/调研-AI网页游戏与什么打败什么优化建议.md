# AI 原生网页游戏调研与「什么打败什么」优化建议

**调研时间**：2026-12-07  
**调研对象**：有 AI 参与的网页游戏、AI 原生网页产品，以及实时多人网页游戏的工程与运营模式  
**服务对象**：本站第一方游戏「什么打败什么」（`/play/beats`）  
**结论性质**：研究结论与优化建议，不含已实施的代码改动

---

## 1. 摘要

「什么打败什么」的玩法原型与 What Beats Rock 同源：玩家给出一个能打败前一个事物的词，由大模型判定并解释理由。[cite:1][cite:2] 本站已经做出明显超出原型的版本：三语、每日挑战、周榜、提示、练习、图鉴/成就、自定义判定标准，以及六种实时多人模式；判定缓存、首位发现与房间状态全部落在 Durable Objects，不写 Neon/D1。

真正限制这个游戏继续变好的，不是「还缺一个玩法」，而是五个闭环：

1. **可信闭环**：周榜目前接受客户端直接提交的任意分数，公开榜单一旦被刷分就失去意义。[cite:15][cite:16]
2. **分享闭环**：常规模式分享仍是「下载 PNG」，而 Wordle 式传播靠的是一键复制、无剧透的文本网格。[cite:6][cite:23]
3. **分发闭环**：`/play/beats` 当前是 `noindex`，没有可被搜索的规则/FAQ 落地页；而同类产品已有可观访问量（第三方估算 What Beats Rock 月访问约 91.8 万）。[cite:4]
4. **多人流动性**：空房间没有 AI 填充或断线接管，玩家进入 4 位房间码后可能面对一个不会开始的房间。[cite:17][cite:18]
5. **成本与一致性闭环**：房间内判定绕过了全局判定缓存；每次缓存命中都写一次 DO；提示不缓存；判定失败预算最长 30 秒，远超用户注意力阈值。[cite:14][cite:22]

按投入产出排序，建议先做 **6 个 P0**（排行榜完整性、房间接缓存、分享 2.0、可索引落地页、首 10 秒体验、房间流动性），再做 **7 个 P1**（判定质量、提示 2.0、异步幽灵挑战、每日日历/连胜保护、匿名埋点、移动与可访问性、内容安全），最后做 **5 个 P2**（AI 对手/主持、赛季词包、观战直播、全球稀有度、浏览器本地小模型实验）。

一个关键的产品判断：**不要在「what beats rock」这个英文品牌词上正面竞争**。本站的差异化在三语覆盖（中文、英文、俄语）、每日 + 周榜 + 多人的组合、以及免费无付费墙；这些恰好是竞品相对薄弱或未覆盖的部分。[cite:1][cite:3][cite:4]

---

## 2. 调研范围与方法

### 2.1 样本构成

| 类别 | 样本 | 关注点 |
|---|---|---|
| 同源玩法 | What Beats Rock | 判定逻辑、周榜、传播、付费墙 |
| 生成式玩法 | Infinite Craft | 首位发现、共享注册表、探索循环 |
| 语义猜词 | Semantle、Contexto | 向量相似度、渐进反馈、每日约束 |
| AI 社交推理 | AI Mafia、Your AI Slop Bores Me、Watch Me Lie、The4thMind | AI 身份、主持人、观战、复盘 |
| 经典机制标杆 | Wordle | 每日一题、连胜、emoji 分享 |
| 工程与增长 | Cloudflare DO、LLM-as-judge、排行榜防作弊、Web 游戏 onboarding/SEO | 延迟、成本、完整性、转化 |

### 2.2 证据规则

- 定量数据优先引用官方文档、原始论文、一手产品页面；第三方估算会明确标注。
- 竞品体验细节来自公开评测与用户评论，单一来源会标注 `[单一来源]`。
- 成本数字为「按公开单价 × 明确假设」的测算，不是实测账单；假设在第 10 节完整列出。
- 本文不把「AI 判定」当作绝对权威；相反，LLM-as-judge 的偏差与不一致是重点讨论对象。[cite:28][cite:29][cite:40]

---

## 3. 同类产品地图

| 产品 | AI 的角色 | 核心循环 | 留存/社交机制 | 可借鉴 | 已知弱点 |
|---|---|---|---|---|---|
| **What Beats Rock** | 裁判 + 理由生成 | 输入能打败当前词的东西，链越长分越高 | 周榜、社区自制游戏、Discord | 理由即提示；极简首屏；周榜倒计时 | 判定会不一致；移动端被用户反映 5 回合后需付费 `[单一来源]` [cite:1][cite:2][cite:3][cite:5] |
| **Infinite Craft** | 组合生成器 | 两个元素合成新元素，无限发现 | 首位发现、共享注册表、配方分享 | 「第一个发现」的稀缺感与可分享性 | 内容质量随组合漂移 [cite:10] |
| **Semantle / Contexto** | 语义距离计算 | 猜词，按向量相似度给排名/分数 | 每日一题、排名截图 | 用「接近度」替代对错，降低挫败 | 反馈维度单一，容易变成穷举 [cite:8][cite:9] |
| **AI Mafia** | 玩家/对手/主持 | 人机混编社交推理，回合制 | 24+ 人格、9+ 阶段、赛后复盘、排行榜 | 人格化 AI、赛后 autopsy、混合房间 | 规则重，学习成本高 [cite:11] |
| **Your AI Slop Bores Me** | 隐藏身份 | 反向图灵测试：人类假装 AI，投票找出同类 | 多人投票、社交讨论 | 「像不像 AI」本身是玩法 | 依赖多人同时在线 [cite:12] |
| **Watch Me Lie** | 审讯者/生成器 | AI 生成凶案，60 秒审讯 | 内容创作友好 | 限时审讯制造张力 | 内容安全与重复度 [cite:13] |
| **20 Questions 类** | 出题者/猜题者 | 是/否问答缩小范围 | 每日一局、免注册 | 低门槛、单局短 | 深度有限，易腻 [cite:42] |
| **Wordle（非 AI）** | 无 | 每日一词，6 次机会 | 连胜、emoji 网格、一键分享 | 约束即产品；分享即传播 | 依赖单日内容供给 [cite:6][cite:7][cite:23] |

### 3.1 竞争空位

1. **语言空位**：What Beats Rock 官方站以英文为主；中文与俄语的长尾词（「什么打败什么」「что побеждает что」）可能竞争更弱，值得先用关键词工具验证再投入。[cite:1]
2. **模式空位**：同源产品大多只有单人链 + 周榜；本站已有每日、练习、六种房间模式，但缺少「让陌生人愿意进来并留下来」的流动性设计。
3. **信任空位**：AI 裁判的不一致性是同类产品的公开弱点；谁能把「判定可信 + 可申诉 + 可解释」做好，谁就更容易被认真对待。[cite:5][cite:28]
4. **成本空位**：竞品移动端有用户反映付费墙限制回合数；本站可以用「缓存 + 预生成 + 每日额度」实现免费但可控，而不是直接收费。[cite:3]

---

## 4. 可复用的设计模式

### 4.1 AI 裁判：一致性比「聪明」更重要

LLM-as-judge 存在系统性的位置偏差：同一个判断，交换两个候选的呈现顺序，结论可能改变。[cite:28][cite:29] 对「next 攻击 prev」这种非对称框架，模型还可能因为「next 是攻击方」而偏向判赢。

已被验证有效的工程手段：

- **先写理由，再填结论**：本站已要求模型按 `reason → support → win` 输出，并用 `support` 校验理由与结论是否自相矛盾；这是正确的方向。
- **规则表兜底**：对经典对子（石头/纸/剪刀、水/火、猫/老鼠）使用确定性规则，既保证一致性，也省掉模型调用。
- **低置信度双判**：让模型输出 `confidence`；低于阈值时交换顺序再判一次，两次一致才缓存，不一致则返回「裁判也犹豫」并允许免费重判。
- **不要把缓存当真理**：缓存解决的是成本与一致性，不是正确性；应保留「申诉/重判」入口，并记录被推翻的判定。[cite:5]
- **理由要像人话**：竞品评测观察到，清晰因果、具体答案更容易被接受，而解释本身会成为下一轮的线索；教科书式说明则缺乏这种「提示」价值。[cite:2] 本站提示词已经做了风格约束与句式多样性要求，应继续用 A/B 验证而不是继续加规则。

### 4.2 延迟：1 秒是体验分水岭，10 秒是注意力上限

NN/g 的经典阈值仍然适用：0.1 秒感觉即时，1 秒内不打断思路，10 秒是保持注意力的上限。[cite:22] 竞品评测给出的 AI 判定耗时约 1–3 秒，属于可接受区间。[cite:2] 生成式 NPC 的工程经验更严格：2 秒开始变慢，4 秒破坏沉浸感。[cite:14]

可落地的做法：

- **预生成**：开局前 20–30 个高频对子直接内置判定 JSON，首回合 0 延迟、0 成本。
- **流式/分段呈现**：先显示「裁判正在翻书」的动画与当前词，再逐步显示理由；感知延迟取决于首字时间，而不是总时长。[cite:14]
- **并行预取**：玩家输入时预取提示缓存；回合开始时预取下一轮可能的提示（纯 DO 读，不花钱）。
- **超时分层**：服务端把「首次判定」压到 10–12 秒；超过后返回可重试状态，而不是让玩家等 30 秒。当前 25 秒单次 + 30 秒总预算更接近「后台任务」而不是「游戏回合」。[cite:22]

### 4.3 成本：四个乘数，而不是单价

生成式玩法的成本由四个维度相乘：**每回合 token 数 × 每会话回合数 × 每玩家对局数 × 并发玩家数**。单价是最不重要的数字，上下文长度才是账单的主要驱动。[cite:14]

| 手段 | 作用 | 本站可用性 |
|---|---|---|
| 稳定前缀 + prompt cache | 系统提示只付一次全价 | 高：三语 system prompt 固定，`styleHint` 已放在 user 侧 |
| 跨用户判定缓存 | 同一对子只花一次钱 | 已有：`BEATS_CACHE` 64 分片 |
| 小模型/规则路由 | 常见对子不调大模型 | 部分：仅注入/重复走规则 |
| 预生成 | 高频内容离线生成 | 未做 |
| 按维度限额 | 防单玩家刷爆 | 仅 IP 30/分钟 |

DeepSeek 的公开单价包含「缓存命中输入」档位，明显低于缓存未命中；Gemini 也提供上下文缓存（按存储时长计费）。这说明稳定前缀值得专门设计。[cite:30][cite:31][cite:32]

### 4.4 每日循环：约束就是产品

Wordle 的传播不是因为它「无限好玩」，而是因为：一天一题、没有 App、无剧透 emoji 网格、一个分享按钮。[cite:6][cite:7][cite:23]

| 机制 | 作用 | 注意 |
|---|---|---|
| 一天一题 | 制造「约会感」与期待，防止内容疲劳 | 题目必须全球一致（本站已按 UTC 换日） |
| 连胜 | 轻量承诺，不惩罚断签 | 断签只重置，不扣资源 |
| emoji 网格 | 可分享但不剧透 | 比图片更易传播 |
| 一键复制 | 降低分享摩擦 | 文本优先，图片兜底 |
| 连胜冻结/补签 | 降低断签焦虑 | Duolingo 的经验：冻结不会让人更懒，反而提升活跃 [cite:24][cite:25] |

### 4.5 多人流动性：空房间是最大的体验杀手

io 类游戏用 AI 填充让房间「看起来活着」，并随着真人加入逐步让位；关键伦理是**明确标注**，不要用像人名的 bot 伪装真人。[cite:17] 零登录好友房的实践也给出两条有效规则：座位不足时用明确标注的 `Computer` 填充；掉线时由 bot 接管，重连后交还控制权。[cite:18]

异步模式是更低成本的补充：幽灵赛/时间平移竞速让玩家不需要同时在线，也能感到「在和人竞争」。[cite:19]

### 4.6 排行榜完整性：服务端必须拥有时间与唯一性

浏览器提交的分数不可信，三类低成本攻击分别是改数字、重放、脚本刷。[cite:15] 有效防线按强度排序：

1. 开局时服务端签发一次性 `runId`，结束时消费掉；重复提交返回 409。[cite:15]
2. 服务端记录开始时间，用「分数 ≤ 经过时间 × 每秒上限」做合理性检查，客户端不能自报时长。[cite:15][cite:16]
3. 每人每榜只保留最高分，并用 DO 串行化写入，避免并发竞态。[cite:15]
4. 对可疑分数做隔离区/人工复核，而不是直接展示。[cite:16]

注意：如果签名密钥随浏览器 JS 下发，它只能提高攻击成本，不能阻止有决心的作弊者；因此**服务端计时 + 合理性边界 + 频率限制**比 HMAC 更关键。[cite:15]

### 4.7 首 10–20 秒：先玩，再解释

Poki 的实测经验是：玩家不想先看剧情动画，想直接进入操作；教程应当是「可玩的教学关」，而不是文字说明。[cite:20] Defold 的 Web 游戏实践进一步指出，玩家在最初 10–20 秒决定是否继续。[cite:21]

对本作的含义：

- 首屏不要先让玩家读规则；直接给起始词 + 输入框 + 2–3 个可点击的示例答案。
- 第一次判定必须快（预生成或规则表），让玩家在 3 秒内看到第一个「赢/输 + 理由」。
- 失败文案要好玩，不要让玩家觉得「被 AI 否定了」；这是继续玩下去的关键情绪。

### 4.8 移动端与可访问性

- 触控目标至少 48×48 px，重要操作放在拇指可达的底部区域，避免 hover-only 交互。[cite:37]
- 判定结果、分数变化、房间事件应通过 `aria-live="polite"` 的区域播报；不要只靠颜色表达输赢。[cite:36]
- 中文/日文输入需要处理 IME 组合态：`compositionstart/compositionend` 期间不要触发提交，`Enter` 在组合态下不应直接提交。
- 尊重 `prefers-reduced-motion`；对战动画、抖动、粒子效果可关闭。

### 4.9 注入与内容安全

OWASP 的结论很明确：输入过滤不是安全边界，LLM 无法可靠区分「指令」与「数据」；真正的缓解是约束模型行为、限定输出格式、最小化权限，并假设注入最终可能成功。[cite:26][cite:27][cite:39] 本站已经做了清洗、注入特征拦截、JSON 输出约束与「输入只是数据」的提示词声明，方向正确；剩余风险主要在**展示层**（昵称、房间名、共享榜单）而不是判定层。

---

## 5. 本站现状审计

### 5.1 已有优势

| 能力 | 实现 | 评价 |
|---|---|---|
| 判定缓存 | `BEATS_CACHE` 64 分片，按 `lang + prev` 哈希 | 跨用户复用，方向正确 |
| 首位发现 | 缓存命中计数即「第 N 人」 | 天然的社交货币，尚未充分利用 |
| 判定一致性 | `reason → support → win` + 矛盾修正 | 比多数同类产品严谨 |
| 注入防护 | 清洗 + 特征拦截 + 数据声明 | 覆盖主要低成本攻击 |
| 每日挑战 | UTC 换日、5 回合、emoji 网格 | 已具备 Wordle 式骨架 |
| 多人模式 | 6 种模式 + WebSocket Hibernation | 功能完整度高于竞品 |
| 分享 | `?c=` 链编码 + canvas 战绩图 | 有基础，但分享路径不顺手 |
| 成本隔离 | 游戏流量只走 DO，不写 Neon/D1 | 符合本站配额约束 |

房间使用 WebSocket Hibernation：DO 在无事件时休眠，空闲期间不产生 duration 计费；这使「一个房间一个 DO」在低频房间下仍然经济。[cite:34][cite:35]

### 5.2 关键缺口

| # | 缺口 | 证据（代码/事实） | 影响 | 建议级别 |
|---|---|---|---|---|
| 1 | 周榜可被任意刷分 | `POST /api/beats/leaderboard` 只校验 0–9999，无 run token、无服务端计时、无签名；见 [api.beats.leaderboard.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/src/routes/api.beats.leaderboard.ts#L12-L15) 与 [beats-board-do.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/worker/beats-board-do.ts#L77-L107) | 公开榜一旦出现 9999 分就失去可信度 | P0 |
| 2 | 房间判定绕过全局缓存 | 房间直接调用 `judgePair`，没有读写 `BEATS_CACHE`；见 [beats-room-do.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/worker/beats-room-do.ts#L601-L611) | 常见对子重复花钱；同一对子在单人和房间可能给出不同结论 | P0 |
| 3 | 常规分享只有「下载 PNG」 | `share()` 用 `canvas.toBlob` + `<a download>`；没有 `navigator.share`，也没有复制文本；见 [play.beats.tsx](file:///c:/Projects/my-website/glittery-manatee-38c659/src/routes/play.beats.tsx#L940-L948) | 移动端分享摩擦高，传播链路断 | P0 |
| 4 | 游戏页不可被搜索 | `robots: noindex`；见 [play.beats.tsx](file:///c:/Projects/my-website/glittery-manatee-38c659/src/routes/play.beats.tsx#L208-L215) | 放弃自然搜索流量；同类需求已被验证 | P0 |
| 5 | 新手首屏缺少「可点的答案」 | 首屏是输入框 + 规则/标签页，没有示例 chips | 首 10 秒决策成本高 | P0 |
| 6 | 空房间/掉线无托管 | 房间状态里有 `connected`，但没有 bot 填充或接管逻辑 | 4 位码房间可能永远不开始 | P0 |
| 7 | 提示不缓存、不排序 | AI 提示每次重新生成；玩家提示按 `hits` 排序但没有新鲜度/胜率维度；见 [api.beats.hint.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/src/routes/api.beats.hint.ts#L59-L83) | 成本不可控，提示重复 | P1 |
| 8 | 判定缓存无 TTL/清理 | `verdicts` 表没有 `DELETE`，只增不减；见 [beats-cache-do.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/worker/beats-cache-do.ts#L34-L56) | 长期存储增长；冷门词永久占位 | P1 |
| 9 | 缓存命中写放大 | 每次 `/verdict` GET 都 `UPDATE hits`；见 [beats-cache-do.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/worker/beats-cache-do.ts#L62-L79) | DO 行写入随回合数线性增长 | P1 |
| 10 | 无匿名埋点 | 没有事件/漏斗/延迟分布 | 无法算 D1/D7、无法验证优化 | P1 |
| 11 | 移动端输入/可访问性未专门处理 | 未见 IME 组合态、`aria-live`、48px 触控约束 | 中文/俄语输入与读屏体验有风险 | P1 |
| 12 | 昵称无内容过滤 | `cleanPlayer` 只去控制字符与尖括号；见 [beats-board-do.ts](file:///c:/Projects/my-website/glittery-manatee-38c659/worker/beats-board-do.ts#L24-L27) | 公开榜/房间可能出现侮辱性昵称 | P1 |
| 13 | 4 位房间码可枚举 | 32^4 ≈ 105 万，且无加入频率限制 | 陌生人可扫房进入 | P2 |
| 14 | 每日挑战没有全球对照 | 每日记录只在 localStorage | 缺少「今天别人怎么样」的社交证明 | P1 |

---

## 6. P0：六个高杠杆动作

### P0-1 周榜完整性：一次性 run token + 服务端计时 + 合理性边界

**目标**：让公开周榜的分数「至少和真实游玩相关」，把刷分成本从「一次 curl」提高到「必须真的玩」。

**现状**：`/api/beats/leaderboard` 接受任意 `{ player, score }`，只做 IP 限流与 0–9999 截断。

**方案**（参考排行榜完整性的通行做法 [cite:15][cite:16]）：

1. 开局时由服务端签发 `runId` 与 `startedAt`，存入 `BEATS_BOARD` 或新的轻量 DO；`runId` 一次性消费。
2. 提交分数时只收 `{ runId, score }`，玩家名可另传；服务端用 `now - startedAt` 计算时长。
3. 合理性检查：`score ≤ 回合数上限`、`score ≤ elapsedSec × 每秒钟最大回合数`、单局最长时长（例如 2 小时）内有效。
4. 每人每周只保留最高分；DO 单线程天然避免并发覆盖。
5. 可疑分数进入「待复核」而不是直接展示；管理员后台可清理。

**验收**：重放同一 `runId` 返回 409；提交 9999 分但只经过 5 秒返回 422；正常 10 连胜可上榜。

**成本**：每局多 1 次 DO 写 + 1 次读，忽略不计；不新增服务。

**风险**：如果 token 存在客户端内存，刷新页面会丢；建议把 `runId` 与本地存档一起持久化，或允许「本局不计榜」继续玩。

### P0-2 房间判定接入共享缓存

**目标**：房间与单人共享同一份判定结果，降低成本并保证同一对子结论一致。

**现状**：房间直接 `judgePair`，没有 `doLookupVerdict` / `doRecordVerdict`。

**方案**：

1. 在房间 `judgeTurn` / `judgeRace` 前先查 `BEATS_CACHE`（key 与单人一致）。
2. 命中则直接用缓存结果；未命中再调模型，成功后写回缓存。
3. 观众翻盘（audience overturn）**不写回**全局缓存，避免把「被投票推翻」的结果污染所有玩家。
4. 房间内同一 `prev` 的并发提交用 DO 串行化，避免重复调用模型。

**验收**：两个房间先后对「石头→纸」判定，第二次为缓存命中；房间与单人显示同一理由；DO 模型调用次数下降。

**成本**：增加 1 次 DO 读/写；但节省的模型调用远大于此。

### P0-3 分享 2.0：文本优先，图片兜底，系统分享优先

**目标**：把「玩完」变成「愿意发出去」，并且不剧透。

**现状**：常规模式只有下载 PNG；每日模式有「文本 + 链接」。

**方案**（文本优先的依据见 Wordle 的分享实践 [cite:6][cite:23]）：

1. 增加「复制战绩」：`什么打败什么 #12 🪨→📄→✂️→💥 8 连胜` + 链接；不包含具体答案，只保留 emoji 链。
2. 增加 `navigator.share({ text, url, files? })`；移动端优先系统分享，桌面端回退复制。
3. 图片分享保留为「保存战绩图」，不要作为唯一入口。
4. `?c=` 分享页服务端渲染 `title/description`，把首尾词写进 OG 描述；暂不做动态 OG 图片，避免 CPU 与缓存复杂度。
5. 每日分享固定使用 emoji 网格；常规分享使用「词数 + 最高 spice + 首位发现序号」。

**验收**：移动端点击分享能唤起系统面板；桌面端一键复制文本；分享链接在社交平台有可读的标题与描述。

**成本**：纯前端 + SSR meta，无新增服务。

### P0-4 可索引落地页 + 预生成开局

**目标**：让搜索「什么打败什么 / what beats rock / что побеждает что」的用户能落到一个可玩、可理解的页面。

**现状**：`/play/beats` 是 `noindex`，没有独立落地页。

**方案**（游戏 SEO 的通用做法 [cite:38]）：

1. 保留 `/play/beats` 作为游戏本体；新增或改造一个可索引的说明区（规则、示例链、FAQ、三语 hreflang），游戏区在下方或同页。
2. 只对「无 `?c=` 的干净 URL」开放索引；带分享链的页面保持 `noindex`，避免重复内容。
3. 预生成 20–30 个高频对子（三语各一份）为静态 JSON：首回合直接出结果，0 延迟、0 模型成本。
4. 落地页文案覆盖长尾：中文「AI 文字游戏 / 聚会游戏 / 网页小游戏」，俄语「словесная игра с ИИ」，英文「AI word game / what beats」。
5. 用 `src/lib/locale.ts` 统一 canonical 与 hreflang，加入 sitemap。

**验收**：Google 能索引三语落地页；首回合判定 P95 < 200 ms（预生成命中）；搜索控制台出现曝光。

**成本**：构建期 60–90 次预生成调用（一次性）；运行期反而下降。

**风险**：公开索引会带来匿名流量与模型成本；用 P0-1 的 run token + IP 限额 + 预生成兜住。预生成结果需带版本号，模型或判定规则变更时重建，避免与线上判定长期不一致。

### P0-5 首 10 秒：把「读规则」改成「点一下就开始」

**目标**：新玩家在 10 秒内完成第一次判定，并理解「输/赢都好玩」。

**现状**：首屏信息密度偏高，输入框是唯一入口。

**方案**（首屏直接可玩的原则 [cite:20][cite:21]）：

1. 输入框自动聚焦；上方保留当前词与一句「输入一个能打败它的东西」。
2. 在输入框下方放 3 个示例 chips（如「纸」「水」「锤子」），点击即填入，不自动提交；玩家可改。
3. 第一次判定用预生成/规则表，保证 1 秒内出结果。
4. 失败文案改为「裁判不服 + 一句吐槽 + 再来一次」，不显示冷冰冰的「失败」。
5. 规则、成就、图鉴收进次级标签，不占首屏。

**验收**：新玩家首回合完成率、首回合耗时、二次开局率三项指标在埋点中可观测并提升。

**成本**：纯前端 + 预生成。

### P0-6 房间流动性：明示 bot 填充 + 断线接管

**目标**：任何时刻点进房间，都不会面对「永远等不到人」的死局。

**现状**：房间有 `connected` 状态，但没有填充/接管。

**方案**（bot 填充与断线接管的实践 [cite:17][cite:18]）：

1. 房主可开启「允许 AI 补位」；等待 15 秒仍不满员时，用明确标注的 `AI` 玩家补足到该模式最低人数。
2. AI 出招从 `BEATS_CACHE` 的 `hints` 中选词（优先高胜率、低重复），并加 1–2.5 秒「思考」延迟；不要伪装成人名。
3. 玩家断线后，AI 只在该玩家回合超时前接管一次；玩家重连立即交还控制权。
4. 房间码分享增加「复制邀请文案」，并在房间页显示「已有 N 人，还差 M 人」。
5. 4 位码保留，但加入加入频率限制；后续可评估 5 位码。[cite:18]

**验收**：单人到 2 人房 15 秒内可开局；断线重连不丢回合；AI 玩家在 UI 中有明确标识。

**成本**：AI 选词优先走缓存，几乎不增加模型调用。

---

## 7. P1：质量、留存与可观测性

### P1-1 判定质量 2.0

- **规则表**：维护约 100 组经典对子（石头/纸/剪刀、水/火、猫/老鼠等），确定性判定，不调模型。
- **置信度字段**：提示词增加 `confidence: 0–100`；低于 60 时交换角色再判一次（把「next 打 prev」换成「prev 打 next」并反转结论），两次一致才缓存；不一致返回 `unknown` 并允许免费重判。
- **失败可玩**：`unknown` / `timeout` 不判负，显示「裁判没想好，重判一次不扣分」；避免网络抖动被玩家理解为「AI 说我输」。
- **理由多样性**：现有 `styleHint` 已按词对稳定选择叙述角度；建议增加「最近 5 条理由的开头词」去重，避免连续出现同一句式。
- **不要过度惩罚抽象词**：竞品评测显示「具体答案更容易过」，但本站提示词允许抽象概念；建议保持，但把「过于宽泛」作为 `spice` 高的理由，而不是直接判负。[cite:2]

### P1-2 提示 2.0

- **缓存 AI 提示**：按 `lang + prev + criteria` 存 DO，TTL 7 天；同一词第二次点提示不再调模型。
- **排序**：`hits`（被多少玩家用过）× 新鲜度 × 与当前链的重复惩罚；避免总推荐「水/火/时间」。
- **额度**：每局 3 次免费提示；用完显示「本局提示已用完」，而不是无限调用。
- **来源标注**：`players` = 「全网 N 人验证过」，`ai` = 「AI 建议」；让玩家知道哪个更可信。
- **首位发现联动**：提示中若某个词是全网首次被用来打败当前词，标注「没人试过这个」。

### P1-3 异步幽灵挑战

**目标**：不依赖同时在线，也能体验「和人比」。

**方案**：

1. 分享链 `?c=` 本身就是一个「幽灵」：打开后显示对方的链，玩家从链尾继续，目标是超过对方长度。
2. 结果页显示「你比分享者多 2 步 / 少 1 步」。
3. 每日挑战增加「今日全球平均通过回合数 / 全对率」，用 DO 计数器聚合，不存个人数据。
4. 参考异步多人模式：幽灵/时间平移竞速是低成本、高可用的社交形态。[cite:19]

### P1-4 每日日历与连胜保护

- 主界面增加 7 天/30 天日历热力图；断签只变灰，不扣分。
- 每 7 天获得 1 次「冻结」；断签后 48 小时内完成一局可补签。Duolingo 的公开经验是冻结不会让人更懒，反而提升活跃与 D7。[cite:24][cite:25]
- 不要把连胜做成付费资源；本站的定位是免费、轻量。

### P1-5 匿名埋点与成本仪表

**目标**：没有数据就无法判断优化是否有效。

**方案**：

1. 客户端生成匿名 `clientId`（localStorage），事件只上报类型与数值，不上报词内容。
2. 事件：`session_start`、`round_judged`（延迟、source、cached）、`run_end`（长度、模式）、`hint_used`、`share`、`room_created`、`room_joined`、`judge_error`。
3. 写入一个独立 DO（按天聚合计数器），不写 Neon/D1；每次事件只做一次 `UPDATE ... +1`，成本可控。
4. 看板至少包含：D1/D7（按 `clientId` 去重）、首回合完成率、平均链长、缓存命中率、P95 判定延迟、每千回合模型调用数。

**参考基准**：休闲游戏 D1 约 32%、D7 约 12%、D30 约 5% 属于行业平均；做得好可到 D1 40%+、D7 18%+。[cite:33] 本站不必对标手游，但可以用同一口径判断趋势。

### P1-6 移动端与可访问性

- 输入框放到屏幕下半部，提交按钮 48px 以上；房间操作避免顶部角落。[cite:37]
- 处理 IME 组合态；`Enter` 在 `compositionend` 后才提交。
- 判定结果用 `role="status" aria-live="polite"` 播报「赢/输 + 理由」；房间事件用 `aria-live` 但不打断输入。[cite:36]
- 支持 `prefers-reduced-motion`；关闭抖动/粒子。
- 颜色不是唯一信息载体：赢/输同时用图标与文字。

### P1-7 内容安全

- 昵称与房间名增加中英俄三语轻量屏蔽词表；命中则替换为「玩家」而不是拒绝。
- 公开榜增加「举报」入口；同一昵称被举报 N 次后进入人工复核。
- 判定层已有注入防护；展示层继续做 HTML 转义（React 默认安全）与长度限制。[cite:26][cite:27]

---

## 8. P2：玩法扩展

1. **AI 对手/主持**：房间内加入 2–3 个有「人格」的 AI 玩家（稳健型、整活型、冷门型），用缓存中的候选词 + 不同选择策略实现；赛后给出一句「AI 复盘」。参考 AI Mafia 的人格化与赛后 autopsy。[cite:11]
2. **赛季/主题词包**：每周轮换主题（厨房、太空、职场、网络梗），配合周榜；主题词包已有基础，只需加上「本周主题」展示与分享文案。
3. **观战与直播友好**：观众链接、房间局势条、投票倒计时、精彩回合回放；audience 模式已有底层，补 UI 即可。
4. **全球稀有度图鉴**：图鉴当前只统计本地次数；用 DO 的 `hits` 显示「全球使用次数 / 稀有度」，把「首位发现」扩展成收集玩法。
5. **浏览器本地小模型实验**：用 WebGPU/WASM 跑小模型做离线提示或轻量判定，作为「模型不可用」时的降级路径；社区已有 bringYourOwnBrain 这类探索。[cite:41] 不建议作为主路径，质量和包体仍是风险。

---

## 9. 路线图

| 阶段 | 目标 | 主要改动 | 验收 |
|---|---|---|---|
| **Sprint 1（P0）** | 可信 + 可传播 | 周榜 run token；房间接缓存；分享 2.0；预生成开局 | 刷分被拒；房间命中缓存；移动端可系统分享 |
| **Sprint 2（P0/P1）** | 拉新 + 留存 | 可索引落地页；首 10 秒；房间 bot 填充；每日日历 | 首回合完成率提升；空房 15 秒可开局；自然搜索曝光 |
| **Sprint 3（P1）** | 质量 + 观测 | 判定置信度/双判；提示 2.0；匿名埋点；移动/可访问性 | P95 延迟 < 10 s；缓存命中率上升；D7 可测 |
| **Sprint 4（P2）** | 扩展 | 异步幽灵；AI 对手；赛季；观战 | 分享打开率、房间复玩率提升 |

---

## 10. 成本测算（按公开单价与明确假设）

### 10.1 假设

- 每次判定：system prompt 约 1,000–1,200 tokens，user 约 50 tokens，输出约 120–150 tokens。
- 一次判定按 1,200 输入 + 150 输出估算。
- 不包含联网检索（当前默认关闭）。
- 价格为 2026-12 公开标价，可能随供应商调整。[cite:31][cite:32]

### 10.2 单次与规模估算

| 供应商/模型 | 输入单价（$/1M） | 输出单价（$/1M） | 单次判定估算 | 1 万次 | 10 万次 |
|---|---|---|---|---|---|
| DeepSeek Flash（空闲时段） | 0.15 | 0.60 | 约 $0.00027 | 约 $2.7 | 约 $27 |
| Gemini 2.5 Flash | 0.30 | 2.50 | 约 $0.00074 | 约 $7.4 | 约 $74 |

若缓存命中率达到 70%，模型成本可降到上述的约 30%；DeepSeek 的缓存命中输入单价显著更低，稳定前缀 + prompt cache 值得开启。[cite:30][cite:31]

### 10.3 DO 写入预算

- 当前每次缓存命中都 `UPDATE hits`，即「一次回合 = 一次行写入」。
- 免费额度约 10 万行写入/天（以 Cloudflare 当前免费额度为准）；按人均 20 回合/天估算，约 5,000 DAU 就会接近上限。[cite:35]
- 建议：同一 `key` 的 `hits` 更新做 60 秒去抖，或每 N 次命中抽样 +1；展示为「约 N 人」而不是精确值。
- 缓存表增加 TTL 清理（如 30–90 天未访问删除），避免冷门词无限增长。

---

## 11. 不建议做的事

1. **不要把客户端分数直接当权威**：哪怕加签名，密钥也在浏览器里；服务端计时与合理性边界才是主防线。[cite:15]
2. **不要把 AI 判定包装成绝对真理**：竞品已被公开指出判定可能不一致；保留「重判/申诉」比追求 100% 正确更现实。[cite:5]
3. **不要用像真人的 bot 填充房间**：明确标注 AI，短期可能少一点「热闹」，长期保住信任。[cite:17][cite:18]
4. **不要照搬「5 回合后付费」**：这是竞品被用户抱怨的点 `[单一来源]`；本站更适合「缓存 + 预生成 + 每日额度」的免费模式。[cite:3]
5. **不要每回合重发完整链**：上下文线性增长会让成本按回合数平方级上升；只发 `prev/next` + 必要规则即可。[cite:14]
6. **不要为了 SEO 无限放开匿名模型调用**：索引页 + 预生成 + 限额，三者必须一起上。[cite:38]
7. **不要过度游戏化**：每日/连胜已经足够；再加体力、货币、抽卡会稀释「词语脑洞」的核心乐趣。

---

## 12. 结论

1. 本站的玩法完整度已经超过同源竞品，下一阶段的重点应从「加功能」转向「补闭环」：可信、分享、分发、流动性、成本。
2. 最紧急的是周榜完整性与房间缓存接入；两者都是小改动、高收益、低风险。
3. 最被低估的是分享与搜索：Wordle 的经验证明「文本网格 + 一键复制」比图片更有效；同类产品已有可观访问量，而本站目前是 `noindex`。[cite:6][cite:23][cite:4]
4. 判定质量不需要推倒重来；现有 `reason/support/win` 一致性校验已经是优势，补上规则表、置信度双判与「重判不扣分」即可。
5. 成本控制的关键不是换更便宜的模型，而是提高缓存命中率、预生成高频对子、减少无谓写入；在 DO-only 约束下完全可行。

---

## 13. 本轮实施记录（2026-12-07）

| 项 | 状态 | 实现要点 |
|---|---|---|
| P0-1 周榜完整性 | 已实现 | `/api/beats/run` 签发一次性 runId；DO 服务端计时 + 合理性边界 + 一人一榜；重放/异常分返回 422 |
| P0-2 房间接缓存 | 已实现 | 房间判定先读 `BEATS_CACHE`，未命中再调模型并写回；观众翻盘不污染全局缓存 |
| P0-3 分享 2.0 | 已实现 | 文本/emoji 链优先，`navigator.share` → 复制兜底，PNG 存图保留；每日只发网格不剧透 |
| P0-4 可索引落地页 | 已实现 | 新增 `/games/beats`（规则/示例/FAQ/三语），进入 sitemap 与 llms.txt；`/play/beats` 与 `?c=` 保持 noindex |
| P0-5 首 10 秒 | 已实现 | 预生成判定表覆盖高频经典对子；首屏示例 chips、自动聚焦、首回合零延迟 |
| P0-6 房间流动性 | 已实现 | 明确标注的 AI 补位、断线 AI 接管、真人加入时 AI 让位；4 位码保留并限频 |
| P1-1 判定质量 | 已实现 | 预生成规则表 + `confidence` 字段；置信度 <50 返回「裁判没想好」并免费重试（不额外双判，控成本） |
| P1-2 提示 2.0 | 已实现 | DO 提示缓存（30 天 TTL）、玩家验证优先 + AI 补足、每局 3 次额度、来源与人数标注 |
| P1-3 异步幽灵 | 已实现 | 分享链显示「N 跳」并可从链尾继续；结算页显示领先/落后分享者多少跳 |
| P1-4 日历与冻结 | 已实现 | 最近 28 天热力图；每 7 天连胜获得 1 次冻结，可补签昨天（最多 2 次） |
| P1-5 匿名埋点 | 已实现 | 客户端批量事件（8 秒/20 条）+ DO 按天聚合；管理员 `/api/beats/stats` 查看，不存词/账号 |
| P1-6 移动与可访问性 | 已实现 | 46px 输入/触控目标、7 列日历、IME 组合态、`aria-live`、`prefers-reduced-motion` |
| P1-7 内容安全 | 已实现 | 三语昵称过滤 + 周榜举报入口；举报按天聚合，管理员可复核 |

每日全球对照的成本说明：只在「一局每日挑战完成」时写一行 `(day, lang)` 聚合，GET 只读一行；不按回合写、不存个人数据。按当前量级属于可忽略的 DO 读写。

### P2 本轮实施

- **AI 对手/主持**：房间 AI 补位按「稳健 / 整活 / 冷门」三种人格选词；结算页用 `roundResults` 的 spice 生成「本局最离谱」复盘，不额外调模型。
- **赛季/主题词包**：按 UTC 周一确定性地轮换一个本周主题；房间创建默认选中本周主题，落地页显示「本周主题：X」。
- **观战与直播友好**：房间头新增「观战链接」；观战者只读、显示观战人数；结算页展示 Top 3 精彩回合与离谱指数。
- **全球稀有度图鉴**：不新增任何服务端表。直接复用判定接口已经返回的 `hits` / `ordinal`，存在本地图鉴里，显示「全网首位 / 前 10 位 / 前 100 位 / 冷门 / 全网 N 次」。
- **浏览器本地小模型**：不引入 WebGPU 小模型，继续用预生成规则表作为离线兜底，避免包体、首屏和判定质量风险。

---

## Sources

1. [What Beats Rock 官方站](https://whatbeatsrock.com/)
2. [What Beats Rock: Complete Game Guide, Best Answers & Strategies (2026)](https://ailistingtool.com/blog/what-beats-rock-game-guide-strategy)
3. [What Beats Rock 用户评论（Chrome-Stats）](https://chrome-stats.com/d/com.semihcihan.whatbeatsrock/reviews)
4. [What Beats Rock Alternatives & Competitors 2026（第三方访问量估算）](https://seektool.ai/ai/whatbeatsrock-com/alternatives)
5. [What Beats Rock — UWARP 策展页（判定可能不一致）](https://www.uwarp.design/curated/what-beats-rock)
6. [Why Wordle Became a Global Cultural Phenomenon](https://dinogame.gg/blog/why-wordle-blew-up/)
7. [The Psychology of Wordle: Why One Puzzle a Day Is Addictive](https://wordlyplay.com/blog/psychology-of-wordle-why-one-puzzle-a-day-is-addictive)
8. [Semantle FAQ（word2vec 语义距离）](https://semantle.com/faq/)
9. [Semantic Word Games Explained（cosine similarity）](https://contexto.uk/semantic-word-games-explained-how-they-work-and-why-they-are-different/)
10. [Infinite Craft: What Is First Discovery](https://vgsources.com/infinite-craft-what-is-first-discovery-how-to-make-one/)
11. [AI Mafia 官方站](https://botmafia.games/index.html)
12. [Your AI Slop Bores Me（反向图灵测试）](https://youraislopboresme.me/about.html)
13. [Watch Me Lie: AI-Powered Social Deduction Murder Mystery Game Launches](https://www.gamespress.com/en-GB/Watch-Me-Lie-AI-Powered-Social-Deduction-Murder-Mystery-Game-Launches)
14. [AI NPC Backends: Memory, State & Cost Control (2026)](https://crux.supercraft.host/blog/ai-npc-generative-agents-game-backend/)
15. [Cloudflare Workers Leaderboard API with Anti-Cheat (2026)](https://xndr.io/blog/cloudflare-workers-leaderboard-anti-cheat)
16. [Keeping leaderboards honest: score submission integrity](https://safeguard.sh/resources/blog/leaderboard-and-score-submission-integrity)
17. [Why Do io Games Have Bots? An Honest Explanation](https://gameslither.io/blog/why-io-games-have-bots)
18. [Zero-Login Friend Rooms and Honest Bot Fill-in](https://dev.to/walleliao/stress-testing-2000-procedural-strategy-maps-with-bots-and-building-zero-login-friend-rooms-1al8)
19. [Async Multiplayer Without a Server: 5 Patterns That Work](https://egmatic.com/blog/async-multiplayer-without-a-server)
20. [How We Made Cannon Clash Load Fast and Boosted Conversion](https://poki.com/blog/how-we-made-cannon-clash-load-fast-and-boosted-conversion)
21. [Good practices for web games (especially on Poki)](https://defold.com/2026/11/03/Good-practices-for-web-games-on-Poki/)
22. [Response Times: The 3 Important Limits (NN/g)](https://www.nngroup.com/articles/response-times-3-important-limits/)
23. [What Can Marketers Learn From Wordle?](https://www.semetrical.com/insights/what-can-marketers-learn-from-wordle/)
24. [How Duolingo's Streak Uses Habit Research](https://blog.duolingo.com/how-duolingo-streak-builds-habit/)
25. [Duolingo Gamification Strategy: A Full Case Study (2026)](https://trophy.so/blog/duolingo-gamification-case-study)
26. [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
27. [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)
28. [Am I More Pointwise or Pairwise? Revealing Position Bias in Rubric-Based LLM-as-a-Judge](https://aclanthology.org/2026.findings-emnlp.1444.pdf)
29. [LLMs-as-Judges: A Comprehensive Survey on LLM-based Evaluation Methods](https://arxiv.org/pdf/2412.05579)
30. [Prompt Cache: Modular Attention Reuse for Low-Latency Inference](https://arxiv.org/pdf/2311.04934)
31. [DeepSeek API Pricing](https://api-docs.deepseek.com/quick_start/pricing)
32. [Gemini Developer API Pricing](https://ai.google.dev/gemini-api/docs/pricing)
33. [Why Is My Casual Game Not Retaining Users Long-Term?](https://galaxy4games.com/en/knowledgebase/blog/why-is-my-casual-game-not-retaining-users-long-term-diagnosis-and-fixes)
34. [Cloudflare Durable Objects: Use WebSockets](https://developers.cloudflare.com/durable-objects/api/websockets)
35. [Cloudflare Durable Objects Pricing](https://developers.cloudflare.com/durable-objects/platform/pricing)
36. [MDN: ARIA live regions](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions)
37. [Responsive Design for Touch Devices: Key Considerations](https://www.uxpin.com/studio/blog/responsive-design-touch-devices-key-considerations/)
38. [Gaming SEO, Done Right: How to Rank, Retain, and Monetize a Puzzle Game Site](https://www.ranktracker.com/blog/gaming-seo-done-right-how-to-rank-retain-and-monetize-a-puzzle-game-site/)
39. [Microsoft Learn: Prompt Injection (Direct / Indirect)](https://learn.microsoft.com/en-us/security/zero-trust/catalog-ai-attack-techniques/prompt-injection)
40. [Meta-Evaluating Local LLMs: Rethinking Performance Metrics for Serious Games](https://arxiv.org/html/2504.12333v1/)
41. [bringYourOwnBrain — Free Local AI Platform for Web Games](https://bringyourownbrain.org/)
42. [Play 20 Questions with AI for Free (2026)](https://promptslove.com/ai-games/20-questions/)
