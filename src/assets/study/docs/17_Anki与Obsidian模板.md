# Anki 与 Obsidian 模板

## 一、Anki 导入（3 步）

1. 打开 Anki → `文件 → 导入`；
2. 选 `anki/四级_Anki导入.tsv`（或六级、化学俄语术语）；
3. 分隔符选 **Tab**，勾选"允许 HTML"，字段对应：
   - 字段1 → 正面（单词/俄语）
   - 字段2 → 音标
   - 字段3 → 背面（释义+例句）
   - 字段4 → 标签（可留空）

> 文件头已写 `#separator:tab`、`#html:true`、`#columns:`，新版 Anki 会自动识别。

## 二、基础卡模板（Front/Back）

**Front**
```html
<div class="word">{{单词}}</div>
<div class="phon">{{音标}}</div>
```
**Back**
```html
{{FrontSide}}
<hr id=answer>
<div class="def">{{释义}}</div>
```
**样式**
```css
.card { font-family: "Noto Serif SC", serif; font-size: 22px; text-align: left; }
.word { font-size: 34px; font-weight: 700; }
.phon { color: #888; font-size: 16px; }
```

## 三、Obsidian 三套模板

### 1. 论文笔记
```markdown
---
title: 
authors: 
journal: 
year: 
doi: 
tags: [paper]
---
## 一句话结论
## 方法
## 数据/图表
## 与我的关系（能用在哪个作业/实验）
## 疑问
```

### 2. 实验记录
```markdown
---
date: {{date}}
course: 
tags: [lab]
---
## 目的
## 配方/条件（表格）
## 现象
## 数据
## 结论与异常
## 下次改进
```

### 3. 术语卡
```markdown
---
term_ru: 
term_en: 
term_zh: 
tags: [term]
---
**俄文例句**：
**中文解释**：
**易混词**：
```

## 四、命名与目录（建议）

```
学习/
  01_英语/   02_俄语/   03_化学/
  04_论文/   05_实验/   06_术语/
  99_收件箱/
```
- 文件名：`YYYY-MM-DD_主题.md`；
- 标签只用两层：`#paper/聚合物`、`#lab/注塑`；
- 每周日把收件箱清空（归档或拆成卡片）。
