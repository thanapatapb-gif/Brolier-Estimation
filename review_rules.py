# -*- coding: utf-8 -*-
"""
ด่านตรวจ BOQ ก่อน export — เตือนแบบ soft (ไม่บล็อก)

Layer 1: กฎอัตโนมัติ (auto rules) — ทำงานทันที ไม่ต้องรอข้อมูล
Layer 2: WATCHLIST / CODE_ALIASES — ผู้ใช้เติมรหัสที่ผิดบ่อยเองทีหลัง

flag แต่ละตัว = {seq, code, severity, reason, kind}
    severity: "warn" (เหลือง) | "info" (ฟ้า)
    kind:     ประเภทกฎ (ใช้จัดกลุ่ม/ดีบัก)
"""

# ══════════════════════════════════════════════════════════════
#  Layer 2 — ผู้ใช้เติมเอง  (แก้ไฟล์นี้ได้เลย ไม่ต้องแตะโค้ดอื่น)
# ══════════════════════════════════════════════════════════════

# รหัสที่ "ผิดบ่อย / ต้องเช็ก" — คุณเติมได้เรื่อยๆ
WATCHLIST = {
    # "<รหัสสินค้า>": {"reason": "เหตุผลที่ต้องตรวจ", "severity": "warn"|"info"},
    # ── ตัวอย่าง (ลบ/แก้ได้) ──
    # "2093304100": {"reason": "รหัสจาน KPI เปลี่ยนตามรุ่น — เช็กให้ตรงสเปก", "severity": "warn"},
}

# เตือนเมื่อเจอ "รหัสเก่า" ที่ควรเปลี่ยนเป็นรหัสใหม่
CODE_ALIASES = {
    # "<รหัสเก่า>": {"suggest": "<รหัสใหม่>", "reason": "เหตุผล"},
}


# ══════════════════════════════════════════════════════════════
#  Layer 1 — กฎอัตโนมัติ (ระบบอาหาร)
# ══════════════════════════════════════════════════════════════

# จาน 6 ชิ้นนี้ต้องมี "จำนวนเท่ากัน" เสมอ (= ท่อรวม × รู)
_PAN_PART_CODES = {
    "2093304100": "จานอาหาร",
    "2093304206": "ตะแกรงครอบจาน",
    "2093304500": "กรวยอาหาร",
    "2093304400": "ลิ้นปิด-เปิด",
    "2093304601": "ฝาครอบกรวย",
    "2093304700": "เกลียวปรับอาหาร",
}

# รหัสที่ผูกกับ "ตัวเลือก/รุ่น" → ควรยืนยันทุกครั้ง
_CHOICE_DEPENDENT = {
    "2091803000": "ท่อส่งอาหาร — เปลี่ยนรหัสตามจำนวนรูที่เจาะ",
    "2120201002": "แผ่นแขวนรอก — ขึ้นกับชนิดจุดแขวน (แผ่น/ตะขอ)",
    "2040403000": "ตู้คอนโทรลอาหาร — เปลี่ยนตาม HP / เฟส / อัตราส่วน",
}

_BLUEPRINT_TOLERANCE = 0.03   # แบบ vs คำนวณ ต่างได้ไม่เกิน 3%


def _flag(seq, code, severity, reason, kind):
    return {"seq": seq, "code": str(code), "severity": severity,
            "reason": reason, "kind": kind}


def review_food(params: dict, items: list) -> list:
    """ตรวจ BOQ ระบบอาหาร → คืน list ของ flags
    params : dict พารามิเตอร์ (จาก /preview)
    items  : list ของ dict {seq, code, desc, qty, unit, note}
    """
    flags = []
    by_code = {}
    for it in items:
        by_code.setdefault(str(it.get("code")), []).append(it)

    def q_of(code):
        return by_code[code][0]["qty"] if code in by_code else None

    def seq_of(code):
        return by_code[code][0]["seq"] if code in by_code else 0

    # ── กฎ 1: จาน 6 ชิ้นต้องเท่ากัน ──
    present = {c: q_of(c) for c in _PAN_PART_CODES if q_of(c) is not None}
    if len(present) >= 2:
        vals = list(present.values())
        base = max(set(vals), key=vals.count)   # ค่าที่พบบ่อยสุด = ค่าที่ถูก
        for c, qv in present.items():
            if qv != base:
                flags.append(_flag(seq_of(c), c, "warn",
                    f"{_PAN_PART_CODES[c]} = {qv} ไม่เท่าชิ้นอื่น ({base}) — จานทุกชิ้นควรเท่ากัน",
                    "pan-mismatch"))

    # ── กฎ 2: จานจากแบบ vs จานที่คำนวณจากความยาว ──
    ppr   = params.get("pans_per_row")
    rows  = params.get("pan_rows")
    barns = params.get("num_barns", 1) or 1
    computed = q_of("2093304100")
    if ppr and rows and computed:
        blueprint_pans = int(ppr) * int(rows) * int(barns)
        if blueprint_pans > 0:
            diff = abs(computed - blueprint_pans) / blueprint_pans
            if diff > _BLUEPRINT_TOLERANCE:
                flags.append(_flag(seq_of("2093304100"), "2093304100", "warn",
                    f"จานจากแบบ ({blueprint_pans:,}) ≠ ที่คำนวณจากความยาว ({computed:,}) "
                    f"— ตรวจ ความยาว / จำนวนแถว / จำนวนรู",
                    "blueprint-mismatch"))

    # ── กฎ 3: รหัสผูกตัวเลือก → ยืนยันรุ่น ──
    for c, why in _CHOICE_DEPENDENT.items():
        if c in by_code:
            flags.append(_flag(seq_of(c), c, "info", f"ยืนยันรหัสตรงรุ่น: {why}", "choice-dependent"))

    # ── กฎ 4: จำนวนผิดปกติ ──
    for it in items:
        qv = it.get("qty")
        if isinstance(qv, (int, float)) and qv < 0:
            flags.append(_flag(it.get("seq", 0), it.get("code"), "warn",
                "จำนวนติดลบ — ตรวจสูตร", "qty-range"))
    if q_of("2093304100") == 0:
        flags.append(_flag(seq_of("2093304100"), "2093304100", "warn",
            "จานอาหาร = 0 — ตรวจ ความยาว / แถว / จำนวนรู", "qty-range"))

    # ── Layer 2: watchlist + alias ──
    for it in items:
        c = str(it.get("code"))
        if c in WATCHLIST:
            w = WATCHLIST[c]
            flags.append(_flag(it.get("seq", 0), c,
                w.get("severity", "warn"), w.get("reason", "อยู่ใน watchlist"), "watchlist"))
        if c in CODE_ALIASES:
            a = CODE_ALIASES[c]
            flags.append(_flag(it.get("seq", 0), c, "warn",
                f"รหัสนี้อาจต้องเปลี่ยนเป็น {a.get('suggest', '?')} — {a.get('reason', '')}",
                "alias"))

    return flags


# ══════════════════════════════════════════════════════════════
#  Layer 1 — กฎอัตโนมัติ (ระบบน้ำ)
# ══════════════════════════════════════════════════════════════

def review_water(params: dict, items: list) -> list:
    """ตรวจ BOQ ระบบน้ำ — เน้น 'ท่อเมน 1"' (วัดจากแบบ) + บังคับเลือกจำนวนรู/ท่อ"""
    import farm_estimator as fe
    flags = []
    by_code = {}
    for it in items:
        by_code.setdefault(str(it.get("code")), []).append(it)

    # ── กฎ 1: ยังไม่เลือก "จำนวนรู/ท่อ" (nipple_holes) → ต้องเลือกก่อน export ──
    nh = params.get("nipple_holes")
    if nh in (None, "", 0, "0"):
        # แปะที่แถวท่อนิปเปิล ถ้าเจอ ไม่งั้น seq 0 (ยังโชว์ใน dialog)
        tube_codes = {c for (c, _d) in fe.NIPPLE_TUBE_HOLE_CODES.values()}
        seq = 0
        for it in items:
            if str(it.get("code")) in tube_codes:
                seq = it.get("seq", 0); break
        flags.append(_flag(seq, "nipple_holes", "warn",
            "ยังไม่เลือก 'จำนวนรู/ท่อ' — ต้องเลือกก่อน Export (หรืออ่านจากแบบแล้วใส่เอง)",
            "required-choice"))

    # ── กฎ 2: ท่อเมน 1" + อุปกรณ์ (ส้ม) → ต้องวัด/ยืนยันจากแบบ ──
    for it in items:
        c = str(it.get("code"))
        if c in fe.WATER_MAIN_PIPE_CODES:
            measured = "[กรอกจากแบบ]" in (it.get("note") or "")
            flags.append(_flag(it.get("seq", 0), c, "info",
                ("ท่อเมน 1\"/อุปกรณ์ — วัดระยะจากแบบ แล้วกรอกทับได้ (ถ้าไม่ไกลใช้ค่าสูตรได้)"
                 if not measured else "ท่อเมน 1\" — ใช้ค่าที่กรอกจากแบบแล้ว"),
                "measure-from-blueprint"))

    # ── จำนวนติดลบ ──
    for it in items:
        qv = it.get("qty")
        if isinstance(qv, (int, float)) and qv < 0:
            flags.append(_flag(it.get("seq", 0), it.get("code"), "warn",
                "จำนวนติดลบ — ตรวจสูตร", "qty-range"))

    # ── Layer 2: watchlist + alias ──
    for it in items:
        c = str(it.get("code"))
        if c in WATCHLIST:
            w = WATCHLIST[c]
            flags.append(_flag(it.get("seq", 0), c,
                w.get("severity", "warn"), w.get("reason", "อยู่ใน watchlist"), "watchlist"))
        if c in CODE_ALIASES:
            a = CODE_ALIASES[c]
            flags.append(_flag(it.get("seq", 0), c, "warn",
                f"รหัสนี้อาจต้องเปลี่ยนเป็น {a.get('suggest', '?')} — {a.get('reason', '')}", "alias"))

    return flags


# แผนที่ระบบ → ฟังก์ชันตรวจ (เผื่อขยายระบบอื่นในอนาคต)
REVIEWERS = {
    "food_equipment": review_food,
    "water": review_water,
}


def review_systems(params: dict, result: dict) -> dict:
    """รับ params + ผล preview (dict ระบบ→items) → คืน dict ระบบ→flags
    เฉพาะระบบที่มี reviewer เท่านั้น และเฉพาะที่มี flag"""
    out = {}
    for system, items in result.items():
        fn = REVIEWERS.get(system)
        if fn and isinstance(items, list):
            fl = fn(params, items)
            if fl:
                out[system] = fl
    return out
