#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ระบบประเมินอุปกรณ์ฟาร์มไก่เนื้อ
Broiler Farm Equipment Estimator

Usage:
    python farm_estimator.py <blueprint.pdf> [output.xlsx]
"""

import re, math, sys, os
from pathlib import Path
from dataclasses import dataclass, field
from typing import List, Tuple, Optional, Dict

import io
import openpyxl

# ── PDF text extractor — เลือกตัวที่เร็วที่สุดที่หาได้ ──
# ลำดับ: pymupdf (เร็วสุด ~1s) > pypdf (~60s) > pdfplumber (~280s)
try:
    import fitz   # PyMuPDF
    _PDF_BACKEND = "pymupdf"
except ImportError:
    try:
        import pypdf
        _PDF_BACKEND = "pypdf"
    except ImportError:
        import pdfplumber
        _PDF_BACKEND = "pdfplumber"

# Fix Windows console encoding
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter


# ─────────────────────────────────────────────
#  DATA STRUCTURES
# ─────────────────────────────────────────────

@dataclass
class FarmParams:
    width: float           # ความกว้างโรงเรือน (m)
    length: float          # ความยาวโรงเรือน (m)
    height: float          # ความสูงโรงเรือน (m)
    pan_rows: int          # จำนวนแถวอาหาร
    pans_per_row: int      # จำนวนจานต่อแถว
    nipple_lines: int      # จำนวนไลน์น้ำ
    nipples_per_line: int  # จำนวน nipple ต่อไลน์
    num_fans: int          # จำนวนพัดลม
    num_heaters: int       # จำนวนเครื่องทำความร้อน LB White
    silo_ton: float        # ขนาดไซโล (ตัน)
    num_barns: int   = 1   # จำนวนโรงเรือน (default 1)
    # ── ตัวแปรสูตรระบบอาหาร (ผู้ใช้แก้ได้) ──
    hanger_spacing:  float = 3.0  # ช่วงห่างจุดแขวน (ม.) default 3 ม.
    holes_per_tube:  int   = 5    # จำนวนรูต่อท่อ 12 ฟุต (2/3/4/5)
    auger_feet:      int   = 385  # ความยาวสกรูเกลียว ฟุต/ม้วน (คงที่ 385)
    hanger_type:     str   = "plate"  # "plate"=แผ่นแขวนรอก, "hook"=ตะขอเกลียวปล่อย
    # ── ตัวแปรสูตรระบบน้ำ (ผู้ใช้แก้ได้) ──
    nipple_holes:           int   = 18   # จำนวนรู/ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. (8/9/10/12/14/16/18/20)
    nipple_hanger_spacing:  float = 3.0  # ช่วงห่างจุดแขวน water (ม.) default 3 ม. (ตามสูตรใหม่)
    # override จำนวนรายการ "ท่อเมน 1"" ที่ต้องวัดจากแบบ (code → qty) — ว่าง = ใช้ค่าสูตร
    water_overrides:        Dict[str, float] = field(default_factory=dict)
    # ── ตัวแปรสูตรระบบ Heater (ผู้ใช้แก้ได้) ──
    num_main_gas:  int   = 1        # จำนวนชุดเมนแก๊ส (default 1)
    heater_model:  str   = "AW250"  # AW250 (Electronic) | AD250 (Manual)
    # ── ตัวแปรสูตรระบบ Circulation Fan (ผู้ใช้แก้ได้) ──
    num_circ_fans:    int = 0       # จำนวน Circulation Fan (0 = ไม่ใช้)
    circ_fan_model:   str = ''      # '18inch' | '24inch' | '' = ยังไม่เลือก
    # ── ตัวแปรสูตรระบบ Main Exhaust Fan (ผู้ใช้แก้ได้) ──
    fan_size:         str = '50'      # '50' | '54' | '56' | '57' (inch)
    fan_model:        str = '2010710057F'  # SKU รุ่นพัดลม (filter by size)
    # ── ตัวแปรสูตรระบบ Evaporation Cooling Pad (ผู้ใช้แก้ได้) ──
    # อ้างอิงสูตร Formula/Evap data.xlsx (Wusen sheet):
    #   Wusen SIDE qty   = N_side
    #   KSP PAD qty      = ceil((L_side*N_side + L_front*N_front)/0.3 + 1)
    #   Pump qty         = N_side + N_front
    #   Wusen FRONT qty  = N_front
    evap_brand:            str   = ''         # 'wusen' | 'ksp' | '' = ยังไม่เลือก
    evap_angle:            str   = '45/45'    # '45/45' | '45/15'
    evap_pad_length:       int   = 1830       # 1830 | 2030 (มม.) — ความยาวต่อแผ่น PAD (รวม +30)
    evap_pad_color:        str   = 'BROWN'    # 'BROWN' | 'BLACK' (เหลือแค่ 2 สี)
    # PAD SIDE (ด้านข้าง)
    evap_sides:            int   = 2          # จำนวน PAD SIDE (0-4)
    evap_length_per_side:  float = 0.0        # ความยาว SIDE ต่อฝั่ง (ม.)
    # PAD FRONT (ด้านหน้า) — ใหม่
    evap_sides_front:      int   = 0          # จำนวน PAD FRONT (0-2)
    evap_length_front:     float = 0.0        # ความยาว FRONT ต่อฝั่ง (ม.)
    # (legacy) ขนาด PAD เดิม — เก็บไว้เพื่อ backward compat
    evap_pad_size:         str   = '1800x600x150'
    # ── ขนาดเฉพาะระบบ (override จากค่าโรงเรือนหลัก ถ้าตั้ง > 0) ──
    food_length:   float = 0.0
    food_width:    float = 0.0
    food_height:   float = 0.0
    water_length:  float = 0.0
    water_width:   float = 0.0
    water_height:  float = 0.0

    # helper: คืนค่า override ถ้า > 0 ไม่งั้นใช้ค่าหลัก
    def _eff(self, override, base):
        return override if override and override > 0 else base
    @property
    def L_food(self):  return self._eff(self.food_length,  self.length)
    @property
    def W_food(self):  return self._eff(self.food_width,   self.width)
    @property
    def H_food(self):  return self._eff(self.food_height,  self.height)
    @property
    def L_water(self): return self._eff(self.water_length, self.length)
    @property
    def W_water(self): return self._eff(self.water_width,  self.width)
    @property
    def H_water(self): return self._eff(self.water_height, self.height)

    @property
    def total_pans(self):
        return self.pan_rows * self.pans_per_row

    @property
    def total_nipples(self):
        return self.nipple_lines * self.nipples_per_line

    @property
    def area(self):
        return round(self.width * self.length, 2)

    @property
    def volume(self):
        return round(self.width * self.length * self.height, 2)


@dataclass
class FarmDetection:
    """ติดตามว่าแต่ละระบบถูกตรวจพบในไฟล์ PDF จริงหรือไม่"""
    dimensions: bool = False   # พบขนาดโรงเรือน (Area / กว้าง×ยาว)
    food:       bool = False   # พบระบบอาหาร (Pan)
    water:      bool = False   # พบระบบน้ำ (Nipple)
    fans:       bool = False   # พบจำนวนพัดลม
    heater:     bool = False   # พบ Heater LB White
    silo:       bool = False   # พบไซโล / สกรู
    circulation_fan: bool = False  # พบ Circulation Fan
    evaporation:     bool = False  # พบ Cooling PAD / Evaporation System

    def to_dict(self) -> dict:
        return {
            'dimensions': self.dimensions,
            'food':       self.food,
            'water':      self.water,
            'fans':       self.fans,
            'heater':     self.heater,
            'silo':       self.silo,
            'circulation_fan': self.circulation_fan,
            'evaporation': self.evaporation,
        }


@dataclass
class Item:
    seq: int
    code: str
    description: str
    qty: float
    unit: str
    note: str = ""

    def __post_init__(self):
        self.qty = math.ceil(self.qty) if self.qty > 0 else 0


# ─────────────────────────────────────────────
#  PDF EXTRACTOR
# ─────────────────────────────────────────────

#  คีย์เวิร์ดที่บ่งชี้ว่าหน้านี้น่าจะมี specs (เพื่อตัดเร็ว)
_SPEC_KEYWORDS = ("Pan", "Nipple", "Heater", "Silo", "Fan", "Area", "Volume",
                  "House", "ความยาว", "ความกว้าง", "พื้นที่")


def extract_pdf_params(pdf_path: str, max_pages: int = 5, return_debug: bool = False):
    """
    ดึงข้อมูลพารามิเตอร์โรงเรือนจากไฟล์ PDF blueprint
    รองรับรูปแบบข้อความจาก PDF แบบ KPI / Vet Farm blueprint

    เพื่อความเร็ว:
        - อ่านไม่เกิน max_pages หน้า (default 5)
        - หยุดทันทีเมื่อเจอข้อมูลครบ (ขนาด + อาหาร + น้ำ)

    Args:
        return_debug: ถ้า True → คืน (params, detected, debug_dict)
                      debug_dict มี raw_text, page_count, text_length

    Returns:
        (FarmParams, FarmDetection) หรือ (FarmParams, FarmDetection, debug_dict)
    """
    text_parts: list = []
    _total_pages = 0

    def _has_enough(t: str) -> bool:
        # ถือว่ามี "ครบ" ถ้าเจอ Area + Pan + Nipple แล้ว
        return ("Area" in t or "พื้นที่" in t) \
            and "Pan" in t and "Nipple" in t

    if _PDF_BACKEND == "pymupdf":
        doc = fitz.open(pdf_path)
        _total_pages = len(doc)
        try:
            # อ่านก่อน max_pages หน้า — หยุดเร็วเมื่อเจอครบ
            for i in range(min(len(doc), max_pages)):
                t = doc[i].get_text() or ""
                if not t:
                    continue
                # PyMuPDF มักใส่ soft-hyphen (\xad) แทน space → แทนด้วย space
                t = t.replace("\xad", " ")
                text_parts.append(t)
                if _has_enough("\n".join(text_parts)):
                    break
            # ถ้าหน้าแรก ๆ ไม่เจออะไรเลย → สแกนต่อจนครบทุกหน้า
            # (บาง PDF ข้อความ spec อยู่หน้า 6+ เช่น หน้าแปลนรวม)
            if not _has_enough("\n".join(text_parts)) and len(doc) > max_pages:
                for i in range(max_pages, len(doc)):
                    t = doc[i].get_text() or ""
                    if not t:
                        continue
                    t = t.replace("\xad", " ")
                    text_parts.append(t)
                    if _has_enough("\n".join(text_parts)):
                        break
        finally:
            doc.close()
    elif _PDF_BACKEND == "pypdf":
        with open(pdf_path, "rb") as f:
            reader = pypdf.PdfReader(f)
            for i, page in enumerate(reader.pages):
                if i >= max_pages:
                    break
                t = page.extract_text() or ""
                if not t:
                    continue
                text_parts.append(t)
                if _has_enough("\n".join(text_parts)):
                    break
    else:
        with pdfplumber.open(pdf_path) as pdf:
            for i, page in enumerate(pdf.pages):
                if i >= max_pages:
                    break
                t = page.extract_text()
                if not t:
                    continue
                text_parts.append(t)
                if _has_enough("\n".join(text_parts)):
                    break

    text = "\n".join(text_parts)
    # Normalize common invisible/wide chars ที่อาจทำให้ regex ไม่ match:
    # \xa0 non-breaking space, \u2013/\u2014 en/em dash, fullwidth x (×), X upper
    # (ไม่แตะข้อความต้นฉบับสำหรับ debug.raw_text)
    text = (text.replace('\xa0', ' ')
                .replace('\u200b', '')
                .replace('\u2013', '-')
                .replace('\u2014', '-'))

    def find(patterns, cast=float):
        """ค้นหาค่าจาก patterns — คืน None ถ้าไม่พบ"""
        for pat in patterns:
            m = re.search(pat, text, re.IGNORECASE)
            if m:
                try:
                    return cast(m.group(1))
                except (ValueError, IndexError):
                    continue
        return None

    # ── ขนาดโรงเรือน ──
    # ลำดับความเชื่อถือ: "House Volume = ก x ย x สูง" ชัดเจนสุด (ให้ทั้ง กว้าง/ยาว/สูง)
    # รองรับทั้ง "House Volume" และ "Volume of House"
    width = length = height = None
    _mvol = re.search(
        r'(?:House\s*Volume|Volume\s*of\s*House)\s*=\s*'
        r'([\d.]+)\s*[xX×]\s*([\d.]+)\s*[xX×]\s*([\d.]+)', text, re.IGNORECASE)
    if _mvol:
        a, b, h = float(_mvol.group(1)), float(_mvol.group(2)), float(_mvol.group(3))
        width, length = (a, b) if a <= b else (b, a)   # ด้านสั้น=กว้าง, ยาว=ยาว
        height = h
    # fallback: "Area = ก x ย" (ระวัง — อาจไปจับ Area ของระบบอื่น จึงเป็นทางเลือกท้าย)
    if width is None:
        for pat in [r'Area\s*=\s*([\d.]+)\s*[xX×]\s*([\d.]+)',
                    r'([\d.]+)\s*[xX×]\s*([\d.]+)\s*m\b']:
            m = re.search(pat, text, re.IGNORECASE)
            if m:
                a, b = float(m.group(1)), float(m.group(2))
                width, length = (a, b) if a <= b else (b, a)
                break
    if height is None:
        height = find([
            r'x\s*([\d.]+)\s*=\s*[\d,]+\.?\d*\s*m[³3]',
            r'Section House\s*=\s*[\d.]+\s*[xX×]\s*([\d.]+)',
        ])

    # ── ระบบอาหาร ──
    # (1) บรรทัดพิสูจน์ "A x B = C Pan(s)" → A=จำนวนแถว, B=จาน/แถว (แม่นสุด ไม่กำกวม)
    _pan_rows = _pans_per_row = None
    _mpan = re.search(r'(\d+)\s*[xX×]\s*(\d+)\s*=\s*[\d,]+\s*Pans?\b', text, re.IGNORECASE)
    if _mpan:
        _pan_rows, _pans_per_row = int(_mpan.group(1)), int(_mpan.group(2))
    # (2) fallback — รองรับพหูพจน์ "Pans -" และ "N line = M Pan"
    if _pan_rows is None:
        _pan_rows = find([r'Pans?\s*[-–]\s*(\d+)\s*line',
                          r'(\d+)\s*lines?[^\n]*pan',
                          r'Pan.*?(\d+)\s*แถว'], cast=int)
    if _pans_per_row is None:
        _pans_per_row = find([r'1\s*line\s*=\s*(\d+)\s*Pan',
                              r'(\d+)\s*Pans?[^\n]*line'], cast=int)

    # ── ระบบน้ำ ──
    # (1) บรรทัดพิสูจน์ "A x B = C Nipple(s)" → A=ไลน์, B=นิปเปิล/ไลน์
    _nipple_lines = _nipples_per_line = None
    _mnip = re.search(r'(\d+)\s*[xX×]\s*(\d+)\s*=\s*[\d,]+\s*Nipples?\b', text, re.IGNORECASE)
    if _mnip:
        _nipple_lines, _nipples_per_line = int(_mnip.group(1)), int(_mnip.group(2))
    if _nipple_lines is None:
        _nipple_lines = find([r'Nipples?\s*[-–]\s*(\d+)\s*line',
                              r'Nipples?\s+(\d+)\s*line',
                              r'(\d+)\s*lines?[^\n]*nipple'], cast=int)
    if _nipples_per_line is None:
        _nipples_per_line = find([r'1\s*line\s*=\s*(\d+)\s*Nipple',
                                  r'(\d+)\s*Nipples?[^\n]*line'], cast=int)

    # ── ระบบระบายอากาศ ──
    # รองรับทั้ง "No. Fan = 14" และ "Number of Fans = 7 sets"
    _num_fans = find([r'(?:No\.?\s*Fan|Number\s*of\s*Fans?)\s*=\s*(\d+)',
                      r'(\d+)\s*[Ss]ets?[^\n]*[Ff]an',
                      r'[Ff]ans?\s*=\s*(\d+)\s*[Ss]et'], cast=int)

    # ── ระบบทำความร้อน ──
    # รองรับทั้ง "No. Heater = 286.89/73.3= 4 set" และ
    #          "Number of Heaters = 158.4/73.3 = 2.16 ≈ 2 units"
    # → จับเลขจำนวนเต็มที่อยู่ติดหน่วย set/unit (ไม่ใช่เลขคำนวณกลางทาง)
    _num_heaters = find([
        r'(?:No\.?\s*Heater|Number\s*of\s*Heaters?)\s*=[^\n]*?(\d+)\s*(?:sets?|units?|ชุด|ตัว)\b',
        r'(\d+)\s*(?:sets?|units?)\s*[Hh]eater',
        r'[Hh]eater[^\n]*?=[^\n]*?(\d+)\s*(?:sets?|units?)'], cast=int)

    # ── ไซโล ──
    _silo_ton = find([r'Silo\s+([\d.]+)\s*Ton',
                      r'([\d.]+)\s*[Tt]on.*[Ss]ilo'])

    # ── Circulation Fan ─────────────────────────────────────────────
    # รองรับหลาย keyword ทั้งไทย/อังกฤษ:
    #   "Circulation Fan" / "Circulating Fan" / "Circ Fan" / "Recirculation Fan"
    #   "Inner Fan" / "Inside Fan"
    #   "พัดลมหมุนเวียน" / "พัดลมในโรง" / "หมุนเวียนอากาศ"
    _CIRC_KEYWORD = (
        r'[Cc]irculat(?:ion|ing)?\s*[Ff]an'
        r'|[Cc]irc\.?\s*[Ff]an'
        r'|[Rr]ecirculat\w*\s*[Ff]an'
        r'|[Ii]nner\s*[Ff]an'
        r'|[Ii]nside\s*[Ff]an'
        r'|พัดลมหมุนเวียน'
        r'|พัดลมในโรง'
        r'|หมุนเวียนอากาศ'
    )
    # extract count: "Circulation Fan = 8 set" / "พัดลมหมุนเวียน 8 ตัว" / "= 8"
    #   + ฟอร์แมตใหม่: "Total (2 sides) = 4 x 2 = 8 EA"  (เลขรวมอยู่คนละบรรทัดกับหัวข้อ)
    _num_circ_fans = find([
        # ยอดรวม "Total (N sides) = ... = C EA"  → เอา C
        r'Total\s*\([^)]*sides?\s*\)\s*=[^\n]*?(\d+)\s*EA\b',
        # ข้ามบรรทัดจากหัวข้อ Circulation Fan ไปเลข "C EA"
        rf'(?:{_CIRC_KEYWORD})[\s\S]{{0,80}}?(\d+)\s*EA\b',
        rf'(?:{_CIRC_KEYWORD})[^\n]{{0,30}}?=\s*(\d+)\s*(?:[Ss]et|SET|ชุด|ตัว|EA)',
        rf'(?:{_CIRC_KEYWORD})[^\n]{{0,30}}?=\s*(\d+)',
        rf'(?:{_CIRC_KEYWORD})[^\n]{{0,15}}?(\d+)\s*(?:[Ss]et|SET|ชุด|ตัว|EA)',
        rf'(\d+)\s*(?:[Ss]et|SET|ชุด|ตัว|EA)[^\n]{{0,15}}?(?:{_CIRC_KEYWORD})',
    ], cast=int)
    _has_circ_fan = (_num_circ_fans is not None) or bool(re.search(_CIRC_KEYWORD, text))

    # ── Evaporation / Cooling PAD ──
    # รองรับหลายรูปแบบ:
    #   (A) "Cooling PAD System Length = 15 m 2000x600x150 (45/15)"         (KPI format)
    #   (B) "2 Side PAD  = 1.8x21x2 = 75.6 sq.m"                             (Vet farm format)
    #   (C) "Section PAD 2Side (Left and Right) = 2 x 15 x 2 = 60 sq.m"      (KPI region format)
    # ในรูป (B/C) เลขกลาง (middle) คือ "ความยาวต่อด้าน"
    # ── ฟอร์แมตใหม่: "Cooling Pad Area (N Sides) = N x L x H = area" ──
    #   เลขในวงเล็บ = จำนวนด้าน, เลขกลางของ "N x L x H" = ความยาวต่อด้าน
    _new_side = re.search(
        r'(?:Cool\w*\s*)?Pad\s*Area\s*\(\s*(\d+)\s*Sides?\s*\)\s*='
        r'\s*\d+\s*[xX×]\s*([\d.]+)\s*[xX×]\s*[\d.]+', text, re.IGNORECASE)
    _new_side_count  = int(_new_side.group(1))   if _new_side else None
    _new_side_length = float(_new_side.group(2)) if _new_side else None

    _evap_length = _new_side_length if _new_side_length is not None else find([
        # (A) explicit "Length = N m"  — ใช้ (?![a-zA-Z]) กันจับ "mm" แบบผิด ๆ
        r'Cooling\s*PAD\s*System\s*Length\s*[=:]?\s*([\d.]+)\s*m(?![a-zA-Z])',
        r'PAD\s*Length\s*[=:]?\s*([\d.]+)\s*m(?![a-zA-Z])',
        # (B) "N Side PAD ... = H x L x N"  → capture L (middle)
        r'\d+\s*[Ss]ide\s*PAD[^\n=]*?=\s*[\d.]+\s*[xX×]\s*([\d.]+)\s*[xX×]\s*\d+',
        # (C) "Section PAD ... = H x L x N"
        r'Section\s*PAD[^\n=]*?=\s*[\d.]+\s*[xX×]\s*([\d.]+)\s*[xX×]\s*\d+',
        # (D) generic fallback: "Cooling Pad ... N m"  (NOT "mm")
        r'Cooling\s*[Pp]ad[^\n]{0,200}?(\d+(?:\.\d+)?)\s*m(?![a-zA-Z])',
    ])
    _evap_pad_size = None
    _m_size = re.search(r'(\d{3,4})\s*[xX×]\s*(\d{2,4})\s*[xX×]\s*(\d{2,4})', text)
    if _m_size:
        _evap_pad_size = f"{_m_size.group(1)}x{_m_size.group(2)}x{_m_size.group(3)}"
    # Angle: รองรับ "(45/45)", "45/45", "45 / 45", "45°/45°", "Angle: 45/45", "Angle = 45/45"
    _m_angle = re.search(
        r'(?:[Aa]ngle\s*[:=]?\s*|\()\s*(45)\s*(?:°|[oO°])?\s*/\s*(45|15)\s*(?:°|[oO°])?\s*\)?',
        text
    )
    if not _m_angle:
        # Fallback: standalone "45/45" or "45/15" anywhere near cooling/pad context
        _m_angle = re.search(
            r'(?:[Cc]ooling|PAD|Pad)[^\n]{0,200}?\b(45)\s*/\s*(45|15)\b',
            text
        )
    if not _m_angle:
        # Last resort: any "45/45" or "45/15" in the doc
        _m_angle = re.search(r'\b(45)\s*/\s*(45|15)\b', text)
    _evap_angle = f"{_m_angle.group(1)}/{_m_angle.group(2)}" if _m_angle else None

    # SIDE count — ฟอร์แมตใหม่ "(N Sides)" ก่อน แล้วค่อย fallback "2Side/2 Side/2-Side"
    if _new_side_count is not None:
        _evap_sides = _new_side_count
    else:
        _m_sides = re.search(r'(?:PAD|Pad|Cooling)[^\n]{0,80}?(\d+)\s*[-\s]?\s*[Ss]ide', text)
        _evap_sides = int(_m_sides.group(1)) if _m_sides else None

    # ── PAD FRONT (ด้านหน้า) ──
    # รูปแบบที่รองรับ:
    #   "Section PAD (Front) = 2 x 16 = 32 sq.m"   → H x L = area (N=1)
    #   "Section PAD (Front) = 2 x 16 x 1 = 32 sq.m" → H x L x N
    #   "PAD Front ... Length = 16 m"
    #   "Front PAD ... 16 m"
    _evap_length_front = 0.0
    _evap_sides_front  = 0
    # (A0) ฟอร์แมตใหม่: "Cooling Pad Area (Front) = L x H = area"  → 1 ด้าน, L=ตัวแรก
    _m_front0 = re.search(
        r'(?:Cool\w*\s*)?Pad\s*Area\s*\(\s*Front\s*\)\s*=\s*([\d.]+)\s*[xX×]\s*[\d.]+',
        text, re.IGNORECASE)
    if _m_front0:
        _evap_length_front = float(_m_front0.group(1))
        _evap_sides_front  = 1
    # (A) "Section PAD (Front) = H x L x N = area"  — 3-part form (N sides)
    _m_front = None if _m_front0 else re.search(
        r'(?:Section\s*PAD\s*\(\s*Front\s*\)|Front\s*PAD|PAD\s*\(\s*Front\s*\)|PAD\s*Front)'
        r'[^\n=]*?=\s*[\d.]+\s*[xX×]\s*([\d.]+)\s*[xX×]\s*(\d+)',
        text, re.IGNORECASE
    )
    if _m_front:
        _evap_length_front = float(_m_front.group(1))
        _evap_sides_front  = int(_m_front.group(2))
    elif not _m_front0:
        # (B) "Section PAD (Front) = H x L = area"  — 2-part form (assume 1 side)
        _m_front2 = re.search(
            r'(?:Section\s*PAD\s*\(\s*Front\s*\)|Front\s*PAD|PAD\s*\(\s*Front\s*\)|PAD\s*Front)'
            r'[^\n=]*?=\s*[\d.]+\s*[xX×]\s*([\d.]+)\s*=',
            text, re.IGNORECASE
        )
        if _m_front2:
            _evap_length_front = float(_m_front2.group(1))
            _evap_sides_front  = 1
        else:
            # (C) explicit "Front ... Length = N m"
            _m_front3 = re.search(
                r'(?:Front\s*PAD|PAD\s*Front|PAD\s*\(\s*Front\s*\))[^\n]{0,120}?'
                r'(?:Length\s*[=:]?\s*)?(\d+(?:\.\d+)?)\s*m(?![a-zA-Z])',
                text, re.IGNORECASE
            )
            if _m_front3:
                _evap_length_front = float(_m_front3.group(1))
                _evap_sides_front  = 1

    _has_evap = (_evap_length is not None) or (_evap_length_front > 0) or bool(re.search(r'Cooling\s*[Pp][Aa][Dd]|Evaporat', text))

    # ── เช็กช่วงค่าสมเหตุผล — ค่าที่หลุดช่วง = ถือว่าอ่านไม่ได้ (กันเลขมั่วจาก regex) ──
    def _clamp(v, lo, hi):
        return v if (v is not None and lo <= v <= hi) else None
    width             = _clamp(width, 3, 60)
    length            = _clamp(length, 8, 400)
    height            = _clamp(height, 1.5, 8)
    _pan_rows         = _clamp(_pan_rows, 1, 12)
    _pans_per_row     = _clamp(_pans_per_row, 20, 600)
    _nipple_lines     = _clamp(_nipple_lines, 1, 20)
    _nipples_per_line = _clamp(_nipples_per_line, 30, 3000)
    _num_fans         = _clamp(_num_fans, 1, 80)
    _num_heaters      = _clamp(_num_heaters, 1, 40)
    _silo_ton         = _clamp(_silo_ton, 1, 200)
    _num_circ_fans    = _clamp(_num_circ_fans, 1, 200)  # 0/ไม่เจอ → None (ให้ default 0 ทีหลัง)

    # ── สร้าง Detection flags ──
    detected = FarmDetection(
        dimensions = (width is not None and length is not None),
        food       = (_pan_rows is not None or _pans_per_row is not None),
        water      = (_nipple_lines is not None or _nipples_per_line is not None),
        fans       = (_num_fans is not None),
        heater     = (_num_heaters is not None),
        silo       = (_silo_ton is not None),
        circulation_fan = _has_circ_fan,
        evaporation = _has_evap,
    )

    # ── ติดตามว่าฟิลด์ไหน "ใช้ค่า default" (regex อ่านไม่เจอ → None) ──
    # ใช้บอก frontend ว่าค่าไหนเป็นค่าปลอม เพื่อล็อก BOQ จนกว่าจะยืนยัน
    # key = ชื่อฟิลด์ตรงกับ params_to_dict() / input ใน frontend
    defaulted = {
        'width':                width is None,
        'length':               length is None,
        'height':               height is None,
        'pan_rows':             _pan_rows is None,
        'pans_per_row':         _pans_per_row is None,
        'nipple_lines':         _nipple_lines is None,
        'nipples_per_line':     _nipples_per_line is None,
        'num_fans':             _num_fans is None,
        'num_heaters':          _num_heaters is None,
        'silo_ton':             _silo_ton is None,
        'num_circ_fans':        _num_circ_fans is None,
        'evap_length_per_side': not _evap_length,
        'evap_sides':           _evap_sides is None,
        'evap_angle':           _evap_angle is None,
    }

    # ── Apply defaults สำหรับค่าที่ไม่พบ ──
    params = FarmParams(
        width            = width or 18.0,
        length           = length or 120.0,
        height           = height or 2.4,
        pan_rows         = _pan_rows        or 4,
        pans_per_row     = _pans_per_row    or 160,
        nipple_lines     = _nipple_lines    or 6,
        nipples_per_line = _nipples_per_line or 400,
        num_fans         = _num_fans        or 14,
        num_heaters      = _num_heaters     or 4,
        num_circ_fans    = _num_circ_fans   or 0,   # 0 = ไม่ใช้ (FarmParams default)
        silo_ton         = _silo_ton        or 10.0,
        evap_length_per_side = float(_evap_length) if _evap_length else 0.0,
        evap_pad_size    = _evap_pad_size or '1800x600x150',
        evap_angle       = _evap_angle or '45/45',
        # ถ้าเจอ FRONT แต่ไม่เจอ SIDE → SIDE = 0 (อย่า default เป็น 2)
        evap_sides       = (_evap_sides if _evap_sides is not None
                            else (0 if _evap_sides_front > 0 else 2)),
        evap_sides_front  = _evap_sides_front,
        evap_length_front = _evap_length_front,
    )

    if return_debug:
        # Normalize dashes/× for preview — ช่วย user debug
        norm = (text.replace('\u2013', '-').replace('\u2014', '-')
                    .replace('×', 'x').replace('X', 'x'))
        debug = {
            'backend': _PDF_BACKEND,
            'total_pages': _total_pages,
            'pages_scanned': len(text_parts),
            'text_length': len(text),
            'has_text_layer': len(text.strip()) > 20,
            'defaulted': defaulted,         # ฟิลด์ไหนใช้ค่า default (regex ไม่เจอ)
            'raw_text': text[:4000],        # ส่งเฉพาะ 4000 ตัวแรกให้ไม่ยาวเกิน
            'normalized_text': norm[:4000],
            'keywords_found': {
                'Area': 'Area' in text,
                'Pan':  'Pan' in text,
                'Nipple': 'Nipple' in text,
                'Fan':  bool(re.search(r'\bFan\b', text, re.I)),
                'Heater': 'Heater' in text.lower() or 'heater' in text.lower(),
                'Silo': 'Silo' in text or 'silo' in text,
                'Cooling PAD': bool(re.search(r'Cooling\s*[Pp]ad|PAD', text)),
            },
        }
        return params, detected, debug

    return params, detected


# ─────────────────────────────────────────────
#  FOOD SYSTEM  (ระบบให้อาหารแบบจาน KPI)
#  Formula source: อุปกรณ์ให้อาหารแบบจาน 3 หรือ 4 แถว.xls
# ─────────────────────────────────────────────

#  ── แมพรหัสสินค้าตามตัวเลือก ──
TUBE_HOLE_CODES = {
    # holes_per_tube  → (product_code, description)
    # Source: Formula/Data base.xlsx (Pan data base sheet)
    # 2-รู ยังไม่มีรหัสอย่างเป็นทางการ → ใช้ Zdummy ชั่วคราว
    2: ("Zdummy",     "ท่อส่งอาหาร 12 ฟุต เจาะ 2 รู (รอรหัสสินค้า)"),
    3: ("2091801000", "ท่อส่งอาหาร 12ฟุต เจาะ 3 รู หนา 1.0 มม."),
    4: ("2091802000", "ท่อส่งอาหาร 12ฟุต เจาะ 4 รู หนา 1.0 มม."),
    5: ("2091803000", "ท่อส่งอาหาร 12 ฟุต เจาะ 5 รู"),
}

AUGER_CODES = {
    # auger_feet/Roll  → (product_code, description)
    385: ("2090101003F", "MODEL20/054 AUGER สกรูเกลียว 55 มม. 385'/Roll"),
}

# ความยาวท่อส่งอาหาร 12 ฟุต ≈ 3.6576 ม.
TUBE_LENGTH_M = 12 * 0.3048   # = 3.6576 m


# ─────────────────────────────────────────────
# FEEDING CONTROL CABINET (ตู้ควบคุมระบบอาหาร)
# Source: Formula/Data base.xlsx (Pan data base sheet)
# Keyed by (motor_hp, phase, ratio) → (code, desc)
# motor_hp: 0.5 (TRANSTECNO 1/2HP) | 1 (1HP)
# phase: '1PH' | '3PH'
# ratio: int N (1 cabinet controls N lines/motors)
# ─────────────────────────────────────────────
FEEDING_CABINET_CODES = {
    # 0.5 HP 3PH (เข้ากับ TRANSTECNO 1/2HP)
    (0.5, '3PH',  1): ("2040401000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:1 M. 0.5HP 3PH"),
    (0.5, '3PH',  2): ("2040407001", "ตู้ควบคุมระบบอาหารแบบสกรู 1:2 M. 0.5HP 3PH"),
    (0.5, '3PH',  3): ("2040403000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:3 M. 0.5HP 3PH"),
    (0.5, '3PH',  4): ("2040414000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:4 M. 0.5HP 3PH"),
    (0.5, '3PH',  5): ("2040404000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:5 M. 0.5HP 3PH"),
    (0.5, '3PH',  6): ("2040415000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:6 M. 0.5HP 3PH"),
    (0.5, '3PH',  7): ("2040415007", "ตู้ควบคุมระบบอาหารแบบสกรู 1:7 M. 0.5HP 3PH"),
    (0.5, '3PH',  8): ("2040415008", "ตู้ควบคุมระบบอาหารแบบสกรู 1:8 M. 0.5HP 3PH"),
    (0.5, '3PH',  9): ("2040417001", "ตู้ควบคุมระบบอาหารแบบสกรู 1:9 M. 0.5HP 3PH"),
    (0.5, '3PH', 11): ("2040401002", "ตู้ควบคุมระบบอาหารแบบสกรู 1:11 M. 0.5HP 3PH"),
    # 1 HP 1PH
    (1.0, '1PH',  1): ("2040405000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:1 M. 1HP 1PH"),
    (1.0, '1PH',  2): ("2040407003", "ตู้ควบคุมระบบอาหารแบบสกรู 1:2 M. 1HP 1PH"),
    (1.0, '1PH',  3): ("2040408000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:3 M. 1HP 1PH"),
    (1.0, '1PH',  4): ("2040411000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:4 M. 1HP 1PH"),
    (1.0, '1PH',  5): ("2040410001", "ตู้ควบคุมระบบอาหารแบบสกรู 1:5 M. 1HP 1PH"),
    # 1 HP 3PH
    (1.0, '3PH',  5): ("2040410000", "ตู้ควบคุมระบบอาหารแบบสกรู 1:5 M. 1HP 3PH"),
}


# ─────────────────────────────────────────────
# EVAP CONTROL CABINET (ตู้ควบคุมปั๊ม)
# Source: Formula/Data base.xlsx (Evap data base sheet rows 23-28)
# ใช้กับ pump 1.5 kW → ตู้ 1HP 3PH ทั้งหมด
# Keyed by (kw, ratio) → (code, desc)
# ─────────────────────────────────────────────
EVAP_CABINET_CODES = {
    (1.5, 1): ("2040203000", "ตู้ควบคุมปั๊มน้ำ 1:1 M. 1HP 3PH"),
    (1.5, 2): ("2040205000", "ตู้ควบคุมปั๊มน้ำ 1:2 M. 1HP 3PH"),
    (1.5, 3): ("2040210001", "ตู้ควบคุมปั๊มน้ำ 1:3 M. 1HP 3PH"),
}


# ─────────────────────────────────────────────
# FAN CONTROL CABINET (ตู้ควบคุมพัดลม 50")
# Source: Formula/Data base.xlsx (Fan data base sheet)
# Keyed by ratio (1:N) → (code, desc)
# ถ้าไม่มี ratio ตรง → ใช้ closest-match + warning
# ─────────────────────────────────────────────
FAN_CABINET_CODES = {
     3: ("2040128001", 'ตู้ควบคุมพัดลม 50" 1:3 M. 1.5HP 3PH'),
     8: ("2040118006", 'ตู้ควบคุมพัดลม 50" 1:8 M. 2.5HP 3PH (ON-OFF)'),
    10: ("2040118003", 'ตู้ควบคุมพัดลม 50" 1:10 M. 1HP 3PH+V+A+Phase Protection+พัดลมระบายอากาศ'),
    12: ("2040118004", 'ตู้ควบคุมพัดลม 50" 1:12 M. 1HP 3PH+V+A+Phase Protection+พัดลมระบายอากาศ'),
    15: ("2040118002", 'ตู้ควบคุมพัดลม 50" 1:15 (1:13 M. 1.5HP 3PH + 1:2 M. 0.5HP 3PH)+V+A+Phase Protection'),
}


def _pick_closest_cabinet(ratio: int, cabinet_map: dict, key_builder=None):
    """เลือกตู้ที่ ratio ตรง หรือ closest (ขึ้นไป) พร้อม flag warning
    Returns: (code, desc, is_exact: bool, matched_ratio: int)
    key_builder: None = cabinet_map keyed by ratio directly
                 otherwise function(ratio) → full key
    """
    if key_builder is None:
        if ratio in cabinet_map:
            code, desc = cabinet_map[ratio]
            return code, desc, True, ratio
        # closest — ใช้ ratio ที่มากกว่าหรือเท่ากับก่อน (กันกำลังไม่พอ)
        available = sorted(cabinet_map.keys())
        higher = [r for r in available if r >= ratio]
        matched = higher[0] if higher else available[-1]
        code, desc = cabinet_map[matched]
        return code, desc, False, matched
    else:
        full_key = key_builder(ratio)
        if full_key in cabinet_map:
            code, desc = cabinet_map[full_key]
            return code, desc, True, ratio
        prefix = full_key[:-1]
        available = sorted(k[-1] for k in cabinet_map if k[:-1] == prefix)
        if not available:
            return "Zdummy", "ไม่พบตู้ควบคุมที่ตรง", False, ratio
        higher = [r for r in available if r >= ratio]
        matched = higher[0] if higher else available[-1]
        code, desc = cabinet_map[(*prefix, matched)]
        return code, desc, False, matched


def calc_food_system(p: FarmParams) -> List[Item]:
    """ระบบให้อาหารแบบจาน KPI — สูตร REV.1 (สูตรไก่เนื้อ REV.1 040826, ชีท Feed line)
    ทุกจำนวนอิงสูตรในไฟล์ Excel REV.1 โดยตรง (verified ตรงเลขทุกช่อง)

    การ map ตัวแปร:
        D3 ความยาวที่ติดตั้งจริง  = p.L_food
        D6 จำนวนแถว              = p.pan_rows
        D7 ช่วงห่างจุดแขวน        = p.hanger_spacing
        D8 จำนวนโรงเรือน          = p.num_barns
        D9 ท่อส่งอาหาร/แถว         = ceil(L_food / 12ft)  (คำนวณจากความยาวโรงเรือน)
        จาน (D35) = ท่อรวม × รู   (ตามสูตร ไม่ใช่เลขพิมพ์มือ)
        สกรู (D46) = 385 × แถว × หลัง  (ตามสูตร)
    """
    L   = p.L_food          # D3 ความยาวที่ติดตั้งจริง
    H   = p.H_food          # D5 ความสูง
    R   = p.pan_rows        # D6 จำนวนแถว
    N   = p.num_barns       # D8 จำนวนโรงเรือน
    sp  = p.hanger_spacing  # D7 ช่วงห่างจุดแขวน
    holes = max(1, int(p.holes_per_tube))   # จำนวนรู/ท่อ (สำหรับคิดจาน)
    is_plate = (p.hanger_type == "plate")   # D14 สวิตช์แผ่นแขวนรอก

    def ceilm(x, m=1):
        return int(math.ceil(x / m) * m)

    # ── ค่าฐานตามสูตร REV.1 ──
    tpr    = max(1, math.ceil(L / TUBE_LENGTH_M))    # D9 ท่อ/แถว = ceil(ยาว ÷ 12ฟุต)
    hg     = ceilm(((L / sp) + 3) * R * N)            # D10 จุดแขวนรวม
    tubes  = tpr * R * N                              # D45 ท่อรวม
    spring = ceilm(L / 30) * (R * N) + N              # D42 สปริงดึงสลิง
    winch  = R * N                                    # D47 กว้าน
    motor  = R * N                                    # D20 มอเตอร์
    hopper = R                                        # D58 ถังฮอปเปอร์ (= จำนวนแถว)
    pans   = tubes * holes                            # D35 จาน = ท่อรวม × รู
    hook   = (4 * R * N) + N                          # D21 ตะขอแขวนรอก
    plate_qty = (hg + 2 * R * N) if is_plate else 0   # D29 แผ่นแขวนรอก (× D14)

    # รหัส/รายละเอียดท่อ + สกรู เปลี่ยนตามตัวเลือกผู้ใช้ (คงคุณสมบัติเดิม)
    tube_code, tube_desc = TUBE_HOLE_CODES.get(p.holes_per_tube, TUBE_HOLE_CODES[5])
    auger_code, auger_desc = AUGER_CODES.get(p.auger_feet, AUGER_CODES[385])

    def a(seq, code, desc, qty, unit, note=""):
        return Item(seq, code, desc, int(qty), unit, note)

    items = [
        a( 1,"1054010007","ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน (200 ม./ม้วน)",
           ceilm((H * hg) + (15 * R * N), 10), "เมตร",
           "=(ความสูง×จุดแขวน)+(15×แถว×โรงเรือน)"),
        a( 2,"1057160006",'มอเตอร์เกียร์ "TRANSTECNO" 1/2HP 4P 220/380V 3PH',
           motor, "ตัว", "=แถว×โรงเรือน"),
        a( 3,"2120407000",'ตะขอแขวนรอก 5/16" เกลียว 5" มีแหวนรอง',
           hook, "ตัว", "=(4×แถว×โรงเรือน)+โรงเรือน"),
        a( 4,"1074020130",'สกรูหัวหกเหลี่ยมชุบ 3/8" x 2 1/2"',
           (4 * winch) + N, "ตัว", "=(4×กว้าน)+โรงเรือน"),
        a( 5,"1074020269","สกรูหัวหกเหลี่ยมชุบ M8x1.25x15 มม.",
           (4 * motor) + N, "ตัว", "=(4×มอเตอร์)+โรงเรือน"),
        a( 6,"1075040041",'น๊อตหัวหกเหลี่ยมชุบ 5/16"',
           hook, "ตัว", "=ตะขอแขวนรอก"),
        a( 7,"1075040039",'น๊อตหัวหกเหลี่ยมชุบ 3/8"',
           ((4 * winch) + N) + ((spring * 2) + (5 * N)), "ตัว",
           "=สกรู 3/8 + คลิปสกรูผ่าร่อง"),
        a( 8,"1076020048",'แหวนอีแปะเหล็กชุบ 5/16"',
           hook, "ตัว", "=ตะขอแขวนรอก"),
        a( 9,"1095010007",'เกลียวเร่งสลิง 3/8"',
           hopper + N, "ตัว", "=ถังฮอปเปอร์+โรงเรือน"),
        a(10,"1044020018",'สายยางใสรูใน 1/4"',
           ceilm((hg * 0.07) + (spring * 0.14), 1), "เมตร",
           "=(จุดแขวน×0.07)+(สปริง×0.14)"),
        a(11,"2120201002","แผ่นแขวนรอก 4.5 ซม. (ไม่พับ) 1.5x2.5x100 มม.",
           plate_qty, "ตัว",
           "=จุดแขวน+(2×แถว×โรงเรือน)" if is_plate else "ไม่ใช้ (เลือกตะขอเกลียวปล่อย)"),
        a(12,"1074020345",'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14x1"',
           plate_qty, "ตัว", "=แผ่นแขวนรอก"),
        a(13,"2070204504",'แป๊บสี่เหลี่ยมโปร่ง 2"x4"x2 มม. 6 ม. ชุบG',
           2 * R * N, "เส้น", "=2×แถว×โรงเรือน"),
        a(14,"2091902000","ลูกตุ้มเหล็กหล่อเหนียว",
           hopper, "ลูก", "=ถังฮอปเปอร์"),
        a(15,"2079900003","แผ่นแขวนมอเตอร์ 111x124 มม.",
           motor, "อัน", "=มอเตอร์"),
        a(16,"2093307000","จานคอนโทรลแพน Double Protection",
           R * N, "ชุด", "=แถว×โรงเรือน"),
        a(17,"2093304100","จานอาหารสีแดง KPI-46",
           pans, "จาน", f"=ท่อรวม {tubes} × {holes} รู"),
        a(18,"2093304206","ตะแกรงครอบจานอาหารไก่เนื้อ KPI-46",
           pans, "อัน", "=จานอาหาร"),
        a(19,"2093304500","กรวยอาหารไก่ KPI-46",
           pans, "อัน", "=จานอาหาร"),
        a(20,"2093304400","ลิ้นปิด-เปิดอาหารไก่ KPI-46",
           pans, "อัน", "=จานอาหาร"),
        a(21,"2093304601","ฝาครอบกรวยอาหารไก่ KPI-46",
           pans, "ฝา", "=จานอาหาร"),
        a(22,"2093304700","เกลียวปรับอาหารไก่ KPI-46",
           pans, "อัน", "=จานอาหาร"),
        a(23,"2091901000",'แคล้มตัวยูรัดท่อส่งอาหาร 1 3/4"',
           tubes + (R * N * 4), "อัน", "=ท่อรวม+(4×แถว×โรงเรือน)"),
        a(24,"2091904000","สปริงดึงสลิง",
           spring, "ตัว", "=[ceil(L/30)×แถว×โรงเรือน]+โรงเรือน"),
        a(25,"2091905000",'คลิปสกรูผ่าร่อง 1/16"',
           (spring * 2) + (5 * N), "ตัว", "=(สปริง×2)+(5×โรงเรือน)"),
        a(26,"2120203000","รอกพลาสติกร่องคู่สีแดง",
           (ceilm(L / 30) + 1) * R * N + N, "ตัว",
           "={[(L/30)+1]×แถว×โรงเรือน}+โรงเรือน"),
        a(27,"2091803000", tube_desc,
           tubes, "เส้น", f"=ท่อ/แถว {tpr} × {R} แถว × {N} โรงเรือน"),
        a(28, auger_code, auger_desc,
           p.auger_feet * R * N, "ฟุต", f"={p.auger_feet} × แถว × โรงเรือน"),
        a(29,"2120101002F","WINCH H-3000B RED",
           winch, "ตัว", "=แถว×โรงเรือน"),
        a(30,"2120202000","รอกใหญ่ 9 cm",
           (4 * R * N) + N, "ตัว", "=(4×แถว×โรงเรือน)+โรงเรือน"),
        a(31,"2120201000","รอกพลาสติก 4.5 cm. พร้อมหูแขวน",
           hg + (2 * R * N), "ตัว", "=จุดแขวน+(2×แถว×โรงเรือน)"),
        a(32,"2091908000","แผ่นปรับระดับสลิง 1.5 x 32 x 102 มม.",
           hg + (2 * R * N), "แผ่น", "=จุดแขวน+(2×แถว×โรงเรือน)"),
        a(33,"2091909000","ลวดแขวนท่อชอร์ไทม์",
           hg + (2 * R * N), "อัน", "=จุดแขวน+(2×แถว×โรงเรือน)"),
        a(34,"1076030001",'คลิปลัดสลิง 1/4"',
           14 * R * N, "ตัว", "=14×แถว×โรงเรือน"),
        a(35,"1076030003",'คลิปลัดสลิง 3/16"',
           hg + (5 * R * N), "ตัว", "=จุดแขวน+(5×แถว×โรงเรือน)"),
        a(36,"2091912001","หน้าแปลนยึดกว้าน 1:41",
           winch, "ตัว", "=กว้าน"),
        a(37,"1054010001",'ลวดสลิงเหล็ก 1/16" (1 ขด/500 ม.)',
           ceilm((L + 5) * R * N, 10), "เมตร", "=(ความยาว+5)×แถว×โรงเรือน"),
        a(38,"1054010009",'ลวดสลิงเหล็ก 3/16" (1 ขด : 200 ม.)',
           ceilm((L + 25) * R * N, 10), "เมตร", "=(ความยาว+25)×แถว×โรงเรือน"),
        a(39,"2091913000","มือหมุนกว้านรุ่นเจดีย์",
           ceilm(R / 2) * N, "อัน", "=(แถว/2)×โรงเรือน"),
        a(40,"2090701022","ถังฮอปเปอร์ชอไทม์ 80 กก. Manual (Super Dyma)",
           hopper, "EA", "=จำนวนแถว"),
        a(41,"2030900061F","DOL 26 Sensor CA-P-M18-NF-CR-SCR-B-2T",
           N, "EA", "=จำนวนโรงเรือน"),
        a(42,"2040403000","ตู้ควบคุมระบบอาหารแบบสกรู 1:3 M. 0.5 HP 3PH",
           N, "EA", "=จำนวนโรงเรือน"),
    ]
    return items


def calc_food_electrical(p: FarmParams) -> List[Item]:
    """ระบบท่อและสายไฟ อุปกรณ์ให้อาหาร"""
    L, W, R, N = p.L_food, p.W_food, p.pan_rows, p.num_barns

    def a(seq, code, desc, qty, unit):
        return Item(seq, code, desc, qty, unit)

    items = [
        a( 1,"1034020017","ท่อพีวีซี 3/4\"x4 ม. สีเหลือง",
           (math.ceil(L/4)+5)*N, "เส้น"),
        a( 2,"1034020033","ท่อพีวีซี 1 1/2\" x 4 ม. (สีเหลือง)",
           math.ceil((W+20)/4)*N, "เส้น"),
        a( 3,"1035010012","ข้อโค้งพีวีซี 90° 3/4\" สีเหลือง",
           15*N, "ตัว"),
        a( 4,"1035020029","ข้องอโค้งพีวีซี 90° 1 1/2\" (สีเหลือง)",
           7*N, "ตัว"),
        a( 5,"1210030005","กล่องพีวีซีแบบฝาทึบ 150x150x105 มม. (T205)",
           (R+1)*N, "กล่อง"),
        a( 6,"1210030002","กล่องพีวีซีแบบฝาทึบ 110x110x65 มม. (T202)",
           (R+1)*N, "กล่อง"),
        a( 7,"1200050003","สายไฟ VCT 2×1.0 ตร.มม. (YAZAKI)",
           50*R*N, "เมตร"),
        a( 8,"1200050026","สายไฟ VCT 4×1.5 ตร.มม. (YAZAKI)",
           20*R*N, "เมตร"),
        a( 9,"1238010008","เทปพันสายไฟ THAI YAZAKI (สีดำ)",
           2*N, "ม้วน"),
        a(10,"1237010005","เคเบิ้ลไทร์ 6\" (สีขาว)",
           50*N, "เส้น"),
        a(11,"1232010021","เคเบิ้ลแกลนด์พลาสติก PG-11 (กันน้ำ)",
           (2*R*N)+N, "ตัว"),
        a(12,"1232010022","เคเบิ้ลแกลนด์พลาสติก PG-13.5 (กันน้ำ)",
           (R*N)+N, "ตัว"),
        a(13,"1232010023","เคเบิ้ลแกลนด์พลาสติก PG-16 (กันน้ำ)",
           2*N, "ตัว"),
        a(14,"1232040002","พุกพลาสติก #7 (100 ตัว/กล่อง)",
           20*N, "ตัว"),
        a(15,"1234060004","รางตัวซี 40×40×1200 มม.",
           math.ceil(((W+20)/2)/10)*N, "เส้น"),
        a(16,"1234110013","แคล้มประกับรางตัวซีท่อ I.M.C. 1 1/2\"",
           12*math.ceil(((W+20)/2)/10)*N, "ตัว"),
    ]

    # สายไฟหลัก: 3 ไลน์ ใช้ VCT 3×1, 4 ไลน์ ใช้ VCT 4×1
    if R >= 4:
        items.append(a(17,"1200050025","สายไฟ VCT 4×1 ตร.มม. (YAZAKI)",
                       (R-3)*(15+L)*N, "เมตร"))
    else:
        items.append(a(17,"1200050014","สายไฟ VCT 3×1 ตร.มม. (YAZAKI)",
                       (4-R)*(15+L)*N, "เมตร"))

    return items


# ─────────────────────────────────────────────
#  WATER SYSTEM  (ระบบน้ำ nipple KPI)
#  Formula source: อุปกรณ์ให้น้ำไก่เนื้อ.xls
# ─────────────────────────────────────────────

#  ── แมพรหัสท่อ Nipple ตามจำนวนรู ──
#  Source: Formula/Data base.xlsx (Water data base sheet)
NIPPLE_TUBE_HOLE_CODES = {
    h: ("Zdummy", f"ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ {h} รู + N")
    for h in range(2, 22)
}
NIPPLE_TUBE_HOLE_CODES[8]  = ("2100101013", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 8 รู + N")
NIPPLE_TUBE_HOLE_CODES[9]  = ("2100101001", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 9 รู + N")
NIPPLE_TUBE_HOLE_CODES[10] = ("2100101003", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 10 รู + N")
NIPPLE_TUBE_HOLE_CODES[12] = ("2100101007", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 12 รู + N")
NIPPLE_TUBE_HOLE_CODES[14] = ("2100101007", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 14 รู + N")
NIPPLE_TUBE_HOLE_CODES[16] = ("2100101014", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 16 รู + N")
NIPPLE_TUBE_HOLE_CODES[18] = ("2100101054", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 18 รู + N")
NIPPLE_TUBE_HOLE_CODES[20] = ("2100101101", "ท่อพีวีซีเหลี่ยม 1/2\"x4064 มม. เจาะ 20 รู + N")

# ── ท่อเมนน้ำ 1" + อุปกรณ์ (ไฮไลต์ส้มใน Drinking REV.0) ──
# คำนวณตามสูตรเป็นค่าเริ่มต้น แต่ "วัดจากแบบ" ได้ → กรอกทับผ่าน water_overrides ในหน้าตรวจ
WATER_MAIN_PIPE_CODES = {
    "2100102008", "1035020034", "1035060019", "1035050088", "1035050013",
    "1035100008", "1035110011", "1035150010", "1234110012", "1234060004",
    "1089010042", "1089010044", "2101401000", "2092020604F",
}


def calc_water_system(p: FarmParams) -> List[Item]:
    """ระบบให้น้ำไก่แบบนิปเปิ้ล KPI (น้ำเข้ากลางโรงเรือน)
    อ้างอิงสูตร: Formula/สูตร Water system.xlsx (ล่าสุด)
    ตัวแปรในสูตร Excel ↔ Python:
      D3=W  D4=L  D5=H  D6=R  D7=sp  D8=N  D9=T_nip  D10=Ybar
      D11=hg  D13=hanger_flag (1=แผ่นแขวนรอก, 0=ตะขอเกลียวปล่อย)
    """
    L  = p.L_water                              # D4
    W  = p.W_water                              # D3
    H  = p.H_water                              # D5
    R  = p.nipple_lines                         # D6
    sp = p.nipple_hanger_spacing or 3.0         # D7 (default 3 ตาม spreadsheet ใหม่)
    N  = p.num_barns                            # D8

    holes_n = max(1, int(p.nipple_holes or 18))
    # D9 ท่อพีวีซีเหลี่ยม 1/2"x4064มม. — คำนวณจาก "ความยาวติดตั้งจริง" ล้วน ๆ
    # (ไม่ขึ้นกับจำนวนรูที่เลือก — รูมีผลแค่กับรหัสสินค้า/จำนวนถ้วยน้ำ)
    #   ท่อ/ไลน์ = ROUNDUP(L ÷ 4.064)
    #   ท่อรวม   = ท่อ/ไลน์ × (จำนวนแถว + 2) × จำนวนโรงเรือน   ("+2" = ท่อสำรอง/เผื่อ)
    tubes_per_line = math.ceil(L / 4.064) if L > 0 else 0
    total_tubes    = tubes_per_line * (R + 2) * N
    Ybar    = math.ceil(L / 3)                          # D10
    hg      = (math.floor(L / sp) + 3) * R * N          # D11
    hanger_flag = 1 if p.hanger_type == "plate" else 0  # D13

    nip_code, nip_desc = NIPPLE_TUBE_HOLE_CODES.get(
        holes_n, NIPPLE_TUBE_HOLE_CODES[18])

    # precompute (formula references among rows)
    eel       = (3*R*N) + N                             # D18 หางปลาไหล
    winch     = R * N                                   # D46 WINCH
    cee_rail  = math.ceil(1.5 * N)                      # D42 รางตัวซี
    plate_hng = hanger_flag * (hg + (R*N*4))            # D47 แผ่นแขวนรอก
    flush_breath = 2 * R * N                            # D59 Flush breather
    press_reg    = R * N                                # D58 Pressure regulator
    spr       = (math.ceil(L / 30) * R * N) + N         # D66 สปริงดึงสลิง
    clip_spr  = (2 * spr) + (5 * N)                     # D67 คลิปสกรูผ่าร่อง
    zinc_plate= (2 * Ybar * R * N) + (5 * R * N)        # D65 แผ่นสังกะสี
    screw_38  = 4 * winch                               # D36 สกรู 3/8"x1"
    screw_14  = (2 * eel) + (2 * N)                     # D44 เข็มขัดยาง NO.0 — actually R44
    no1_belt  = (4 * R * N) + (2 * N)                   # D45 เข็มขัด NO.1
    anti_slip = ((math.ceil(L/30)+1) * R * N) + (3 * N) # D72 แผ่นดึงสลิง

    def a(seq, code, desc, qty, unit, note=""):
        return Item(seq, code, desc, qty, unit, note)

    items = [
        a( 1,"1054010007","ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน(200 ม./ม้วน)",
           math.ceil((L+5)*R*N/10.0)*10, "เมตร","=ceil((L+5)×R×N ,10)"),
        a( 2,"1033160003","หางปลาไหลประปา 1/2\"",
           eel, "ตัว","=(3×R×N)+N"),
        a( 3,"2051703001","ท่อพีวีซี 1/2\" x 4 ม. สีขาว",
           math.ceil(0.25*R) * N, "เส้น","=ceil(0.25×R)×N"),
        a( 4,"2051703000","ท่อพีวีซี 3/4\" x 4 ม. สีขาว",
           math.ceil(N*0.125), "เส้น","=ceil(N×0.125)"),
        a( 5,"2100102008","ท่อพีวีซีกลม 1\" x 4 ม. ชั้น13.5 (สีขาว)",
           math.ceil(((W/4)*3+4)*N), "เส้น","=ceil(((W/4)×3+4)×N)"),
        a( 6,"1035020034","ข้องอพีวีซี 90 องศา  1\"  สีขาว (60 ตัว/กล่อง)",
           10*N, "ตัว","=10×N"),
        a( 7,"1035060019","ข้อต่อลดกลมพีวีซี 1\" ลด 3/4\"  สีขาว",
           2*N, "ตัว","=2×N"),
        a( 8,"1035050090","ข้อต่อตรงพีวีซีเกลียวใน 1/2\"  สีขาว",
           (3*R*N)+(3*N), "ตัว","=(3×R×N)+(3×N)"),
        a( 9,"1035050099","ข้อต่อตรงพีวีซีเกลียวใน 3/4\"  สีขาว",
           2*N, "ตัว","=2×N"),
        a(10,"1035050088","ข้อต่อตรงพีวีซีเกลียวใน 1\"  สีขาว",
           7*N, "ตัว","=7×N"),
        a(11,"1035050013","ข้อต่อตรงพีวีซี 1\"  สีขาว",
           2*N, "ตัว","=2×N"),
        a(12,"1035100008","ข้อต่อสามทางพีวีซี 1\"  สีขาว",
           4*N, "ตัว","=4×N"),
        a(13,"1035110011","ข้อต่อสามทางลดพีวีซี 1\" ลด 1/2\"  สีขาว",
           (3*R*N)+(3*N), "ตัว","=(3×R×N)+(3×N)"),
        a(14,"1035180028","ยูเนี่ยนพีวีซี 3/4\"  สีฟ้า (แบบสวม)",
           2*N, "ตัว","=2×N"),
        a(15,"1035150013","บอลวาล์วพีวีซีแบบสวม 1/2   สีขาว",
           3*R*N, "ตัว","=3×R×N"),
        a(16,"1035150010","บอลวาล์วพีวีซีแบบสวม 1\"   สีขาว",
           7*N, "ตัว","=7×N"),
        a(17,"1074020095","สกรูหัวหกเหลี่ยมชุบ 1/4\" x 1/2\"",
           (zinc_plate*2) + (N*R*5) + (anti_slip*2), "ตัว",
           "=(แผ่นสังกะสี×2)+(N×R×5)+(แผ่นดึงสลิง×2)"),
        a(18,"1074020623","สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง 3/16\"x5/8\"",
           no1_belt, "ตัว","=เข็มขัดยาง NO.1"),
        a(19,"1074020345","สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง#14x1\"",
           (18*cee_rail) + plate_hng, "ตัว","=(18×รางตัวซี)+แผ่นแขวนรอก"),
        a(20,"1074020128","สกรูหัวหกเหลี่ยมชุบ 3/8\" x 1\"",
           screw_38, "ตัว","=4×WINCH"),
        a(21,"1074010033","สกรูเกลียวปล่อย  # 7 x 1\"",
           100*N, "ตัว","=100×N"),
        a(22,"1075040033","น๊อตหัวหกเหลี่ยมชุบ 1/4\"",
           (zinc_plate*2) + (N*R*5) + (anti_slip*2), "ตัว","=สกรู 1/4\""),
        a(23,"1075040039","น๊อตหัวหกเหลี่ยมชุบ 3/8\"",
           clip_spr + screw_38, "ตัว","=คลิปสกรู+สกรู 3/8\""),
        a(24,"1234110012","แคล้มประกับรางตัวซีท่อ I.M.C. 1\"",
           18*N, "ตัว","=18×N"),
        a(25,"1069010002","เทปพันเกลียว (ม้วน)",
           (5+R)*N, "ม้วน","=(5+R)×N"),
        a(26,"1234060004","รางตัวซี 40 x 40 x 1200 มม.",
           cee_rail, "เส้น","=ceil(N×1.5)"),
        a(27,"1232040002","พุกพลาสติก  #7 (100 ตัว / กล่อง)",
           80*N, "ตัว","=80×N"),
        a(28,"1089010042","เข็มขัดรัดสายยาง NO.0 (3/4\"-1\")",
           (2*eel) + (2*N), "อัน","=(2×หางปลาไหล)+(2×N)"),
        a(29,"1089010044","เข็มขัดรัดสายยาง NO.1 (1\"-1 3/8\")",
           no1_belt, "อัน","=(4×R×N)+(2×N)"),
        a(30,"2120101000F","WINCH H-1500 (กว้านสลิง 1:4)",
           winch, "ตัว","=R×N"),
    ]

    # แผ่นแขวนรอก — เฉพาะเมื่อ hanger_type = plate (D13=1)
    if hanger_flag:
        items.append(a(32,"2120201002","แผ่นแขวนรอก 4.5 ซม. (ไม่พับ) 1.5x2.5100 มม.",
                       plate_hng, "ตัว","=hg+(4×R×N)"))

    items += [
        a(33,"2101503000","ตัวแขวน P อลูมิเนียม ตัว Y",
           (L+5)*R*N, "ตัว","=(L+5)×R×N"),
        a(34,"2050202002","ตัวปรับเชือก #18",
           hg + (R*N*6), "ตัว","=hg+(R×N×6)"),
        a(35,"1044020024","สายยาง 5/8\"ตราช้าง(15 กก./ม้วน)",
           math.ceil((H+2)*2*R*N), "เมตร","=ceil((H+2)×2×R×N)"),
        a(36,"2101510112","สายนํ้าพีวีซีไส้เชือกขนาด 1/2\"(สีเขียวอ่อน)(100 เมตร/ม้วน)",
           math.ceil(H*R*N), "เมตร","=ceil(H×R×N)"),
        a(37, nip_code, nip_desc,
           total_tubes, "เส้น",
           f"=ROUNDUP(L÷4.064)×(แถว+2)×โรงเรือน (ท่อ/ไลน์={tubes_per_line}, {holes_n}รู)"),
        a(39,"2100803002","ถ้วยที่ให้น้ำไก่เล็กขาเดี่ยว-ท่อเหลี่ยม",
           holes_n * total_tubes, "อัน",
           f"={holes_n}×ท่อเหลี่ยม ({total_tubes} เส้น)"),
        a(40,"2101510017","support รับรางสายไฟ",
           8*N, "อัน","=8×N"),
        a(41,"2101401000","มิเตอร์วัดน้ำ ขนาด 1\"",
           N, "ตัว","=N"),
        a(42,"2101601000F","ตัวผสมน้ำยาโดซาตรอน  (D25RE2VF)",
           N, "ตัว","=N"),
        a(43,"2101603001","Water Filters Twist II Clean T2C 1\"",
           N, "ตัว","=N"),
        a(44,"2100404104F","Pressure regulator Art-no.3226-3-00",
           press_reg, "ตัว","=R×N"),
        a(45,"2100404103F","Flush breather unit Art-no.4255-3-00",
           flush_breath, "ชุด","=2×R×N"),
        a(46,"1035130004","แคล้มรัดท่อพีวีซี 1\"",
           40*N, "ตัว","=40×N"),
        a(47,"2101003001","ข้อต่อตรงพีวีซี 3/4\"บานหัว 2 ข้างเหลี่ยม 70มม.",
           total_tubes + (4*N*R), "ตัว","=ท่อเหลี่ยม+(4×N×R)"),
        a(48,"1035160005","ปลั๊กอุดพีวีซี 1\" เกลียวนอก",
           3*N, "ตัว","=3×N"),
        a(49,"2101102000","แคล้มยึดท่อพีวีซี  3/4\"  (เหลี่ยมไม่ผ่าร่อง)",
           (math.ceil(L/0.8) + 5) * R * N, "ตัว","=(ceil(L/0.8)+5)×R×N"),
        a(50,"2100201000","แกนอลูมิเนียม Y-BAR ยาว 3 ม.",
           Ybar * R * N, "เส้น",f"=ceil(L/3)×R×N (Ybar={Ybar})"),
        a(51,"2101508000","แผ่นสังกะสีต่อแกนอลูมิเนียมตัว Y",
           zinc_plate, "ตัว","=(2×Ybar×R×N)+(5×R×N)"),
        a(52,"2091904000","สปริงดึงสลิง",
           spr, "ตัว","=(ceil(L/30)×R×N)+N"),
        a(53,"2091905000","คลิปสกรูผ่าร่อง 1/16\"",
           clip_spr, "ตัว","=(2×spr)+(5×N)"),
        a(54,"2092020604F","ชุดรอก 1\" (CERTAIN PULLY)",
           hg + (3*N*R), "ตัว","=hg+(3×N×R)"),
        a(55,"1076030002","คลิปรัดสลิง 1/8\"",
           hg + (5*N*R), "ตัว","=hg+(5×N×R)"),
        a(56,"1054010001","ลวดสลิงเหล็ก 1/16\" (1ขด/500ม.)",
           math.ceil((L+5)*R*N/10.0)*10, "เมตร","=ceil((L+5)×R×N ,10)"),
        a(57,"2120601000","เชือกไนล่อน HIGH TENACITY POLYSTER RPOE 3mm. WHITE (200 M/ม้วน) (1 M = 1 EA)",
           math.ceil((H*hg) + (5*R*N)), "เมตร","=ceil((H×hg)+(5×R×N))"),
        a(58,"2091919000","แผ่นดึงสลิงกันไก่เหยียบพลาสติก",
           anti_slip, "แผ่น","=((ceil(L/30)+1)×R×N)+(3×N)"),
        a(59,"1096010104","กาวดีพลาส",
           (R*N) + (4*N), "หลอด","=(R×N)+(4×N)"),
        a(60,"2091913000","มือหมุนกว้านรุ่นเจดีย์",
           math.ceil(R/2) * N, "อัน","=ceil(R/2)×N"),
        a(61,"2091912001","หน้าแปลนยึดกว้าน 1:41",
           winch, "อัน","=WINCH"),
        a(62,"1032010019","Pressure Gauge 2\" 0-4 Bar เกลียว 1/4\"",
           2*N, "ตัว","=2×N"),
        a(63,"1030020003","ข้อลดเหลี่ยมทองเหลือง 1/2\"x1/4\"",
           2*N, "ตัว","=2×N"),
        a(64,"1016070003","สปริงขดลวด 2 mm รู 20 mm ยาว 200 mm",
           flush_breath, "อัน","=Flush breather (2×R×N)"),
        a(65,"1016070004","สปริงขดลวด 2 mm รู 16 mm ยาว 200 mm",
           press_reg, "อัน","=Pressure regulator (R×N)"),
    ]

    # ── ท่อเมน 1": ถ้าผู้ใช้กรอกค่าวัดจากแบบมา (water_overrides) → ใช้ค่านั้นแทนสูตร ──
    ov = p.water_overrides or {}
    if ov:
        for it in items:
            code = str(it.code)
            if code in WATER_MAIN_PIPE_CODES and code in ov:
                try:
                    v = float(ov[code])
                    if v >= 0:
                        it.qty = int(round(v))
                        it.note = (it.note + "  [กรอกจากแบบ]").strip()
                except (ValueError, TypeError):
                    pass
    return items


# ─────────────────────────────────────────────
#  SILO + SCREW SYSTEM  (ระบบสกรู 90 + ไซโล)
#  Formula source: สกรู 90+ไซโล FIBER GLASS.xls
# ─────────────────────────────────────────────

def calc_silo_system(p: FarmParams) -> List[Item]:
    Ls     = p.length                             # ความยาวสกรูเกลียว (m)
    Tdrop  = max(3, math.ceil(p.length / 24))     # จำนวน T-drop (ทุก ~24 ม.)
    Silo   = 1
    N      = p.num_barns

    def a(seq, code, desc, qty, unit, note=""):
        return Item(seq, code, desc, qty, unit, note)

    return [
        a( 1,"1054010007","ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน (200 ม./ม้วน)",
           10*Silo*N, "เมตร","=(SILOx10 ม.)xโรงเรือน"),
        a( 2,"1029010013","เหล็กฉาก 1 1/2\"x3/16\"x6 m.",
           math.ceil(0.5*N), "เส้น"),
        a( 3,"1034020042","ท่อพีวีซี 3\"x4 ม. (ชั้น 5)",
           math.ceil((Tdrop+1)*0.25*N), "เส้น","=[(T-drop+1)x0.25]xโรงเรือน"),
        a( 4,"2051703006","ท่อพีวีซี 2 1/2\"x4 ม. (สีขาว) กลม",
           math.ceil((Tdrop+1)*0.25*N), "เส้น"),
        a( 5,"2060099205","ท่อพีวีซีส่งอาหาร 3\"x4 ม. บานหัว 1 ด้าน (สีขาว)",
           math.ceil((Ls+2)/4)*N, "เส้น","=[(Ls+2)/4]xโรงเรือน"),
        a( 6,"2091401000","ข้อต่อตรง 3\" สีขาว",
           Silo*N, "ตัว"),
        a( 7,"2090203001","ชุดเอ็นดรอป 90 มม. M.1HP 3PH TRANSTECNO (มอเตอร์เกียร์)",
           N, "ชุด"),
        a( 8,"2090301000","ชุดทีดรอป 90 ทางลง 75 พลาสติก",
           Tdrop*N, "ชุด","=T-dropxโรงเรือน"),
        a( 9,"2090101005F","MODEL.75/305 FATIQLESS CROSS AUGER 90 มม. 200\"/ม้วน",
           math.ceil((Ls+1)*3.28)*N, "ฟุต","=[(Ls+1)×3.28]xโรงเรือน"),
        a(10,"SILO-FBG",f"ไซโล FIBER GLASS SIA บู๊ชเดี่ยวตรง ({p.silo_ton} ตัน)",
           Silo*N, "ลูก"),
        a(11,"1089010046","เข็มขัดรัดสายยาง No.4 (2 3/4\"-3 1/2\")",
           math.ceil((Tdrop+1)*3*N)+N, "อัน"),
        a(12,"1074020144","สกรูหัวหกเหลี่ยมชุบ 5/16\"x1 1/2\"",
           26*N, "ตัว"),
        a(13,"1075040041","น๊อตหัวหกเหลี่ยมชุบ 5/16\"",
           26*N, "ตัว"),
        a(14,"1076020048","แหวนอีแปะเหล็กชุบ 5/16\"",
           26*N, "ตัว"),
        a(15,"1074010034","สกรูเกลียวปล่อย #7×1/2\"",
           math.ceil((Tdrop+1)*8*N), "ตัว"),
    ]


# ─────────────────────────────────────────────
#  HEATER SYSTEM  (ระบบให้ความร้อน LB White)
#  Formula source: อุปกรณ์ สำหรับ LB white.xls
# ─────────────────────────────────────────────

# ── แมพรหัส heater model ──
HEATER_MODEL_CODES = {
    # model_key → (code, desc, kw)
    "AW250":  ("2000301000F", "AW250AHPE110147 L.B. White Heater Electronic", 73.3),
    "AD250":  ("2000301000F", "AD250 L.B. White Heater (Manual)",            73.3),
}

# ── Circulation Fan product codes ──────────────────────────────────────────
CIRC_FAN_MODEL_CODES = {
    # model_key → (code, description)
    "18inch": ("2010202003F",
               "ZJH18-1-0.25YSP4 CIRCULATION FAN 18 INCH"),
    "24inch": ("2010307006F",
               "CIRCULATION FAN 24 INCH 380V 0.55KW 3-PHASE (Stainless Steel Frame)"),
}


def calc_heater_system(p: FarmParams) -> List[Item]:
    LBW  = p.num_heaters
    MG   = max(1, int(p.num_main_gas or 1))   # จำนวนชุดเมนแก๊ส (ผู้ใช้กำหนดได้)
    N    = p.num_barns
    h_code, h_desc, h_kw = HEATER_MODEL_CODES.get(
        p.heater_model, HEATER_MODEL_CODES["AW250"])

    def a(seq, code, desc, qty, unit, note=""):
        return Item(seq, code, desc, qty, unit, note)

    # ── ปริมาณอิงกับ source: อุปกรณ์ สำหรับ LB white.xls ──
    cee_rail = math.ceil(0.5 * MG * N)         # รางตัวซี 40×40 (NO.17)
    return [
        # ── หัวเครื่อง / ขาตั้ง / Regulator ──
        a( 1, h_code, h_desc,
           LBW*N, "ตัว",
           f"=จำนวน L.B. WHITE × โรงเรือน  ({LBW*h_kw:.0f} kW รวม)"),
        a( 2,"2000302001","ชุดขาตั้ง L.B. White Heater (ไม่มีล้อ)",
           LBW*N, "ชุด", "=จำนวน L.B. WHITE × โรงเรือน"),
        a( 3,"2000301121","ตัวยึด Regulator L.B. White",
           LBW*N, "ตัว", "=จำนวน L.B. WHITE"),
        a( 4,"2000101402","ชุดควบคุมแรงดันแก๊ส HARRIS #825 LPG",
           LBW*N, "ชุด", "=จำนวน L.B. WHITE × โรงเรือน"),

        # ── ท่อเมนแก๊ส / โครง ──
        a( 5,"2000303001","ชุดท่อเมนแก๊ส 1/2\" ออก 1/2\" เข้า 3 ถัง",
           MG*N, "ชุด"),
        a( 6,"2000405101","คานกลางโครงยึดท่อเมนแก๊ส",
           MG*N, "อัน"),
        a( 7,"2000405000","ชุดขาตั้งโครงท่อเมนแก๊ส",
           2*MG*N, "อัน", "=2×คานกลาง"),
        a( 8,"2000405102","แป๊ปเสริมโครงยึดท่อเมนแก๊ส",
           2*MG*N, "อัน", "=2×คานกลาง"),

        # ── แป๊ปสตีม ──
        a( 9,"2000304003","แป๊ปสตีม 1/2\"×20 cm. กลึงเกลียว 1 ข้าง",
           MG*N, "เส้น"),
        a(10,"2000304005","แป๊ปสตีม 1/2\"×100 cm. กลึงเกลียว 1 ข้าง",
           MG*N, "เส้น"),
        a(11,"2000304006","แป๊ปสตีม 1/2\"×6 m. กลึงเกลียว 1 ข้าง",
           MG*N, "เส้น"),

        # ── ข้อต่อ / นิปเปิ้ล / วาล์ว ──
        a(12,"1088310005","นิปเปิ้ลไฮดรอลิคลด 1/2\"×1/4\" (ไฮแฟลต)",
           LBW*N, "ตัว", "=จำนวน L.B. WHITE × โรงเรือน"),
        a(13,"1088310001","นิปเปิ้ลไฮดรอลิค 1/2\" เตเปอร์ 2 ด้าน",
           MG*N, "ตัว"),
        a(14,"1088310003","นิปเปิ้ลไฮดรอลิค 1/2\"×3/8\" เตเปอร์ 2 ด้าน",
           MG*N, "ตัว"),
        a(15,"1030040001","ข้อลดกลมทองเหลือง 1/2\"×3/8\"",
           LBW*N, "ตัว", "=จำนวน L.B. WHITE × โรงเรือน"),
        a(16,"2000101122","ข้อต่อตรงทองเหลือง 1/2\"",
           2*MG*N, "ตัว"),
        a(17,"1032060107","ข้องอ 90° 1/2\" ไร้ตะเข็บ (Sch40)",
           2*MG*N, "ตัว", "=2×ชุดเมนแก๊ส×โรงเรือน"),
        a(18,"1035050106","ข้อต่อตรงเกลียวใน 1/4\" (ไฮดรอลิค)",
           MG*N, "ตัว"),
        a(19,"1030070001","บอลวาล์วทองเหลือง 1/2\" ใช้กับแก๊ส",
           4*MG*N, "ตัว", "=4×ชุดเมนแก๊ส×โรงเรือน"),
        a(20,"2000101506","เกย์วัดแรงดันแก๊ส 100 ปอนด์/ตร.นิ้ว",
           MG*N, "ตัว"),

        # ── สายแก๊ส ──
        a(21,"1044031000","สายแก๊ส 3/8\"×60 cm. ออกจากถังแก๊ส",
           3*MG*N, "เส้น", "=3×ชุดเมนแก๊ส"),
        a(22,"1044031002","สายแก๊ส 3/8\"×60 cm. ออกจากชุดควบคุมแรงดัน",
           MG*N, "เส้น"),

        # ── สกรู / น๊อต / แหวน / พุก ──
        a(23,"1074020095","สกรูหัวหกเหลี่ยมชุบ 1/4\"×1/2\"",
           (2*LBW*N)+N, "ตัว", "=2×ตัวยึด Regulator + โรงเรือน"),
        a(24,"1074020345","สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1\"",
           24*cee_rail, "ตัว", "=24×รางตัวซี"),
        a(25,"1074020148","สกรูหัวหกเหลี่ยมชุบ 5/16\"×1/2\"",
           10*MG*N, "ตัว", "=10×คานกลาง"),
        a(26,"1074010033","สกรูเกลียวปล่อย #7×1\"",
           3*MG*N, "ตัว"),
        a(27,"1075040033","น๊อตหัวหกเหลี่ยมชุบ 1/4\"",
           (2*LBW*N)+N, "ตัว", "=สกรู 1/4\""),
        a(28,"1075040041","น๊อตหัวหกเหลี่ยมชุบ 5/16\"",
           10*MG*N, "ตัว", "=สกรู 5/16\""),
        a(29,"1076020048","แหวนอีแปะเหล็กชุบ 5/16\"",
           10*MG*N, "ตัว", "=สกรู 5/16\""),
        a(30,"1076070022","พุกเหล็ก 5/16\"",
           (4*LBW*N)+N, "ตัว", "=4×ขาตั้ง + โรงเรือน"),

        # ── ราง / แคล้ม / น้ำยา / เทป / พุกพลาสติก / ยูโบลท์ / ด้าย ──
        a(31,"1234060004","รางตัวซี 40×40×1200 มม.",
           cee_rail, "เส้น", "=0.5×ชุดเมนแก๊ส×โรงเรือน"),
        a(32,"1234110011","แคล้มประกับรางตัวซีท่อ I.M.C. 1/2\"",
           12*cee_rail, "ชุด", "=12×รางตัวซี"),
        a(33,"1090030001","น้ำยา PERMATEX NO.51D 500 ml.",
           cee_rail, "กระป๋อง"),
        a(34,"1069010002","เทปพันเกลียว (ม้วน)",
           2*MG*N, "ม้วน"),
        a(35,"1232040002","พุกพลาสติก #7 (100 ตัว/กล่อง)",
           3*MG*N, "ตัว", "=สกรูเกลียวปล่อย #7"),
        a(36,"1089060019","ยูโบลท์รัดแป๊ปน้ำ 3/4\"",
           3*MG*N, "ตัว"),
        a(37,"1096020001","ด้ายสายสิญจน์",
           math.ceil(0.125*MG*N), "ม้วน"),
    ]


def calc_circulation_fan_system(p: FarmParams) -> List[Item]:
    """
    ระบบพัดลมหมุนเวียน Circulation Fan (5 รายการ)
    อ้างอิงสูตรจาก Blueprint/Circulation fan.xlsx
    F = จำนวนพัดลม (num_circ_fans)

    สูตร:
      ตะขอตัว S         = F × 5
      โซ่ตะกั่ว #9      = ROUNDUP((F × 0.4 × 4) / (30/1.5), 0)  = ceil(F × 1.6 / 20)
      เหล็กฉาก 6 ม.     = ROUNDUP((0.35 × 4 × F) / 6, 0)        = ceil(F × 1.4 / 6)
      สกรู #14x1"       = (2 × 4) × F                            = F × 8
    """
    F = int(p.num_circ_fans or 0)
    if F <= 0 or not p.circ_fan_model:
        return []

    fan_code, fan_desc = CIRC_FAN_MODEL_CODES.get(
        p.circ_fan_model, CIRC_FAN_MODEL_CODES["18inch"])

    def a(seq, code, desc, qty, unit):
        return Item(seq, code, desc, qty, unit, "")

    return [
        a(1, "2000101200",
          "ตะขอตัว S",
          F * 5, "ตัว"),
        a(2, fan_code,
          fan_desc,
          F, "ตัว"),
        a(3, "1061100001",
          "โซ่ตะกั่ว #9 (30กก./กระสอบ)",
          math.ceil(F * 1.6 / 20), "กระสอบ"),
        a(4, "1029010013",
          'เหล็กฉาก 1 1/2"×3/16"×6 ม.',
          math.ceil(F * 1.4 / 6), "เส้น"),
        a(5, "1074020345",
          'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1"',
          F * 8, "ตัว"),
    ]


# ─────────────────────────────────────────────
#  MAIN EXHAUST FAN SYSTEM
#  Source: Formula/Fan สูตร.xlsx + Formula/Data base.xlsx (Fan data base)
#  Recipe per fan: 1 fan unit + 12 screws + cabinet by count (closest-match)
# ─────────────────────────────────────────────

# Fan model SKUs — grouped by size
# key: fan_model SKU → (description, size_inch)
FAN_MODEL_CODES = {
    # 50" options
    "2010710057F": ("ZP-50-1.8ACS-125 AGRIFAN 50INCH PP FAN WITH MECHANICAL BUTTERFLY DAMPER AC MOTOR 1.8KW,380V.3PH 50HZ.", "50"),
    "2010710052F": ("ZP50-2-1.8YSP-125 AGRIFAN 50INCH PP FAN WITH ELECTRIC BUTTERFLY DAMPER, AC MOTOR 380V, 3PH, 1.8KW, 50HZ", "50"),
    "2010710055F": ("ZP-50-1.5ECS-100 50INCH PP FAN WITH ELECTRIC BUTTERFLY DAMPER, EC MOTOR DIRECT DRIVE, 1.5KW, IP66, 380V 3PH 50HZ.", "50"),
    # 54"
    "2010710073F": ("ZBB54-1-1.5YSP4-50 54INCH FP FAN WITH PVC SHUTTER BELT DRIVE AC MOTOR 380V, 1.5KW 3PH 50HZ.", "54"),
    # 56"
    "2010710026":  ("AGRIFAN 56INCH FIBERGLASS FAN WITH BUTTERFLY DAMPER, EC MOTOR (GENTEQ MOTOR), IP65, 380V 3PH, DISASSEMBLE FAN", "56"),
    # 57"
    "2010710056F": ("ZP-57-2.2ECS-150 57INCH FIBERGLASS FAN WITH MECHANICAL BUTTERFLY DAMPER, EC MOTOR DIRECT DRIVE, 2.2KW, IP66, 380V 3PH 50HZ.", "57"),
}


def calc_fan_system(p: FarmParams) -> List[Item]:
    """ระบบพัดลมหลัก (Main Exhaust Fan)
    F = จำนวนพัดลม (num_fans) × จำนวนโรงเรือน (num_barns)
    Items:
      1) พัดลมหลัก (ตามขนาด+รุ่นที่เลือก)
      2) ตู้ควบคุมพัดลม — closest-match ตามจำนวนพัดลม/โรงเรือน
      3) สกรู 14×1" = F × 12
    """
    F = int(p.num_fans or 0)
    N = int(p.num_barns or 1)
    if F <= 0:
        return []

    model_desc, _size = FAN_MODEL_CODES.get(
        p.fan_model, FAN_MODEL_CODES["2010710057F"])

    # Cabinet matched per-barn (ratio = fans per barn)
    cab_code, cab_desc, is_exact, matched = _pick_closest_cabinet(
        F, FAN_CABINET_CODES)
    cab_qty = math.ceil(F / matched) * N
    cab_note = ("" if is_exact
                else f"* Used for quotation purposes only (ต้องการ 1:{F} แต่ใช้ 1:{matched})")

    def a(seq, code, desc, qty, unit, note=""):
        return Item(seq, code, desc, qty, unit, note)

    return [
        a(1, p.fan_model, model_desc, F * N, "Set"),
        a(2, cab_code, cab_desc, cab_qty, "EA", cab_note),
        a(3, "1074020345",
          'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1"',
          F * N * 12, "ตัว"),
    ]


# ─────────────────────────────────────────────
#  EVAPORATION / COOLING PAD SYSTEM
#  Formula source: Evaporation.xlsx (Wusen Evaporation)
# ─────────────────────────────────────────────

# ─────────────────────────────────────────────
# Wusen PVC Cooling System SKUs
# Source: Formula/Evap data.xlsx (Wusen sheet) — master catalog rows 25-34
# ─────────────────────────────────────────────
WUSEN_COOLING_CODES = {
    12.0: ("2071301449F", "PVC COOLING SYSTEM WITH 12x1.83 m.(WUSEN)"),
    14.0: ("2071301440F", "PVC COOLING SYSTEM WITH 14x1.8 m.( FARM 9) (WUSEN)"),
    16.0: ("2071301425F", "PVC COOLING SYSTEM WITH 16x1.83 m."),
    18.0: ("2071301439F", "PVC COOLING SYSTEM WITH 18x1.8 m.(WUSEN)"),
    20.0: ("2071301215F", "PVC COOLING SYSTEM WITH 20x1.83x0.15m."),
    22.0: ("2071301413F", "PVC COOLING SYSTEM WITH 22x1.8 m.x1 SET(WUSEN)"),
    23.0: ("2071301443F", "PVC COOLING SYSTEM WITH 23x1.83 m.(WUSEN)"),
    24.0: ("2071301427F", "PVC COOLING SYSTEM WITH 24x1.83 m."),
    29.0: ("2071301428F", "PVC COOLING SYSTEM WITH 29x1.83 m.x1SET(WUSEN)"),
    30.0: ("2071301448F", "PVC COOLING SYSTEM WITH 30x1.83 m.(WUSEN)"),
}

# Water pump SKUs by length range (m)
# Source: Formula/Evap data.xlsx rows 22-24
#   12-18 m  → 1.1 KW
#   18-24 m  → 1.5 KW
#   24-36 m  → 2.2 KW
PUMP_CODES_BY_LENGTH = [
    (18.0,          "1058010134F", "PUMP 380V 50Hz.1.1KW 3PH(WUSEN)"),
    (24.0,          "1058010135F", "PUMP 380V 50Hz.1.5KW 3PH(WUSEN)"),
    (36.0,          "1058010141F", "PUMP 380V 50Hz.2.2KW 3PH(WUSEN)"),
    (float('inf'),  "1058010141F", "PUMP 380V 50Hz.2.2KW 3PH(WUSEN)"),
]

# KSP PAD SKUs — keyed by (pad_length_mm, angle, color)
# Source: Formula/Data base.xlsx (Evap data base sheet)
# Lengths: 1830 mm (1800+30) / 2030 mm (2000+30) × 2 angles × 2 colors = 8 SKUs
PAD_CODES = {
    (1830, "45/45", "BROWN"): ("2020308041F", "KSP PAD (1800+30)x300x150mm(45/45)BROWN"),
    (1830, "45/45", "BLACK"): ("2020308044F", "KSP PAD (1800+30)x300x150mm(45/45) BLACK"),
    (1830, "45/15", "BROWN"): ("2020308067F", "KSP PAD (1800+30)x300x150mm(45/15)BROWN"),
    (1830, "45/15", "BLACK"): ("2020308085F", "KSP PAD (1830)x600x150mm(45/15)BLACK"),
    (2030, "45/45", "BROWN"): ("2020308043F", "KSP PAD (2000+30)x600x150mm(45/45)BROWN"),
    (2030, "45/45", "BLACK"): ("2020308063F", "KSP PAD (2000+30)x600x150mm(45/45)BLACK"),
    (2030, "45/15", "BROWN"): ("2020308069F", "KSP PAD (2000+30)x300x150mm(45/15)BROWN"),
    (2030, "45/15", "BLACK"): ("2020308086F", "KSP PAD (2000+30)x600x150mm(45/15)BLACK"),
}


def _pick_wusen_cooling(length: float) -> tuple:
    """หา SKU ของ Wusen Cooling System ตามความยาว (m) — ปัดเศษเป็น int ก่อน match"""
    Li = round(float(length))
    if float(Li) in WUSEN_COOLING_CODES:
        return WUSEN_COOLING_CODES[float(Li)]
    # exact float match (กรณีตรงเป๊ะ)
    if length in WUSEN_COOLING_CODES:
        return WUSEN_COOLING_CODES[length]
    return ("Zdummy", f"PVC COOLING SYSTEM WITH {length:g}x1.83 m.(WUSEN) (รอรหัสสินค้า)")


def _pick_pump_by_length(length: float) -> tuple:
    """เลือกปั๊มน้ำตามความยาวสูงสุด (L_side หรือ L_front อย่างใดอย่างหนึ่งที่ยาวกว่า)"""
    for ub, code, desc in PUMP_CODES_BY_LENGTH:
        if length <= ub:
            return code, desc
    return PUMP_CODES_BY_LENGTH[-1][1], PUMP_CODES_BY_LENGTH[-1][2]


def _pick_pad(pad_length: int, angle: str, color: str) -> tuple:
    """หา KSP PAD SKU ตาม (length_mm, angle, color) — รองรับ 1830/2030 (และ legacy 1800/2000)"""
    L_raw = int(pad_length or 1830)
    # Normalize to 1830 or 2030 bucket (legacy 1800→1830, 2000→2030)
    L = 1830 if L_raw <= 1930 else 2030
    A = angle if angle in ("45/45", "45/15") else "45/45"
    C = (color or "BROWN").upper()
    if C not in ("BROWN", "BLACK"):
        C = "BROWN"
    key = (L, A, C)
    return PAD_CODES.get(key, PAD_CODES[(1830, "45/45", "BROWN")])


def calc_evap_system(p: FarmParams) -> List[Item]:
    """
    ระบบ Evaporation Cooling Pad (Wusen)
    สูตรจาก Formula/Evap data.xlsx (Wusen sheet):
      D2 = N_side    (จำนวน PAD SIDE)
      D3 = L_side    (ความยาว SIDE ต่อฝั่ง — ม.)
      D4 = N_front   (จำนวน PAD FRONT)
      D5 = L_front   (ความยาว FRONT ต่อฝั่ง — ม.)

    BOQ:
      1. Wusen SIDE SKU    qty = N_side       (SET)   [ถ้า SIDE > 0]
      2. KSP PAD           qty = ⌈((L_side×N_side) + (L_front×N_front))/0.3 + 1⌉ (EA)
      3. Water Pump        qty = N_side + N_front (SET)
      4. Wusen FRONT SKU   qty = N_front      (SET)   [ถ้า FRONT > 0]
      5. เหล็กฉาก          qty = 2            (EA)   [คงที่]
    """
    if p.evap_brand != 'wusen':
        return []

    L_side  = float(p.evap_length_per_side or 0)
    N_side  = int(p.evap_sides or 0)
    L_front = float(getattr(p, 'evap_length_front', 0) or 0)
    N_front = int(getattr(p, 'evap_sides_front', 0) or 0)

    # ต้องมีอย่างน้อย SIDE หรือ FRONT
    has_side  = L_side  > 0 and N_side  > 0
    has_front = L_front > 0 and N_front > 0
    if not has_side and not has_front:
        return []

    items = []
    seq = 1

    # ── 1. Wusen SIDE ──
    if has_side:
        code, desc = _pick_wusen_cooling(L_side)
        items.append(Item(seq, code, desc, N_side, "SET", ""))
        seq += 1

    # ── 2. KSP PAD ──
    pad_code, pad_desc = _pick_pad(
        getattr(p, 'evap_pad_length', 1800),
        p.evap_angle,
        p.evap_pad_color,
    )
    total_length = (L_side * N_side) + (L_front * N_front)
    pad_qty = math.ceil(total_length / 0.3 + 1) if total_length > 0 else 0
    if pad_qty > 0:
        items.append(Item(seq, pad_code, pad_desc, pad_qty, "EA", ""))
        seq += 1

    # ── 3. Water Pump ── (เลือกตามความยาวสูงสุด — ปั๊มเดียวต้องรองรับฝั่งที่ยาวที่สุด)
    max_L = max(L_side, L_front)
    pump_code, pump_desc = _pick_pump_by_length(max_L)
    pump_qty = N_side + N_front
    if pump_qty > 0:
        items.append(Item(seq, pump_code, pump_desc, pump_qty, "SET", ""))
        seq += 1

    # ── 4. Wusen FRONT ──
    if has_front:
        code, desc = _pick_wusen_cooling(L_front)
        items.append(Item(seq, code, desc, N_front, "SET", ""))
        seq += 1

    # ── 5. เหล็กฉาก (fixed) ──
    items.append(Item(seq, "1029010011",
                      'เหล็กฉาก 1 1/2" × 1/8" × 6 ม.', 2, "EA", ""))
    seq += 1

    # ── 6. ตู้ควบคุมปั๊ม (ตาม kW + จำนวนปั๊ม) ──
    # ปั๊ม 1.5 kW เป็น default → ตู้ 1HP 3PH, ratio = N_pumps
    if pump_qty > 0:
        cab_code, cab_desc, is_exact, matched = _pick_closest_cabinet(
            pump_qty, EVAP_CABINET_CODES,
            key_builder=lambda r: (1.5, r),
        )
        cab_note = ("" if is_exact
                    else f"* Used for quotation purposes only (ต้องการ 1:{pump_qty} แต่ใช้ 1:{matched})")
        items.append(Item(seq, cab_code, cab_desc, 1, "EA", cab_note))

    return items


# ─────────────────────────────────────────────
#  EXCEL OUTPUT
# ─────────────────────────────────────────────

C_BLUE_D  = "1F4E79"   # dark blue header
C_BLUE_M  = "2E75B6"   # medium blue sub-header
C_BLUE_L  = "D6E4F7"   # light blue section
C_STRIPE  = "EBF3FB"   # alternating row

def _cell(ws, addr, value=None, bold=False, color=None, fill_hex=None,
          align="left", size=10, border=False, wrap=False, italic=False):
    cell = ws[addr]
    if value is not None:
        cell.value = value
    cell.font = Font(bold=bold, color=color or "000000",
                     name="Arial", size=size, italic=italic)
    if fill_hex:
        cell.fill = PatternFill("solid", fgColor=fill_hex)
    ha = {"left": "left", "center": "center", "right": "right"}.get(align, "left")
    cell.alignment = Alignment(horizontal=ha, vertical="center", wrap_text=wrap)
    if border:
        s = Side(style="thin")
        cell.border = Border(left=s, right=s, top=s, bottom=s)
    return cell


def _header_row(ws, row, cols, headers, fill=C_BLUE_M, font_color="FFFFFF"):
    for col, h in zip(cols, headers):
        c = _cell(ws, f"{col}{row}", h, bold=True, color=font_color,
                  fill_hex=fill, align="center", border=True)
    ws.row_dimensions[row].height = 20


def write_summary(ws, p: FarmParams):
    ws.merge_cells("A1:C1")
    _cell(ws,"A1","สรุปข้อมูลโรงเรือนไก่เนื้อ / Broiler Farm Summary",
          bold=True, color="FFFFFF", fill_hex=C_BLUE_D,
          align="center", size=13)
    ws.row_dimensions[1].height = 28

    # ── คำนวณค่าทั้งหมดที่หน้าเว็บคำนวณ (มิเรอร์ updateComputed ใน app.js) ──
    Lf, Wf, Hf = p.L_food, p.W_food, p.H_food
    Lw, Ww, Hw = p.L_water, p.W_water, p.H_water
    food_T   = math.ceil(Lf / TUBE_LENGTH_M) if Lf > 0 else 0
    food_hg  = ((math.floor(Lf / p.hanger_spacing) + 3)
                * p.pan_rows * p.num_barns) if (Lf > 0 and p.hanger_spacing > 0) else 0
    food_spr = (math.ceil(Lf / 30) * p.pan_rows * p.num_barns
                + p.num_barns) if Lf > 0 else 0

    holes_n  = max(1, int(p.nipple_holes or 12))
    sp_w     = p.nipple_hanger_spacing or 4.0
    # ท่อ/ไลน์ = ROUNDUP(ความยาว÷4.064) — คำนวณจากความยาวล้วน ไม่ขึ้นกับจำนวนรู
    water_T  = math.ceil(Lw / 4.064) if Lw > 0 else 0
    water_hg = ((math.floor(Lw / sp_w) + 3) * p.nipple_lines * p.num_barns
                ) if (Lw > 0 and sp_w > 0) else 0

    h_code, h_desc, h_kw = HEATER_MODEL_CODES.get(
        p.heater_model, HEATER_MODEL_CODES["AW250"])

    tube_code, _ = TUBE_HOLE_CODES.get(p.holes_per_tube, TUBE_HOLE_CODES[5])
    auger_code, _ = AUGER_CODES.get(p.auger_feet, AUGER_CODES[385])
    nip_code, _ = NIPPLE_TUBE_HOLE_CODES.get(holes_n, NIPPLE_TUBE_HOLE_CODES[12])
    hanger_label = ("แผ่นแขวนรอก" if p.hanger_type == "plate"
                    else "ตะขอเกลียวปล่อย")

    sections = [
        ("โรงเรือน (House Dimensions)", [
            ("ความกว้าง / Width",          f"{p.width} ม."),
            ("ความยาว / Length",           f"{p.length} ม."),
            ("ความสูง / Height",           f"{p.height} ม."),
            ("พื้นที่ / Area",             f"{p.area} ตร.ม."),
            ("ปริมาตร / Volume",           f"{p.volume} ม³"),
            ("จำนวนโรงเรือน / Barns",      f"{p.num_barns} หลัง"),
        ]),
        ("ระบบอาหาร / Food System", [
            ("ความกว้าง×ยาว×สูง (ระบบอาหาร)", f"{Wf} × {Lf} × {Hf} ม."),
            ("จำนวนแถว / Pan rows",        f"{p.pan_rows} แถว"),
            ("จานต่อแถว / Pans per row",   f"{p.pans_per_row} จาน"),
            ("รวมจาน / Total pans",        f"{p.total_pans} จาน"),
            ("รูต่อท่อ 12 ฟุต",            f"{p.holes_per_tube} รู  ({tube_code})"),
            ("ช่วงห่างจุดแขวน",            f"{p.hanger_spacing} ม."),
            ("ความยาวสกรูเกลียว",          f"{p.auger_feet} ฟุต/ม้วน  ({auger_code})"),
            ("ชนิดจุดแขวน",                hanger_label),
            ("จำนวนท่อส่งอาหาร/แถว",       f"{food_T} เส้น"),
            ("จำนวนจุดแขวนทั้งหมด",        f"{food_hg} จุด"),
            ("สปริงดึงสลิง",               f"{food_spr} ตัว"),
        ]),
        ("ระบบน้ำ / Watering System", [
            ("ความกว้าง×ยาว×สูง (ระบบน้ำ)", f"{Ww} × {Lw} × {Hw} ม."),
            ("จำนวนไลน์ / Nipple lines",   f"{p.nipple_lines} ไลน์"),
            ("Nipple ต่อไลน์",             f"{p.nipples_per_line} ตัว"),
            ("รวม Nipple / Total",         f"{p.total_nipples} ตัว"),
            ("รูต่อท่อ 4 ม.",              f"{holes_n} รู  ({nip_code})"),
            ("ช่วงห่างจุดแขวน",            f"{sp_w} ม."),
            ("จำนวนท่อ/ไลน์ (ROUNDUP L÷4.064)", f"{water_T} เส้น"),
            ("จำนวนจุดแขวนทั้งหมด",        f"{water_hg} จุด"),
        ]),
        ("ระบบระบายอากาศ / Ventilation", [
            ("จำนวนพัดลม / Fans",          f"{p.num_fans} ตัว"),
        ]),
        ("ระบบทำความร้อน / Heating", [
            ("รุ่น Heater",                f"AW250AHPE110147  ({h_code})"),
            ("จำนวน LB White",             f"{p.num_heaters} ชุด"),
            ("กำลังความร้อน/ตัว",          f"{h_kw:.1f} kW"),
            ("กำลังความร้อนรวม",           f"{p.num_heaters*h_kw:.0f} kW"),
            ("จำนวนชุดเมนแก๊ส",            f"{p.num_main_gas} ชุด"),
        ]),
        ("ไซโล / Silo", [
            ("ขนาด / Capacity",            f"{p.silo_ton} ตัน"),
        ]),
    ]

    row = 3
    for sec_name, rows in sections:
        ws.merge_cells(f"A{row}:C{row}")
        _cell(ws, f"A{row}", sec_name, bold=True, fill_hex=C_BLUE_L,
              align="left", size=10)
        ws.row_dimensions[row].height = 17
        row += 1
        for name, val in rows:
            _cell(ws, f"B{row}", name, size=10)
            _cell(ws, f"C{row}", val, bold=True, size=10)
            ws.row_dimensions[row].height = 15
            row += 1
        row += 1

    ws.column_dimensions["A"].width = 3
    ws.column_dimensions["B"].width = 35
    ws.column_dimensions["C"].width = 20


def _safe_note(s: str) -> str:
    """ป้องกัน Excel ตีความเป็นสูตร — escape leading =, +, -, @"""
    if not s:
        return ""
    s = str(s).strip()
    if s and s[0] in ("=", "+", "-", "@"):
        # แทน '=' ตัวแรกด้วยลูกศร เพื่อให้ดูเป็นสูตรอ้างอิง ไม่ใช่ Excel formula
        return "→ " + s.lstrip("=+-@ ").lstrip()
    return s


def write_system_sheet(ws, title: str, param_rows: list, items: List[Item]):
    """เขียนชีท รายการอุปกรณ์ของแต่ละระบบ พร้อม layout ที่ดูง่าย (ไม่มีคอลัมน์หมายเหตุ)"""

    # ── Title row ──
    ws.merge_cells("A1:E1")
    _cell(ws, "A1", title, bold=True, color="FFFFFF",
          fill_hex=C_BLUE_D, align="center", size=13)
    ws.row_dimensions[1].height = 30

    # ── Parameters section header ──
    ws.merge_cells("A2:E2")
    _cell(ws, "A2", "📋  ข้อมูลที่ใช้คำนวณ", bold=True, color="FFFFFF",
          fill_hex=C_BLUE_M, align="left", size=10)
    ws.row_dimensions[2].height = 20

    # ── Parameter rows (2 columns to save vertical space) ──
    row = 3
    half = (len(param_rows) + 1) // 2
    left  = param_rows[:half]
    right = param_rows[half:]
    for i in range(half):
        # left side: A-B (label) + C value
        ln, lv = left[i]
        _cell(ws, f"A{row}", ln, fill_hex=C_STRIPE, size=10, border=True)
        _cell(ws, f"B{row}", lv, bold=True, size=10, fill_hex=C_STRIPE,
              border=True, align="left")
        # right side: C-D (label) + E value
        if i < len(right):
            rn, rv = right[i]
            ws.merge_cells(f"C{row}:D{row}")
            _cell(ws, f"C{row}", rn, fill_hex=C_STRIPE, size=10, border=True)
            _cell(ws, f"E{row}", rv, bold=True, size=10, fill_hex=C_STRIPE,
                  border=True, align="left")
        else:
            for c in ("C","D","E"):
                _cell(ws, f"{c}{row}", "", fill_hex=C_STRIPE, border=True)
        ws.row_dimensions[row].height = 18
        row += 1

    row += 1   # spacer
    table_start = row

    # ── Table header (ไม่มีคอลัมน์หมายเหตุ) ──
    cols = list("ABCDE")
    headers = ["ลำดับ", "รหัสสินค้า", "รายการ", "จำนวน", "หน่วย"]
    _header_row(ws, row, cols, headers, fill=C_BLUE_D)
    ws.row_dimensions[row].height = 24
    row += 1

    # ── Item rows ──
    rendered = 0
    for item in items:
        # ข้าม items ที่ qty = 0 (เลือก hanger_type อีกแบบ ทำให้ qty=0)
        if item.qty == 0:
            continue
        fill = C_STRIPE if rendered % 2 == 0 else "FFFFFF"
        rendered += 1

        data   = [item.seq, str(item.code), item.description, item.qty, item.unit]
        aligns = ["center", "center", "left", "right", "center"]
        for col, val, al in zip(cols, data, aligns):
            _cell(ws, f"{col}{row}", val, fill_hex=fill,
                  align=al, border=True, size=10,
                  wrap=(col == "C"))
        # bold seq + qty
        _cell(ws, f"A{row}", item.seq, fill_hex=fill, align="center",
              border=True, size=10, bold=True)
        _cell(ws, f"D{row}", item.qty, fill_hex=fill, align="right",
              border=True, size=10, bold=True)

        ws.row_dimensions[row].height = 18
        row += 1

    # ── Total row ──
    _cell(ws, f"A{row}", "", fill_hex=C_BLUE_L, border=True)
    _cell(ws, f"B{row}", "", fill_hex=C_BLUE_L, border=True)
    ws.merge_cells(f"C{row}:E{row}")
    _cell(ws, f"C{row}", f"รวมรายการทั้งหมด  {rendered} รายการ",
          bold=True, color="1F4E79", fill_hex=C_BLUE_L,
          align="right", size=11, border=True)
    ws.row_dimensions[row].height = 22

    # ── Freeze pane ที่ table header ──
    ws.freeze_panes = f"A{table_start + 1}"

    # ── Column widths ──
    widths = {"A": 8, "B": 18, "C": 60, "D": 12, "E": 10}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w

    # Print/page setup
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_options.horizontalCentered = True
    ws.print_title_rows = f"{table_start}:{table_start}"


# ─────────────────────────────────────────────
#  MAIN
# ─────────────────────────────────────────────

def generate(pdf_path: str, output_path: Optional[str] = None) -> str:
    if not output_path:
        output_path = f"Estimation_{Path(pdf_path).stem}.xlsx"

    print(f"\nReading PDF: {pdf_path}")
    p, detected = extract_pdf_params(pdf_path)

    print("\n[OK] Farm Parameters Extracted:")
    print(f"   Dimensions  : {p.width} × {p.length} × {p.height} m")
    print(f"   Pan system  : {p.pan_rows} rows × {p.pans_per_row} pans = {p.total_pans} pans")
    print(f"   Water system: {p.nipple_lines} lines × {p.nipples_per_line} nipples = {p.total_nipples}")
    print(f"   Fans        : {p.num_fans}")
    print(f"   Heaters     : {p.num_heaters} × LB White AD250")
    print(f"   Silo        : {p.silo_ton} ton")

    wb = openpyxl.Workbook()

    # สรุป
    ws0 = wb.active
    ws0.title = "สรุป"
    write_summary(ws0, p)

    # ระบบอาหาร - อุปกรณ์
    Lf       = p.L_food
    T_food   = math.ceil(Lf / TUBE_LENGTH_M)
    hg_food  = (math.floor(Lf / p.hanger_spacing) + 3) * p.pan_rows * p.num_barns
    spr_food = math.ceil(Lf / 30) * p.pan_rows * p.num_barns + p.num_barns
    ws1 = wb.create_sheet("อาหาร - อุปกรณ์")
    tube_code, tube_desc   = TUBE_HOLE_CODES.get(p.holes_per_tube, TUBE_HOLE_CODES[5])
    auger_code, auger_desc = AUGER_CODES.get(p.auger_feet, AUGER_CODES[385])
    hanger_label = ("แผ่นแขวนรอก 4.5 ซม. (2120201002)"
                    if p.hanger_type == "plate"
                    else "ตะขอเกลียวปล่อย 3\" #16 (2120408000)")
    write_system_sheet(ws1,
        f"ระบบให้อาหารแบบจาน KPI  {p.pan_rows} แถว  (ใช้มอเตอร์เกียร์)",
        [("ความยาวไลน์อาหาร",     f"{Lf} ม."),
         ("ความกว้างไลน์อาหาร",   f"{p.W_food} ม."),
         ("ความสูงไลน์อาหาร",     f"{p.H_food} ม."),
         ("จำนวนแถว",              f"{p.pan_rows} แถว"),
         ("รูต่อท่อ 12 ฟุต",       f"{p.holes_per_tube} รู  ({tube_code})"),
         ("ช่วงห่างจุดแขวน",       f"{p.hanger_spacing} ม."),
         ("สกรูเกลียว",            f"{p.auger_feet} ฟุต/ม้วน  ({auger_code})"),
         ("ชนิดจุดแขวน",            hanger_label),
         ("จำนวนท่อส่งอาหาร/แถว", f"{T_food} เส้น"),
         ("จำนวนจุดแขวนทั้งหมด",  f"{hg_food} จุด"),
         ("สปริงดึงสลิง",          f"{spr_food} ตัว"),
         ("จำนวนจานรวม",           f"{p.total_pans} จาน")],
        calc_food_system(p))

    # ระบบน้ำ
    Lw       = p.L_water
    holes_n  = max(1, int(p.nipple_holes or 12))
    sp_w     = p.nipple_hanger_spacing or 4.0
    # ท่อ/ไลน์ = ROUNDUP(ความยาว÷4.064) — คำนวณจากความยาวล้วน ไม่ขึ้นกับจำนวนรู
    T12      = math.ceil(Lw / 4.064) if Lw > 0 else 0
    hg_water = (math.floor(Lw / sp_w) + 3) * p.nipple_lines * p.num_barns
    Ybar     = math.ceil(Lw / 3)
    nip_code, _ = NIPPLE_TUBE_HOLE_CODES.get(holes_n, NIPPLE_TUBE_HOLE_CODES[12])
    ws3 = wb.create_sheet("น้ำ - Nipple")
    write_system_sheet(ws3,
        f"ระบบให้น้ำไก่แบบนิปเปิ้ล KPI  {p.nipple_lines} ไลน์  (น้ำเข้ากลางโรงเรือน)",
        [("ความยาวไลน์น้ำ",           f"{Lw} ม."),
         ("ความกว้างไลน์น้ำ",         f"{p.W_water} ม."),
         ("ความสูงไลน์น้ำ",           f"{p.H_water} ม."),
         ("จำนวนไลน์น้ำ",             f"{p.nipple_lines} ไลน์"),
         ("รูต่อท่อ 4 ม.",            f"{holes_n} รู  ({nip_code})"),
         ("ช่วงห่างจุดแขวน",           f"{sp_w} ม."),
         ("จำนวนท่อ/ไลน์ (ROUNDUP L÷4.064)", f"{T12} เส้น"),
         ("จำนวนแกน Y-BAR/ไลน์",       f"{Ybar} เส้น"),
         ("จำนวนจุดแขวนทั้งหมด",       f"{hg_water} จุด"),
         ("รวม Nipple",                f"{p.total_nipples} ตัว")],
        calc_water_system(p))

    # ระบบสกรู + ไซโล
    Tdrop = max(3, math.ceil(p.length / 24))
    ws4 = wb.create_sheet("สกรู + ไซโล")
    write_system_sheet(ws4,
        f"ระบบสกรู 90 + ไซโล FIBER GLASS  {p.silo_ton} ตัน",
        [("ความยาวสกรูเกลียว", f"{p.length} ม."),
         ("จำนวน T-drop", f"{Tdrop} ชุด"),
         ("จำนวนไซโล", f"1 ลูก ({p.silo_ton} ตัน)")],
        calc_silo_system(p))

    # ระบบ Heater LB White
    h_code, h_desc, h_kw = HEATER_MODEL_CODES.get(
        p.heater_model, HEATER_MODEL_CODES["AW250"])
    ws5 = wb.create_sheet("Heater LB White")
    write_system_sheet(ws5,
        f"ระบบให้ความร้อน L.B. WHITE  {p.num_heaters} ชุด",
        [("รุ่น Heater",          f"AW250AHPE110147  ({h_code})"),
         ("จำนวน L.B. WHITE",     f"{p.num_heaters} ตัว"),
         ("กำลังความร้อน/ตัว",    f"{h_kw:.1f} kW"),
         ("กำลังความร้อนรวม",     f"{p.num_heaters*h_kw:.0f} kW"),
         ("จำนวนชุดเมนแก๊ส",      f"{p.num_main_gas} ชุด"),
         ("จำนวนโรงเรือน",        f"{p.num_barns} หลัง")],
        calc_heater_system(p))

    wb.save(output_path)
    print(f"\n[OK] Output saved: {output_path}")
    return output_path


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        print("\nUsage: python farm_estimator.py <blueprint.pdf> [output.xlsx]")
        sys.exit(1)

    pdf_path = sys.argv[1]
    output   = sys.argv[2] if len(sys.argv) > 2 else None

    if not os.path.exists(pdf_path):
        print(f"❌ File not found: {pdf_path}")
        sys.exit(1)

    out = generate(pdf_path, output)
    print(f"\nDone! Open: {out}")


if __name__ == "__main__":
    main()
