#!/usr/bin/env python3
"""
把 D:\\作业\\学习资源 里的 TSV 生成 Anki 牌组（.apkg）。

产物：
  public/study/anki/学习牌组_全部.apkg     # 一次性导入全部牌组
  public/study/anki/四级词汇.apkg
  public/study/anki/六级词汇.apkg
  public/study/anki/化学俄语术语.apkg
  public/study/anki/四级阅读示例.apkg
  public/study/anki/六级长难句.apkg

用法：
  python scripts/build-anki-decks.py
  python scripts/build-anki-decks.py --source "D:\\作业\\学习资源" --out "public/study/anki"

牌组命名使用 Anki 的 :: 层级：学习::英语::四级词汇。
重复导入会按稳定 GUID 更新同一张卡，不会无限复制。
"""
from __future__ import annotations

import argparse
import csv
import os
import random
from dataclasses import dataclass
from pathlib import Path

import genanki

# 固定 ID：重复运行/重复导入仍识别为同一模型与牌组
VOCAB_MODEL_ID = 1707392301
TERM_MODEL_ID = 1707392302
CET_MODEL_ID = 1707392303

VOCAB_MODEL = genanki.Model(
    VOCAB_MODEL_ID,
    "SG 英语词汇（词 + 音标 + 释义例句）",
    fields=[{"name": "Word"}, {"name": "Phonetic"}, {"name": "Definition"}],
    templates=[
        {
            "name": "Recognition",
            "qfmt": '<div class="word">{{Word}}</div><div class="phon">{{Phonetic}}</div>',
            "afmt": '{{FrontSide}}<hr id="answer"><div class="def">{{Definition}}</div>',
        }
    ],
    css="""
    .card { font-family: "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
            font-size: 21px; text-align: left; line-height: 1.65; color: #1f2328;
            background: #fbfaf7; padding: 18px; }
    .word { font-size: 34px; font-weight: 700; letter-spacing: .01em; }
    .phon { color: #7a7f87; font-size: 16px; margin-top: 2px; }
    .def { margin-top: 10px; }
    .def i { color: #8a6d3b; }
    """,
)

TERM_MODEL = genanki.Model(
    TERM_MODEL_ID,
    "SG 俄语化学术语（俄/英/中）",
    fields=[{"name": "Russian"}, {"name": "English"}, {"name": "Chinese"}, {"name": "Note"}],
    templates=[
        {
            "name": "RU → EN/ZH",
            "qfmt": '<div class="word">{{Russian}}</div>',
            "afmt": '{{FrontSide}}<hr id="answer"><div class="en">{{English}}</div>'
                    '<div class="zh">{{Chinese}}</div><div class="note">{{Note}}</div>',
        }
    ],
    css="""
    .card { font-family: "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
            font-size: 21px; text-align: left; line-height: 1.7; color: #1f2328;
            background: #fbfaf7; padding: 18px; }
    .word { font-size: 34px; font-weight: 700; }
    .en { color: #2f6f8f; font-size: 19px; }
    .zh { font-size: 22px; margin-top: 4px; }
    .note { color: #6b7280; font-size: 15px; margin-top: 8px; }
    """,
)

CET_MODEL = genanki.Model(
    CET_MODEL_ID,
    "SG CET 题目/长难句",
    fields=[{"name": "Front"}, {"name": "Back"}],
    templates=[
        {
            "name": "Card",
            "qfmt": '<div class="front">{{Front}}</div>',
            "afmt": '{{FrontSide}}<hr id="answer"><div class="back">{{Back}}</div>',
        }
    ],
    css="""
    .card { font-family: "Noto Serif SC", Georgia, serif; font-size: 19px;
            text-align: left; line-height: 1.7; color: #1f2328; background: #fbfaf7; padding: 18px; }
    .front { font-size: 20px; }
    .back { font-size: 17px; color: #374151; }
    .back b { color: #b45309; }
    """,
)


@dataclass
class DeckSpec:
    name: str
    deck_id: int
    tsv: Path
    kind: str  # vocab | term | cet
    tags: list[str]


def read_tsv(path: Path) -> list[list[str]]:
    rows: list[list[str]] = []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        for row in csv.reader(f, delimiter="\t"):
            if not row or all(not c.strip() for c in row):
                continue
            if row[0].startswith("#"):
                continue
            rows.append(row)
    return rows


def make_deck(spec: DeckSpec) -> tuple[genanki.Deck, int, int]:
    deck = genanki.Deck(spec.deck_id, spec.name)
    rows = read_tsv(spec.tsv)
    count = 0
    skipped = 0
    for idx, row in enumerate(rows):
        try:
            if spec.kind == "vocab":
                word = row[0].strip()
                if not word:
                    skipped += 1
                    continue
                phonetic = row[1].strip() if len(row) > 1 else ""
                definition = row[2].strip() if len(row) > 2 else ""
                extra_tags = row[3].strip().split() if len(row) > 3 and row[3].strip() else []
                note = genanki.Note(
                    model=VOCAB_MODEL,
                    fields=[word, phonetic, definition],
                    tags=list(dict.fromkeys(spec.tags + extra_tags)),
                    guid=genanki.guid_for(spec.name, word),
                )
            elif spec.kind == "term":
                ru = row[0].strip()
                if not ru:
                    skipped += 1
                    continue
                note = genanki.Note(
                    model=TERM_MODEL,
                    fields=[
                        ru,
                        row[1].strip() if len(row) > 1 else "",
                        row[2].strip() if len(row) > 2 else "",
                        row[3].strip() if len(row) > 3 else "",
                    ],
                    tags=list(dict.fromkeys(spec.tags)),
                    guid=genanki.guid_for(spec.name, ru),
                )
            else:
                front = row[0].strip()
                if not front:
                    skipped += 1
                    continue
                back = row[1].strip() if len(row) > 1 else ""
                extra_tags = row[2].strip().split() if len(row) > 2 and row[2].strip() else []
                note = genanki.Note(
                    model=CET_MODEL,
                    fields=[front, back],
                    tags=list(dict.fromkeys(spec.tags + extra_tags)),
                    guid=genanki.guid_for(spec.name, front[:120] + str(idx)),
                )
            deck.add_note(note)
            count += 1
        except Exception as exc:  # 单行坏数据不阻断整套
            skipped += 1
            print(f"  ! skip {spec.tsv.name} row {idx + 1}: {exc}")
    return deck, count, skipped


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default=r"D:\作业\学习资源")
    parser.add_argument("--out", default="public/study/anki")
    args = parser.parse_args()

    src = Path(args.source)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    specs = [
        DeckSpec("学习::英语::四级词汇", 1707392401, src / "anki" / "四级_Anki导入.tsv", "vocab", ["英语", "四级"]),
        DeckSpec("学习::英语::六级词汇", 1707392402, src / "anki" / "六级_Anki导入.tsv", "vocab", ["英语", "六级"]),
        DeckSpec("学习::俄语::化学术语", 1707392403, src / "anki" / "化学俄语术语_Anki导入.tsv", "term", ["俄语", "化学"]),
        DeckSpec("学习::英语::四级阅读示例", 1707392404, src / "导出" / "卡片_cet4_reading1.tsv", "cet", ["英语", "四级", "阅读"]),
        DeckSpec("学习::英语::六级长难句", 1707392405, src / "导出" / "长难句_cet6.tsv", "cet", ["英语", "六级", "长难句"]),
    ]

    decks: list[genanki.Deck] = []
    total = 0
    for spec in specs:
        if not spec.tsv.exists():
            print(f"skip missing: {spec.tsv}")
            continue
        deck, count, skipped = make_deck(spec)
        decks.append(deck)
        total += count
        print(f"{spec.name}: {count} cards" + (f" ({skipped} skipped)" if skipped else ""))
        package = genanki.Package(deck)
        package.write_to_file(str(out / f"{spec.name.split('::')[-1]}.apkg"))

    if decks:
        package = genanki.Package(decks)
        package.write_to_file(str(out / "学习牌组_全部.apkg"))
        # 同步一份到学习资源目录，方便直接双击导入
        local = src / "anki" / "学习牌组_全部.apkg"
        try:
            import shutil

            shutil.copyfile(out / "学习牌组_全部.apkg", local)
            print(f"copied -> {local}")
        except Exception as exc:
            print(f"copy skipped: {exc}")
    print(f"done: {total} notes, {len(decks)} decks -> {out.resolve()}")


if __name__ == "__main__":
    main()
