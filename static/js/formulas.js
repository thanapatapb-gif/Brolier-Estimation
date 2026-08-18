/* ════════════════════════════════════════════════════════════════════
   formulas.js — Formula/Database catalog loader  (Fix #2)
   ────────────────────────────────────────────────────────────────────
   เดิมไฟล์นี้ hard-code catalog (vars/options/items) ซ้ำกับ farm_estimator.py
   → ดริฟต์ได้ง่าย ตอนนี้ย้ายไป backend แล้ว:

     • รหัส/ชื่อ/หน่วย  → derive จาก calc_*_system()
     • options          → derive จาก code-map dicts
     • vars + สูตร      → formula_catalog.py

   ไฟล์นี้แค่ fetch /formulas → window.FORMULAS_DB (single source = Python)
   app.js: renderFormulaView() อ่านจาก window.FORMULAS_DB เหมือนเดิม
   ──────────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  // ถ้าตอนนี้เปิดแท็บฐานข้อมูลสูตรของระบบใดอยู่ → re-render ทันทีที่โหลดเสร็จ
  function refreshActiveDbView() {
    const shell = document.querySelector('.app-shell');
    const view = shell && shell.dataset ? shell.dataset.view : '';
    if (view && view.startsWith('db-') && typeof window.renderFormulaView === 'function') {
      window.renderFormulaView(view.slice(3));
    }
  }

  fetch('/formulas')
    .then(r => (r.ok ? r.json() : Promise.reject('HTTP ' + r.status)))
    .then(db => {
      if (!db || db.error) throw new Error(db && db.error ? db.error : 'empty');
      window.FORMULAS_DB = db;
      refreshActiveDbView();
    })
    .catch(err => console.warn('[formulas] โหลด catalog ไม่ได้:', err));
})();
