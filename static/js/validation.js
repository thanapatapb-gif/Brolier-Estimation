/* ════════════════════════════════════════════════════════════════════
   validation.js — Phase 4a: Input Validation Panel
   ────────────────────────────────────────────────────────────────────
   • Pure read-only checks against `currentParams`
   • Independent of formulas.js / farm_estimator.py calc engine
   • Removable: deleting this file leaves app.js working (it null-checks
     window.runValidation before calling)
   • Detection map (PDF source tracking) is also exposed here
   ──────────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  // ─────────────────────────────────────────────
  // Rule library (12 starter rules — easy to extend)
  // ─────────────────────────────────────────────
  // Each rule: { id, severity, category, check, message, hint, targetInput, targetView }
  // - severity: 'error' (block export) | 'warn' | 'info'
  // - check(p): true means rule is TRIGGERED (i.e. there IS an issue)
  // - targetInput / targetView used by drawer "ไปแก้" jump action
  // ─────────────────────────────────────────────
  const RULES = [
    // ── Required core dimensions ──
    {
      id: 'width-required', severity: 'error', category: 'building',
      check: (p) => num(p.width) <= 0,
      message: 'ความกว้างโรงเรือนต้องมากกว่า 0',
      hint: 'ระบุความกว้างใน "ขนาดโรงเรือน"',
      targetInput: 'p-width', targetView: 'sys-food_equipment',
    },
    {
      id: 'length-required', severity: 'error', category: 'building',
      check: (p) => num(p.length) <= 0,
      message: 'ความยาวโรงเรือนต้องมากกว่า 0',
      hint: 'ระบุความยาวใน "ขนาดโรงเรือน"',
      targetInput: 'p-length', targetView: 'sys-food_equipment',
    },
    {
      id: 'num-barns-required', severity: 'error', category: 'building',
      check: (p) => num(p.num_barns) < 1,
      message: 'จำนวนโรงเรือนต้องอย่างน้อย 1',
      hint: 'ระบุจำนวนโรงเรือนใน "ขนาดโรงเรือน"',
      targetInput: 'p-barns', targetView: 'sys-food_equipment',
    },

    // ── Sanity bounds (warn only) ──
    {
      id: 'width-too-large', severity: 'warn', category: 'building',
      check: (p) => num(p.width) > 50,
      message: 'ความกว้าง > 50 ม. — สูงผิดปกติ ตรวจอีกครั้ง',
      hint: 'ความกว้างฟาร์มไก่เนื้อทั่วไปอยู่ที่ 12-15 ม.',
      targetInput: 'p-width', targetView: 'sys-food_equipment',
    },
    {
      id: 'length-too-large', severity: 'warn', category: 'building',
      check: (p) => num(p.length) > 200,
      message: 'ความยาว > 200 ม. — สูงผิดปกติ ตรวจอีกครั้ง',
      hint: 'ความยาวฟาร์มไก่เนื้อทั่วไปอยู่ที่ 100-160 ม.',
      targetInput: 'p-length', targetView: 'sys-food_equipment',
    },
    {
      id: 'num-barns-too-large', severity: 'warn', category: 'building',
      check: (p) => num(p.num_barns) > 20,
      message: `จำนวนโรงเรือน > 20 หลัง — สูงผิดปกติ`,
      hint: 'ตรวจสอบให้แน่ใจว่าใส่ค่าถูกต้อง',
      targetInput: 'p-barns', targetView: 'sys-food_equipment',
    },

    // ── Cross-field consistency ──
    {
      // จำนวนรู/ท่อ เปลี่ยนทุกโครงการ → ไม่มี default ต้องเลือก/กรอกเองก่อน Export
      id: 'nipple-holes-required', severity: 'error', category: 'water',
      check: (p) => num(p.nipple_lines) > 0 && num(p.nipple_holes) <= 0,
      message: 'ยังไม่ได้เลือก "จำนวนรู/ท่อ" (nipple ต่อท่อ 4 ม.)',
      hint: 'เลือกจำนวนรูในระบบน้ำ — ค่านี้เปลี่ยนทุกโครงการ ต้องอ่านจากแบบ',
      targetInput: null, targetView: 'sys-water',
    },
    {
      id: 'water-pair', severity: 'error', category: 'water',
      check: (p) => num(p.nipple_lines) > 0 && num(p.nipples_per_line) <= 0,
      message: 'มีไลน์ Nipple แต่ไม่ได้ระบุจำนวน Nipple/ไลน์',
      hint: 'ระบุ "Nipple ต่อไลน์" ในระบบน้ำ',
      targetInput: 'p-nipples-per-line', targetView: 'sys-water',
    },
    {
      id: 'food-pair', severity: 'error', category: 'food_equipment',
      check: (p) => num(p.pan_rows) > 0 && num(p.pans_per_row) <= 0,
      message: 'มีแถวจาน แต่ไม่ได้ระบุจำนวนจาน/แถว',
      hint: 'ระบุ "จาน/แถว" ในระบบอาหาร',
      targetInput: 'p-pans-per-row', targetView: 'sys-food_equipment',
    },
    {
      id: 'evap-side-pair', severity: 'error', category: 'evaporation',
      check: (p) => num(p.evap_sides) > 0 && num(p.evap_length_per_side) <= 0,
      message: 'มี PAD SIDE แต่ไม่ได้ระบุความยาว/ด้าน',
      hint: 'ระบุความยาว PAD ด้านข้างในระบบ Evap',
      targetInput: 'p-evap-length', targetView: 'sys-evaporation',
    },
    {
      id: 'evap-front-pair', severity: 'warn', category: 'evaporation',
      check: (p) => num(p.evap_sides_front) > 0 && num(p.evap_length_front) <= 0,
      message: 'มี PAD FRONT แต่ไม่ได้ระบุความยาว/ด้านหน้า',
      hint: 'ระบุความยาว PAD ด้านหน้าในระบบ Evap',
      targetInput: 'p-evap-length-front', targetView: 'sys-evaporation',
    },

    // ── Default sanity ──
    {
      id: 'hanger-spacing-zero', severity: 'warn', category: 'food_equipment',
      check: (p) => p.hanger_spacing !== undefined && num(p.hanger_spacing) <= 0,
      message: 'ช่วงห่างจุดแขวน = 0 — ระบบจะใช้ default 3 ม.',
      hint: 'ค่ามาตรฐานอยู่ที่ 3 ม.',
      targetInput: 'p-hanger-spacing', targetView: 'sys-food_equipment',
    },
    {
      id: 'no-system-input', severity: 'info', category: 'general',
      check: (p) => num(p.pan_rows) <= 0 && num(p.nipple_lines) <= 0
                 && num(p.num_fans) <= 0 && num(p.num_heaters) <= 0
                 && num(p.silo_ton) <= 0 && num(p.num_circ_fans) <= 0
                 && num(p.evap_sides) <= 0 && num(p.evap_sides_front) <= 0,
      message: 'ยังไม่มีข้อมูลระบบใดเลย',
      hint: 'อัพโหลด PDF หรือกรอกข้อมูลในระบบที่ต้องการ',
      targetInput: null, targetView: 'upload',
    },
  ];

  // ─────────────────────────────────────────────
  // Public: runValidation(params) → triggered rules
  // ─────────────────────────────────────────────
  function runValidation(params) {
    if (!params || typeof params !== 'object') return [];
    const triggered = [];
    for (const r of RULES) {
      try {
        if (r.check(params)) triggered.push(r);
      } catch (e) {
        // a buggy rule shouldn't break the whole panel
        console.warn('[validation] rule failed:', r.id, e);
      }
    }
    return triggered;
  }

  // ─────────────────────────────────────────────
  // PDF source tracking
  // ─────────────────────────────────────────────
  // PDF_FIELD_LABELS — display labels + ผูกกับ detection group
  // detect = ชื่อ flag ใน FarmDetection.to_dict() (farm_estimator.py)
  //   'dimensions' | 'food' | 'water' | 'fans' | 'heater'
  //   | 'silo' | 'circulation_fan' | 'evaporation'
  // ─────────────────────────────────────────────
  const PDF_FIELD_LABELS = {
    width:                { label: 'ความกว้างโรงเรือน',           unit: 'ม.',     icon: '📐', detect: 'dimensions' },
    length:               { label: 'ความยาวโรงเรือน',             unit: 'ม.',     icon: '📐', detect: 'dimensions' },
    height:               { label: 'ความสูงโรงเรือน',             unit: 'ม.',     icon: '📐', detect: 'dimensions' },
    num_barns:            { label: 'จำนวนโรงเรือน',               unit: 'หลัง',    icon: '🏠', detect: 'dimensions' },
    pan_rows:             { label: 'แถวจานอาหาร',                 unit: 'แถว',    icon: '🍽️', detect: 'food' },
    pans_per_row:         { label: 'จานต่อแถว',                   unit: 'จาน',    icon: '🍽️', detect: 'food' },
    nipple_lines:         { label: 'ไลน์ Nipple',                  unit: 'ไลน์',   icon: '💧', detect: 'water' },
    nipples_per_line:     { label: 'Nipple ต่อไลน์',               unit: 'ตัว',    icon: '💧', detect: 'water' },
    num_fans:             { label: 'จำนวนพัดลมหลัก',              unit: 'ตัว',    icon: '💨', detect: 'fans' },
    fan_size:             { label: 'ขนาดพัดลม',                   unit: 'นิ้ว',    icon: '💨', detect: 'fans' },
    num_heaters:          { label: 'Heater LB White',               unit: 'ตัว',    icon: '🔥', detect: 'heater' },
    num_main_gas:         { label: 'ชุดเมนแก๊ส',                   unit: 'ชุด',    icon: '🔥', detect: 'heater' },
    silo_ton:             { label: 'ขนาดไซโล',                     unit: 'ตัน',    icon: '🌾', detect: 'silo' },
    num_circ_fans:        { label: 'Circulation Fan',                unit: 'ตัว',    icon: '🌀', detect: 'circulation_fan' },
    evap_length_per_side: { label: 'ความยาว PAD ด้านข้าง',        unit: 'ม.',     icon: '❄️', detect: 'evaporation' },
    evap_length_front:    { label: 'ความยาว PAD ด้านหน้า',        unit: 'ม.',     icon: '❄️', detect: 'evaporation' },
    evap_sides:           { label: 'จำนวน PAD ด้านข้าง',          unit: 'ด้าน',    icon: '❄️', detect: 'evaporation' },
    evap_sides_front:     { label: 'จำนวน PAD ด้านหน้า',          unit: 'ด้าน',    icon: '❄️', detect: 'evaporation' },
    evap_angle:           { label: 'มุม PAD',                       unit: '',       icon: '❄️', detect: 'evaporation' },
  };

  // summarizePdfFields(params, detected)
  // ─────────────────────────────────────────────
  // กรองฟิลด์ตาม `detected` จาก backend (FarmDetection.to_dict())
  // เพื่อไม่ให้ค่า default ของ farm_estimator.py (เช่น num_heaters or 4)
  // ถูกแสดงผิดว่ามาจาก PDF
  //
  // ถ้า `detected` เป็น undefined / null → คืน [] (เช่นโหลดจาก history
  // ที่ไม่มี detection info — ถือว่าไม่มีข้อมูลจาก PDF)
  //
  // กฎ: ฟิลด์ใดจะแสดง ก็ต่อเมื่อ
  //   1. detected[meta.detect] === true
  //   2. ค่าใน params ไม่ใช่ 0/null/empty
  // ─────────────────────────────────────────────
  function summarizePdfFields(params, detected) {
    if (!params || typeof params !== 'object') return [];
    if (!detected || typeof detected !== 'object') return [];

    // ── smart-skip: ระบบที่ backend mark detected=true จาก keyword
    // เพียงอย่างเดียว แต่ไม่ได้ดึงตัวเลขจริง ๆ ออกมา ⟶ ถือว่าไม่นับ
    // (กันค่า default ของ FarmParams โผล่เป็น "จาก PDF")
    const evapHasNumber = num(params.evap_length_per_side) > 0
                       || num(params.evap_length_front) > 0;
    const circHasNumber = num(params.num_circ_fans) > 0;
    const skipDetect = new Set();
    // evap detect จาก keyword "Cooling Pad" → ถ้าไม่มีตัวเลขความยาว → กรองทิ้ง
    if (detected.evaporation && !evapHasNumber) skipDetect.add('evaporation');
    // circ_fan detect จาก keyword → ถ้าไม่มีจำนวนพัดลมจริง → กรองทิ้ง
    if (detected.circulation_fan && !circHasNumber) skipDetect.add('circulation_fan');

    const out = [];
    for (const [key, meta] of Object.entries(PDF_FIELD_LABELS)) {
      // 1. ระบบนี้ตรวจเจอจริงไหม?
      if (!detected[meta.detect]) continue;
      // 2. backend mark detect แต่ไม่มีตัวเลขจริง?
      if (skipDetect.has(meta.detect)) continue;
      // 3. ค่ามีอยู่จริง?
      const v = params[key];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v === 'number' && v === 0) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      out.push({ key, ...meta, value: v });
    }
    return out;
  }

  // ─────────────────────────────────────────────
  // Expose
  // ─────────────────────────────────────────────
  window.runValidation       = runValidation;
  window.VALIDATION_RULES    = RULES;
  window.PDF_FIELD_LABELS    = PDF_FIELD_LABELS;
  window.summarizePdfFields  = summarizePdfFields;
})();
