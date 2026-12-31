# -*- coding: utf-8 -*-
"""百草知识库结构化内容生成器(可断点续跑)

用法:
  python kb_gen.py pilot            # 只生成 3+3+2 条做样张
  python kb_gen.py all              # 生成全部(2032 药材 + 5963 方剂 + 146 病症)
输出: database/data/kb_detail.json  (每批增量落盘,中断后可继续)
"""
import io
import json
import os
import re
import ssl
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 服务器网络存在自签名证书链(代理),跳过校验
_SSL = ssl._create_unverified_context()

ROOT = "/home/Data/zhijianbaicao"
OUT = os.path.join(ROOT, "database/data/kb_detail.json")
API_KEY = os.environ.get("DEEPSEEK_API_KEY", "")
BASE = "https://api.deepseek.com/v1/chat/completions"
MODEL = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat")

HERB_FIELDS = "effects(功效,30字内) nature(性味归经,如'甘,微温。归肝、肾经。') traits(性状:药材外观,30字内) indications(主治,40字内) usage(用法用量,20字内) caution(禁忌,30字内) note(说明,25字内)"
FORM_FIELDS = "composition(组成,按原数据) effects(功能主治,40字内) traits(性状,如'本品为棕褐色颗粒;气微,味甜',25字内) usage(用法用量,20字内) caution(注意事项与禁忌,35字内) syndrome(辨证要点,30字内) note(说明,25字内)"
DIS_FIELDS = "overview(概述,30字内) symptoms(症状表现,40字内) causes(病因病机,40字内) types(常见分型,20字内) care(调理思路,40字内) note(说明,25字内)"

_lock = threading.Lock()


def load_json():
    if os.path.exists(OUT):
        try:
            return json.load(io.open(OUT, encoding="utf-8"))
        except Exception:
            pass
    return {"herbs": {}, "formulas": {}, "diseases": {}}


def save_json(data):
    with _lock:
        tmp = OUT + ".tmp"
        io.open(tmp, "w", encoding="utf-8", newline="").write(
            json.dumps(data, ensure_ascii=False, indent=0))
        os.replace(tmp, OUT)


def read_tsv(path, ncol=2):
    rows = []
    for line in io.open(os.path.join(ROOT, "database/data", path), encoding="utf-8"):
        line = line.rstrip("\n")
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) >= 2 and parts[0].strip():
            rows.append((parts[0].strip(), parts[1].strip()))
    return rows


def load_source():
    """返回 (herbs, formulas, diseases) 三个列表"""
    herb = read_tsv("yaocmpd.txt")
    yao_d = dict(read_tsv("yaoD.txt"))
    yao_a = dict(read_tsv("yaoAna_new_names.txt"))
    formulas = [(n, d) for n, d in yao_d.items()]
    composition = yao_a
    # 方剂组成: 有些行是空的(分隔行),回退用文件名里的组成
    dis = read_tsv("disease_formulas.txt")
    # 药材 -> 关联方剂
    h2f = {}
    for n, v in read_tsv("yao2yf.txt"):
        h2f.setdefault(n, v)
    return herb, formulas, composition, dis, h2f


def call_api(system, user):
    body = json.dumps({
        "model": MODEL,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
        "temperature": 0.3,
        "max_tokens": 3000,
        "response_format": {"type": "json_object"},
    }).encode()
    req = urllib.request.Request(BASE, data=body, headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + API_KEY})
    with urllib.request.urlopen(req, timeout=180, context=_SSL) as r:
        d = json.loads(r.read())
    return d["choices"][0]["message"]["content"]


def parse_list(text):
    text = text.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.M).strip()
    try:
        d = json.loads(text)
    except Exception:
        m = re.search(r"\[.*\]", text, re.S)
        if not m:
            raise
        d = json.loads(m.group(0))
    if isinstance(d, dict):
        for k in ("items", "data", "list", "result"):
            if isinstance(d.get(k), list):
                return d[k]
        raise ValueError("不是数组")
    return d


def make_worker(kind, system, batch_size, concurrency, data, total, label):
    src = {
        "herb": lambda: None,
    }
    print("", flush=True)


# ---------------- 三个任务类型 ----------------
def gen_herbs(herb_rows, data, batch=12, workers=6):
    system = ("你是中医药专家。为每味中药给出精简且专业的信息,只输出 JSON 对象 "
              '{"items":[{"name":"药名","effects":"...","nature":"...","traits":"...",'
              '"indications":"...","usage":"...","caution":"...","note":"..."}]}。'
              "字段要求:" + HERB_FIELDS + "。不得编造功效,依据中药学常识;信息不足时写'资料暂缺'。")
    todo = [r for r in herb_rows if r[0] not in data["herbs"]]
    _run_batches("herb", system, todo, batch, workers, data, "herbs",
                 lambda r: "%s —— 已知功效：%s" % (r[0], r[1][:60]))


def gen_formulas(form_rows, comp, data, batch=10, workers=6):
    system = ("你是中成药与方剂专家。每个方剂输出精简专业信息,只输出 JSON 对象 "
              '{"items":[{"name":"方名","composition":"...","effects":"...","traits":"...",'
              '"usage":"...","caution":"...","syndrome":"...","note":"..."}]}。'
              "字段要求:" + FORM_FIELDS + "。性状按中成药说明书口吻写。")
    todo = [r for r in form_rows if r[0] not in data["formulas"]]
    _run_batches("formula", system, todo, batch, workers, data, "formulas",
                 lambda r: "%s —— 已知功能主治：%s；已知组成：%s"
                           % (r[0], r[1][:70], comp.get(r[0], "")[:60]))


def gen_diseases(dis_rows, data, batch=10, workers=4):
    system = ("你是中医内科专家。每个病症输出精简专业信息,只输出 JSON 对象 "
              '{"items":[{"name":"病症名","overview":"...","symptoms":"...","causes":"...",'
              '"types":"...","care":"...","note":"..."}]}。'
              "字段要求:" + DIS_FIELDS)
    todo = [r for r in dis_rows if r[0] not in data["diseases"]]
    _run_batches("disease", system, todo, batch, workers, data, "diseases",
                 lambda r: "%s —— 常用方剂：%s" % (r[0], r[1][:70]))


def _run_batches(kind, system, todo, batch, workers, data, key, fmt):
    total = len(todo)
    done = [0]
    t0 = time.time()

    def work(chunk):
        lines = "\n".join("%d. %s" % (i + 1, fmt(r)) for i, r in enumerate(chunk))
        user = "请为下列 %d 条各输出一个对象：\n%s" % (len(chunk), lines)
        for attempt in range(3):
            try:
                items = parse_list(call_api(system, user))
                got = {}
                for it in items:
                    if isinstance(it, dict) and it.get("name"):
                        got[str(it["name"]).strip()] = it
                with _lock:
                    for r in chunk:
                        if r[0] in got:
                            data[key][r[0]] = got[r[0]]
                        else:
                            data[key][r[0]] = {"name": r[0], "note": "生成缺失"}
                    done[0] += len(chunk)
                return
            except Exception as e:
                if attempt == 2:
                    print("  ! %s 批次失败: %s" % (kind, str(e)[:120]), flush=True)
                    with _lock:
                        done[0] += len(chunk)
                else:
                    time.sleep(2 * (attempt + 1))

    chunks = [todo[i:i + batch] for i in range(0, len(todo), batch)]
    print("[%s] 待生成 %d 条 / %d 批,并发 %d" % (kind, total, len(chunks), workers), flush=True)
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(work, c) for c in chunks]
        for i, f in enumerate(futs):
            f.result()
            if (i + 1) % 10 == 0 or i + 1 == len(futs):
                save_json(data)
                el = time.time() - t0
                print("  [%s] %d/%d 批  已存 %d 条  %.0f 秒  %.1f 条/秒"
                      % (kind, i + 1, len(futs), len(data[key]), el, done[0] / max(el, 1)),
                      flush=True)
    save_json(data)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "pilot"
    print("读取知识库数据...", flush=True)
    herb, formulas, comp, dis, h2f = load_source()
    print("  药材 %d 条 / 方剂 %d 条 / 病症 %d 条" % (len(herb), len(formulas), len(dis)))
    data = load_json()
    print("  已生成: 药材 %d / 方剂 %d / 病症 %d"
          % (len(data["herbs"]), len(data["formulas"]), len(data["diseases"])))

    if mode == "pilot":
        print("\n=== 样张(3 药材 + 3 方剂 + 2 病症) ===")
        gen_herbs(herb[:3], data, batch=3, workers=1)
        gen_formulas(formulas[:3], comp, data, batch=3, workers=1)
        gen_diseases(dis[:2], data, batch=2, workers=1)
        out = {"herbs": list(data["herbs"].values()),
               "formulas": list(data["formulas"].values()),
               "diseases": list(data["diseases"].values())}
        print(json.dumps(out, ensure_ascii=False, indent=1)[:4000])
    else:
        gen_herbs(herb, data)
        gen_formulas(formulas, comp, data)
        gen_diseases(dis, data)
        print("\n全部完成: 药材 %d / 方剂 %d / 病症 %d -> %s"
              % (len(data["herbs"]), len(data["formulas"]), len(data["diseases"]), OUT))
