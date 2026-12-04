# 与 CET-Practice 练习器的整合

## 一、它是什么

`D:\作业\CET-Practice-v1.5.0-Windows-x64-WithAudio\CET-Practice\`

- 本地 Windows 程序（Python + FastAPI + React 打包），双击 `CET-Practice.exe` 运行，`Stop.bat` 退出；
- 题库：**四级 46 套、六级 76 套、考研 46 套**（共 168 套），听力音频在 `resources/`；
- 自带：进度、错题本、收藏、笔记、划词统计、阅读中英切换；
- 数据在 `data/cet6.db`（SQLite，约 122 MB），作答记录也在里面。

> README 明确：题库用第三方参考答案，练习正确率 ≠ 考试成绩。

## 二、我做的整合：把它的题库变成你的卡片

新增 **`工具/cet_export.py`**，直接读它的 SQLite，导出三种东西：

| 命令 | 产出 | 用途 |
|---|---|---|
| `python cet_export.py --kind list --out 导出` | `真题清单.csv`（168 套，含各题型有无） | 排计划、记账 |
| `python cet_export.py --kind card --exam cet4 --section reading1 --out 导出` | `卡片_cet4_reading1.tsv` | 题目→Anki（正面题干+选项，背面答案+解析） |
| `python cet_export.py --kind card --wrong-only --out 导出` | 只导它里面的错题 | 错题集中复刷 |
| `python cet_export.py --kind sentence --exam cet6 --out 导出` | `长难句_cet6.tsv` | 句子精讲→Anki |
| `python cet_export.py --kind json --exam cet4 --out 导出` | `错题本导入.json` | 喂给 `工具/错题本.html` |

参数：`--exam cet4|cet6|kaoyan|all`、`--section reading1|reading2|listening|cloze|matching|translation|writing`、`--limit N`、`--wrong-only`。

示例（已跑通，30 条测试导出在 `导出/`）：
```powershell
cd "D:\作业\学习资源\工具"
python cet_export.py --kind card --exam cet4 --section reading1 --limit 50 --out "..\导出"
```

## 三、推荐的完整闭环

1. **做**：在 CET-Practice 里按套做题，听力用它的音频；
2. **记**：错题它会自动进它的“错题本”；
3. **导**：每周跑一次 `--kind card --wrong-only`，把错题变成 Anki 卡；
4. **复习**：Anki 里刷这些卡（正面题干+选项，背面答案+定位句+选项解析）；
5. **复盘**：`工具/CET计分器.html` 粗估分数，看短板；
6. **手记**：非 CET 的错（俄语、化学）用 `工具/错题本.html` 自己记。

## 四、注意事项

- 跑脚本前**先退出练习器**（`Stop.bat`），否则数据库可能被占用；脚本用只读模式打开，一般不影响；
- 换版本前先用它自带的“备份与恢复”导出，再迁移；
- 导出的卡片带 `paper_key section q编号` 标签，在 Anki 里可按套筛；
- 解析文字较长，卡片背面已压缩到约 1100 字，保留【答案】【定位】【选项】要点。
