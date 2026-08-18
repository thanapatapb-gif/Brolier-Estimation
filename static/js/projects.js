/* ══════════════════════════════════════════════════════════════
   Project Tracking UI — vanilla IIFE, publishes window.ProjectsUI
   คุยกับ backend ผ่าน /api/* (SQLite) — คนละชั้นกับ Saved Farms
   ══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const STATUS_LABELS = {
    planning: 'วางแผน', in_progress: 'กำลังก่อสร้าง',
    on_hold: 'พักงาน', done: 'เสร็จสิ้น',
  };
  const SYSTEM_LABELS = {
    food_equipment: '🍽️ ระบบให้อาหาร', silo: '🌾 ไซโล + สกรู',
    water: '💧 ระบบน้ำ', evaporation: '❄️ Evaporation',
    circulation_fan: '🌀 Circulation Fan', fan: '💨 พัดลมหลัก',
    heater: '🔥 Heater',
  };
  const INSTALL_STATUS = {
    not_started: 'ยังไม่เริ่ม', delivered: 'ส่งของแล้ว',
    installing: 'กำลังติดตั้ง', done: 'เสร็จ',
  };
  const INSTALL_CYCLE = ['not_started', 'delivered', 'installing', 'done'];

  let allProjects = [];
  let filterStatus = 'all';
  let searchTerm = '';
  let viewMode = 'cards';         // 'cards' | 'timeline'
  let current = null;             // project detail ที่เปิดอยู่
  const phaseTimers = {};

  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  // ── helpers ──
  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async function api(method, path, body) {
    const opt = { method, headers: {} };
    if (body !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    const res = await fetch('/api' + path, opt);
    let data = null;
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error((data && data.error) || 'เกิดข้อผิดพลาด');
    return data;
  }

  function dueBadge(days) {
    if (days === null || days === undefined) return '';
    if (days < 0) return `<span class="pj-due late">เลยกำหนด ${Math.abs(days)} วัน</span>`;
    if (days <= 14) return `<span class="pj-due soon">เหลืออีก ${days} วัน</span>`;
    return `<span class="pj-due ok">เหลืออีก ${days} วัน</span>`;
  }

  function snapshotQty(system, snap) {
    if (!snap) return '';
    const n = (x) => (x === undefined || x === null || x === '') ? null : Number(x);
    const mul = (a, b) => (n(a) != null && n(b) != null) ? n(a) * n(b) : null;
    let v = null, unit = '';
    switch (system) {
      case 'food_equipment': v = n(snap.total_pans) ?? mul(snap.pan_rows, snap.pans_per_row); unit = 'จาน'; break;
      case 'water':          v = n(snap.total_nipples) ?? mul(snap.nipple_lines, snap.nipples_per_line); unit = 'ตัว'; break;
      case 'silo':           v = n(snap.silo_ton); unit = 'ตัน'; break;
      case 'fan':            v = n(snap.num_fans); unit = 'ตัว'; break;
      case 'heater':         v = n(snap.num_heaters); unit = 'ตัว'; break;
      case 'circulation_fan':v = n(snap.num_circ_fans); unit = 'ตัว'; break;
      default: return '';
    }
    return (v == null || v === 0) ? '' : `ประเมินไว้ ${v} ${unit}`;
  }

  // ════════════════════ LIST / DASHBOARD ════════════════════
  async function renderList() {
    const box = document.getElementById('pj-list');
    if (!box) return;
    try {
      allProjects = await api('GET', '/projects');
    } catch (e) {
      box.innerHTML = `<div class="error-box">โหลดข้อมูลไม่ได้: ${esc(e.message)}</div>`;
      return;
    }
    updateAttachDropdown();
    paintKpis();
    paint();
  }

  // เลือกโครงการตาม filter + search (ใช้ร่วมทั้งการ์ดและไทม์ไลน์)
  function filteredProjects() {
    let list = allProjects.slice();
    if (filterStatus !== 'all') list = list.filter(p => p.status === filterStatus);
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      list = list.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.customer || '').toLowerCase().includes(q) ||
        (p.code || '').toLowerCase().includes(q));
    }
    return list;
  }

  // สลับ container ตามโหมด แล้ว render
  function paint() {
    const listBox = document.getElementById('pj-list');
    const tlBox = document.getElementById('pj-timeline');
    if (viewMode === 'timeline') {
      listBox.classList.add('hidden');
      tlBox.classList.remove('hidden');
      paintTimeline();
    } else {
      tlBox.classList.add('hidden');
      listBox.classList.remove('hidden');
      paintCards();
    }
  }

  function paintKpis() {
    const total = allProjects.length;
    const active = allProjects.filter(p => p.status === 'in_progress').length;
    const late = allProjects.filter(p =>
      p.status !== 'done' && p.days_left !== null && p.days_left < 0).length;
    const issues = allProjects.reduce((s, p) => s + (p.open_issues || 0), 0);
    setText('pj-kpi-total', total);
    setText('pj-kpi-active', active);
    setText('pj-kpi-late', late);
    setText('pj-kpi-issues', issues);
  }

  function paintCards() {
    const box = document.getElementById('pj-list');
    const list = filteredProjects();
    if (!list.length) {
      box.innerHTML = `<div class="preview-empty">${allProjects.length
        ? 'ไม่พบโครงการตามเงื่อนไข' : 'ยังไม่มีโครงการ — กด “＋ โครงการใหม่” เพื่อเริ่ม'}</div>`;
      return;
    }
    box.innerHTML = list.map(cardHtml).join('');
    box.querySelectorAll('.pj-card').forEach(el =>
      el.addEventListener('click', () => openProject(Number(el.dataset.id))));
  }

  // ════════════════════ TIMELINE (Gantt) ════════════════════
  function parseDate(s) {
    if (!s) return null;
    const d = new Date(s.slice(0, 10) + 'T00:00:00');
    return isNaN(d) ? null : d;
  }
  const DAY = 86400000;
  const monthLabel = (d) => `${TH_MONTHS[d.getMonth()]} ${String((d.getFullYear() + 543) % 100).padStart(2, '0')}`;

  function paintTimeline() {
    const box = document.getElementById('pj-timeline');
    const list = filteredProjects();
    // แยกโครงการที่มีช่วงเวลา (ต้องมีทั้งวันเริ่มและกำหนดเสร็จ)
    const dated = [], undatedRows = [];
    list.forEach(p => {
      const s = parseDate(p.start_date), e = parseDate(p.target_end_date);
      if (s && e && e >= s) dated.push({ p, s, e });
      else undatedRows.push(p);
    });

    if (!list.length) {
      box.innerHTML = `<div class="preview-empty">${allProjects.length
        ? 'ไม่พบโครงการตามเงื่อนไข' : 'ยังไม่มีโครงการ'}</div>`;
      return;
    }
    if (!dated.length) {
      box.innerHTML = `<div class="preview-empty">ยังไม่มีโครงการที่ระบุ “วันเริ่ม” และ “กำหนดเสร็จ” ครบ — กรอกวันที่ในฟอร์มโครงการเพื่อดูไทม์ไลน์</div>`;
      return;
    }

    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00');
    // ขอบเขตเวลา = ต้นเดือนแรกสุด → สิ้นเดือนท้ายสุด (รวมวันนี้)
    let min = new Date(Math.min(...dated.map(x => +x.s), +today));
    let max = new Date(Math.max(...dated.map(x => +x.e), +today));
    min = new Date(min.getFullYear(), min.getMonth(), 1);
    max = new Date(max.getFullYear(), max.getMonth() + 1, 0); // สิ้นเดือน
    const span = Math.max(1, (max - min) / DAY);
    const pct = (d) => ((d - min) / DAY / span) * 100;

    // แถวเดือนหัวตาราง
    const months = [];
    let cur = new Date(min);
    while (cur <= max) {
      const mStart = new Date(cur.getFullYear(), cur.getMonth(), 1);
      const mEnd = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
      const left = pct(mStart < min ? min : mStart);
      const right = pct(mEnd > max ? max : mEnd);
      months.push(`<div class="pj-tl-month" style="left:${left}%;width:${right - left}%">${monthLabel(mStart)}</div>`);
      cur = mEnd;
    }

    const rows = dated.map(({ p, s, e }) => {
      const left = pct(s), width = Math.max(0.8, pct(e) - pct(s));
      const prog = p.progress || 0;
      const late = p.status !== 'done' && p.days_left !== null && p.days_left < 0;
      return `
        <div class="pj-tl-row" data-id="${p.id}">
          <div class="pj-tl-label" title="${esc(p.name)}">
            <span class="pj-chip ${p.status}" style="padding:1px 7px">${(STATUS_LABELS[p.status] || '').slice(0, 4) || '—'}</span>
            ${esc(p.name)}
          </div>
          <div class="pj-tl-track">
            <div class="pj-tl-bar ${p.status} ${late ? 'late' : ''}" style="left:${left}%;width:${width}%" title="${p.start_date} → ${p.target_end_date} · ${prog}%">
              <span class="pj-tl-fill" style="width:${prog}%"></span>
              <span class="pj-tl-bar-txt">${prog}%</span>
            </div>
          </div>
        </div>`;
    }).join('');

    const todayLeft = pct(today);
    const todayLine = (today >= min && today <= max)
      ? `<div class="pj-tl-today" style="left:calc(var(--tl-label) + (100% - var(--tl-label)) * ${todayLeft / 100})"><span>วันนี้</span></div>` : '';

    const undatedNote = undatedRows.length
      ? `<div class="pj-tl-undated">ไม่ได้แสดง ${undatedRows.length} โครงการที่ยังไม่ระบุช่วงเวลา: ${undatedRows.map(p => esc(p.name)).join(', ')}</div>`
      : '';

    box.innerHTML = `
      <div class="pj-tl-wrap">
        <div class="pj-tl-head">
          <div class="pj-tl-head-label">โครงการ</div>
          <div class="pj-tl-head-months">${months.join('')}</div>
        </div>
        <div class="pj-tl-body">
          ${todayLine}
          ${rows}
        </div>
      </div>
      ${undatedNote}`;

    box.querySelectorAll('.pj-tl-row').forEach(el =>
      el.addEventListener('click', () => openProject(Number(el.dataset.id))));
  }

  function cardHtml(p) {
    const pct = p.progress || 0;
    const done = pct >= 100 || p.status === 'done';
    const meta = [];
    if (p.customer) meta.push(`<div class="row">👤 ${esc(p.customer)}</div>`);
    if (p.province || p.site) meta.push(`<div class="row">📍 ${esc(p.province || p.site)}</div>`);
    if (p.house_count) meta.push(`<div class="row">🏠 ${esc(p.house_count)} โรงเรือน</div>`);
    const badges = [];
    if (p.status !== 'done') badges.push(dueBadge(p.days_left));
    if (p.open_issues) badges.push(`<span class="pj-issue-badge">⚠ ${p.open_issues} ปัญหา</span>`);
    return `
      <div class="pj-card" data-id="${p.id}">
        <div class="pj-card-top">
          <div>
            <div class="pj-card-name">${esc(p.name)}</div>
            ${p.code ? `<div class="pj-card-code">${esc(p.code)}</div>` : ''}
          </div>
          <span class="pj-chip ${p.status}">${STATUS_LABELS[p.status] || p.status}</span>
        </div>
        <div class="pj-card-meta">${meta.join('')}</div>
        <div class="pj-bar-row">
          <div class="pj-bar ${done ? 'done' : ''}"><span style="width:${pct}%"></span></div>
          <div class="pj-bar-pct">${pct}%</div>
        </div>
        ${badges.length ? `<div class="pj-card-badges">${badges.join('')}</div>` : ''}
      </div>`;
  }

  // ════════════════════ DETAIL ════════════════════
  async function openProject(id) {
    const box = document.getElementById('pj-detail');
    box.innerHTML = '<div class="preview-empty">กำลังโหลด…</div>';
    if (typeof activateView === 'function') activateView('project-detail');
    try {
      current = await api('GET', '/projects/' + id);
    } catch (e) {
      box.innerHTML = `<div class="error-box">โหลดไม่ได้: ${esc(e.message)}</div>`;
      return;
    }
    renderDetail();
  }

  function overallProgress() {
    if (!current || !current.phases.length) return 0;
    let w = 0, acc = 0;
    current.phases.forEach(ph => { w += (ph.weight || 0); acc += (ph.weight || 0) * (ph.progress_pct || 0); });
    return w ? Math.round(acc / w * 10) / 10 : 0;
  }

  function renderDetail() {
    const p = current;
    const box = document.getElementById('pj-detail');
    const activePhase = p.phases.find(ph => (ph.progress_pct || 0) > 0 && (ph.progress_pct || 0) < 100)
      || p.phases.find(ph => (ph.progress_pct || 0) < 100) || p.phases[p.phases.length - 1];
    box.innerHTML = `
      <div class="pj-detail-head">
        <button type="button" class="pj-back" id="pj-back">←</button>
        <div>
          <div class="pj-detail-title">${esc(p.name)}</div>
          <div class="pj-detail-sub">${p.code ? esc(p.code) + ' · ' : ''}${esc(p.customer || '')}${p.province ? ' · ' + esc(p.province) : ''}</div>
        </div>
        <div class="pj-detail-actions">
          <span class="pj-chip ${p.status}">${STATUS_LABELS[p.status] || p.status}</span>
          <button type="button" class="btn btn-outline" id="pj-edit">✎ แก้ไข</button>
          <button type="button" class="btn btn-ghost" id="pj-delete">ลบ</button>
        </div>
      </div>

      <div class="pj-detail-kpis">
        <div class="pj-kpi"><div class="pj-kpi-val" id="pj-d-progress">${overallProgress()}%</div><div class="pj-kpi-label">ความคืบหน้ารวม</div></div>
        <div class="pj-kpi"><div class="pj-kpi-val" style="font-size:16px">${esc(activePhase ? activePhase.name : '—')}</div><div class="pj-kpi-label">งวดที่กำลังทำ</div></div>
        <div class="pj-kpi ${p.days_left !== null && p.days_left < 0 && p.status !== 'done' ? 'pj-kpi-danger' : ''}">
          <div class="pj-kpi-val" style="font-size:18px">${p.target_end_date || '—'}</div><div class="pj-kpi-label">กำหนดเสร็จ ${p.days_left !== null && p.status !== 'done' ? '(' + (p.days_left < 0 ? 'เลย ' + Math.abs(p.days_left) : 'เหลือ ' + p.days_left) + ' วัน)' : ''}</div></div>
        <div class="pj-kpi ${p.open_issues ? 'pj-kpi-danger' : ''}"><div class="pj-kpi-val" id="pj-d-issues">${p.open_issues}</div><div class="pj-kpi-label">ปัญหาค้าง</div></div>
      </div>

      <div class="pj-panel">
        <div class="pj-panel-title">📊 งวดงาน (${p.phases.length})</div>
        ${p.phases.map(phaseHtml).join('')}
      </div>

      <div class="pj-panel">
        <div class="pj-panel-title">🔧 การติดตั้งอุปกรณ์</div>
        <div class="pj-install-grid">${p.installs.map(installHtml).join('')}</div>
      </div>

      <div class="pj-panel">
        <div class="pj-panel-title">📝 บันทึกความคืบหน้า</div>
        <div class="pj-log-form">
          <label>วันที่<input type="date" id="ulog-date" value="${new Date().toISOString().slice(0, 10)}"></label>
          <label>งวดงาน<select id="ulog-phase"><option value="">— ไม่ระบุ —</option>${p.phases.map(ph => `<option value="${ph.id}">${esc(ph.name)}</option>`).join('')}</select></label>
          <label>ความคืบหน้า %<input type="number" id="ulog-pct" min="0" max="100" placeholder="เช่น 50"></label>
          <label>ผู้บันทึก<input type="text" id="ulog-author" value="${esc(localStorage.getItem('pj_author') || '')}" placeholder="ชื่อผู้บันทึก"></label>
          <label style="grid-column:1/-1">หมายเหตุ<textarea id="ulog-note" rows="2" placeholder="รายละเอียดงานที่ทำ…"></textarea></label>
          <button type="button" class="btn btn-primary" id="ulog-save" style="grid-column:1/-1">บันทึก</button>
        </div>
        <div>${p.updates.length ? p.updates.map(updateHtml).join('') : '<div class="preview-empty">ยังไม่มีบันทึก</div>'}</div>
      </div>

      <div class="pj-panel">
        <div class="pj-panel-title">⚠️ ปัญหาหน้างาน</div>
        <div class="pj-log-form">
          <label style="grid-column:1/-1">หัวข้อปัญหา<input type="text" id="iss-title" placeholder="เช่น เหล็กส่งช้า, ฝนตกงานหยุด"></label>
          <label>ความรุนแรง<select id="iss-sev"><option value="low">ต่ำ</option><option value="normal" selected>ปกติ</option><option value="high">สูง</option></select></label>
          <label>ผู้แจ้ง<input type="text" id="iss-by" value="${esc(localStorage.getItem('pj_author') || '')}"></label>
          <label style="grid-column:1/-1">รายละเอียด<textarea id="iss-detail" rows="2"></textarea></label>
          <button type="button" class="btn btn-primary" id="iss-save" style="grid-column:1/-1">แจ้งปัญหา</button>
        </div>
        <div>${p.issues.length ? p.issues.map(issueHtml).join('') : '<div class="preview-empty">ไม่มีปัญหาค้าง</div>'}</div>
      </div>`;
    attachDetailHandlers();
  }

  function phaseHtml(ph) {
    const pct = ph.progress_pct || 0;
    const done = pct >= 100;
    return `
      <div class="pj-phase" data-phase="${ph.id}" data-weight="${ph.weight || 0}">
        <div><span class="pj-phase-name">${ph.seq}. ${esc(ph.name)}</span> <span class="pj-phase-weight">(น้ำหนัก ${ph.weight})</span></div>
        <div class="pj-bar-pct phase-pct">${pct}%</div>
        <div class="pj-phase-ctrl">
          <input type="range" min="0" max="100" step="5" value="${pct}" class="phase-range">
          <div class="pj-bar ${done ? 'done' : ''}" style="flex:1"><span style="width:${pct}%"></span></div>
          <input type="number" min="0" max="100" value="${pct}" class="num phase-num">
        </div>
      </div>`;
  }

  function installHtml(it) {
    const qty = snapshotQty(it.system, current.boq_snapshot);
    return `
      <div class="pj-install" data-install="${it.id}">
        <div class="pj-install-name">${SYSTEM_LABELS[it.system] || it.system}</div>
        ${qty ? `<div class="pj-install-qty">${esc(qty)}</div>` : ''}
        <button type="button" class="pj-install-btn ${it.status}">${INSTALL_STATUS[it.status]}</button>
      </div>`;
  }

  function updateHtml(u) {
    const phName = u.phase_id ? (current.phases.find(p => p.id === u.phase_id) || {}).name : '';
    return `<div class="pj-log-item">
      ${u.progress_pct !== null && u.progress_pct !== undefined ? `<b>${u.progress_pct}%</b> · ` : ''}${esc(u.note || '')}
      <div class="pj-log-meta">${esc(u.log_date || '')}${phName ? ' · ' + esc(phName) : ''}${u.author ? ' · ' + esc(u.author) : ''}</div>
    </div>`;
  }

  function issueHtml(it) {
    const closed = it.status === 'closed';
    return `<div class="pj-issue ${closed ? 'closed' : ''}" data-issue="${it.id}">
      <span class="pj-sev ${it.severity}">${it.severity === 'high' ? 'สูง' : it.severity === 'low' ? 'ต่ำ' : 'ปกติ'}</span>
      <div class="pj-issue-body">
        <div class="pj-issue-title ${closed ? 'closed' : ''}">${esc(it.title)}</div>
        ${it.detail ? `<div class="pj-issue-detail">${esc(it.detail)}</div>` : ''}
        <div class="pj-log-meta">${esc(it.created_at || '')}${it.reported_by ? ' · ' + esc(it.reported_by) : ''}</div>
      </div>
      <button type="button" class="btn btn-ghost pj-issue-toggle" style="padding:4px 10px">${closed ? 'เปิดใหม่' : 'ปิดงาน'}</button>
    </div>`;
  }

  // ── detail event wiring ──
  function attachDetailHandlers() {
    const box = document.getElementById('pj-detail');
    box.querySelector('#pj-back').addEventListener('click', () => activateView('projects'));
    box.querySelector('#pj-edit').addEventListener('click', () => openModal(current));
    box.querySelector('#pj-delete').addEventListener('click', deleteCurrent);

    // phases: range ↔ number sync + debounced save + live overall %
    box.querySelectorAll('.pj-phase').forEach(row => {
      const id = Number(row.dataset.phase);
      const range = row.querySelector('.phase-range');
      const num = row.querySelector('.phase-num');
      const bar = row.querySelector('.pj-bar > span');
      const pctLbl = row.querySelector('.phase-pct');
      const sync = (val) => {
        val = Math.max(0, Math.min(100, Number(val) || 0));
        range.value = val; num.value = val;
        bar.style.width = val + '%';
        pctLbl.textContent = val + '%';
        row.querySelector('.pj-bar').classList.toggle('done', val >= 100);
        const ph = current.phases.find(x => x.id === id);
        if (ph) ph.progress_pct = val;
        setText('pj-d-progress', overallProgress() + '%');
        savePhaseDebounced(id, val);
      };
      range.addEventListener('input', e => sync(e.target.value));
      num.addEventListener('input', e => sync(e.target.value));
    });

    // installs: click to cycle status
    box.querySelectorAll('.pj-install').forEach(el => {
      const id = Number(el.dataset.install);
      const btn = el.querySelector('.pj-install-btn');
      btn.addEventListener('click', async () => {
        const it = current.installs.find(x => x.id === id);
        const next = INSTALL_CYCLE[(INSTALL_CYCLE.indexOf(it.status) + 1) % INSTALL_CYCLE.length];
        try {
          await api('PUT', '/installs/' + id, { status: next });
          it.status = next;
          btn.className = 'pj-install-btn ' + next;
          btn.textContent = INSTALL_STATUS[next];
        } catch (e) { alert(e.message); }
      });
    });

    // update log
    box.querySelector('#ulog-save').addEventListener('click', saveUpdate);
    // issue
    box.querySelector('#iss-save').addEventListener('click', saveIssue);
    box.querySelectorAll('.pj-issue').forEach(el => {
      const id = Number(el.dataset.issue);
      el.querySelector('.pj-issue-toggle').addEventListener('click', async () => {
        const it = current.issues.find(x => x.id === id);
        const next = it.status === 'open' ? 'closed' : 'open';
        try {
          await api('PUT', '/issues/' + id, { status: next });
          current = await api('GET', '/projects/' + current.id);
          renderDetail();
        } catch (e) { alert(e.message); }
      });
    });
  }

  function savePhaseDebounced(id, val) {
    clearTimeout(phaseTimers[id]);
    phaseTimers[id] = setTimeout(() => {
      api('PUT', '/phases/' + id, { progress_pct: val }).catch(e => console.warn('save phase', e));
    }, 400);
  }

  async function saveUpdate() {
    const note = val('ulog-note').trim();
    const pct = val('ulog-pct');
    if (!note && pct === '') { alert('กรุณากรอกหมายเหตุหรือ %'); return; }
    const author = val('ulog-author').trim();
    if (author) localStorage.setItem('pj_author', author);
    try {
      current = await api('POST', '/projects/' + current.id + '/updates', {
        log_date: val('ulog-date'),
        phase_id: val('ulog-phase') || null,
        progress_pct: pct === '' ? null : Number(pct),
        note, author,
      });
      renderDetail();
    } catch (e) { alert(e.message); }
  }

  async function saveIssue() {
    const title = val('iss-title').trim();
    if (!title) { alert('กรุณาระบุหัวข้อปัญหา'); return; }
    const by = val('iss-by').trim();
    if (by) localStorage.setItem('pj_author', by);
    try {
      current = await api('POST', '/projects/' + current.id + '/issues', {
        title, detail: val('iss-detail').trim(),
        severity: val('iss-sev'), reported_by: by,
      });
      renderDetail();
    } catch (e) { alert(e.message); }
  }

  async function deleteCurrent() {
    if (!confirm(`ลบโครงการ “${current.name}” และข้อมูลทั้งหมด?`)) return;
    try {
      await api('DELETE', '/projects/' + current.id);
      current = null;
      activateView('projects');
      renderList();
    } catch (e) { alert(e.message); }
  }

  // ════════════════════ MODAL (create / edit) ════════════════════
  let editingId = null;
  const MODAL_FIELDS = ['code', 'name', 'customer', 'site', 'province', 'house_count',
    'house_width', 'house_length', 'contract_value', 'pm_name', 'status',
    'start_date', 'target_end_date', 'notes'];

  function openModal(project) {
    editingId = project ? project.id : null;
    setText('pj-modal-title', project ? 'แก้ไขโครงการ' : 'โครงการใหม่');
    MODAL_FIELDS.forEach(f => {
      const el = document.getElementById('pf-' + f);
      if (el) el.value = project && project[f] != null ? project[f] : (f === 'house_count' ? 1 : '');
    });
    hide('pj-modal-error');
    document.getElementById('pj-modal').classList.remove('hidden');
  }

  function closeModal() { document.getElementById('pj-modal').classList.add('hidden'); }

  async function saveModal() {
    const body = {};
    MODAL_FIELDS.forEach(f => {
      const el = document.getElementById('pf-' + f);
      if (el) body[f] = el.value;
    });
    if (!body.name.trim()) { showModalErr('กรุณาระบุชื่อโครงการ'); return; }
    try {
      if (editingId) {
        await api('PUT', '/projects/' + editingId, body);
        current = await api('GET', '/projects/' + editingId);
        closeModal();
        renderDetail();
      } else {
        await api('POST', '/projects', body);
        closeModal();
        renderList();
      }
    } catch (e) { showModalErr(e.message); }
  }

  // ════════════════════ Attach estimate (Export page) ════════════════════
  function updateAttachDropdown() {
    const sel = document.getElementById('pj-attach-select');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">— เลือกโครงการ —</option>' +
      allProjects.map(p => `<option value="${p.id}">${esc(p.name)}${p.code ? ' (' + esc(p.code) + ')' : ''}</option>`).join('');
    sel.value = cur;
  }

  async function attachEstimate() {
    const sel = document.getElementById('pj-attach-select');
    const msg = document.getElementById('pj-attach-msg');
    const pid = sel.value;
    if (!pid) { msg.className = 'pj-attach-msg err'; msg.textContent = 'เลือกโครงการก่อน'; return; }
    if (typeof collectParams !== 'function') return;
    try {
      await api('POST', '/projects/' + pid + '/attach-estimate', collectParams());
      msg.className = 'pj-attach-msg ok';
      msg.textContent = '✓ บันทึก BOQ เข้าโครงการแล้ว';
    } catch (e) {
      msg.className = 'pj-attach-msg err';
      msg.textContent = e.message;
    }
  }

  // ── tiny DOM utils ──
  function setText(id, v) { const e = document.getElementById(id); if (e) e.textContent = v; }
  function val(id) { const e = document.getElementById(id); return e ? e.value : ''; }
  function hide(id) { const e = document.getElementById(id); if (e) e.classList.add('hidden'); }
  function showModalErr(m) { const e = document.getElementById('pj-modal-error'); if (e) { e.textContent = m; e.classList.remove('hidden'); } }

  // ════════════════════ static wiring (runs once) ════════════════════
  document.addEventListener('DOMContentLoaded', () => {
    const nb = document.getElementById('btn-new-project');
    if (nb) nb.addEventListener('click', () => openModal(null));
    on('pj-modal-close', closeModal);
    on('pj-modal-cancel', closeModal);
    on('pj-modal-save', saveModal);
    on('btn-attach-estimate', attachEstimate);

    const backdrop = document.getElementById('pj-modal');
    if (backdrop) backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });

    // filter buttons
    document.querySelectorAll('#pj-filter .choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#pj-filter .choice-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        filterStatus = btn.dataset.status;
        paint();
      });
    });
    const s = document.getElementById('pj-search');
    if (s) s.addEventListener('input', () => { searchTerm = s.value.trim(); paint(); });

    // view-mode toggle (การ์ด / ไทม์ไลน์)
    document.querySelectorAll('#pj-viewmode button').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#pj-viewmode button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        viewMode = btn.dataset.mode;
        paint();
      });
    });

    // pre-load dropdown for the Export page (in case user goes there first)
    api('GET', '/projects').then(list => { allProjects = list; updateAttachDropdown(); }).catch(() => {});
  });

  function on(id, fn) { const e = document.getElementById(id); if (e) e.addEventListener('click', fn); }

  window.ProjectsUI = { renderList, openProject };
})();
