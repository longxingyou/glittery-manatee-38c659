# -*- coding: utf-8 -*-
"""把 CET-Practice 的 SQLite 题库导出成 Anki 卡片 / 真题清单 / 错题 JSON。

用法：
  python cet_export.py --kind card --exam cet4 --section reading1 --out 导出
  python cet_export.py --kind sentence --exam cet6 --out 导出
  python cet_export.py --kind list --out 导出
  python cet_export.py --kind json --exam cet4 --out 导出
"""
import argparse, json, os, sqlite3, html, csv

DEFAULT_DB = r"D:\作业\CET-Practice-v1.5.0-Windows-x64-WithAudio\CET-Practice\data\cet6.db"

def clean(s, n=None):
    s = (s or "").strip()
    if n and len(s) > n:
        s = s[:n] + "…"
    return s

def condense(t, limit=1100):
    t = clean(t)
    if not t:
        return ""
    keep = [ln.strip() for ln in t.split("\n")
            if ln.startswith("【") or ln.strip().startswith(("A)", "B)", "C)", "D)"))]
    if keep:
        t = "\n".join(keep)
    return clean(t, limit)

def esc(s):
    return html.escape(clean(s))

def card(row):
    uid, stem, oj, answer, ana, pk, sec, qno = row
    try:
        opts = json.loads(oj or "[]")
    except Exception:
        opts = []
    opt_html = "<br>".join(f"<b>{esc(o.get('key',''))}</b> {esc(o.get('text',''))}" for o in opts)
    front = f"<div>{esc(stem)}</div><br>{opt_html}"
    back = f"<b>答案：{esc(answer)}</b><br><br>{esc(condense(ana)).replace(chr(10),'<br>')}"
    return front, back, f"{pk} {sec} q{qno}"

def export_cards(con, out, exam, section, limit, wrong_only):
    sql = """select q.uid,q.stem,q.options_json,q.answer,q.analysis_text,q.paper_key,q.section,q.q_no
             from questions q join papers p on p.id=q.paper_id
             where q.analysis_text is not null and length(q.analysis_text)>50"""
    args = []
    if exam != "all":
        sql += " and p.exam_type=?"; args.append(exam)
    if section:
        sql += " and q.section=?"; args.append(section)
    if wrong_only:
        sql += " and q.uid in (select uid from wrong_book where resolved=0)"
    sql += " order by p.year desc,p.month desc,q.q_no"
    if limit:
        sql += f" limit {int(limit)}"
    rows = con.execute(sql, args).fetchall()
    path = os.path.join(out, f"卡片_{exam}_{section or 'all'}.tsv")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("#separator:tab\n#html:true\n#columns:正面\t背面\t标签\n")
        for r in rows:
            a, b, t = card(r)
            f.write("\t".join([a, b, t]) + "\n")
    print(f"cards: {len(rows)} -> {path}")

def export_sentences(con, out, exam, limit):
    sql = """select p.paper_key,m.content_json from section_materials m
             join papers p on p.id=m.paper_id where m.content_json like '%sentence_insights%'"""
    args = []
    if exam != "all":
        sql += " and p.exam_type=?"; args.append(exam)
    cards = []
    for pk, cj in con.execute(sql, args):
        try:
            data = json.loads(cj)
        except Exception:
            continue
        for si in data.get("sentence_insights") or []:
            text = clean(si.get("text"))
            if not text or len(text) < 20:
                continue
            lines = [l.strip() for l in text.split("\n") if l.strip()]
            # 找真正的英文句子：拉丁字母占比高、长度 > 30，跳过标题页
            def latin_ratio(x):
                letters = sum(1 for ch in x if ch.isascii() and ch.isalpha())
                return letters / max(1, len(x))
            sent = None
            for i, l in enumerate(lines):
                if "SENTENCE" in l.upper() and "INSIGHT" in l.upper():
                    continue
                if len(l) > 30 and latin_ratio(l) > 0.55:
                    sent = l
                    rest = lines[i+1:i+4]
                    break
            if not sent:
                continue
            back = "<br>".join(html.escape(l) for l in rest)
            cards.append((sent, back, f"{pk} 长难句"))
            if limit and len(cards) >= limit:
                break
        if limit and len(cards) >= limit:
            break
    path = os.path.join(out, f"长难句_{exam}.tsv")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("#separator:tab\n#html:true\n#columns:句子\t讲解\t标签\n")
        for a, b, t in cards:
            f.write("\t".join([html.escape(a), b, html.escape(t)]) + "\n")
    print(f"sentences: {len(cards)} -> {path}")

def export_list(con, out):
    rows = con.execute("""select exam_type,paper_key,year,month,set_no,
        has_listening,has_cloze,has_matching,has_reading1,has_reading2,has_writing,has_translation
        from papers order by exam_type,year,month,set_no""").fetchall()
    path = os.path.join(out, "真题清单.csv")
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["级别","试卷","年","月","套","听力","选词填空","匹配","阅读1","阅读2","写作","翻译"])
        for r in rows:
            w.writerow(list(r))
    print(f"papers: {len(rows)} -> {path}")

def export_json(con, out, exam, section, limit):
    sql = """select q.uid,q.stem,q.options_json,q.answer,q.analysis_text,q.paper_key,q.section,q.q_no,p.exam_type
             from questions q join papers p on p.id=q.paper_id
             where q.analysis_text is not null and length(q.analysis_text)>50"""
    args = []
    if exam != "all":
        sql += " and p.exam_type=?"; args.append(exam)
    if section:
        sql += " and q.section=?"; args.append(section)
    sql += " order by p.year desc,p.month desc,q.q_no"
    if limit:
        sql += f" limit {int(limit)}"
    items = []
    for uid, stem, oj, ans, ana, pk, sec, qno, et in con.execute(sql, args):
        items.append({"uid": uid, "exam": et, "paper": pk, "section": sec, "q_no": qno,
                      "stem": stem, "options": json.loads(oj or "[]"), "answer": ans,
                      "analysis": clean(ana, 1500)})
    path = os.path.join(out, "错题本导入.json")
    json.dump(items, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"json: {len(items)} -> {path}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--out", default="导出")
    ap.add_argument("--kind", default="card", choices=["card", "sentence", "list", "json"])
    ap.add_argument("--exam", default="all", choices=["all", "cet4", "cet6", "kaoyan"])
    ap.add_argument("--section", default=None)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--wrong-only", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    con = sqlite3.connect(f"file:{a.db}?mode=ro", uri=True)
    try:
        if a.kind == "card":
            export_cards(con, a.out, a.exam, a.section, a.limit, a.wrong_only)
        elif a.kind == "sentence":
            export_sentences(con, a.out, a.exam, a.limit)
        elif a.kind == "list":
            export_list(con, a.out)
        else:
            export_json(con, a.out, a.exam, a.section, a.limit)
    finally:
        con.close()

if __name__ == "__main__":
    main()
