#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SQLite layer สำหรับระบบติดตามโครงการ (Project Tracking)
เก็บไฟล์ที่ data/tracker.db — เชื่อมกับ Flask ผ่าน flask.g
"""

import os
import sqlite3
from flask import g

DATA_DIR = os.path.join(os.path.dirname(__file__), 'data')
DB_PATH = os.path.join(DATA_DIR, 'tracker.db')

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    code           TEXT UNIQUE,
    name           TEXT NOT NULL,
    customer       TEXT,
    site           TEXT,
    province       TEXT,
    house_count    INTEGER DEFAULT 1,
    house_width    REAL,
    house_length   REAL,
    contract_value REAL,
    pm_name        TEXT,
    status         TEXT DEFAULT 'planning',
    start_date     TEXT,
    target_end_date TEXT,
    actual_end_date TEXT,
    boq_snapshot   TEXT,
    notes          TEXT,
    created_at     TEXT,
    updated_at     TEXT
);

CREATE TABLE IF NOT EXISTS phases (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    seq           INTEGER,
    name          TEXT,
    weight        REAL,
    progress_pct  REAL DEFAULT 0,
    planned_start TEXT,
    planned_end   TEXT,
    actual_start  TEXT,
    actual_end    TEXT,
    status        TEXT DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS installs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    system      TEXT,
    status      TEXT DEFAULT 'not_started',
    qty_note    TEXT,
    updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS updates (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    phase_id     INTEGER REFERENCES phases(id) ON DELETE SET NULL,
    log_date     TEXT,
    progress_pct REAL,
    note         TEXT,
    author       TEXT,
    created_at   TEXT
);

CREATE TABLE IF NOT EXISTS issues (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title       TEXT,
    detail      TEXT,
    severity    TEXT DEFAULT 'normal',
    status      TEXT DEFAULT 'open',
    reported_by TEXT,
    created_at  TEXT,
    resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_phases_project   ON phases(project_id);
CREATE INDEX IF NOT EXISTS idx_installs_project ON installs(project_id);
CREATE INDEX IF NOT EXISTS idx_updates_project  ON updates(project_id);
CREATE INDEX IF NOT EXISTS idx_issues_project   ON issues(project_id, status);
"""


def _connect() -> sqlite3.Connection:
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def get_db() -> sqlite3.Connection:
    """คืน connection ต่อ request เดียว เก็บใน flask.g"""
    if 'db' not in g:
        g.db = _connect()
    return g.db


def close_db(exc=None):
    conn = g.pop('db', None)
    if conn is not None:
        conn.close()


def init_db():
    """สร้างตารางทั้งหมด (idempotent) — เรียกตอน import ใน app.py"""
    conn = _connect()
    try:
        conn.executescript(SCHEMA)
        conn.commit()
    finally:
        conn.close()


def init_app(app):
    """ผูก teardown เข้ากับ Flask app"""
    app.teardown_appcontext(close_db)


# ─── query helpers ───────────────────────────────────────

def query(sql, args=(), one=False):
    cur = get_db().execute(sql, args)
    rows = cur.fetchall()
    cur.close()
    if one:
        return rows[0] if rows else None
    return rows


def execute(sql, args=()):
    """รัน INSERT/UPDATE/DELETE, commit, คืน lastrowid"""
    db = get_db()
    cur = db.execute(sql, args)
    db.commit()
    rid = cur.lastrowid
    cur.close()
    return rid


def row_to_dict(row):
    return dict(row) if row is not None else None


def rows_to_list(rows):
    return [dict(r) for r in rows]


if __name__ == '__main__':
    # `python db.py` → สร้าง/ตรวจ schema
    init_db()
    print(f"OK: schema ready at {DB_PATH}")
