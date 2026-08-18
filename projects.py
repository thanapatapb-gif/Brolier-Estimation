#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Blueprint ระบบติดตามโครงการฟาร์มไก่ (Project Tracking)
ทุก endpoint เป็น JSON prefix /api — ตาม convention เดิมของ app.py
"""

import json
from datetime import datetime, date
from flask import Blueprint, request, jsonify

import db

bp = Blueprint('projects', __name__, url_prefix='/api')

# ── งวดงานมาตรฐานสร้างโรงเรือน (น้ำหนักรวม = 100) ──
PHASE_TEMPLATE = [
    (1, 'เตรียมพื้นที่ / ปรับดิน', 5),
    (2, 'งานฐานราก',              10),
    (3, 'โครงสร้างเหล็ก',          15),
    (4, 'มุงหลังคา + ผนัง',        15),
    (5, 'เทพื้นคอนกรีต',           10),
    (6, 'ระบบไฟฟ้า',               10),
    (7, 'ติดตั้งอุปกรณ์ (7 ระบบ)', 25),
    (8, 'ทดสอบระบบ + ส่งมอบ',      10),
]

# ── 7 ระบบอุปกรณ์ เรียงตาม sidebar เดิม ──
INSTALL_SYSTEMS = [
    'food_equipment', 'silo', 'water', 'evaporation',
    'circulation_fan', 'fan', 'heater',
]

PROJECT_FIELDS = [
    'code', 'name', 'customer', 'site', 'province',
    'house_count', 'house_width', 'house_length',
    'contract_value', 'pm_name', 'status',
    'start_date', 'target_end_date', 'actual_end_date', 'notes',
]


def _now():
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def compute_progress(phases):
    """ความคืบหน้ารวม = Σ(weight × progress_pct) / Σweight"""
    total_w = sum((p['weight'] or 0) for p in phases)
    if total_w <= 0:
        return 0.0
    acc = sum((p['weight'] or 0) * (p['progress_pct'] or 0) for p in phases)
    return round(acc / total_w, 1)


def _days_left(target_end_date):
    """จำนวนวันที่เหลือถึงกำหนด (ลบ = เลยกำหนดแล้ว) — None ถ้าไม่มีวันที่"""
    if not target_end_date:
        return None
    try:
        d = datetime.strptime(target_end_date[:10], '%Y-%m-%d').date()
    except (ValueError, TypeError):
        return None
    return (d - date.today()).days


def seed_phases(project_id):
    for seq, name, weight in PHASE_TEMPLATE:
        db.execute(
            "INSERT INTO phases (project_id, seq, name, weight, progress_pct, status) "
            "VALUES (?,?,?,?,0,'pending')",
            (project_id, seq, name, weight),
        )


def seed_installs(project_id):
    now = _now()
    for sysname in INSTALL_SYSTEMS:
        db.execute(
            "INSERT INTO installs (project_id, system, status, updated_at) "
            "VALUES (?,?, 'not_started', ?)",
            (project_id, sysname, now),
        )


# ═══════════════════════ Projects ═══════════════════════

@bp.route('/projects', methods=['GET'])
def list_projects():
    try:
        rows = db.rows_to_list(db.query(
            "SELECT * FROM projects ORDER BY datetime(created_at) DESC"))
        out = []
        for pr in rows:
            phases = db.rows_to_list(db.query(
                "SELECT weight, progress_pct FROM phases WHERE project_id=?", (pr['id'],)))
            open_issues = db.query(
                "SELECT COUNT(*) AS n FROM issues WHERE project_id=? AND status='open'",
                (pr['id'],), one=True)['n']
            pr['progress'] = compute_progress(phases)
            pr['open_issues'] = open_issues
            pr['days_left'] = _days_left(pr.get('target_end_date'))
            pr.pop('boq_snapshot', None)  # ไม่ต้องส่งก้อนใหญ่ในหน้า list
            out.append(pr)
        return jsonify(out)
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/projects', methods=['POST'])
def create_project():
    try:
        d = request.get_json() or {}
        name = (d.get('name') or '').strip()
        if not name:
            return jsonify({'error': 'ต้องระบุชื่อโครงการ'}), 400
        now = _now()
        pid = db.execute(
            "INSERT INTO projects "
            "(code,name,customer,site,province,house_count,house_width,house_length,"
            " contract_value,pm_name,status,start_date,target_end_date,notes,created_at,updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                (d.get('code') or '').strip() or None,
                name,
                d.get('customer'), d.get('site'), d.get('province'),
                int(d.get('house_count') or 1),
                _num(d.get('house_width')), _num(d.get('house_length')),
                _num(d.get('contract_value')),
                d.get('pm_name'),
                d.get('status') or 'planning',
                d.get('start_date'), d.get('target_end_date'),
                d.get('notes'),
                now, now,
            ),
        )
        seed_phases(pid)
        seed_installs(pid)
        return jsonify(_project_detail(pid)), 201
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/projects/<int:pid>', methods=['GET'])
def get_project(pid):
    try:
        detail = _project_detail(pid)
        if detail is None:
            return jsonify({'error': 'ไม่พบโครงการ'}), 404
        return jsonify(detail)
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/projects/<int:pid>', methods=['PUT'])
def update_project(pid):
    try:
        d = request.get_json() or {}
        sets, args = [], []
        for f in PROJECT_FIELDS:
            if f in d:
                sets.append(f"{f}=?")
                args.append(d[f])
        if not sets:
            return jsonify({'error': 'ไม่มีข้อมูลให้แก้ไข'}), 400
        sets.append("updated_at=?")
        args.append(_now())
        args.append(pid)
        db.execute(f"UPDATE projects SET {', '.join(sets)} WHERE id=?", args)
        return jsonify(_project_detail(pid))
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/projects/<int:pid>', methods=['DELETE'])
def delete_project(pid):
    try:
        db.execute("DELETE FROM projects WHERE id=?", (pid,))
        return jsonify({'ok': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/projects/<int:pid>/attach-estimate', methods=['POST'])
def attach_estimate(pid):
    """เก็บ params ปัจจุบันจากหน้า BOQ เป็น boq_snapshot (JSON)"""
    try:
        d = request.get_json() or {}
        db.execute(
            "UPDATE projects SET boq_snapshot=?, updated_at=? WHERE id=?",
            (json.dumps(d, ensure_ascii=False), _now(), pid),
        )
        return jsonify({'ok': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ═══════════════════════ Phases ═══════════════════════

@bp.route('/phases/<int:phid>', methods=['PUT'])
def update_phase(phid):
    try:
        d = request.get_json() or {}
        sets, args = [], []
        for f in ('progress_pct', 'status', 'planned_start', 'planned_end',
                  'actual_start', 'actual_end'):
            if f in d:
                sets.append(f"{f}=?")
                args.append(d[f])
        # auto-status ตาม progress ถ้าไม่ได้ส่ง status มาเอง
        if 'progress_pct' in d and 'status' not in d:
            pct = _num(d['progress_pct']) or 0
            auto = 'done' if pct >= 100 else ('active' if pct > 0 else 'pending')
            sets.append("status=?")
            args.append(auto)
        if not sets:
            return jsonify({'error': 'ไม่มีข้อมูลให้แก้ไข'}), 400
        args.append(phid)
        db.execute(f"UPDATE phases SET {', '.join(sets)} WHERE id=?", args)
        row = db.query("SELECT project_id FROM phases WHERE id=?", (phid,), one=True)
        if row:
            db.execute("UPDATE projects SET updated_at=? WHERE id=?",
                       (_now(), row['project_id']))
        return jsonify(db.row_to_dict(
            db.query("SELECT * FROM phases WHERE id=?", (phid,), one=True)))
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ═══════════════════════ Installs ═══════════════════════

@bp.route('/installs/<int:iid>', methods=['PUT'])
def update_install(iid):
    try:
        d = request.get_json() or {}
        sets, args = [], []
        for f in ('status', 'qty_note'):
            if f in d:
                sets.append(f"{f}=?")
                args.append(d[f])
        if not sets:
            return jsonify({'error': 'ไม่มีข้อมูลให้แก้ไข'}), 400
        sets.append("updated_at=?")
        args.append(_now())
        args.append(iid)
        db.execute(f"UPDATE installs SET {', '.join(sets)} WHERE id=?", args)
        return jsonify(db.row_to_dict(
            db.query("SELECT * FROM installs WHERE id=?", (iid,), one=True)))
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ═══════════════════════ Updates (progress log) ═══════════════════════

@bp.route('/projects/<int:pid>/updates', methods=['POST'])
def add_update(pid):
    try:
        d = request.get_json() or {}
        phase_id = d.get('phase_id') or None
        pct = _num(d.get('progress_pct'))
        db.execute(
            "INSERT INTO updates (project_id, phase_id, log_date, progress_pct, note, author, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            (pid, phase_id, d.get('log_date') or date.today().isoformat(),
             pct, d.get('note'), d.get('author'), _now()),
        )
        # ถ้าผูกกับงวด → sync progress ของงวดนั้น
        if phase_id and pct is not None:
            auto = 'done' if pct >= 100 else ('active' if pct > 0 else 'pending')
            db.execute("UPDATE phases SET progress_pct=?, status=? WHERE id=? AND project_id=?",
                       (pct, auto, phase_id, pid))
        db.execute("UPDATE projects SET updated_at=? WHERE id=?", (_now(), pid))
        return jsonify(_project_detail(pid)), 201
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ═══════════════════════ Issues ═══════════════════════

@bp.route('/projects/<int:pid>/issues', methods=['POST'])
def add_issue(pid):
    try:
        d = request.get_json() or {}
        title = (d.get('title') or '').strip()
        if not title:
            return jsonify({'error': 'ต้องระบุหัวข้อปัญหา'}), 400
        db.execute(
            "INSERT INTO issues (project_id, title, detail, severity, status, reported_by, created_at) "
            "VALUES (?,?,?,?, 'open', ?, ?)",
            (pid, title, d.get('detail'), d.get('severity') or 'normal',
             d.get('reported_by'), _now()),
        )
        return jsonify(_project_detail(pid)), 201
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@bp.route('/issues/<int:iid>', methods=['PUT'])
def update_issue(iid):
    try:
        d = request.get_json() or {}
        sets, args = [], []
        for f in ('title', 'detail', 'severity', 'status'):
            if f in d:
                sets.append(f"{f}=?")
                args.append(d[f])
        if d.get('status') == 'closed':
            sets.append("resolved_at=?")
            args.append(_now())
        elif d.get('status') == 'open':
            sets.append("resolved_at=?")
            args.append(None)
        if not sets:
            return jsonify({'error': 'ไม่มีข้อมูลให้แก้ไข'}), 400
        args.append(iid)
        db.execute(f"UPDATE issues SET {', '.join(sets)} WHERE id=?", args)
        return jsonify(db.row_to_dict(
            db.query("SELECT * FROM issues WHERE id=?", (iid,), one=True)))
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ─── helpers ───────────────────────────────────────────

def _num(v):
    if v is None or v == '':
        return None
    try:
        return float(v)
    except (ValueError, TypeError):
        return None


def _project_detail(pid):
    pr = db.row_to_dict(db.query("SELECT * FROM projects WHERE id=?", (pid,), one=True))
    if pr is None:
        return None
    phases = db.rows_to_list(db.query(
        "SELECT * FROM phases WHERE project_id=? ORDER BY seq", (pid,)))
    installs = db.rows_to_list(db.query(
        "SELECT * FROM installs WHERE project_id=? ORDER BY id", (pid,)))
    updates = db.rows_to_list(db.query(
        "SELECT * FROM updates WHERE project_id=? ORDER BY datetime(created_at) DESC", (pid,)))
    issues = db.rows_to_list(db.query(
        "SELECT * FROM issues WHERE project_id=? ORDER BY "
        "CASE status WHEN 'open' THEN 0 ELSE 1 END, datetime(created_at) DESC", (pid,)))

    if pr.get('boq_snapshot'):
        try:
            pr['boq_snapshot'] = json.loads(pr['boq_snapshot'])
        except (ValueError, TypeError):
            pr['boq_snapshot'] = None

    pr['phases'] = phases
    pr['installs'] = installs
    pr['updates'] = updates
    pr['issues'] = issues
    pr['progress'] = compute_progress(phases)
    pr['open_issues'] = sum(1 for i in issues if i['status'] == 'open')
    pr['days_left'] = _days_left(pr.get('target_end_date'))
    return pr
