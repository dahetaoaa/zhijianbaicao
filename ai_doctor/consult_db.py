# -*- coding: utf-8 -*-
"""AI 问诊记录入库 + 医生开药(患者端/医生端共用)

为什么用标准库 sqlite3:
    AI 问诊服务(envs/llm)里没有 sqlalchemy,而这块只需要几张简单的表;
    直接写大项目同一个 zhijianbaicao.db,医生系统就能和用户/报告数据放在一起。
    两个进程短事务读写 SQLite 是安全的(timeout=15s,失败只记日志不影响问诊)。

表结构(ai_consultations):
    一次问诊一行:患者信息 + 辨证 + 完整报告 + AI 处方 + 医生最终处方 + 状态
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
from datetime import datetime
from typing import Any, Dict, List, Optional

logger = logging.getLogger("ai_doctor.consult_db")

DB_PATH = os.environ.get(
    "ZJBC_DB",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                 "zhijianbaicao.db"))

_lock = threading.Lock()

_SCHEMA = """
CREATE TABLE IF NOT EXISTS ai_consultations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id      TEXT UNIQUE NOT NULL,
    patient_name    TEXT DEFAULT '',
    gender          TEXT DEFAULT '',
    age             TEXT DEFAULT '',
    occupation      TEXT DEFAULT '',
    main_complaint  TEXT DEFAULT '',
    disease         TEXT DEFAULT '',
    syndrome        TEXT DEFAULT '',
    analysis        TEXT DEFAULT '',
    confidence      REAL DEFAULT 0,
    report_json     TEXT DEFAULT '',
    ai_rx_json      TEXT DEFAULT '',
    doctor_rx_json  TEXT DEFAULT '',
    doctor_name     TEXT DEFAULT '',
    doctor_action   TEXT DEFAULT '',
    doctor_note     TEXT DEFAULT '',
    status          TEXT DEFAULT '待开药',
    created_at      TEXT DEFAULT '',
    updated_at      TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ai_consult_status ON ai_consultations(status);
"""


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    try:
        with _lock, _conn() as db:
            db.executescript(_SCHEMA)
        logger.info("问诊记录库就绪: %s", DB_PATH)
    except Exception:
        logger.exception("初始化问诊记录表失败(不影响问诊本身)")


# ----------------------------------------------------------------------
# 写入:问诊完成时 upsert(重复完成不覆盖医生已开的结果)
# ----------------------------------------------------------------------
def upsert_consultation(session_id: str, report_dict: Dict[str, Any]) -> bool:
    """问诊完成 -> 写入/更新一行(只更新 AI 侧字段,保留医生已开的内容)"""
    if not session_id:
        return False
    pat = report_dict.get("patient") or {}
    diag = report_dict.get("diagnosis") or {}
    rx = report_dict.get("prescription") or None
    now = datetime.now().isoformat(timespec="seconds")
    row = {
        "session_id": session_id,
        "patient_name": pat.get("name", "") or "",
        "gender": pat.get("gender", "") or "",
        "age": pat.get("age", "") or "",
        "occupation": pat.get("occupation", "") or "",
        "main_complaint": pat.get("main_complaint", "") or "",
        "disease": diag.get("disease", "") or "",
        "syndrome": diag.get("syndrome", "") or "",
        "analysis": diag.get("analysis", "") or "",
        "confidence": float(diag.get("confidence") or 0.0),
        "report_json": json.dumps(report_dict, ensure_ascii=False),
        "ai_rx_json": json.dumps(rx, ensure_ascii=False) if rx else "",
        "created_at": report_dict.get("created_at") or now,
        "updated_at": now,
    }
    try:
        with _lock, _conn() as db:
            db.execute(
                """INSERT INTO ai_consultations
                     (session_id, patient_name, gender, age, occupation, main_complaint,
                      disease, syndrome, analysis, confidence, report_json, ai_rx_json,
                      status, created_at, updated_at)
                   VALUES (:session_id, :patient_name, :gender, :age, :occupation,
                           :main_complaint, :disease, :syndrome, :analysis, :confidence,
                           :report_json, :ai_rx_json, '待开药', :created_at, :updated_at)
                   ON CONFLICT(session_id) DO UPDATE SET
                     patient_name=excluded.patient_name, gender=excluded.gender,
                     age=excluded.age, occupation=excluded.occupation,
                     main_complaint=excluded.main_complaint, disease=excluded.disease,
                     syndrome=excluded.syndrome, analysis=excluded.analysis,
                     confidence=excluded.confidence, report_json=excluded.report_json,
                     ai_rx_json=excluded.ai_rx_json, updated_at=excluded.updated_at""",
                row)
        return True
    except Exception:
        logger.exception("问诊记录入库失败 session=%s", session_id)
        return False


# ----------------------------------------------------------------------
# 医生开药
# ----------------------------------------------------------------------
def save_doctor_rx(consultation_id: int, doctor_name: str, action: str,
                   rx_dict: Dict[str, Any], note: str = "") -> bool:
    now = datetime.now().isoformat(timespec="seconds")
    try:
        with _lock, _conn() as db:
            cur = db.execute(
                """UPDATE ai_consultations SET
                     doctor_rx_json = ?, doctor_name = ?, doctor_action = ?,
                     doctor_note = ?, status = '已开药', updated_at = ?
                   WHERE id = ?""",
                (json.dumps(rx_dict, ensure_ascii=False), doctor_name or "医生",
                 action or "调整", note or "", now, consultation_id))
            return cur.rowcount > 0
    except Exception:
        logger.exception("医生开药入库失败 id=%s", consultation_id)
        return False


def delete_consultation(consultation_id: int) -> bool:
    """删除一条问诊记录(医生端用)"""
    try:
        with _lock, _conn() as db:
            cur = db.execute("DELETE FROM ai_consultations WHERE id = ?",
                             (int(consultation_id),))
            return cur.rowcount > 0
    except Exception:
        logger.exception("删除问诊记录失败 id=%s", consultation_id)
        return False


# ----------------------------------------------------------------------
# 查询
# ----------------------------------------------------------------------
def list_consultations(limit: int = 200) -> List[Dict[str, Any]]:
    sql = """SELECT id, session_id, patient_name, gender, age, occupation,
                    main_complaint, disease, syndrome, status, doctor_name,
                    doctor_action, created_at, updated_at, ai_rx_json, doctor_rx_json
             FROM ai_consultations ORDER BY id DESC LIMIT ?"""
    try:
        with _lock, _conn() as db:
            rows = db.execute(sql, (int(limit),)).fetchall()
    except Exception:
        logger.exception("查询问诊列表失败")
        return []
    out = []
    for r in rows:
        ai_rx = _loads(r["ai_rx_json"])
        doc_rx = _loads(r["doctor_rx_json"])
        final = doc_rx or ai_rx or {}
        out.append({
            "id": r["id"], "session_id": r["session_id"],
            "patient_name": r["patient_name"] or "未命名",
            "gender": r["gender"], "age": r["age"], "occupation": r["occupation"],
            "main_complaint": r["main_complaint"], "disease": r["disease"],
            "syndrome": r["syndrome"], "status": r["status"],
            "doctor_name": r["doctor_name"], "doctor_action": r["doctor_action"],
            "created_at": r["created_at"], "updated_at": r["updated_at"],
            "herb_count": len(final.get("items") or []),
            "formula_name": final.get("formula_name", ""),
        })
    return out


def get_consultation(consultation_id: int) -> Optional[Dict[str, Any]]:
    return _get("id", consultation_id)


def get_by_session(session_id: str) -> Optional[Dict[str, Any]]:
    return _get("session_id", session_id)


def _get(key: str, val: Any) -> Optional[Dict[str, Any]]:
    try:
        with _lock, _conn() as db:
            r = db.execute(
                f"SELECT * FROM ai_consultations WHERE {key} = ?", (val,)).fetchone()
    except Exception:
        logger.exception("查询问诊详情失败 %s=%s", key, val)
        return None
    if not r:
        return None
    d = dict(r)
    d["report"] = _loads(d.pop("report_json", ""))
    d["ai_rx"] = _loads(d.pop("ai_rx_json", "")) or None
    d["doctor_rx"] = _loads(d.pop("doctor_rx_json", "")) or None
    d["final_rx"] = d["doctor_rx"] or d["ai_rx"]
    return d


def _loads(s: str) -> Any:
    try:
        return json.loads(s) if s else None
    except Exception:
        return None
