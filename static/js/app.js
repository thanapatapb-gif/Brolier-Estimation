/* ══════════════════════════════════════════
   Broiler Farm BOQ - Frontend Logic
   ══════════════════════════════════════════ */

// ─── State ───────────────────────────────────
let currentFilename       = '';
let currentParams         = null;
let currentDetection      = null;  // FarmDetection.to_dict() จาก backend — gate PDF Summary
let userEditedAfterUpload = false; // true หลัง user แก้ input ใด ๆ — ปลดล็อค BOQ
// ระบบที่ user ลงมือกรอก/คลิกเองหลัง upload — autoTick ทำงานเฉพาะระบบในเซตนี้
// (กัน autoTick re-tick หลัง user untick เอง โดย backend default เช่น num_heaters=4)
const userTouchedSystems = new Set();
// ระบบที่ user คลิก checkbox เอง (tick/untick) — autoTick ไม่ override
const userControlledChecks = new Set();
// จำนวน "ท่อเมนน้ำ 1" + อุปกรณ์" ที่วัดจากแบบแล้วกรอกทับค่าสูตร  {รหัส: จำนวน}
// (รายการไฮไลต์ส้มใน Drinking REV.0 — คำนวณตามระยะไม่ได้ ต้องวัดจากแบบ)
let waterOverrides = {};

// ─── Silent-default gate (Fix #1) ─────────────────────────────────
// ฟิลด์ที่ backend ใช้ค่า default (regex อ่านจากแบบไม่เจอ) — ล็อก BOQ
// จนกว่า user จะแก้/ยืนยันรายตัว เพื่อกันใบเสนอราคาที่ตัวเลขเป็นค่าปลอม
let currentDefaulted    = null;        // {field: bool} จาก /upload
const confirmedDefaults = new Set();   // ฟิลด์ที่ user ยืนยันแล้ว (แก้เอง/กดยืนยัน)

// ฟิลด์ default → ระบบที่เกี่ยวข้อง (scope: ล็อกเฉพาะระบบที่อยู่ใน BOQ)
const DEFAULT_FIELD_SYSTEM = {
  width: 'dimensions', length: 'dimensions', height: 'dimensions',
  pan_rows: 'food_equipment', pans_per_row: 'food_equipment',
  nipple_lines: 'water', nipples_per_line: 'water',
  num_fans: 'fan', num_heaters: 'heater', silo_ton: 'silo',
  num_circ_fans: 'circulation_fan',
  evap_length_per_side: 'evaporation', evap_sides: 'evaporation', evap_angle: 'evaporation',
};

// ระบบนี้ "ใช้งานจริง" หรือไม่ — circ/evap เป็น opt-in (ค่า default = ปิด)
// จึงไม่ควรล็อกถ้ายังไม่ได้เปิดใช้จริง (กัน false-lock บนแบบที่ปกติ)
function systemActive(sys, p) {
  p = p || {};
  if (sys === 'circulation_fan') return Number(p.num_circ_fans) > 0 && !!p.circ_fan_model;
  if (sys === 'evaporation') return !!p.evap_brand
        && (Number(p.evap_length_per_side) > 0 || Number(p.evap_length_front) > 0);
  return true;  // dimensions + ระบบหลักอื่น ๆ ถือว่า active เมื่อถูกเลือก
}

// ฟิลด์ที่ยัง "เป็น default + ยังไม่ยืนยัน" และอยู่ในระบบที่จะออก BOQ จริง
function pendingDefaultFields(includeSystems) {
  if (!currentDefaulted) return [];
  const inc = new Set(includeSystems || []);
  const p = getLiveParams();
  const out = [];
  for (const [field, isDef] of Object.entries(currentDefaulted)) {
    if (!isDef || confirmedDefaults.has(field)) continue;
    const sys = DEFAULT_FIELD_SYSTEM[field] || 'dimensions';
    if (sys === 'dimensions') { out.push(field); continue; }
    if (inc.has(sys) && systemActive(sys, p)) out.push(field);
  }
  return out;
}

// ทำ/ล้างเครื่องหมายช่อง input ที่เป็นค่า default (ยังไม่ยืนยัน)
function markDefaultInputs() {
  Object.entries(inputs).forEach(([key, el]) => {
    if (!el) return;
    const isDef = !!(currentDefaulted && currentDefaulted[key] && !confirmedDefaults.has(key));
    el.classList.toggle('is-defaulted', isDef);
    if (isDef) el.title = '⚠ ค่าเริ่มต้น — ระบบอ่านจากแบบไม่ได้ กรุณาตรวจสอบ/แก้ไขแล้วยืนยัน';
    else if (typeof el.title === 'string' && el.title.startsWith('⚠ ค่าเริ่มต้น')) el.title = '';
  });
}

// ยืนยันฟิลด์เดียว (เรียกเมื่อ user แก้ค่าฟิลด์นั้นเอง)
function confirmDefault(field) {
  if (currentDefaulted && currentDefaulted[field] && !confirmedDefaults.has(field)) {
    confirmedDefaults.add(field);
    markDefaultInputs();
    schedulePreview(150);
  }
}

// ยืนยันค่าเริ่มต้นทั้งหมด (ปุ่มในข้อความ "BOQ ถูกล็อก")
function confirmAllDefaults() {
  if (currentDefaulted) {
    Object.keys(currentDefaulted).forEach(f => {
      if (currentDefaulted[f]) confirmedDefaults.add(f);
    });
  }
  markDefaultInputs();
  fetchPreview();
}

// ─── Map: input id / choice group → ระบบที่เกี่ยวข้อง ────────────────
// ใช้เพื่อ track ว่า user ลงมือกรอก field ของระบบไหน
const INPUT_TO_SYSTEM = {
  // food_equipment
  'p-pan-rows':         'food_equipment',
  'p-pans-per-row':     'food_equipment',
  'p-food-width':       'food_equipment',
  'p-food-length':      'food_equipment',
  'p-food-height':      'food_equipment',
  'p-hanger-spacing':   'food_equipment',
  // water
  'p-nipple-lines':         'water',
  'p-nipples-per-line':     'water',
  'p-water-width':          'water',
  'p-water-length':         'water',
  'p-water-height':         'water',
  'p-nipple-hanger-spacing':'water',
  // fan (main)
  'p-fans':       'fan',
  'p-fans-main':  'fan',
  'p-fan-model':  'fan',
  // heater
  'p-heaters':       'heater',
  'p-num-main-gas':  'heater',
  // silo
  'p-silo':       'silo',
  // circulation fan
  'p-circ-fans':  'circulation_fan',
  // evaporation
  'p-evap-length':       'evaporation',
  'p-evap-length-front': 'evaporation',
  // dimensions (width/length/height/barns) → ไม่ผูกกับระบบใด (ใช้ทุกระบบ)
};
const CHOICE_TO_SYSTEM = {
  holes_per_tube:   'food_equipment',
  auger_feet:       'food_equipment',
  hanger_type:      'food_equipment',
  nipple_holes:     'water',
  fan_size:         'fan',
  circ_fan_model:   'circulation_fan',
  evap_brand:       'evaporation',
  evap_angle:       'evaporation',
  evap_pad_length:  'evaporation',
  evap_pad_color:   'evaporation',
  evap_sides:       'evaporation',
  evap_sides_front: 'evaporation',
};

// ─── Sample / Demo data ───────────────────────
const SAMPLE_PARAMS = {
  width:            18.25,
  length:           131,
  height:           2.4,
  pan_rows:         5,
  pans_per_row:     178,
  nipple_lines:     6,
  nipples_per_line: 394,
  num_fans:         14,
  num_heaters:      4,
  silo_ton:         10,
  num_barns:        1,
  nipple_holes:           18,
  nipple_hanger_spacing:  3,
};

// ─── DOM Refs ─────────────────────────────────
const dropZone      = document.getElementById('drop-zone');
const dropIdle      = document.getElementById('drop-idle');
const dropLoading   = document.getElementById('drop-loading');
const fileInput     = document.getElementById('file-input');
const uploadError   = document.getElementById('upload-error');
const sectionDetect = document.getElementById('section-detection');
const sectionParams = document.getElementById('section-params');
const sectionPreview = document.getElementById('section-preview');
const sectionDl     = document.getElementById('section-download');
const fileBadge     = document.getElementById('file-badge');
const btnDownload   = document.getElementById('btn-download');
const btnReset      = document.getElementById('btn-reset');
const btnDemo       = document.getElementById('btn-demo');
const dlLoading     = document.getElementById('download-loading');

// ─── Param input refs ────────────────────────
const inputs = {
  width:            document.getElementById('p-width'),
  length:           document.getElementById('p-length'),
  height:           document.getElementById('p-height'),
  pan_rows:         document.getElementById('p-pan-rows'),
  pans_per_row:     document.getElementById('p-pans-per-row'),
  nipple_lines:     document.getElementById('p-nipple-lines'),
  nipples_per_line: document.getElementById('p-nipples-per-line'),
  num_fans:         document.getElementById('p-fans'),
  num_heaters:      document.getElementById('p-heaters'),
  silo_ton:         document.getElementById('p-silo'),
  num_barns:        document.getElementById('p-barns'),
  hanger_spacing:   document.getElementById('p-hanger-spacing'),
  nipple_hanger_spacing: document.getElementById('p-nipple-hanger-spacing'),
  num_main_gas:     document.getElementById('p-num-main-gas'),
  num_circ_fans:    document.getElementById('p-circ-fans'),
  evap_length_per_side: document.getElementById('p-evap-length'),
  evap_length_front:    document.getElementById('p-evap-length-front'),
  // ขนาดเฉพาะระบบ — ว่าง = ใช้ค่าหลัก
  food_width:       document.getElementById('p-food-width'),
  food_length:      document.getElementById('p-food-length'),
  food_height:      document.getElementById('p-food-height'),
  water_width:      document.getElementById('p-water-width'),
  water_length:     document.getElementById('p-water-length'),
  water_height:     document.getElementById('p-water-height'),
};

// ฟิลด์ที่ส่งเป็น 0 ถ้าว่าง (override-style)
const NULLABLE_DIM_FIELDS = new Set([
  'food_width','food_length','food_height',
  'water_width','water_length','water_height',
]);

// แมพ จำนวนรู → รหัส (sync กับ NIPPLE_TUBE_HOLE_CODES ใน farm_estimator.py)
// รหัสสินค้าท่อพีวีซีเหลี่ยม 1/2"x4064 มม. — อ้างอิง Data base.xlsx (Water data base)
const NIPPLE_HOLE_CODES = {
   8: '2100101013',
   9: '2100101001',
  10: '2100101003',
  12: '2100101007',
  14: '2100101007',
  16: '2100101014',
  18: '2100101054',   // ตาม Drinking REV.0
  20: '2100101101',
};

// ─── Choice button state ──────────────────────
let choiceValues = {
  holes_per_tube:  5,
  auger_feet:      385,
  hanger_type:     'plate',
  nipple_holes:    '',   // ยังไม่เลือก — ต้องเลือกก่อน BOQ จะสร้าง (เปลี่ยนทุกโครงการ)
  // (ดู waterOverrides ด้านล่าง — เก็บจำนวนท่อเมน 1" ที่วัดจากแบบ)
  circ_fan_model:  '',   // ยังไม่เลือก — ต้องเลือกก่อน BOQ จะสร้าง
  evap_brand:      '',   // '' | 'wusen' | 'ksp' — ต้องเลือกก่อน BOQ จะสร้าง
  evap_angle:      '45/45',
  evap_pad_length: 1830,     // 1830 | 2030
  evap_pad_color:  'BROWN',  // 'BROWN' | 'BLACK'
  evap_sides:      2,        // PAD SIDE count (0-4)
  evap_sides_front: 0,       // PAD FRONT count (0-2)
  fan_size:        '50',     // '50' | '54' | '56' | '57'
  fan_model:       '2010710057F',
};

// groups ที่ค่าเป็น string (ไม่ต้อง parse เป็น Number)
const STRING_CHOICE_GROUPS = new Set([
  'hanger_type', 'circ_fan_model', 'evap_brand', 'evap_angle', 'evap_pad_color',
  'fan_size', 'fan_model'
]);

// ─── Fan model catalog — keyed by size ──────────
// Source: Formula/Data base.xlsx (Fan data base)
const FAN_MODELS_BY_SIZE = {
  '50': [
    { code: '2010710057F', label: '50" PP AC Mech Damper 1.8kW (ZP-50-1.8ACS-125)' },
    { code: '2010710052F', label: '50" PP AC Electric Damper 1.8kW (ZP50-2-1.8YSP)' },
    { code: '2010710055F', label: '50" PP EC Direct Drive 1.5kW (ZP-50-1.5ECS-100)' },
  ],
  '54': [
    { code: '2010710073F', label: '54" FP PVC Shutter Belt AC 1.5kW (ZBB54)' },
  ],
  '56': [
    { code: '2010710026',  label: '56" Fiberglass EC Genteq (AGRIFAN 56")' },
  ],
  '57': [
    { code: '2010710056F', label: '57" Fiberglass EC Direct Drive 2.2kW (ZP-57)' },
  ],
};

function populateFanModelSelect(size) {
  const sel = document.getElementById('p-fan-model');
  if (!sel) return;
  const models = FAN_MODELS_BY_SIZE[size] || FAN_MODELS_BY_SIZE['50'];
  const prev = choiceValues.fan_model;
  sel.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.code;
    opt.textContent = m.label;
    sel.appendChild(opt);
  });
  // ถ้ารุ่นเดิมยังอยู่ในขนาดใหม่ ก็ใช้ต่อ, ไม่งั้นเลือกตัวแรก
  const keep = models.find(m => m.code === prev);
  sel.value = keep ? prev : models[0].code;
  choiceValues.fan_model = sel.value;
  updateFanHint();
}

function updateFanHint() {
  const hint = document.getElementById('fan-model-hint');
  if (hint) hint.textContent = `รหัส: ${choiceValues.fan_model}`;
  // Cabinet ratio preview
  const inp = document.getElementById('p-fans-main');
  const F = parseInt(inp?.value) || 0;
  const cabHint = document.getElementById('fan-cabinet-hint');
  if (!cabHint) return;
  if (F <= 0) { cabHint.textContent = '—'; return; }
  const RATIOS = [3, 8, 10, 12, 15];
  const CAB = {
     3: '2040128001', 8: '2040118006', 10: '2040118003',
    12: '2040118004', 15: '2040118002',
  };
  let exact = RATIOS.includes(F);
  let matched = exact ? F : (RATIOS.find(r => r >= F) ?? RATIOS[RATIOS.length-1]);
  const code = CAB[matched];
  const qty  = Math.ceil(F / matched);
  cabHint.textContent = exact
    ? `ตู้ควบคุม ${code} (1:${matched}) × ${qty} ชุด/หลัง`
    : `⚠️ ต้องการ 1:${F} แต่ใช้ 1:${matched} (${code}) × ${qty} ชุด/หลัง * Used for quotation purposes only`;
  cabHint.style.color = exact ? 'var(--gray-600)' : 'var(--orange, #C88E3A)';
}

// wire up all choice buttons
document.querySelectorAll('.choice-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const group = btn.dataset.group;
    const raw   = btn.dataset.val;
    const val   = STRING_CHOICE_GROUPS.has(group) ? raw : Number(raw);
    choiceValues[group] = val;
    confirmDefault(group);   // เลือก choice เอง = ยืนยันค่า default (เช่น evap_sides/evap_angle)
    // mark active in group
    document.querySelectorAll(`.choice-btn[data-group="${group}"]`)
      .forEach(b => b.classList.toggle('active', b === btn));
    // Fan size change → repopulate model dropdown
    if (group === 'fan_size') populateFanModelSelect(raw);
    updateComputed();
    schedulePreview(100);
  });
});

// Fan model select change
document.addEventListener('DOMContentLoaded', () => {
  const sel = document.getElementById('p-fan-model');
  if (sel) {
    populateFanModelSelect(choiceValues.fan_size);
    sel.addEventListener('change', () => {
      choiceValues.fan_model = sel.value;
      updateFanHint();
      schedulePreview(100);
    });
  }
  const fansMain = document.getElementById('p-fans-main');
  const fansLegacy = document.getElementById('p-fans');
  if (fansMain && fansLegacy) {
    // two-way sync: Main Fan card ↔ Other Systems card
    fansMain.addEventListener('input', () => {
      fansLegacy.value = fansMain.value;
      updateFanHint();
      schedulePreview(200);
    });
    fansLegacy.addEventListener('input', () => {
      fansMain.value = fansLegacy.value;
      updateFanHint();
    });
  }
});

// ─── Upload flow ──────────────────────────────

dropZone.addEventListener('click', (e) => {
  // Don't trigger file picker when clicking a button or label
  if (e.target.closest('button') || e.target.closest('label')) return;
  if (e.target === dropZone || dropIdle.contains(e.target)) {
    fileInput.click();
  }
});

fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

// Drag & drop
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const f = e.dataTransfer.files[0];
  if (f) handleFile(f);
});

async function handleFile(file) {
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    showError('รองรับเฉพาะไฟล์ .pdf เท่านั้น');
    return;
  }

  hideError();
  setLoading(true);

  const form = new FormData();
  form.append('file', file);

  try {
    const res = await fetch('/upload', { method: 'POST', body: form });
    const data = await res.json();

    if (!res.ok || data.error) {
      showError(data.error || 'เกิดข้อผิดพลาด');
      setLoading(false);
      return;
    }

    currentFilename       = data.filename;
    currentParams         = data.params;
    currentDetection      = data.detected || null;
    currentDefaulted      = data.defaulted || null;  // ฟิลด์ที่อ่านไม่ได้ → ใช้ default
    confirmedDefaults.clear();        // upload ใหม่ → ยังไม่ยืนยันค่า default ใด
    userEditedAfterUpload = false;  // upload ใหม่ → ล็อก BOQ ถ้า validation ไม่ผ่าน
    userTouchedSystems.clear();      // upload ใหม่ → user ยังไม่ได้แตะระบบใด
    userControlledChecks.clear();    // reset checkbox-control state

    fillParams(data.params);
    updateComputed();
    markDefaultInputs();             // ไฮไลต์ช่องที่เป็นค่า default

    if (data.detected) applyDetection(data.detected);

    // sync PDF Summary + Validation badge ทันทีหลัง upload
    if (typeof refreshPdfSummary === 'function') refreshPdfSummary();
    if (typeof refreshValidation === 'function') refreshValidation();

    fileBadge.innerHTML = `📄 ${data.filename}`;
    sectionDetect.classList.remove('hidden');
    sectionParams.classList.remove('hidden');
    sectionPreview.classList.remove('hidden');
    sectionDl.classList.remove('hidden');
    setLoading(false);

    // ── Debug panel: ถ้า upload แล้วไม่เจอระบบใดเลย → แสดง hint + text preview ──
    if (data.any_detected === false) {
      showPdfDebug(data);
    } else {
      hidePdfDebug();
    }

    // load preview immediately
    fetchPreview();

    // Smooth scroll to params (skip detection — it's now embedded in upload card)
    sectionParams.scrollIntoView({ behavior: 'smooth', block: 'start' });

  } catch (err) {
    // "Failed to fetch" = ต่อเซิร์ฟเวอร์ไม่ได้ = เซิร์ฟเวอร์ไม่ได้รันอยู่
    const offline = /failed to fetch|networkerror|load failed/i.test(err.message);
    showError(offline
      ? '⚠ เซิร์ฟเวอร์ไม่ตอบสนอง — ตรวจว่าหน้าต่างดำ (run.bat) ยังเปิดอยู่หรือไม่ '
        + 'ถ้าปิดไปแล้วให้เปิด run.bat ใหม่ แล้วกด Refresh หน้านี้'
      : 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ได้: ' + err.message);
    setLoading(false);
  }
}

function fillParams(p) {
  // คืนค่ากรอกทับท่อเมน 1" (ถ้ามีใน snapshot) — ไม่มี = ล้างกลับไปใช้สูตร
  waterOverrides = (p && typeof p.water_overrides === 'object' && p.water_overrides)
    ? { ...p.water_overrides } : {};
  Object.entries(inputs).forEach(([key, el]) => {
    if (!el) return;
    if (p[key] === undefined) return;
    // ฟิลด์ override: ถ้า 0/null ปล่อยว่าง (placeholder จะโชว์)
    if (NULLABLE_DIM_FIELDS.has(key)) {
      el.value = (p[key] && p[key] > 0) ? p[key] : '';
      return;
    }
    el.value = p[key];
  });
  // Sync Main Fan input with legacy num_fans
  const fansMain = document.getElementById('p-fans-main');
  if (fansMain && p.num_fans !== undefined) fansMain.value = p.num_fans;
  // restore choice buttons
  ['holes_per_tube', 'auger_feet', 'hanger_type', 'nipple_holes', 'circ_fan_model',
   'evap_brand', 'evap_angle', 'evap_pad_length', 'evap_pad_color',
   'evap_sides', 'evap_sides_front', 'fan_size'].forEach(group => {
    if (p[group] === undefined) return;
    const isStr = STRING_CHOICE_GROUPS.has(group);
    const val   = isStr ? String(p[group]) : Number(p[group]);
    choiceValues[group] = val;
    document.querySelectorAll(`.choice-btn[data-group="${group}"]`)
      .forEach(b => {
        const bv = isStr ? b.dataset.val : Number(b.dataset.val);
        b.classList.toggle('active', bv === val);
      });
  });
  // ── Evaporation: show "📌 จาก PDF" tags เมื่อค่าดึงจาก PDF จริง ──
  const tag = (id, show) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !show);
  };
  tag('evap-length-pdf', Number(p.evap_length_per_side) > 0);
  tag('evap-sides-pdf',  Number(p.evap_sides) > 0);
  tag('evap-angle-pdf',  !!(p.evap_angle && p.evap_angle !== '45/45'));
  // Fan PDF tags
  tag('fan-count-pdf', Number(p.num_fans) > 0);
  tag('fan-size-pdf',  !!(p.fan_size));
  // Refresh fan dropdown based on current size (after choice buttons restored)
  populateFanModelSelect(choiceValues.fan_size);
  if (p.fan_model) {
    const sel = document.getElementById('p-fan-model');
    if (sel) {
      const has = [...sel.options].some(o => o.value === p.fan_model);
      if (has) { sel.value = p.fan_model; choiceValues.fan_model = p.fan_model; }
    }
  }
  updateFanHint();
}

// ─── Demo / Sample data ───────────────────────

btnDemo.addEventListener('click', () => {
  hideError();
  currentFilename       = 'ตัวอย่าง_โรงเรือน18x131';
  currentParams         = SAMPLE_PARAMS;
  currentDefaulted      = null;  // sample = ค่าครบจริง ไม่มี default
  confirmedDefaults.clear();
  userEditedAfterUpload = true;  // sample = ครบทุก field, ปลดล็อก BOQ ทันที
  // sample = ถือว่า user ตั้งใจเปิดทุกระบบ (ค่าครบจริง)
  userTouchedSystems.clear();
  userControlledChecks.clear();
  ['food_equipment','water','fan','heater','silo','circulation_fan','evaporation']
    .forEach(s => userTouchedSystems.add(s));
  // Demo: ถือว่าพบทุกระบบ (ครบทุก flag) — sync กับ applyDetection ด้านล่าง
  currentDetection = {
    dimensions: true, food: true, water: true, fans: true,
    heater: true, silo: true, circulation_fan: true, evaporation: true,
  };

  fillParams(SAMPLE_PARAMS);
  updateComputed();
  markDefaultInputs();   // sample ไม่มี default → ล้างไฮไลต์

  applyDetection(currentDetection);

  // sync PDF Summary + Validation badge ทันทีหลังโหลด sample
  if (typeof refreshPdfSummary === 'function') refreshPdfSummary();
  if (typeof refreshValidation === 'function') refreshValidation();

  fileBadge.innerHTML = '✨ ตัวอย่างข้อมูล — โรงเรือน 18.25×131 ม.';
  sectionDetect.classList.remove('hidden');
  sectionParams.classList.remove('hidden');
  sectionPreview.classList.remove('hidden');
  sectionDl.classList.remove('hidden');

  fetchPreview();
  sectionDetect.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// ─── Detection summary ────────────────────────

const SYSTEM_META = [
  { key: 'dimensions', icon: '🏠', label: 'ขนาดโรงเรือน' },
  { key: 'food',       icon: '🍽️', label: 'ระบบอาหาร (จาน KPI)' },
  { key: 'water',      icon: '💧', label: 'ระบบน้ำ (Nipple KPI)' },
  { key: 'fans',       icon: '💨', label: 'ระบบพัดลม' },
  { key: 'heater',     icon: '🔥', label: 'Heater LB White' },
  { key: 'silo',       icon: '🌾', label: 'สกรู + ไซโล' },
  { key: 'circulation_fan', icon: '🌀', label: 'Circulation Fan' },
  { key: 'evaporation',     icon: '❄️', label: 'Evaporation Cooling Pad' },
];

// mapping: detection key → checkbox value
const DET_TO_CHK = {
  food:   ['food_equipment'],
  water:  ['water'],
  heater: ['heater'],
  silo:   ['silo'],
  circulation_fan: ['circulation_fan'],
  fans:   ['fan'],
  evaporation: ['evaporation'],
};
const DET_TO_BADGE = {
  food:   ['badge-food'],
  water:  ['badge-water'],
  heater: ['badge-heater'],
  silo:   ['badge-silo'],
  circulation_fan: ['badge-circ-fan'],
  fans:            ['badge-fan'],
  evaporation:     ['badge-evap'],
};

function applyDetection(det) {
  // ── Status strip (chips) ──
  const grid = document.getElementById('detection-grid');
  grid.innerHTML = '';
  let missing = [];
  let foundCount = 0;

  // ── Smart-detect refinement ─────────────────────────────────────
  // backend อาจ mark detected.evaporation/circulation_fan = true
  // จาก keyword เพียงอย่างเดียว แต่ไม่ได้ดึงตัวเลขจริง — ในกรณีนี้
  // ให้ chip โชว์ "○" (missing) เพื่อความซื่อสัตย์
  const p = currentParams || {};
  const evapHasNumber = (Number(p.evap_length_per_side) > 0)
                     || (Number(p.evap_length_front) > 0);
  const circHasNumber = Number(p.num_circ_fans) > 0;
  const refinedDet = {
    ...det,
    evaporation:     !!det.evaporation     && evapHasNumber,
    circulation_fan: !!det.circulation_fan && circHasNumber,
  };

  SYSTEM_META.forEach(({ key, icon, label }) => {
    const found = !!refinedDet[key];
    if (found) foundCount++;
    if (!found && key !== 'dimensions' && key !== 'fans' && key !== 'circulation_fan' && key !== 'evaporation') missing.push(label);
    const chip = document.createElement('span');
    chip.className = `status-chip ${found ? 'found' : 'missing'}`;
    chip.innerHTML = `
      <span class="status-chip-icon">${found ? '✓' : '○'}</span>
      <span>${icon} ${label}</span>`;
    grid.appendChild(chip);
  });

  // KPI: ระบบที่พบ
  const kpiSys = document.getElementById('kpi-systems');
  if (kpiSys) kpiSys.textContent = foundCount;

  const note = document.getElementById('detection-note');
  if (missing.length > 0) {
    note.innerHTML = `<strong>⚠ ไม่พบข้อมูลใน PDF:</strong> ${missing.join(', ')}<br>
      <span style="color:var(--text-3);">ระบบที่ไม่พบจะถูกยกเลิกเลือกอัตโนมัติ — เปิดใช้งานเองในส่วน Export ได้</span>`;
  } else {
    note.innerHTML = '<span style="color:var(--green-ink);">✓ พบข้อมูลครบทุกระบบใน PDF</span>';
  }

  // ── Update checkboxes + badges in Export section (ใช้ refinedDet) ──
  for (const [detKey, chkValues] of Object.entries(DET_TO_CHK)) {
    const found = !!refinedDet[detKey];
    chkValues.forEach(val => {
      const chk = document.querySelector(`.sys-check input[value="${val}"]`);
      if (chk) chk.checked = found;
    });
    (DET_TO_BADGE[detKey] || []).forEach(badgeId => {
      const badge = document.getElementById(badgeId);
      if (!badge) return;
      badge.textContent  = found ? 'พบใน PDF' : 'ไม่พบ';
      badge.className    = `sys-badge ${found ? 'found' : 'missing'}`;
    });
  }

  // เก็บ refinedDet กลับไปที่ currentDetection เพื่อให้ PDF Summary
  // และ KPI สอดคล้องกัน
  if (currentDetection) {
    currentDetection = { ...currentDetection, ...refinedDet };
  }
}

// ─── Computed values ──────────────────────────

function updateComputed() {
  const w   = parseFloat(inputs.width.value)   || 0;
  const l   = parseFloat(inputs.length.value)  || 0;
  const h   = parseFloat(inputs.height.value)  || 0;
  const pr  = parseInt(inputs.pan_rows.value)  || 0;
  const pp  = parseInt(inputs.pans_per_row.value) || 0;
  const nl  = parseInt(inputs.nipple_lines.value) || 0;
  const np  = parseInt(inputs.nipples_per_line.value) || 0;
  const fans    = parseInt(inputs.num_fans.value)    || 0;
  // keep p-fans-main in sync with num_fans
  const fansMain = document.getElementById('p-fans-main');
  if (fansMain && fansMain.value !== String(inputs.num_fans.value)) {
    fansMain.value = inputs.num_fans.value;
  }
  updateFanHint();
  const heaters = parseInt(inputs.num_heaters.value) || 0;
  const silo    = parseFloat(inputs.silo_ton.value)  || 0;
  const barns   = parseInt(inputs.num_barns.value)   || 1;
  const sp      = parseFloat(inputs.hanger_spacing?.value) || 3.0;
  const hpt     = choiceValues.holes_per_tube || 5;
  const sp_w    = parseFloat(inputs.nipple_hanger_spacing?.value) || 4.0;
  const nholes  = Number(choiceValues.nipple_holes) || 0;   // 0 = ยังไม่เลือก

  const area    = (w * l).toFixed(2);
  const volume  = (w * l * h).toFixed(2);
  const totPans = pr * pp;
  const totNip  = nl * np;

  // ── effective lengths: ใช้ override ถ้ามี ไม่งั้นใช้ house length ──
  const foodL = parseFloat(inputs.food_length?.value) || l;
  const waterL = parseFloat(inputs.water_length?.value) || l;

  // ── ผลคำนวณสูตรระบบอาหาร ──
  // ท่อ 12 ฟุต = 3.6576 ม. → จำนวนท่อ/แถว = ceil(L / 3.6576)
  // จำนวนรู (2/3/4/5) เปลี่ยนแค่รหัสสินค้า ไม่กระทบจำนวนท่อ
  const TUBE_LEN_M = 3.6576;
  const T   = foodL > 0              ? Math.ceil(foodL / TUBE_LEN_M) : 0;
  const hg  = foodL > 0 && sp > 0   ? (Math.floor(foodL / sp) + 3) * pr * barns : 0;
  const spr = foodL > 0              ? Math.ceil(foodL / 30) * pr * barns + barns : 0;

  // Card computed
  setText('c-area',          `${area} ตร.ม.`);
  setText('c-volume',        `${volume} ม³`);
  setText('c-total-pans',    `${totPans.toLocaleString()} จาน`);
  setText('c-total-nipples', `${totNip.toLocaleString()} ตัว`);

  // ── KPI cards (top dashboard) ──
  const kpiArea     = document.getElementById('kpi-area');
  const kpiNipples  = document.getElementById('kpi-nipples');
  const kpiPans     = document.getElementById('kpi-pans');
  if (kpiArea)    kpiArea.textContent    = (w > 0 && l > 0) ? Number(area).toLocaleString() : '—';
  if (kpiNipples) kpiNipples.textContent = totNip > 0 ? totNip.toLocaleString() : '—';
  if (kpiPans)    kpiPans.textContent    = totPans > 0 ? totPans.toLocaleString() : '—';
  setText('c-tubes-per-row', T   > 0 ? `${T} เส้น/แถว`  : '—');
  setText('c-hangers',       hg  > 0 ? `${hg.toLocaleString()} จุด` : '—');
  setText('c-springs',       spr > 0 ? `${spr} ตัว`      : '—');

  // ── ผลคำนวณสูตรระบบน้ำ ──
  // ท่อ/ไลน์ = ROUNDUP(ความยาว ÷ 4.064)  — คำนวณจากความยาวล้วน ไม่ขึ้นกับจำนวนรู
  // hg_water = (floor(L / sp_w) + 3) × nipple_lines × num_barns
  const Tn  = waterL > 0 ? Math.ceil(waterL / 4.064) : 0;
  const hgw = (waterL > 0 && sp_w > 0)
              ? (Math.floor(waterL / sp_w) + 3) * nl * barns : 0;
  setText('c-nipple-tubes',   Tn  > 0 ? `${Tn} เส้น/ไลน์` : '—');
  setText('c-nipple-hangers', hgw > 0 ? `${hgw.toLocaleString()} จุด` : '—');

  // อัพเดท hint รหัสสินค้าท่อ Nipple (ยังไม่เลือก → เตือนสีส้ม)
  const hint = document.getElementById('nipple-code-hint');
  if (hint) {
    if (!nholes) {
      hint.textContent = '⚠ ยังไม่ได้เลือกจำนวนรู — ต้องเลือกก่อน Export';
      hint.style.color = 'var(--amber, #f59e0b)';
    } else {
      const code = NIPPLE_HOLE_CODES[nholes] || 'Zdummy';
      hint.textContent = `รหัส: ${code}  (${nholes} รู/ท่อ)`;
      hint.style.color = code === 'Zdummy' ? 'var(--amber, #f59e0b)' : 'var(--gray-600)';
    }
  }
  // ไฮไลต์กลุ่มปุ่มถ้ายังไม่เลือก
  const cgNip = document.getElementById('cg-nipple-holes');
  if (cgNip) cgNip.classList.toggle('needs-choice', !nholes);

  // ── ผลคำนวณสูตร Circulation Fan ──
  // สูตรจาก Blueprint/Circulation fan.xlsx (C1 = จำนวนพัดลม)
  const CF_MODEL_CODES = { '18inch': '2010202003F', '24inch': '2010307006F' };
  const cfModel = choiceValues.circ_fan_model || '';
  const cfFans  = parseInt(inputs.num_circ_fans?.value) || 0;
  const cfReady = cfModel !== '' && cfFans > 0;
  const cfCode  = CF_MODEL_CODES[cfModel] || '';
  // อัพเดท hint ใต้ปุ่มเลือกรุ่น
  const cfHint = document.getElementById('circ-fan-hint');
  if (cfHint) {
    if (!cfModel) {
      cfHint.textContent = 'กรุณาเลือกรุ่นพัดลมก่อน';
      cfHint.style.color = '#ef4444';
    } else {
      cfHint.textContent = `รหัส: ${cfCode}${cfCode === 'Zdummy' ? ' (รอรหัสจริง)' : ''}`;
      cfHint.style.color = cfCode === 'Zdummy' ? 'var(--orange, #f59e0b)' : 'var(--gray-600)';
    }
  }
  // คำนวณ Computed rows
  setText('c-circ-hooks',  cfReady ? `${cfFans * 5} ตัว`                              : '—');
  setText('c-circ-chain',  cfReady ? `${Math.ceil(cfFans * 1.6 / 20)} กระสอบ`        : '—');
  setText('c-circ-angle',  cfReady ? `${Math.ceil(cfFans * 1.4 / 6)} เส้น`           : '—');
  setText('c-circ-screws', cfReady ? `${cfFans * 8} ตัว`                              : '—');

  // ── ผลคำนวณสูตร Evaporation Cooling Pad ──
  // สูตรจาก Formula/Evap data.xlsx (Wusen sheet):
  //   Wusen SIDE qty   = N_side
  //   KSP PAD qty      = ceil((L_side×N_side + L_front×N_front)/0.3 + 1)
  //   Pump qty         = N_side + N_front (เลือกตามความยาว max)
  //   Wusen FRONT qty  = N_front
  const WUSEN_COOLING = {
    12: '2071301449F', 14: '2071301440F', 16: '2071301425F',
    18: '2071301439F', 20: '2071301215F', 22: '2071301413F',
    23: '2071301443F', 24: '2071301427F', 29: '2071301428F',
    30: '2071301448F',
  };
  const pickWusen = (L) => {
    const Li = Math.round(L);
    return WUSEN_COOLING[Li] || 'Zdummy';
  };
  const pickPump = (L) => {
    if (L <= 0)   return '—';
    if (L <= 18)  return '1058010134F (1.1KW)';
    if (L <= 24)  return '1058010135F (1.5KW)';
    return '1058010141F (2.2KW)';
  };
  // KSP PAD SKUs — keyed by `${length}|${angle}|${color}` (1830 = 1800+30, 2030 = 2000+30)
  const PAD_SKUS = {
    '1830|45/45|BROWN': '2020308041F',
    '1830|45/45|BLACK': '2020308044F',
    '1830|45/15|BROWN': '2020308067F',
    '1830|45/15|BLACK': '2020308085F',
    '2030|45/45|BROWN': '2020308043F',
    '2030|45/45|BLACK': '2020308063F',
    '2030|45/15|BROWN': '2020308069F',
    '2030|45/15|BLACK': '2020308086F',
  };

  const evapBrand     = choiceValues.evap_brand || '';
  const evapAngle     = choiceValues.evap_angle || '45/45';
  const evapPadLenRaw = Number(choiceValues.evap_pad_length) || 1830;
  const evapPadLen    = evapPadLenRaw <= 1930 ? 1830 : 2030;
  const evapColor     = String(choiceValues.evap_pad_color || 'BROWN').toUpperCase();
  const nSide         = Number(choiceValues.evap_sides) || 0;
  const nFront        = Number(choiceValues.evap_sides_front) || 0;
  const lSide         = parseFloat(inputs.evap_length_per_side?.value) || 0;
  const lFront        = parseFloat(inputs.evap_length_front?.value) || 0;

  const hasSide  = lSide  > 0 && nSide  > 0;
  const hasFront = lFront > 0 && nFront > 0;
  const evapReady = evapBrand === 'wusen' && (hasSide || hasFront);

  const evapBrandHint = document.getElementById('evap-brand-hint');
  if (evapBrandHint) {
    if (!evapBrand) {
      evapBrandHint.textContent = 'กรุณาเลือกแบรนด์ก่อน';
      evapBrandHint.style.color = '#ef4444';
    } else if (evapBrand === 'wusen') {
      evapBrandHint.textContent = 'ใช้ Wusen Complete Set + KSP PAD (อ้างอิง Evap data.xlsx)';
      evapBrandHint.style.color = 'var(--text-3, #6B6558)';
    } else {
      evapBrandHint.textContent = 'KSP: รอข้อมูล BOQ';
      evapBrandHint.style.color = 'var(--orange, #C88E3A)';
    }
  }

  if (evapReady) {
    // Wusen SIDE
    if (hasSide) {
      const code = pickWusen(lSide);
      setText('c-evap-wusen', `${code}${code === 'Zdummy' ? ' (รอรหัส)' : ''} — ${nSide} SET (${lSide} ม.)`);
    } else {
      setText('c-evap-wusen', '—');
    }
    // Wusen FRONT
    if (hasFront) {
      const code = pickWusen(lFront);
      setText('c-evap-wusen-front', `${code}${code === 'Zdummy' ? ' (รอรหัส)' : ''} — ${nFront} SET (${lFront} ม.)`);
    } else {
      setText('c-evap-wusen-front', '—');
    }
    // KSP PAD
    const totalL = (lSide * nSide) + (lFront * nFront);
    const padQty = totalL > 0 ? Math.ceil(totalL / 0.3 + 1) : 0;
    const padKey = `${evapPadLen}|${evapAngle}|${evapColor}`;
    const padCode = PAD_SKUS[padKey] || 'Zdummy';
    setText('c-evap-pad', padQty > 0
      ? `${padCode} — ${padQty} แผ่น (${evapPadLen}mm ${evapAngle} ${evapColor})`
      : '—');
    // Pump (max length)
    const maxL = Math.max(lSide, lFront);
    const pumpInfo = pickPump(maxL);
    const pumpQty = nSide + nFront;
    setText('c-evap-pump', pumpQty > 0 ? `${pumpInfo} — ${pumpQty} SET` : '—');
    // Area
    const totalArea = (totalL * 1.83).toFixed(1);
    setText('c-evap-area', `${totalArea} ตร.ม.`);
  } else {
    setText('c-evap-wusen', '—');
    setText('c-evap-wusen-front', '—');
    setText('c-evap-pad', '—');
    setText('c-evap-pump', '—');
    setText('c-evap-area', '—');
  }

  // Summary bar
  setText('s-area',    `${area} ตร.ม.`);
  setText('s-pans',    `${totPans.toLocaleString()} จาน`);
  setText('s-nipples', `${totNip.toLocaleString()} ตัว`);
  setText('s-fans',    `${fans} ตัว`);
  setText('s-heaters', `${heaters} ชุด`);
  setText('s-silo',    `${silo} ตัน`);

  // ── Auto-tick checkbox ใน Export view ────────────────────────────────
  // ติ๊กให้เฉพาะระบบที่ "user ลงมือกรอกข้อมูลเอง" (อยู่ใน userTouchedSystems)
  // — กัน backend default (เช่น num_heaters=4) ทำให้ checkbox ติ๊กผิด
  // — กัน autoTick re-tick หลัง user untick เอง
  const autoTick = (sysVal, hasInput) => {
    if (!userTouchedSystems.has(sysVal)) return;  // user ไม่ได้แตะ → ไม่ติ๊ก
    if (userControlledChecks.has(sysVal)) return; // user คลิก checkbox เอง → ไม่ override
    const chk = document.querySelector(`.sys-check input[value="${sysVal}"]`);
    if (chk && hasInput && !chk.checked) chk.checked = true;
  };
  autoTick('food_equipment',  pr > 0 && pp > 0);
  autoTick('water',           nl > 0 && np > 0);
  autoTick('fan',             fans > 0);
  autoTick('heater',          heaters > 0);
  autoTick('silo',            silo > 0);
  autoTick('circulation_fan', cfReady);   // num_circ_fans>0 + เลือก model แล้ว
  autoTick('evaporation',     (nSide > 0 && lSide > 0) || (nFront > 0 && lFront > 0));

  // ── อัพเดท placeholder ของฟิลด์ override ตามค่าหลัก ──
  // ผู้ใช้จะเห็นว่า "ถ้าปล่อยว่าง จะใช้ค่าอะไร"
  const setPh = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.placeholder = v > 0 ? `= ${v}` : '—';
  };
  setPh('p-food-width',   w);
  setPh('p-food-length',  l);
  setPh('p-food-height',  h);
  setPh('p-water-width',  w);
  setPh('p-water-length', l);
  setPh('p-water-height', h);
}

Object.values(inputs).forEach(el => {
  el.addEventListener('input', updateComputed);
  if (el.tagName === 'SELECT') {
    el.addEventListener('change', () => { updateComputed(); schedulePreview(150); });
  }
});

// ─── Live BOQ Preview ─────────────────────────

const previewTabs     = document.getElementById('preview-tabs');
const previewContent  = document.getElementById('preview-content');
const previewSpinner  = document.getElementById('preview-spinner');

const SYS_META = {
  food_equipment:    { icon: '🍽️', label: 'อาหาร - อุปกรณ์' },
  water:             { icon: '💧',  label: 'น้ำ - Nipple' },
  silo:              { icon: '🌾',  label: 'สกรู + ไซโล' },
  heater:            { icon: '🔥',  label: 'Heater - อุปกรณ์' },
  circulation_fan:   { icon: '🌀',  label: 'Circulation Fan' },
  fan:               { icon: '💨',  label: 'พัดลม Main Exhaust Fan' },
  evaporation:       { icon: '❄️', label: 'Evaporation Cooling Pad' },
};

let previewData  = {};
let activeTabKey = '';
let previewTimer = null;

// เรียกหลัง upload / demo / checkbox toggle — debounced
function schedulePreview(delay = 420) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(fetchPreview, delay);
}

async function fetchPreview() {
  if (!currentFilename) return;
  const params = collectParams();
  if (!params.include_systems || !params.include_systems.length) {
    previewContent.innerHTML = '<div class="preview-empty">ไม่ได้เลือกระบบใดสำหรับแสดงตัวอย่าง</div>';
    return;
  }

  // ── BOQ Lock ──
  // (1) ฟิลด์ default ที่ยังไม่ยืนยัน (Fix #1) — ล็อกเสมอจนกว่าจะยืนยันรายตัว
  // (2) validation error และ user ยังไม่ได้แก้ input เอง
  const pendingDefaults = pendingDefaultFields(params.include_systems);
  let valErrors = [];
  if (typeof window.runValidation === 'function' && !userEditedAfterUpload) {
    valErrors = window.runValidation(getLiveParams()).filter(i => i.severity === 'error');
  }
  if (pendingDefaults.length || valErrors.length) {
    previewData = {};
    activeTabKey = '';
    updateTotalSidebar([]);
    previewContent.innerHTML = renderBoqLockedMessage(valErrors, pendingDefaults);
    return;
  }

  previewSpinner.classList.remove('hidden');
  try {
    const res = await fetch('/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      previewData = await res.json();
      renderPreview();
    }
  } catch (_) {}
  previewSpinner.classList.add('hidden');
}

function renderBoqLockedMessage(errors = [], pendingDefaults = []) {
  const labels = window.PDF_FIELD_LABELS || {};
  const defList = pendingDefaults.slice(0, 14).map(f => {
    const m = labels[f] || {};
    const unit = m.unit ? ` <span style="opacity:.55">(${escapeHtml(m.unit)})</span>` : '';
    return `<li>${m.icon || '•'} ${escapeHtml(m.label || f)}${unit}</li>`;
  }).join('');
  const errList = errors.slice(0, 5).map(e =>
    `<li>${escapeHtml(e.message || '')}</li>`).join('');

  const defSection = pendingDefaults.length ? `
    <div class="boq-locked-sub">
      มี <b>${pendingDefaults.length}</b> ค่าที่ระบบ <b>อ่านจากแบบ PDF ไม่ได้</b>
      จึงใช้ <b>ค่าเริ่มต้น</b> (ตัวเลขอาจไม่ตรงกับแบบจริง)
      — กรุณาตรวจสอบ/แก้ไขช่องสีเหลือง แล้วยืนยันก่อนออกใบ
    </div>
    <ul class="boq-locked-list">${defList}</ul>
    <button type="button" class="boq-locked-action" id="btn-confirm-defaults">
      ✓ ยืนยันว่าค่าเริ่มต้นทั้งหมดถูกต้อง
    </button>` : '';

  const errSection = errors.length ? `
    <div class="boq-locked-sub">ข้อมูลที่กรอกยังไม่ครบ/ไม่ถูกต้อง:</div>
    <ul class="boq-locked-list">${errList}</ul>
    <button type="button" class="boq-locked-action" id="boq-unlock-open">
      🔍 เปิดดูรายการที่ต้องแก้
    </button>` : '';

  return `
    <div class="boq-locked">
      <div class="boq-locked-icon">🔒</div>
      <div class="boq-locked-title">BOQ ถูกล็อกชั่วคราว</div>
      ${defSection}
      ${errSection}
      <div class="boq-locked-cta">
        💡 แก้ไขช่องสีเหลือง หรือกดยืนยัน — BOQ จะปลดล็อกทันที
      </div>
    </div>`;
}

const ORDERED_KEYS = ['food_equipment', 'water', 'silo', 'heater', 'fan', 'circulation_fan', 'evaporation'];

function renderPreview() {
  // ให้ tab เรียงตาม ORDERED_KEYS เสมอ ไม่ขึ้นกับ JSON order
  const keys = ORDERED_KEYS.filter(k => previewData[k] !== undefined);
  // Update floating total sidebar regardless
  updateTotalSidebar(keys);
  if (!keys.length) {
    previewContent.innerHTML = '<div class="preview-empty">ไม่มีข้อมูล</div>';
    return;
  }
  if (!activeTabKey || !previewData[activeTabKey]) activeTabKey = keys[0];

  // ─── Tabs ───
  previewTabs.innerHTML = '';
  keys.forEach(key => {
    const m   = SYS_META[key] || { icon: '📋', label: key };
    const cnt = previewData[key]?.length || 0;
    const btn = document.createElement('button');
    btn.className = `preview-tab${key === activeTabKey ? ' active' : ''}`;
    btn.innerHTML = `${m.icon} ${m.label} <span style="opacity:.6;font-weight:400">(${cnt})</span>`;
    btn.addEventListener('click', () => { activeTabKey = key; renderPreview(); });
    previewTabs.appendChild(btn);
  });

  // ─── Table ───
  renderTable(activeTabKey, previewData[activeTabKey]);
}

function renderTable(key, items) {
  if (!items || !items.length) {
    previewContent.innerHTML = '<div class="preview-empty">ไม่มีรายการ</div>';
    return;
  }

  const totalItems = items.length;
  const totalQtyMap = {}; // unit → total qty (for footer)
  items.forEach(it => {
    if (!totalQtyMap[it.unit]) totalQtyMap[it.unit] = 0;
    totalQtyMap[it.unit] += it.qty;
  });

  // ── ด่านตรวจ (soft): map flag ตาม seq ──
  const reviewFlags = (previewData.review && previewData.review[key]) || [];
  const flagBySeq = {};
  reviewFlags.forEach(f => { (flagBySeq[f.seq] = flagBySeq[f.seq] || []).push(f); });

  const rows = items.map(it => {
    const fl = flagBySeq[it.seq] || [];
    const hasWarn = fl.some(f => f.severity === 'warn');
    const tip = fl.map(f => '• ' + f.reason).join('\n');
    const badge = fl.length
      ? `<span class="rv-badge ${hasWarn ? 'warn' : 'info'}" title="${escHtml(tip)}">⚠</span>` : '';
    const rowCls = fl.length ? (hasWarn ? 'rv-row-warn' : 'rv-row-info') : '';

    // ── ท่อเมน 1" (วัดจากแบบ) → ช่องกรอกทับจำนวนได้ ──
    const editable = fl.some(f => f.kind === 'measure-from-blueprint');
    let qtyCell;
    if (editable) {
      const isOv = Object.prototype.hasOwnProperty.call(waterOverrides, it.code);
      qtyCell = `<input type="number" min="0" step="1" class="rv-qty-input${isOv ? ' is-overridden' : ''}"
                    data-code="${escHtml(it.code)}" value="${it.qty}"
                    title="ค่าจากสูตร — วัดจากแบบแล้วกรอกทับได้">`
              + (isOv ? `<button type="button" class="rv-qty-reset" data-reset="${escHtml(it.code)}"
                    title="กลับไปใช้ค่าสูตร">↺</button>` : '');
    } else {
      qtyCell = it.qty.toLocaleString();
    }
    return `
    <tr class="${rowCls}">
      <td class="col-seq">${it.seq}</td>
      <td class="col-code">${it.code} ${badge}</td>
      <td class="col-desc">${escHtml(it.desc)}</td>
      <td class="col-qty">${qtyCell}</td>
      <td class="col-unit">${escHtml(it.unit)}</td>
    </tr>`;
  }).join('');

  const banner = reviewFlags.length
    ? `<div class="rv-banner">⚠ พบ <b>${reviewFlags.length}</b> รายการควรตรวจในระบบนี้
        <span class="rv-banner-sub">(เตือนเฉยๆ — ข้ามได้ · ชี้ที่ ⚠ เพื่อดูเหตุผล)</span></div>` : '';

  previewContent.innerHTML = `
    ${banner}
    <table class="boq-table">
      <thead>
        <tr>
          <th class="col-seq">#</th>
          <th class="col-code">รหัสสินค้า</th>
          <th class="col-desc">รายการ</th>
          <th class="col-qty">จำนวน</th>
          <th class="col-unit">หน่วย</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
        <tr class="tab-total-row">
          <td colspan="3" style="text-align:right;font-size:11px;font-weight:600;">รวม ${totalItems} รายการ</td>
          <td colspan="2"></td>
        </tr>
      </tbody>
    </table>`;

  // ── ผูก event ช่องกรอกทับจำนวน (ท่อเมน 1") ──
  previewContent.querySelectorAll('.rv-qty-input').forEach(inp => {
    inp.addEventListener('change', () => {
      const code = inp.dataset.code;
      const v = parseFloat(inp.value);
      if (isNaN(v) || v < 0) { delete waterOverrides[code]; }
      else { waterOverrides[code] = v; }
      userEditedAfterUpload = true;
      schedulePreview(250);
    });
    // กัน Enter ไป submit อะไร
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
  });
  previewContent.querySelectorAll('.rv-qty-reset').forEach(btn => {
    btn.addEventListener('click', () => {
      delete waterOverrides[btn.dataset.reset];
      schedulePreview(120);
    });
  });
}

function updateTotalSidebar(keys) {
  const side = document.getElementById('total-sidebar');
  if (!side) return;
  if (!currentFilename || !keys || !keys.length) {
    side.classList.add('hidden');
    return;
  }
  const totalEl = document.getElementById('total-items');
  const sysEl   = document.getElementById('total-systems');
  const bdEl    = document.getElementById('total-breakdown');

  let totalItems = 0;
  const rows = keys.map(k => {
    const items = previewData[k] || [];
    totalItems += items.length;
    const m = SYS_META[k] || { icon: '📋', label: k };
    return `<div class="bd-row"><span class="bd-label">${m.icon} ${m.label}</span><span class="bd-val">${items.length}</span></div>`;
  }).join('');

  if (totalEl) totalEl.textContent = totalItems.toLocaleString() + ' รายการ';
  if (sysEl)   sysEl.textContent   = keys.length + ' ระบบ';
  if (bdEl)    bdEl.innerHTML      = rows;
  // legacy floating sidebar — KPI replaces it; keep hidden
  // side.classList.remove('hidden');

  // ── KPI: รายการ BOQ ทั้งหมด ──
  const kpiItems = document.getElementById('kpi-boq-items');
  if (kpiItems) kpiItems.textContent = totalItems > 0 ? totalItems.toLocaleString() : '—';
}

// ─── View Router ────────────────────────────────
const VIEW_TITLES = {
  'dashboard':           { title: 'Dashboard',           sub: 'ภาพรวมระบบและสถานะการตรวจจับ' },
  'upload':              { title: 'Upload PDF',          sub: 'อัพโหลดแบบ PDF (Top View) ระบบจะวิเคราะห์อัตโนมัติ' },
  'boq':                 { title: 'Final BOQ',           sub: 'รายการอุปกรณ์ทั้งหมดที่คำนวณได้' },
  'export':              { title: 'Export BOQ',          sub: 'เลือกระบบที่ต้องการรวมในไฟล์ Excel' },
  'sys-food_equipment':  { title: '🍽️ Feeding System',     sub: 'ระบบให้อาหาร — จาน, ท่อส่งอาหาร, จุดแขวน' },
  'sys-silo':            { title: '🌾 Silo Feeding System', sub: 'ไซโลและสกรูส่งอาหาร' },
  'sys-water':           { title: '💧 Water System',        sub: 'ระบบให้น้ำ — Nipple, ท่อ PVC' },
  'sys-evaporation':     { title: '❄️ Evaporation System',  sub: 'Cooling Pad + Water Pump' },
  'sys-circulation_fan': { title: '🌀 Circulation Fan',     sub: 'พัดลมหมุนเวียนภายในโรงเรือน' },
  'sys-fan':             { title: '💨 Main Exhaust Fan',    sub: 'พัดลมระบายอากาศหลัก' },
  'sys-heater':          { title: '🔥 Heater System',       sub: 'L.B. White + ระบบแก๊ส' },
  'db-food_equipment':   { title: 'Formula · Feeding',      sub: 'สูตรคำนวณ — จาน, ท่อส่งอาหาร' },
  'db-silo':             { title: 'Formula · Silo',         sub: 'สูตรคำนวณ — ไซโล + สกรู' },
  'db-water':            { title: 'Formula · Water',        sub: 'สูตรคำนวณ — Nipple, ท่อน้ำ' },
  'db-evaporation':      { title: 'Formula · Evaporation',  sub: 'สูตรคำนวณ — Cooling Pad' },
  'db-circulation_fan':  { title: 'Formula · Circulation Fan', sub: 'สูตรคำนวณ — Circulation Fan' },
  'db-fan':              { title: 'Formula · Main Fan',     sub: 'สูตรคำนวณ — พัดลมหลัก + ตู้ปะทะลม' },
  'db-heater':           { title: 'Formula · Heater',       sub: 'สูตรคำนวณ — Heater + ชุดเมนแก๊ส' },
  'history':             { title: 'Saved Farms',            sub: 'ฟาร์มที่บันทึกในเครื่อง (localStorage)' },
  'projects':            { title: 'ติดตามโครงการ',           sub: 'ภาพรวมความคืบหน้าโครงการก่อสร้างฟาร์มไก่' },
  'project-detail':      { title: 'รายละเอียดโครงการ',        sub: 'งวดงาน · การติดตั้ง · ปัญหาหน้างาน' },
};

const FORMULAS = {
  food_equipment: [
    { name: 'รวมจานทั้งหมด', eq: 'pan_rows × pans_per_row',
      vars: ['pan_rows = จำนวนแถวจาน', 'pans_per_row = จานต่อแถว'],
      src: 'farm_estimator.py — total_pans' },
    { name: 'ท่อส่งอาหาร / แถว', eq: 'ceil(pans_per_row ÷ holes_per_tube)',
      vars: ['holes_per_tube = 2/3/4/5 รู'], src: 'BOQ_AS01' },
    { name: 'จุดแขวนรวม', eq: 'pan_rows × ceil(length ÷ hanger_spacing)',
      vars: ['hanger_spacing = ช่วงห่างจุดแขวน (ม.)'], src: 'BOQ — แผ่นแขวนรอก / ตะขอเกลียวปล่อย' },
    { name: 'สปริงดึงสลิง', eq: 'pan_rows × 2',
      vars: [], src: 'BOQ_AS01 — Spring 2 ตัว/แถว' },
  ],
  silo: [
    { name: 'สกรูส่งอาหาร', eq: 'ceil((length × pan_rows) ÷ auger_feet × 3.281)',
      vars: ['auger_feet = 385 ฟุต/ม้วน (คงที่)'], src: 'farm_estimator.py — silo BOQ' },
  ],
  water: [
    { name: 'รวม Nipple', eq: 'nipple_lines × nipples_per_line',
      vars: ['nipple_lines = จำนวนไลน์', 'nipples_per_line = Nipple/ไลน์'],
      src: 'farm_estimator.py — total_nipples' },
    { name: 'ท่อ Nipple / ไลน์', eq: 'ROUNDUP(ความยาวติดตั้งจริง ÷ 4.064)',
      vars: ['ไม่ขึ้นกับจำนวนรู — รูมีผลแค่รหัสสินค้า/จำนวนถ้วยน้ำ'], src: 'Drinking REV.0 (Water)' },
    { name: 'ท่อ Nipple รวม', eq: 'ท่อ/ไลน์ × (nipple_lines + 2) × num_barns',
      vars: ['"+2" = ท่อสำรอง/เผื่อ'], src: 'Drinking REV.0 (Water)' },
    { name: 'ถ้วยให้น้ำไก่เล็ก (ท่อเหลี่ยม)', eq: 'nipple_holes × ท่อ Nipple รวม',
      vars: ['nipple_holes = 8..20 รู (รหัส 2100101xxx)'], src: 'Drinking REV.0 (Water)' },
    { name: 'จุดแขวนรวม', eq: 'nipple_lines × ceil(length ÷ nipple_hanger_spacing)',
      vars: [], src: 'BOQ — แผ่นแขวน Nipple' },
  ],
  evaporation: [
    { name: 'พื้นที่ PAD', eq: '(side_count × side_length + front_count × front_length) × pad_height',
      vars: ['pad_height = 1830/2030 mm'], src: 'Evap data.xlsx' },
    { name: 'จำนวนแผ่น Wusen', eq: 'ceil(พื้นที่ ÷ พื้นที่/แผ่น)',
      vars: ['อ้างอิงตารางใน Evap data.xlsx ตามมุม 45/45 หรือ 45/15'], src: 'Evap data.xlsx — Wusen Cooling' },
    { name: 'Water Pump', eq: 'เลือกอัตโนมัติตามพื้นที่รวม',
      vars: [], src: 'farm_estimator.py — choose_pump()' },
  ],
  circulation_fan: [
    { name: 'ตะขอตัว S', eq: 'num_circ_fans × 4',
      vars: [], src: 'BOQ — Circ Fan accessories' },
    { name: 'โซ่ตะกั่ว #9', eq: 'num_circ_fans × 4 × chain_per_fan',
      vars: ['chain_per_fan ขึ้นกับรุ่น (18" / 24")'], src: 'BOQ — Circ Fan' },
    { name: 'เหล็กฉาก 6 ม.', eq: 'ceil(num_circ_fans ÷ fans_per_angle)',
      vars: [], src: 'BOQ — Circ Fan' },
  ],
  fan: [
    { name: 'พัดลมรวม', eq: 'fans_main × num_barns',
      vars: ['fans_main = พัดลม/หลัง'], src: 'farm_estimator.py — fan BOQ' },
    { name: 'ตู้ปะทะลม', eq: 'แม็ปจากขนาด+รุ่นพัดลม',
      vars: ['fan_size = 50/54/56/57"'], src: 'Fan data.xlsx — cabinet mapping' },
  ],
  heater: [
    { name: 'L.B. White', eq: 'num_heaters (input)',
      vars: [], src: 'farm_estimator.py — heater BOQ' },
    { name: 'ชุดเมนแก๊ส', eq: 'num_main_gas (default 1)',
      vars: [], src: 'BOQ — Heater accessories' },
  ],
};

function renderFormulaView(systemKey) {
  const dbContent = document.getElementById('db-content');
  if (!dbContent) return;

  // Phase 3: render from window.FORMULAS_DB (full BOQ table with codes/units/formulas)
  const db = (typeof window !== 'undefined' && window.FORMULAS_DB) ? window.FORMULAS_DB[systemKey] : null;
  if (db && Array.isArray(db.items)) {
    const vars = Array.isArray(db.vars) ? db.vars : [];
    const opts = Array.isArray(db.options) ? db.options : [];
    const items = db.items;

    const varsHtml = vars.length
      ? `<div class="fdb-vars-grid">${vars.map(v => `
            <div class="fdb-var">
              <span class="v-sym">${escHtml(v.sym || '')}</span>
              <span class="v-name">${escHtml(v.name || '')}</span>
              <span class="v-unit">${escHtml(v.unit || '')}</span>
            </div>`).join('')}</div>`
      : '<div class="preview-empty" style="padding:8px 4px;">ไม่มีตัวแปร</div>';

    const optsHtml = opts.length
      ? `<div class="fdb-options">${opts.map(o => `
            <div class="fdb-opt">
              <div class="fdb-opt-label">${escHtml(o.label || '')}</div>
              <table class="fdb-opt-table">
                <thead><tr><th style="width:160px;">ค่า / เงื่อนไข</th><th style="width:130px;">รหัส</th><th>ชื่อสินค้า</th></tr></thead>
                <tbody>${(o.choices || []).map(c => `
                  <tr>
                    <td>${escHtml(c.val || '')}</td>
                    <td class="code">${escHtml(c.code || '')}</td>
                    <td>${escHtml(c.desc || '')}</td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>`).join('')}</div>`
      : '';

    const tableHtml = `
      <div class="fdb-table-wrap">
        <table class="fdb-table">
          <thead>
            <tr>
              <th style="width:50px;text-align:center;">รายการที่</th>
              <th style="width:130px;">รหัส</th>
              <th>ชื่อสินค้า</th>
              <th style="width:70px;text-align:center;">หน่วย</th>
              <th>วิธีการคำนวณ</th>
            </tr>
          </thead>
          <tbody>${items.map(it => `
            <tr>
              <td class="t-seq">${escHtml(String(it.seq ?? ''))}</td>
              <td class="t-code">${escHtml(it.code || '')}</td>
              <td>${escHtml(it.name || '')}</td>
              <td class="t-unit">${escHtml(it.unit || '')}</td>
              <td class="t-formula">${escHtml(it.formula || '')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

    dbContent.innerHTML = `
      <div class="fdb-wrap">
        <section class="fdb-box fdb-vars">
          <h3>ตัวแปร &amp; ตัวเลือก (Variables &amp; Options)</h3>
          ${varsHtml}
          ${optsHtml}
        </section>
        <section class="fdb-box fdb-items">
          <h3>รายการ BOQ &amp; วิธีการคำนวณ (${items.length} รายการ)</h3>
          ${tableHtml}
          ${db.source ? `<div class="fdb-source">📎 ${escHtml(db.source)}</div>` : ''}
        </section>
      </div>`;
    return;
  }

  // Fallback: legacy short-form formula list
  const list = FORMULAS[systemKey] || [];
  if (!list.length) {
    dbContent.innerHTML = '<div class="preview-empty">ไม่มีสูตรสำหรับระบบนี้</div>';
    return;
  }
  dbContent.innerHTML = list.map(f => `
    <div class="formula-block">
      <h4>${escHtml(f.name)}</h4>
      <div class="formula-eq">${escHtml(f.eq)}</div>
      ${f.vars.length ? `<ul class="formula-vars">${f.vars.map(v => `<li>${escHtml(v)}</li>`).join('')}</ul>` : ''}
      <div class="formula-source">📎 ${escHtml(f.src)}</div>
    </div>`).join('');
}

// ── History (localStorage) ──
const HISTORY_KEY = 'farm_boq_history_v1';

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); }
  catch { return []; }
}
function saveHistory(list) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
}
function renderHistory() {
  const el = document.getElementById('history-list');
  if (!el) return;
  const list = loadHistory();
  if (!list.length) {
    el.innerHTML = '<div class="preview-empty">ยังไม่มีฟาร์มที่บันทึก — กดปุ่ม "บันทึกฟาร์มปัจจุบัน" เพื่อเริ่ม</div>';
    return;
  }
  el.innerHTML = list.map((item, i) => `
    <div class="history-card" data-idx="${i}">
      <div class="h-name">${escHtml(item.name || 'ฟาร์มไม่ระบุชื่อ')}</div>
      <div class="h-meta">${escHtml(item.savedAt || '')} · ${item.params?.width || '—'} × ${item.params?.length || '—'} ม.</div>
      <div class="h-actions">
        <button data-act="open">เปิด</button>
        <button data-act="dup">คัดลอก</button>
        <button data-act="del" class="danger">ลบ</button>
      </div>
    </div>`).join('');
}

document.getElementById('btn-save-farm')?.addEventListener('click', () => {
  if (!currentParams) {
    alert('ยังไม่มีข้อมูลฟาร์ม — โปรดอัพโหลด PDF หรือใช้ข้อมูลตัวอย่างก่อน');
    return;
  }
  const name = prompt('ตั้งชื่อฟาร์ม:', currentFilename || 'ฟาร์มใหม่');
  if (!name) return;
  const list = loadHistory();
  list.unshift({
    name,
    // merge: currentParams + ค่าปัจจุบันของ choice buttons (ไม่ได้ sync เข้า currentParams ตอนกด)
    params:   { ...currentParams, ...choiceValues, water_overrides: { ...waterOverrides } },
    detected: currentDetection ? { ...currentDetection } : null,
    savedAt:  new Date().toLocaleString('th-TH'),
  });
  saveHistory(list);
  renderHistory();
});

document.getElementById('history-list')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const card = btn.closest('.history-card');
  const idx = parseInt(card?.dataset.idx ?? '-1');
  const list = loadHistory();
  if (idx < 0 || !list[idx]) return;
  const act = btn.dataset.act;
  if (act === 'del') {
    if (!confirm(`ลบฟาร์ม "${list[idx].name}" ?`)) return;
    list.splice(idx, 1);
    saveHistory(list);
    renderHistory();
  } else if (act === 'open' || act === 'dup') {
    currentParams         = { ...list[idx].params };
    currentFilename       = list[idx].name;
    currentDetection      = list[idx].detected || null;
    currentDefaulted      = null;  // history = ค่ายืนยันแล้ว ไม่มี default
    confirmedDefaults.clear();
    userEditedAfterUpload = true;  // farm จาก history = ค่ามาจาก user แล้ว → ปลดล็อก BOQ
    // history = ถือว่า user ตั้งใจเปิดทุกระบบที่มีค่า > 0 (ตรวจจาก params)
    userTouchedSystems.clear();
    userControlledChecks.clear();
    const hp = currentParams;
    if ((hp.pan_rows|0)         > 0) userTouchedSystems.add('food_equipment');
    if ((hp.nipple_lines|0)     > 0) userTouchedSystems.add('water');
    if ((hp.num_fans|0)         > 0) userTouchedSystems.add('fan');
    if ((hp.num_heaters|0)      > 0) userTouchedSystems.add('heater');
    if ((Number(hp.silo_ton)||0) > 0) userTouchedSystems.add('silo');
    if ((hp.num_circ_fans|0)    > 0) userTouchedSystems.add('circulation_fan');
    if ((hp.evap_sides|0) > 0 || (hp.evap_sides_front|0) > 0) userTouchedSystems.add('evaporation');
    // ใช้ fillParams เต็มรูป → input value + choice button + PDF tag ถูกคืนสภาพ
    fillParams(currentParams);
    markDefaultInputs();   // history ไม่มี default → ล้างไฮไลต์
    if (typeof updateComputed === 'function') updateComputed();
    if (typeof schedulePreview === 'function') schedulePreview(50);
    if (typeof refreshPdfSummary === 'function') refreshPdfSummary();
    if (typeof refreshValidation === 'function') refreshValidation();
    activateView('sys-water'); // jump to a system view to see params
  }
});

// ── view router core ──
function activateView(viewId) {
  const shell = document.querySelector('.app-shell');
  if (!shell) return;
  shell.dataset.view = viewId;

  // strip the legacy `.hidden` class from sections that the view-router
  // controls — `.hidden { display:none !important }` would otherwise
  // beat the router's `display:block` rules.
  ['section-database', 'section-history', 'section-projects', 'section-project-detail'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  });

  // sidebar active state
  document.querySelectorAll('.sidebar .nav-item').forEach(n => n.classList.remove('active'));
  const navBtn = document.querySelector(`.sidebar .nav-item[data-view="${viewId}"]`);
  if (navBtn) navBtn.classList.add('active');

  // page title
  const meta = VIEW_TITLES[viewId] || { title: viewId, sub: '' };
  const titleEl = document.querySelector('.topbar .page-title');
  const subEl   = document.querySelector('.topbar .page-subtitle');
  if (titleEl) titleEl.textContent = meta.title;
  if (subEl)   subEl.textContent   = meta.sub;

  // view-specific hooks
  if (viewId.startsWith('db-')) {
    renderFormulaView(viewId.slice(3));
  } else if (viewId === 'history') {
    renderHistory();
  } else if (viewId === 'projects') {
    if (window.ProjectsUI) window.ProjectsUI.renderList();
  } else if (viewId.startsWith('sys-')) {
    // filter BOQ preview to that system tab if data exists
    const sysKey = viewId.slice(4);
    activeTabKey = sysKey;
    if (typeof renderPreview === 'function' && previewData) renderPreview();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('.sidebar .nav-item[data-view]').forEach(btn => {
  btn.addEventListener('click', () => activateView(btn.dataset.view));
});

function escHtml(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// Auto-update preview when any input changes
// + แก้ค่าฟิลด์ที่เป็น default เอง = ยืนยันค่านั้น (ปลดล็อกรายตัว)
Object.entries(inputs).forEach(([key, el]) => {
  if (!el) return;
  el.addEventListener('input', () => { confirmDefault(key); schedulePreview(420); });
});

// Auto-update when system checkboxes change
document.querySelectorAll('.sys-check input[type=checkbox]').forEach(cb => {
  cb.addEventListener('change', () => {
    activeTabKey = ''; // reset active tab since available systems changed
    userControlledChecks.add(cb.value); // user คลิกเอง → autoTick จะไม่ override
    schedulePreview(100);
  });
});

// ─── Download ─────────────────────────────────

btnDownload.addEventListener('click', () => {
  const params = collectParams();

  // ── กันดาวน์โหลดถ้ายังมีค่า default ที่ยังไม่ยืนยัน (Fix #1) ──
  const pend = pendingDefaultFields(params.include_systems);
  if (pend.length) {
    showError('ยังมีค่าที่เป็นค่าเริ่มต้น (อ่านจากแบบไม่ได้) — กรุณาตรวจสอบ/ยืนยันช่องสีเหลืองก่อนดาวน์โหลด');
    return;
  }

  // ── บังคับ: ถ้าออก BOQ ระบบน้ำ ต้องเลือก "จำนวนรู/ท่อ" ก่อน (ไม่มี default) ──
  if ((params.include_systems || []).includes('water') && !Number(params.nipple_holes)) {
    showError('ยังไม่ได้เลือก "จำนวนรู/ท่อ" ในระบบน้ำ — ต้องเลือกก่อน Export '
            + '(ค่านี้เปลี่ยนทุกโครงการ ต้องอ่านจากแบบ)');
    activateView('sys-water');
    const cg = document.getElementById('cg-nipple-holes');
    if (cg) { cg.classList.add('needs-choice'); cg.scrollIntoView({behavior:'smooth', block:'center'}); }
    return;
  }

  // ── ด่านตรวจ (soft): เด้ง dialog เฉพาะเมื่อมี "warn" (ปัญหาจริง) ──
  // ส่วน "info" (ยืนยันรุ่น) โชว์เป็น badge ในตารางเฉยๆ ไม่ขวางตอน export
  const review = (previewData && previewData.review) || {};
  const allFlags = Object.values(review).flat();
  const warnFlags = allFlags.filter(f => f.severity === 'warn');
  if (warnFlags.length) {
    showReviewDialog(allFlags, () => doDownload(params));
    return;
  }
  doDownload(params);
});

async function doDownload(params) {
  btnDownload.classList.add('hidden');
  dlLoading.classList.remove('hidden');

  try {
    const res = await fetch('/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (!res.ok) {
      const d = await res.json();
      showError(d.error || 'เกิดข้อผิดพลาดในการสร้างไฟล์');
    } else {
      // Trigger download
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = res.headers.get('Content-Disposition')
        ?.match(/filename\*?=([^;]+)/)?.[1]
        ?.replace(/^UTF-8''/, '')
        ?.replace(/"/g, '')
        || `BOQ_${currentFilename.replace('.pdf','')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  } catch (err) {
    showError('เชื่อมต่อไม่ได้: ' + err.message);
  } finally {
    btnDownload.classList.remove('hidden');
    dlLoading.classList.add('hidden');
  }
}

// ── ด่านตรวจ (soft) — dialog ก่อน export ──
function showReviewDialog(flags, onProceed) {
  const warnN = flags.filter(f => f.severity === 'warn').length;
  const seen = new Set();
  const uniq = flags.filter(f => {
    const k = f.code + '|' + f.reason;
    if (seen.has(k)) return false; seen.add(k); return true;
  });
  const list = uniq.slice(0, 10).map(f =>
    `<li class="rv-d-${f.severity}"><b>${escHtml(f.code)}</b> — ${escHtml(f.reason)}</li>`).join('');
  const more = uniq.length > 10 ? `<li class="rv-d-more">…และอีก ${uniq.length - 10} รายการ</li>` : '';

  const bd = document.createElement('div');
  bd.className = 'rv-dialog-backdrop';
  bd.innerHTML = `
    <div class="rv-dialog" role="dialog" aria-modal="true">
      <h3>⚠ ตรวจรายการก่อน Export</h3>
      <p class="rv-dialog-sub">พบ <b>${uniq.length}</b> รายการควรตรวจ${warnN ? ` · <b>${warnN}</b> ควรระวัง` : ''}
         <span style="opacity:.6">(เตือนเฉยๆ — ข้ามได้)</span></p>
      <ul class="rv-dialog-list">${list}${more}</ul>
      <div class="rv-dialog-actions">
        <button type="button" class="btn btn-outline" id="rv-review">🔍 ดูก่อน</button>
        <button type="button" class="btn btn-primary" id="rv-skip">⏭️ ข้ามไป Export</button>
      </div>
    </div>`;
  document.body.appendChild(bd);
  const close = () => bd.remove();
  bd.addEventListener('click', e => { if (e.target === bd) close(); });
  bd.querySelector('#rv-skip').addEventListener('click', () => { close(); onProceed(); });
  bd.querySelector('#rv-review').addEventListener('click', () => {
    close();
    const firstSys = Object.keys((previewData && previewData.review) || {})[0];
    if (firstSys) { activeTabKey = firstSys; }
    activateView('boq');
    if (typeof renderPreview === 'function' && previewData) renderPreview();
  });
}

function collectParams() {
  const p = { filename: currentFilename };
  Object.entries(inputs).forEach(([key, el]) => {
    if (!el) return;
    if (NULLABLE_DIM_FIELDS.has(key)) {
      // ว่าง → 0 (backend จะใช้ค่าโรงเรือนหลักแทน)
      const v = parseFloat(el.value);
      p[key] = isNaN(v) ? 0 : v;
      return;
    }
    p[key] = el.type === 'number'
      ? (el.step === '1' ? parseInt(el.value) : parseFloat(el.value))
      : el.value;
  });
  // choice button values
  p.holes_per_tube  = choiceValues.holes_per_tube;
  p.auger_feet      = choiceValues.auger_feet;
  p.hanger_type     = choiceValues.hanger_type;
  p.nipple_holes    = choiceValues.nipple_holes;   // '' = ยังไม่เลือก (บังคับเลือกก่อน Export)
  p.water_overrides = waterOverrides;               // ท่อเมน 1" ที่วัดจากแบบ
  p.heater_model    = 'AW250';  // รุ่นเดียว fixed
  p.circ_fan_model  = choiceValues.circ_fan_model || '';  // '' = ยังไม่เลือก
  p.fan_size        = choiceValues.fan_size  || '50';
  p.fan_model       = choiceValues.fan_model || '2010710057F';
  p.evap_brand      = choiceValues.evap_brand || '';      // '' = ยังไม่เลือก
  p.evap_angle      = choiceValues.evap_angle || '45/45';
  p.evap_pad_length = Number(choiceValues.evap_pad_length) || 1830;
  p.evap_pad_color  = String(choiceValues.evap_pad_color || 'BROWN').toUpperCase();
  p.evap_sides        = Number(choiceValues.evap_sides)       || 0;
  p.evap_sides_front  = Number(choiceValues.evap_sides_front) || 0;
  // รวบรวม checkboxes ระบบที่เลือก
  const checked = [...document.querySelectorAll('.sys-check input[type=checkbox]:not(:disabled):checked')]
    .map(cb => cb.value);
  p.include_systems = checked;
  return p;
}

// ─── Reset ────────────────────────────────────

btnReset.addEventListener('click', () => {
  fileInput.value = '';
  currentFilename       = '';
  currentParams         = null;
  currentDetection      = null;
  currentDefaulted      = null;
  confirmedDefaults.clear();
  markDefaultInputs();
  userEditedAfterUpload = false;
  userTouchedSystems.clear();
  userControlledChecks.clear();
  sectionDetect.classList.add('hidden');
  sectionParams.classList.add('hidden');
  sectionPreview.classList.add('hidden');
  sectionDl.classList.add('hidden');
  previewData  = {};
  activeTabKey = '';
  const side = document.getElementById('total-sidebar');
  if (side) side.classList.add('hidden');
  hideError();
  // reset checkboxes กลับเป็น checked ทั้งหมด
  document.querySelectorAll('.sys-check input[type=checkbox]:not(:disabled)')
    .forEach(cb => { cb.checked = true; });
  // ปิด PDF Summary + รี-รัน validation จะได้ badge เปลี่ยนสถานะ
  if (typeof refreshPdfSummary === 'function') refreshPdfSummary();
  if (typeof refreshValidation === 'function') refreshValidation();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ─── Helpers ──────────────────────────────────

function setLoading(on) {
  dropIdle.classList.toggle('hidden', on);
  dropLoading.classList.toggle('hidden', !on);
}

function showError(msg) {
  uploadError.textContent = '⚠️ ' + msg;
  uploadError.classList.remove('hidden');
}

function hideError() {
  uploadError.classList.add('hidden');
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ── PDF debug panel (แสดงเมื่ออัพไฟล์แล้วไม่เจอระบบใดเลย) ──
function showPdfDebug(data) {
  let panel = document.getElementById('pdf-debug-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'pdf-debug-panel';
    panel.style.cssText = 'margin:16px 0;padding:16px;border:2px solid #f59e0b;'
      + 'background:#fffbeb;border-radius:8px;font-size:14px;';
    const host = document.getElementById('section-detect') || document.body;
    host.parentNode.insertBefore(panel, host.nextSibling);
  }
  const d = data.debug || {};
  const kw = d.keywords_found || {};
  const kwRow = Object.entries(kw)
    .map(([k, v]) => `<span style="margin-right:8px;">${v ? '✅' : '❌'} ${k}</span>`)
    .join('');
  const preview = (d.normalized_text || d.raw_text || '').slice(0, 2000);
  panel.innerHTML = `
    <div style="font-weight:bold;color:#b45309;margin-bottom:8px;">
      ⚠️ ไม่พบระบบใน PDF นี้
    </div>
    <div style="margin-bottom:8px;">${data.hint || ''}</div>
    <div style="margin-bottom:8px;">
      <b>คีย์เวิร์ดที่ตรวจ:</b> ${kwRow}
    </div>
    <div style="margin-bottom:4px;">
      <b>ข้อมูล PDF:</b> ${d.total_pages} หน้า • อ่าน ${d.pages_scanned} หน้า
      • ข้อความ ${d.text_length} ตัวอักษร • text-layer:
      ${d.has_text_layer ? 'มี' : '<span style="color:red;">ไม่มี (อาจเป็นไฟล์สแกน)</span>'}
    </div>
    <details style="margin-top:8px;">
      <summary style="cursor:pointer;color:#2563eb;">
        ดูตัวอย่างข้อความที่อ่านได้ (${preview.length} ตัวอักษร)
      </summary>
      <pre style="background:#1e293b;color:#e2e8f0;padding:12px;border-radius:6px;
        max-height:300px;overflow:auto;white-space:pre-wrap;font-size:12px;
        margin-top:8px;">${escapeHtml(preview) || '(ว่าง — PDF นี้ไม่มี text layer)'}</pre>
    </details>
  `;
  panel.classList.remove('hidden');
}

function hidePdfDebug() {
  const panel = document.getElementById('pdf-debug-panel');
  if (panel) panel.classList.add('hidden');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g,
    c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* ════════════════════════════════════════════════════════════════════
   Phase 4a — Validation Panel + PDF Summary (runtime)
   Hooks into existing input events; defensive null-checks throughout
   so deleting validation.js leaves the rest of app.js working.
   ════════════════════════════════════════════════════════════════════ */

const VAL_BADGE_ID    = 'validation-badge';
const VAL_DRAWER_ID   = 'validation-drawer';
const VAL_BACKDROP_ID = 'val-drawer-backdrop';
const VAL_LIST_ID     = 'val-list';
const VAL_SUMMARY_ID  = 'val-summary';

let _valDebounce = null;

// build a "live params" snapshot from current inputs (incl. choice buttons)
// — uses collectParams() but cheaper (no include_systems list, just values)
function getLiveParams() {
  const p = {};
  Object.entries(inputs).forEach(([key, el]) => {
    if (!el) return;
    const raw = el.value;
    const n = parseFloat(raw);
    p[key] = isNaN(n) ? raw : n;
  });
  Object.assign(p, choiceValues);
  return p;
}

function refreshValidation() {
  if (typeof window.runValidation !== 'function') return;
  const params = getLiveParams();
  const issues = window.runValidation(params);
  paintValidationBadge(issues);
  paintValidationDrawer(issues);
  highlightInvalidInputs(issues);
}

function scheduleValidation(delay = 220) {
  clearTimeout(_valDebounce);
  _valDebounce = setTimeout(refreshValidation, delay);
}

function paintValidationBadge(issues) {
  const badge = document.getElementById(VAL_BADGE_ID);
  if (!badge) return;
  const errors   = issues.filter(i => i.severity === 'error').length;
  const warns    = issues.filter(i => i.severity === 'warn').length;
  const infos    = issues.filter(i => i.severity === 'info').length;
  const total    = errors + warns + infos;

  badge.classList.remove('val-ok', 'val-warn', 'val-error');
  const iconEl  = badge.querySelector('.val-icon');
  const labelEl = badge.querySelector('.val-label');
  const cntEl   = badge.querySelector('.val-count');

  if (errors > 0) {
    badge.classList.add('val-error');
    if (iconEl)  iconEl.textContent  = '🚨';
    if (labelEl) labelEl.textContent = 'มีข้อผิดพลาด';
    if (cntEl)   { cntEl.textContent = String(errors); cntEl.classList.remove('hidden'); }
  } else if (warns > 0) {
    badge.classList.add('val-warn');
    if (iconEl)  iconEl.textContent  = '⚠';
    if (labelEl) labelEl.textContent = 'มีคำเตือน';
    if (cntEl)   { cntEl.textContent = String(warns); cntEl.classList.remove('hidden'); }
  } else {
    badge.classList.add('val-ok');
    if (iconEl)  iconEl.textContent  = '✓';
    if (labelEl) labelEl.textContent = 'Input OK';
    if (cntEl)   { cntEl.textContent = '0'; cntEl.classList.add('hidden'); }
  }
  badge.dataset.errorCount = errors;
  badge.dataset.warnCount  = warns;
  badge.dataset.infoCount  = infos;
  badge.dataset.totalCount = total;
}

function paintValidationDrawer(issues) {
  const list = document.getElementById(VAL_LIST_ID);
  const sum  = document.getElementById(VAL_SUMMARY_ID);
  if (!list || !sum) return;

  const errors = issues.filter(i => i.severity === 'error').length;
  const warns  = issues.filter(i => i.severity === 'warn').length;
  const infos  = issues.filter(i => i.severity === 'info').length;

  sum.innerHTML = `
    <div class="vs-line"><span>🚨 Error (block export)</span><strong>${errors}</strong></div>
    <div class="vs-line"><span>⚠ Warning</span><strong>${warns}</strong></div>
    <div class="vs-line"><span>ℹ Info</span><strong>${infos}</strong></div>
  `;

  if (!issues.length) {
    list.innerHTML = `
      <div class="val-empty">
        <strong>✓</strong>
        ข้อมูล input ครบถ้วน ไม่พบปัญหา
      </div>`;
    return;
  }

  // sort: error → warn → info
  const order = { error: 0, warn: 1, info: 2 };
  const sorted = [...issues].sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  const ICON   = { error: '🚨', warn: '⚠', info: 'ℹ' };

  list.innerHTML = sorted.map(it => `
    <div class="val-item sev-${escapeHtml(it.severity)}" data-rule="${escapeHtml(it.id)}">
      <div class="vi-icon">${ICON[it.severity] || '•'}</div>
      <div class="vi-body">
        <div class="vi-msg">${escapeHtml(it.message || '')}</div>
        ${it.hint ? `<div class="vi-hint">${escapeHtml(it.hint)}</div>` : ''}
      </div>
      ${it.targetInput || it.targetView
        ? `<button type="button" class="vi-fix"
             data-input="${escapeHtml(it.targetInput || '')}"
             data-view="${escapeHtml(it.targetView || '')}">ไปแก้</button>`
        : ''}
    </div>`).join('');
}

function highlightInvalidInputs(issues) {
  // strip prior highlights
  document.querySelectorAll('.input-invalid, .input-warning')
          .forEach(el => el.classList.remove('input-invalid', 'input-warning'));
  for (const it of issues) {
    if (!it.targetInput) continue;
    const el = document.getElementById(it.targetInput);
    if (!el) continue;
    if (it.severity === 'error') el.classList.add('input-invalid');
    else if (it.severity === 'warn') el.classList.add('input-warning');
  }
}

// ── Drawer toggle ──
function openValDrawer() {
  refreshValidation();
  document.getElementById(VAL_DRAWER_ID)?.classList.remove('hidden');
  document.getElementById(VAL_BACKDROP_ID)?.classList.remove('hidden');
}
function closeValDrawer() {
  document.getElementById(VAL_DRAWER_ID)?.classList.add('hidden');
  document.getElementById(VAL_BACKDROP_ID)?.classList.add('hidden');
}

document.getElementById(VAL_BADGE_ID)?.addEventListener('click', openValDrawer);
// ปุ่ม "🔍 เปิดดูรายการที่ต้องแก้" ในข้อความ BOQ Locked
document.addEventListener('click', (e) => {
  if (e.target?.id === 'boq-unlock-open') openValDrawer();
  // ปุ่ม "✓ ยืนยันว่าค่าเริ่มต้นทั้งหมดถูกต้อง" — ปลดล็อกค่า default ทั้งหมด
  if (e.target?.id === 'btn-confirm-defaults') confirmAllDefaults();
});
document.getElementById('val-close')?.addEventListener('click', closeValDrawer);
document.getElementById(VAL_BACKDROP_ID)?.addEventListener('click', closeValDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeValDrawer();
});

// ── Drawer item "ไปแก้" → jump to view + scroll + focus input ──
document.getElementById(VAL_LIST_ID)?.addEventListener('click', (e) => {
  const btn = e.target.closest('.vi-fix');
  if (!btn) return;
  const view  = btn.dataset.view;
  const input = btn.dataset.input;
  closeValDrawer();
  if (view) activateView(view);
  if (input) {
    setTimeout(() => {
      const el = document.getElementById(input);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
      el.classList.add('input-invalid'); // emphasize for a beat
      setTimeout(() => refreshValidation(), 1200);
    }, 200);
  }
});

// ── Hook validation refresh + user-edit flag + system-touched tracking ──
const _markEdited = () => { userEditedAfterUpload = true; };
const _markSystemTouchedFromInput = (id) => {
  const sys = INPUT_TO_SYSTEM[id];
  if (sys) userTouchedSystems.add(sys);
};
const _markSystemTouchedFromChoice = (group) => {
  const sys = CHOICE_TO_SYSTEM[group];
  if (sys) userTouchedSystems.add(sys);
};
Object.entries(inputs).forEach(([key, el]) => {
  if (!el) return;
  const onUserChange = () => {
    _markEdited();
    _markSystemTouchedFromInput(el.id);
    scheduleValidation();
  };
  el.addEventListener('input',  onUserChange);
  el.addEventListener('change', onUserChange);
});
document.querySelectorAll('.sys-check input[type=checkbox]')
        .forEach(cb => cb.addEventListener('change', () => { _markEdited(); scheduleValidation(); }));
document.querySelectorAll('.choice-btn').forEach(b => {
  b.addEventListener('click', () => {
    _markEdited();
    _markSystemTouchedFromChoice(b.dataset.group);
    scheduleValidation(60);
  });
});

// initial render after page load (input might already have values from autofill)
document.addEventListener('DOMContentLoaded', () => {
  refreshValidation();
  refreshPdfSummary();
});

// ── Block download when there are errors (always, regardless of userEdited) ──
// Note: Export gate เข้มกว่า BOQ preview gate
//   - BOQ preview: ปลดล็อกถ้า user แก้ input เอง (ใจดี)
//   - Export: บล็อกถ้ามี error เสมอ (ของจริง ส่งลูกค้า)
btnDownload?.addEventListener('click', (e) => {
  if (typeof window.runValidation !== 'function') return;
  const issues = window.runValidation(getLiveParams());
  const errs = issues.filter(i => i.severity === 'error');
  if (errs.length) {
    e.preventDefault();
    e.stopImmediatePropagation();
    alert(
      `❌ ไม่สามารถ Export ได้ — มีข้อผิดพลาด ${errs.length} ข้อ\n\n` +
      errs.map(it => '• ' + it.message).join('\n') +
      `\n\nคลิก badge ด้านบนเพื่อดูรายละเอียดและแก้ไข`
    );
    openValDrawer();
  }
}, true); // capture phase → runs before the existing download handler

/* ──────────────────────────────────────────────────────────────────
   PDF Summary panel — show what was extracted from blueprint
   ────────────────────────────────────────────────────────────────── */

function refreshPdfSummary() {
  const card  = document.getElementById('pdf-summary-card');
  const grid  = document.getElementById('pdf-summary-grid');
  const cnt   = document.getElementById('pdf-summary-count');
  const sub   = document.getElementById('pdf-summary-sub');
  const empty = document.getElementById('pdf-summary-empty');
  if (!card || !grid) return;

  // hide entirely until a PDF (or sample) was loaded
  if (!currentParams) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');

  // ผ่าน detection map ให้ summarize → ฟิลด์ที่ backend ตั้ง default
  // (เช่น num_heaters=4 ตอน PDF ไม่มี heater) จะถูกกรองออก
  const fields = (typeof window.summarizePdfFields === 'function')
    ? window.summarizePdfFields(currentParams, currentDetection)
    : [];

  // นับจำนวนระบบที่ตรวจเจอจริง
  const detectedSystems = currentDetection
    ? Object.entries(currentDetection).filter(([k, v]) => v).map(([k]) => k)
    : [];

  if (cnt) cnt.textContent = `${fields.length} ฟิลด์ · ${detectedSystems.length} ระบบที่ตรวจเจอ`;
  if (sub) {
    if (currentFilename) {
      sub.textContent = `จากไฟล์: ${currentFilename}` +
        (detectedSystems.length === 0 ? ' (ไม่พบระบบใดเลย)' : '');
    } else {
      sub.textContent = 'รายการตัวเลขที่ระบบดึงมาจากไฟล์';
    }
  }

  if (!fields.length) {
    card.classList.remove('has-data');
    grid.innerHTML = '';
    if (empty) {
      if (!currentDetection) {
        empty.textContent = 'ข้อมูลนี้ไม่ได้มาจาก PDF (มาจาก history หรือกรอกเอง)';
      } else if (detectedSystems.length === 0) {
        empty.textContent = 'PDF นี้ไม่พบระบบใดเลย — กรุณาตรวจสอบไฟล์ หรือกรอกข้อมูลเอง';
      } else {
        empty.textContent = 'ระบบตรวจพบบางระบบ แต่ไม่มีตัวเลขที่อ่านได้';
      }
    }
    return;
  }

  card.classList.add('has-data');
  grid.innerHTML = fields.map(f => `
    <div class="pdf-field" data-key="${escapeHtml(f.key)}">
      <div class="pf-icon">${f.icon || '•'}</div>
      <div>
        <div class="pf-label">${escapeHtml(f.label || f.key)}</div>
        <div class="pf-value">${escapeHtml(String(f.value))}<span class="pf-unit">${escapeHtml(f.unit || '')}</span></div>
      </div>
    </div>`).join('');
}

// (refreshPdfSummary + refreshValidation ถูกเรียกตรงๆ ที่ upload/sample/history)

