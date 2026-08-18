#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Flask Web App - Broiler Farm BOQ Estimator
"""

import os, io, math, tempfile
from flask import Flask, request, jsonify, send_file, render_template
from werkzeug.utils import secure_filename

# Reuse existing estimator logic
import farm_estimator as fe

# ระบบติดตามโครงการ (Project Tracking)
import db
import projects

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024  # 50MB
UPLOAD_FOLDER = os.path.join(os.path.dirname(__file__), 'uploads')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# init SQLite + register project-tracking blueprint
db.init_db()
db.init_app(app)
app.register_blueprint(projects.bp)


# ─── Routes ───────────────────────────────────────────────

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/upload', methods=['POST'])
def upload_pdf():
    """รับ PDF → ดึงข้อมูล → ส่ง JSON กลับ"""
    if 'file' not in request.files:
        return jsonify({'error': 'ไม่พบไฟล์'}), 400

    f = request.files['file']
    if not f.filename.lower().endswith('.pdf'):
        return jsonify({'error': 'รองรับเฉพาะไฟล์ PDF'}), 400

    # Save temp
    tmp_path = os.path.join(UPLOAD_FOLDER, secure_filename(f.filename))
    f.save(tmp_path)

    try:
        import time
        t0 = time.time()
        p, detected, debug = fe.extract_pdf_params(tmp_path, return_debug=True)
        dt = time.time() - t0
        print(f"[upload] {f.filename!r:40}  parsed in {dt:.2f}s  "
              f"pages={debug['total_pages']}  text_len={debug['text_length']}  "
              f"detected={detected.to_dict()}")
        # สรุป: ตรวจว่าเจออะไรบ้าง
        any_detected = any(detected.to_dict().values())
        payload = {
            'filename': f.filename,
            'params': params_to_dict(p),
            'detected': detected.to_dict(),
            'defaulted': debug.get('defaulted', {}),  # ฟิลด์ที่ใช้ค่า default (regex ไม่เจอ)
            'debug': debug,
            'any_detected': any_detected,
        }
        # แนะนำวิธีแก้ถ้าไม่พบอะไรเลย
        if not any_detected:
            if not debug['has_text_layer']:
                payload['hint'] = (
                    'PDF นี้ไม่มี text layer (อาจเป็นไฟล์สแกน/รูปภาพ) '
                    'ระบบอ่านข้อความไม่ได้ → ต้องใช้ PDF ที่ export จาก AutoCAD/Illustrator '
                    'หรือรันผ่าน OCR ก่อน'
                )
            else:
                missing = [k for k, v in debug['keywords_found'].items() if not v]
                payload['hint'] = (
                    f'อ่านข้อความได้ {debug["text_length"]} ตัวอักษร '
                    f'({debug["pages_scanned"]}/{debug["total_pages"]} หน้า) '
                    f'แต่ไม่พบคีย์เวิร์ด: {", ".join(missing) or "(none)"} '
                    f'— ดูช่อง debug ด้านล่างเพื่อเทียบข้อความ'
                )
        return jsonify(payload)
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        try: os.remove(tmp_path)
        except: pass


@app.route('/generate', methods=['POST'])
def generate_excel():
    """รับ params JSON → คำนวณ → ส่ง Excel กลับ"""
    data = request.get_json()
    if not data:
        return jsonify({'error': 'ไม่มีข้อมูล'}), 400

    try:
        p = dict_to_params(data)
        # include_systems: list ของระบบที่จะใส่ใน Excel
        # ถ้าไม่ส่งมา → ใส่ทุกระบบ (backward-compat)
        include = set(data.get('include_systems', ['food_equipment','water','silo','heater']))
        buf = io.BytesIO()
        generate_to_buffer(p, buf, include)
        buf.seek(0)

        fname = data.get('filename', 'farm').replace('.pdf', '')
        safe = "".join(c for c in fname if c.isalnum() or c in ' ._-')
        return send_file(
            buf,
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name=f'BOQ_{safe}.xlsx'
        )
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ─── Helpers ─────────────────────────────────────────────

def params_to_dict(p: fe.FarmParams) -> dict:
    return {
        'width':            p.width,
        'length':           p.length,
        'height':           p.height,
        'pan_rows':         p.pan_rows,
        'pans_per_row':     p.pans_per_row,
        'nipple_lines':     p.nipple_lines,
        'nipples_per_line': p.nipples_per_line,
        'num_fans':         p.num_fans,
        'num_heaters':      p.num_heaters,
        'silo_ton':         p.silo_ton,
        'num_barns':        p.num_barns,
        # ตัวแปรสูตรระบบอาหาร
        'hanger_spacing':   p.hanger_spacing,
        'holes_per_tube':   p.holes_per_tube,
        'auger_feet':       p.auger_feet,
        'hanger_type':      p.hanger_type,
        # ตัวแปรสูตรระบบน้ำ
        'nipple_holes':           p.nipple_holes,
        'nipple_hanger_spacing':  p.nipple_hanger_spacing,
        'water_overrides':        p.water_overrides,
        # ตัวแปรสูตรระบบ Heater
        'num_main_gas':           p.num_main_gas,
        'heater_model':           p.heater_model,
        # ตัวแปรสูตรระบบ Circulation Fan
        'num_circ_fans':          p.num_circ_fans,
        'circ_fan_model':         p.circ_fan_model,
        # ตัวแปรสูตรระบบ Main Exhaust Fan
        'fan_size':               p.fan_size,
        'fan_model':              p.fan_model,
        # ตัวแปรสูตรระบบ Evaporation (Wusen — อ้างอิง Evap data.xlsx)
        'evap_brand':             p.evap_brand,
        'evap_angle':             p.evap_angle,
        'evap_pad_length':        p.evap_pad_length,
        'evap_pad_color':         p.evap_pad_color,
        'evap_sides':             p.evap_sides,             # SIDE count
        'evap_length_per_side':   p.evap_length_per_side,   # SIDE length (m)
        'evap_sides_front':       p.evap_sides_front,       # FRONT count (ใหม่)
        'evap_length_front':      p.evap_length_front,      # FRONT length (ใหม่)
        'evap_pad_size':          p.evap_pad_size,          # (legacy)
        # ขนาดเฉพาะระบบ (0 = ใช้ค่าโรงเรือนหลัก)
        'food_length':   p.food_length,
        'food_width':    p.food_width,
        'food_height':   p.food_height,
        'water_length':  p.water_length,
        'water_width':   p.water_width,
        'water_height':  p.water_height,
        # computed
        'total_pans':       p.total_pans,
        'total_nipples':    p.total_nipples,
        'area':             p.area,
        'volume':           p.volume,
    }


def dict_to_params(d: dict) -> fe.FarmParams:
    return fe.FarmParams(
        width            = float(d.get('width', 18)),
        length           = float(d.get('length', 120)),
        height           = float(d.get('height', 2.4)),
        pan_rows         = int(d.get('pan_rows', 4)),
        pans_per_row     = int(d.get('pans_per_row', 160)),
        nipple_lines     = int(d.get('nipple_lines', 6)),
        nipples_per_line = int(d.get('nipples_per_line', 400)),
        num_fans         = int(d.get('num_fans', 14)),
        num_heaters      = int(d.get('num_heaters', 4)),
        silo_ton         = float(d.get('silo_ton', 10)),
        num_barns        = int(d.get('num_barns', 1)),
        hanger_spacing   = float(d.get('hanger_spacing', 3.0)),
        holes_per_tube   = int(d.get('holes_per_tube', 5)),
        auger_feet       = int(d.get('auger_feet', 385)),
        hanger_type      = str(d.get('hanger_type', 'plate')),
        nipple_holes            = int(d.get('nipple_holes', 18) or 18),
        nipple_hanger_spacing   = float(d.get('nipple_hanger_spacing', 4.0)),
        water_overrides         = dict(d.get('water_overrides') or {}),
        num_main_gas            = int(d.get('num_main_gas', 1) or 1),
        heater_model            = str(d.get('heater_model', 'AW250')),
        num_circ_fans           = int(d.get('num_circ_fans', 0) or 0),
        circ_fan_model          = str(d.get('circ_fan_model', '') or ''),
        fan_size                = str(d.get('fan_size', '50') or '50'),
        fan_model               = str(d.get('fan_model', '2010710057F') or '2010710057F'),
        evap_brand              = str(d.get('evap_brand', '') or ''),
        evap_angle              = str(d.get('evap_angle', '45/45') or '45/45'),
        evap_pad_length         = int(d.get('evap_pad_length', 1830) or 1830),
        evap_pad_color          = str(d.get('evap_pad_color', 'BROWN') or 'BROWN').upper(),
        evap_sides              = int(d.get('evap_sides', 2) or 0),
        evap_length_per_side    = float(d.get('evap_length_per_side', 0) or 0),
        evap_sides_front        = int(d.get('evap_sides_front', 0) or 0),
        evap_length_front       = float(d.get('evap_length_front', 0) or 0),
        evap_pad_size           = str(d.get('evap_pad_size', '1800x600x150') or '1800x600x150'),
        food_length    = float(d.get('food_length',   0) or 0),
        food_width     = float(d.get('food_width',    0) or 0),
        food_height    = float(d.get('food_height',   0) or 0),
        water_length   = float(d.get('water_length',  0) or 0),
        water_width    = float(d.get('water_width',   0) or 0),
        water_height   = float(d.get('water_height',  0) or 0),
    )


def generate_to_buffer(p: fe.FarmParams, buf: io.BytesIO, include: set = None):
    """Generate Excel into a BytesIO buffer.
    include: set ของ keys ระบบที่ต้องการ — None = ทุกระบบ
    Keys: 'food_equipment', 'food_electrical', 'water', 'silo', 'heater'
    """
    import openpyxl
    if include is None:
        include = {'food_equipment', 'water', 'silo', 'heater'}

    wb = openpyxl.Workbook()

    # ชีทสรุปมีเสมอ
    ws0 = wb.active
    ws0.title = "สรุป"
    fe.write_summary(ws0, p)

    if 'food_equipment' in include:
        Lf    = p.L_food
        # ท่อ/แถว = ceil(ยาว ÷ 12ฟุต)  (ให้ตรงกับ calc_food_system REV.1)
        T_f   = max(1, math.ceil(Lf / fe.TUBE_LENGTH_M))
        hg_f  = math.ceil(((Lf / p.hanger_spacing) + 3) * p.pan_rows * p.num_barns)
        spr_f = math.ceil(Lf / 30) * p.pan_rows * p.num_barns + p.num_barns
        tube_code, _   = fe.TUBE_HOLE_CODES.get(p.holes_per_tube, fe.TUBE_HOLE_CODES[5])
        auger_code, _  = fe.AUGER_CODES.get(p.auger_feet, fe.AUGER_CODES[385])
        hanger_label   = ("แผ่นแขวนรอก 4.5 ซม. (2120201002)"
                          if p.hanger_type == "plate"
                          else "ตะขอเกลียวปล่อย 3\" #16 (2120408000)")
        ws1   = wb.create_sheet("อาหาร - อุปกรณ์")
        fe.write_system_sheet(ws1,
            f"ระบบให้อาหารแบบจาน KPI  {p.pan_rows} แถว  (ใช้มอเตอร์เกียร์)",
            [("ความยาวไลน์อาหาร",     f"{Lf} ม."),
             ("ความกว้างไลน์อาหาร",   f"{p.W_food} ม."),
             ("ความสูงไลน์อาหาร",     f"{p.H_food} ม."),
             ("จำนวนแถว",              f"{p.pan_rows} แถว"),
             ("รูต่อท่อ 12 ฟุต",       f"{p.holes_per_tube} รู  ({tube_code})"),
             ("ช่วงห่างจุดแขวน",       f"{p.hanger_spacing} ม."),
             ("สกรูเกลียว",            f"{p.auger_feet} ฟุต/ม้วน  ({auger_code})"),
             ("ชนิดจุดแขวน",            hanger_label),
             ("จำนวนท่อส่งอาหาร/แถว", f"{T_f} เส้น"),
             ("จำนวนจุดแขวนทั้งหมด",  f"{hg_f} จุด"),
             ("สปริงดึงสลิง",          f"{spr_f} ตัว"),
             ("จำนวนจานรวม",           f"{p.total_pans} จาน")],
            fe.calc_food_system(p))

    if 'water' in include:
        Lw      = p.L_water
        holes_n = max(1, int(p.nipple_holes or 12))
        sp_w    = p.nipple_hanger_spacing or 4.0
        # ท่อ/ไลน์ = ROUNDUP(ความยาว÷4.064) — คำนวณจากความยาวล้วน ไม่ขึ้นกับจำนวนรู
        T12     = math.ceil(Lw / 4.064) if Lw > 0 else 0
        hg_w    = (math.floor(Lw / sp_w) + 3) * p.nipple_lines * p.num_barns
        Ybar    = math.ceil(Lw / 3)
        nip_code, _ = fe.NIPPLE_TUBE_HOLE_CODES.get(
            holes_n, fe.NIPPLE_TUBE_HOLE_CODES[12])
        ws3 = wb.create_sheet("น้ำ - Nipple")
        fe.write_system_sheet(ws3,
            f"ระบบให้น้ำไก่แบบนิปเปิ้ล KPI  {p.nipple_lines} ไลน์",
            [("ความยาวไลน์น้ำ",         f"{Lw} ม."),
             ("ความกว้างไลน์น้ำ",       f"{p.W_water} ม."),
             ("ความสูงไลน์น้ำ",         f"{p.H_water} ม."),
             ("จำนวนไลน์น้ำ",           f"{p.nipple_lines} ไลน์"),
             ("รูต่อท่อ 4 ม.",          f"{holes_n} รู  ({nip_code})"),
             ("ช่วงห่างจุดแขวน",         f"{sp_w} ม."),
             ("จำนวนท่อ/ไลน์ (ROUNDUP L÷4.064)", f"{T12} เส้น"),
             ("จำนวนแกน Y-BAR/ไลน์",     f"{Ybar} เส้น"),
             ("จำนวนจุดแขวนทั้งหมด",     f"{hg_w} จุด"),
             ("รวม Nipple",              f"{p.total_nipples} ตัว")],
            fe.calc_water_system(p))

    if 'silo' in include:
        Td   = max(3, math.ceil(p.length / 24))
        ws4  = wb.create_sheet("สกรู + ไซโล")
        fe.write_system_sheet(ws4,
            f"ระบบสกรู 90 + ไซโล FIBER GLASS  {p.silo_ton} ตัน",
            [("ความยาวสกรูเกลียว", f"{p.length} ม."),
             ("จำนวน T-drop", f"{Td} ชุด"),
             ("จำนวนไซโล", f"1 ลูก ({p.silo_ton} ตัน)")],
            fe.calc_silo_system(p))

    if 'heater' in include:
        h_code, h_desc, h_kw = fe.HEATER_MODEL_CODES.get(
            p.heater_model, fe.HEATER_MODEL_CODES["AW250"])
        ws5  = wb.create_sheet("Heater LB White")
        fe.write_system_sheet(ws5,
            f"ระบบให้ความร้อน L.B. WHITE  {p.num_heaters} ชุด",
            [("รุ่น Heater",          f"AW250AHPE110147  ({h_code})"),
             ("จำนวน L.B. WHITE",     f"{p.num_heaters} ตัว"),
             ("กำลังความร้อน/ตัว",    f"{h_kw:.1f} kW"),
             ("กำลังความร้อนรวม",     f"{p.num_heaters*h_kw:.0f} kW"),
             ("จำนวนชุดเมนแก๊ส",      f"{p.num_main_gas} ชุด"),
             ("จำนวนโรงเรือน",        f"{p.num_barns} หลัง")],
            fe.calc_heater_system(p))

    if 'circulation_fan' in include:
        cf_items = fe.calc_circulation_fan_system(p)
        if cf_items:
            cf_code, cf_desc = fe.CIRC_FAN_MODEL_CODES.get(
                p.circ_fan_model, fe.CIRC_FAN_MODEL_CODES["18inch"])
            ws_cf = wb.create_sheet("Circulation Fan")
            fe.write_system_sheet(ws_cf,
                f"ระบบพัดลมหมุนเวียน Circulation Fan  {p.num_circ_fans} ตัว",
                [("รุ่นพัดลม",           f"{cf_code}"),
                 ("จำนวนพัดลม",          f"{p.num_circ_fans} ตัว")],
                cf_items)

    if 'fan' in include:
        fan_items = fe.calc_fan_system(p)
        if fan_items:
            fm_desc, fm_size = fe.FAN_MODEL_CODES.get(
                p.fan_model, fe.FAN_MODEL_CODES["2010710057F"])
            ws_fan = wb.create_sheet("พัดลม Main Fan")
            fe.write_system_sheet(ws_fan,
                f'ระบบพัดลมหลัก Main Exhaust Fan  {p.num_fans} ตัว × {p.num_barns} หลัง',
                [("ขนาดพัดลม",           f'{fm_size}"'),
                 ("รุ่นพัดลม",            f"{p.fan_model}"),
                 ("จำนวนพัดลม/หลัง",       f"{p.num_fans} ตัว"),
                 ("จำนวนโรงเรือน",         f"{p.num_barns} หลัง")],
                fan_items)

    if 'evaporation' in include:
        ev_items = fe.calc_evap_system(p)
        if ev_items:
            brand_label = {'wusen': 'Wusen', 'ksp': 'KSP'}.get(p.evap_brand, p.evap_brand or '-')
            ws_ev = wb.create_sheet("Evaporation")
            # พื้นที่รวม = (L_side × N_side + L_front × N_front) × 1.83
            total_L = (p.evap_length_per_side * p.evap_sides) + (p.evap_length_front * p.evap_sides_front)
            total_area = total_L * 1.83
            side_label  = f"{p.evap_sides} × {p.evap_length_per_side:g} ม." if p.evap_sides > 0 else "—"
            front_label = f"{p.evap_sides_front} × {p.evap_length_front:g} ม." if p.evap_sides_front > 0 else "—"
            fe.write_system_sheet(ws_ev,
                f"ระบบ Evaporation Cooling Pad  {brand_label}  SIDE={side_label}  FRONT={front_label}",
                [("แบรนด์",                f"{brand_label}"),
                 ("มุม PAD (Angle)",        f"{p.evap_angle}"),
                 ("ความยาว PAD/แผ่น",       f"{p.evap_pad_length} mm"),
                 ("สี PAD",                 f"{p.evap_pad_color}"),
                 ("PAD SIDE",              side_label),
                 ("PAD FRONT",             front_label),
                 ("พื้นที่รวม",               f"{total_area:g} ตร.ม.")],
                ev_items)

    wb.save(buf)


@app.route('/preview', methods=['POST'])
def preview_boq():
    """คืน JSON รายการอุปกรณ์+จำนวนทุกระบบ สำหรับ live preview บนหน้าเว็บ"""
    data = request.get_json()
    if not data:
        return jsonify({'error': 'ไม่มีข้อมูล'}), 400
    try:
        p = dict_to_params(data)
        include = set(data.get('include_systems',
                      ['food_equipment', 'water', 'silo', 'heater']))

        # รายการที่ไม่แสดงใน preview (แต่ยังออกใน Excel BOQ)
        HIDDEN_CODES_IN_PREVIEW = {'2091904000'}  # สปริงดึงสลิง

        def to_list(items, hide_codes=None):
            hide_codes = hide_codes or set()
            return [{'seq': it.seq, 'code': it.code, 'desc': it.description,
                     'qty': int(it.qty), 'unit': it.unit, 'note': it.note}
                    for it in items
                    if str(it.code) not in hide_codes]

        result = {}
        if 'food_equipment'  in include: result['food_equipment']  = to_list(fe.calc_food_system(p), HIDDEN_CODES_IN_PREVIEW)
        if 'food_electrical' in include: result['food_electrical'] = to_list(fe.calc_food_electrical(p))
        if 'water'           in include: result['water']           = to_list(fe.calc_water_system(p))
        if 'silo'            in include: result['silo']            = to_list(fe.calc_silo_system(p))
        if 'heater'          in include: result['heater']          = to_list(fe.calc_heater_system(p))
        if 'circulation_fan' in include: result['circulation_fan'] = to_list(fe.calc_circulation_fan_system(p))
        if 'fan'             in include: result['fan']             = to_list(fe.calc_fan_system(p))
        if 'evaporation'     in include: result['evaporation']     = to_list(fe.calc_evap_system(p))

        # ── ด่านตรวจ (soft): แนบ flags ต่อระบบ (ตอนนี้: ระบบอาหาร) ──
        try:
            import review_rules
            review = review_rules.review_systems(data, result)
            if review:
                result['review'] = review   # frontend อ่านจาก previewData.review (ไม่ถือเป็นระบบ)
        except Exception as _re:
            print(f"[review] skipped: {_re}")

        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/formulas', methods=['GET'])
def formulas_catalog():
    """คืน catalog (รหัส/ชื่อ/หน่วย/สูตร/ตัวเลือก) สำหรับแท็บฐานข้อมูลสูตร
    — derive จาก farm_estimator (single source) ดู formula_catalog.py"""
    try:
        import formula_catalog
        return jsonify(formula_catalog.build_catalog())
    except Exception as e:
        return jsonify({'error': str(e)}), 500


if __name__ == '__main__':
    print("Starting Farm BOQ Estimator Web App...")
    print("Open browser: http://localhost:5000")
    app.run(debug=False, host='0.0.0.0', port=5000)
