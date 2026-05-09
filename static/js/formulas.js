/* ════════════════════════════════════════════════════════════════════
   FORMULAS_DB — Phase 3 Formula Database
   ────────────────────────────────────────────────────────────────────
   Source: farm_estimator.py + Formula/*.xlsx (master data)
   ทุกรหัส, ชื่อสินค้า, หน่วย ตรงกับ Formula 100% (โฟลเดอร์ Formula/)
   ──────────────────────────────────────────────────────────────────── */

const VARS_FEEDING = [
  { sym: 'L',   name: 'ความยาวไลน์อาหาร',  unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'W',   name: 'ความกว้างไลน์อาหาร', unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'H',   name: 'ความสูงไลน์อาหาร',   unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'R',   name: 'จำนวนแถวจาน (pan_rows)', unit: 'แถว', src: 'PDF / ผู้ใช้' },
  { sym: 'PR',  name: 'จานต่อแถว (pans_per_row)', unit: 'จาน', src: 'PDF / ผู้ใช้' },
  { sym: 'N',   name: 'จำนวนโรงเรือน (num_barns)', unit: 'หลัง', src: 'ผู้ใช้' },
  { sym: 'sp',  name: 'ช่วงห่างจุดแขวน (hanger_spacing)', unit: 'ม.', src: 'ผู้ใช้ (default 3)' },
  { sym: 'T',   name: 'จำนวนท่อส่งอาหาร/แถว = ceil(L / 3.6576)', unit: 'เส้น', src: 'คำนวณ (ท่อยาว 12 ฟุต)' },
  { sym: 'hg',  name: 'จุดแขวนรวม = (floor(L/sp)+3) × R × N', unit: 'จุด', src: 'คำนวณ' },
  { sym: 'spr', name: 'สปริงดึงสลิง = ceil(L/30) × R × N + N', unit: 'ตัว', src: 'คำนวณ' },
  { sym: 'Pans', name: 'รวมจาน = PR × R × N', unit: 'จาน', src: 'คำนวณ' },
];

const OPTIONS_FEEDING = [
  { label: 'จำนวนรู ท่อส่งอาหาร 12 ฟุต',
    choices: [
      { val: '2 รู', code: 'Zdummy',     desc: 'ท่อส่งอาหาร 12 ฟุต เจาะ 2 รู (รอรหัสสินค้า)' },
      { val: '3 รู', code: '2091801000', desc: 'ท่อส่งอาหาร 12ฟุต เจาะ 3 รู หนา 1.0 มม.' },
      { val: '4 รู', code: '2091802000', desc: 'ท่อส่งอาหาร 12ฟุต เจาะ 4 รู หนา 1.0 มม.' },
      { val: '5 รู (default)', code: '2091803000', desc: 'ท่อส่งอาหาร 12 ฟุต เจาะ 5 รู' },
    ] },
  { label: 'สกรูเกลียวอาหาร (ฟุต/ม้วน)',
    choices: [
      { val: '385 ฟุต (default)', code: '2090101003F', desc: "MODEL20/054 AUGER สกรูเกลียว 55 มม. 385'/Roll" },
      { val: '390 ฟุต',           code: '2090101000F', desc: "6820-390 สกรูเกลียว 55 มม. (เกลียวห่าง 390'/ม้วน)" },
    ] },
  { label: 'ชนิดจุดแขวนท่อ',
    choices: [
      { val: 'plate (แผ่นแขวนรอก) — default', code: '2120201002', desc: 'แผ่นแขวนรอก 4.5 ซม. (ไม่พับ) 1.5x2.5x100 มม. — ใช้ qty = hg+(2×R×N)' },
      { val: 'hook (ตะขอเกลียวปล่อย)',         code: '2120408000', desc: 'ตะขอเกลียวปล่อย 3" #16 — ใช้แทนแผ่นแขวนรอก, qty = hg+(2×R×N)' },
    ] },
];

const ITEMS_FEEDING = [
  { seq: 1,  code: '1054010007', name: 'ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน (200 ม./ม้วน)', unit: 'เมตร', formula: '(H × hg) + (15 × R × N)' },
  { seq: 2,  code: '1054010001', name: 'ลวดสลิงเหล็ก 1/16" (1ขด/500ม.)',                unit: 'เมตร', formula: '(L + 5) × R × N' },
  { seq: 3,  code: '1054010009', name: 'ลวดสลิงเหล็ก 3/16" (1ขด:200ม.)',                unit: 'เมตร', formula: '(L + 25) × R × N' },
  { seq: 4,  code: '2120201000', name: 'รอกพลาสติก 4.5 cm. พร้อมหูแขวน',                 unit: 'ตัว',  formula: 'hg + (2 × R × N)' },
  { seq: 5,  code: '2120202000', name: 'รอกใหญ่ 9 cm',                                    unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 6,  code: '2120203000', name: 'รอกพลาสติกร่องคู่สีแดง',                          unit: 'ตัว',  formula: '[ceil(L/30) + 1] × R × N + N' },
  { seq: 7,  code: '1076030001', name: 'คลิปลัดสลิง 1/4"',                               unit: 'ตัว',  formula: '14 × R × N' },
  { seq: 8,  code: '1076030003', name: 'คลิปลัดสลิง 3/16"',                              unit: 'ตัว',  formula: 'hg + (5 × R × N)' },
  { seq: 9,  code: '2091904000', name: 'สปริงดึงสลิง',                                    unit: 'ตัว',  formula: '[ceil(L/30) × R × N] + N  (= spr)' },
  { seq: 10, code: '2091905000', name: 'คลิปสกรูผ่าร่อง 1/16"',                          unit: 'ตัว',  formula: '(spr × 2) + (5 × N)' },
  { seq: 11, code: '2091908000', name: 'แผ่นปรับระดับสลิง 1.5x32x102 มม.',               unit: 'แผ่น', formula: 'hg + (2 × R × N)' },
  { seq: 12, code: '2091909000', name: 'ลวดแขวนท่อชอร์ไทม์',                              unit: 'อัน',  formula: 'hg + (2 × R × N)' },
  { seq: 13, code: '2120201002', name: 'แผ่นแขวนรอก 4.5 ซม. (ไม่พับ) 1.5x2.5x100 มม.',  unit: 'ตัว',  formula: 'IF hanger=plate → hg + (2 × R × N)  ELSE 0' },
  { seq: 14, code: '1074020345', name: 'สกรูหัวหกเหลี่ยมปลายสว่าน มีแหวนรอง #14x1"',     unit: 'ตัว',  formula: 'IF hanger=plate → hg + (2 × R × N)  ELSE 0' },
  { seq: 15, code: '2120408000', name: 'ตะขอเกลียวปล่อย 3" #16',                          unit: 'ตัว',  formula: 'IF hanger=hook → hg + (2 × R × N)  ELSE 0' },
  { seq: 16, code: '1057160006', name: 'มอเตอร์เกียร์ TRANSTECNO 1/2HP 4P 220/380V 3PH',  unit: 'ตัว',  formula: 'R × N' },
  { seq: 17, code: '2079900003', name: 'แผ่นแขวนมอเตอร์ 111x124 มม.',                     unit: 'อัน',  formula: 'R × N' },
  { seq: 18, code: '2120101002F', name: 'WINCH H-3000B RED',                              unit: 'ตัว',  formula: 'R × N' },
  { seq: 19, code: '2091912001', name: 'หน้าแปลนยึดกว้าน 1:41',                            unit: 'อัน',  formula: 'R × N' },
  { seq: 20, code: '2091913000', name: 'มือหมุนกว้านรุ่นเจดีย์',                          unit: 'อัน',  formula: 'ceil(R/2) × N' },
  { seq: 21, code: '2120407000', name: 'ตะขอแขวนรอก 5/16" เกลียว 5" มีแหวนรอง',          unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 22, code: '1074020130', name: 'สกรูหัวหกเหลี่ยมชุบ 3/8" x 2 1/2"',              unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 23, code: '1074020269', name: 'สกรูหัวหกเหลี่ยมชุบ M8x1.25x15 มม.',             unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 24, code: '1075040041', name: 'น๊อตหัวหกเหลี่ยมชุบ 5/16"',                       unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 25, code: '1075040039', name: 'น๊อตหัวหกเหลี่ยมชุบ 3/8"',                        unit: 'ตัว',  formula: '[(4 × R × N) + N] + [(spr × 2) + (5 × N)]  (สกรู 1074020130 + คลิป 2091905000)' },
  { seq: 26, code: '1076020048', name: 'แหวนอีแปะเหล็กชุบ 5/16"',                         unit: 'ตัว',  formula: '(4 × R × N) + N' },
  { seq: 27, code: '1095010007', name: 'เกลียวเร่งสลิง 3/8"',                            unit: 'ตัว',  formula: '(R × N) + N' },
  { seq: 28, code: '2090701000', name: 'ถังฮอบเปอร์ชอร์ไทม์ 80 กก.',                       unit: 'ถัง',  formula: 'R × N' },
  { seq: 29, code: '2090801000', name: 'ก้นถังฮอบเปอร์ชอร์ไทม์ 80 กก.',                   unit: 'อัน',  formula: 'R × N' },
  { seq: 30, code: '2091602000', name: 'ชุดเพลาขับสกรูเกลียว',                             unit: 'ชุด',  formula: 'R × N' },
  { seq: 31, code: '2093307000', name: 'จานคอนโทรลแพน Double Protection',                 unit: 'ชุด',  formula: 'R × N  (Proximity switch)' },
  { seq: 32, code: '2093304100', name: 'จานอาหารสีแดง KPI-46',                              unit: 'จาน',  formula: 'PR × R × N  (= total_pans)' },
  { seq: 33, code: '2093304206', name: 'ตะแกรงครอบจานอาหารไก่เนื้อ KPI-46',                unit: 'อัน',  formula: 'PR × R × N' },
  { seq: 34, code: '2093304500', name: 'กรวยอาหารไก่ KPI-46',                              unit: 'อัน',  formula: 'PR × R × N' },
  { seq: 35, code: '2093304400', name: 'ลิ้นปิด-เปิดอาหารไก่ KPI-46',                      unit: 'อัน',  formula: 'PR × R × N' },
  { seq: 36, code: '2093304601', name: 'ฝาครอบกรวยอาหารไก่ KPI-46',                        unit: 'ฝา',   formula: 'PR × R × N' },
  { seq: 37, code: '2093304700', name: 'เกลียวปรับอาหารไก่ KPI-46',                        unit: 'อัน',  formula: 'PR × R × N' },
  { seq: 38, code: '2091901000', name: 'แคล้มตัวยูรัดท่อส่งอาหาร 1 3/4"',                  unit: 'อัน',  formula: '(T + 4) × R × N' },
  { seq: 39, code: '<TUBE_CODE>',  name: 'ท่อส่งอาหาร 12 ฟุต (รหัส/ชื่อตามจำนวนรู — ดู Options)', unit: 'เส้น', formula: 'T × R × N  (T = ceil(L/3.6576))' },
  { seq: 40, code: '<AUGER_CODE>', name: 'สกรูเกลียวอาหาร (รหัส/ชื่อตาม ฟุต/ม้วน — ดู Options)',  unit: 'ฟุต',  formula: 'auger_feet × R × N  (385 หรือ 390)' },
  { seq: 41, code: '2070204504', name: 'แป๊บสี่เหลี่ยมโปร่ง 2"x4"x2 มม. 6 ม. ชุบG',         unit: 'เส้น', formula: '2 × R × N' },
  { seq: 42, code: '2090901000', name: 'กล่องปรับระดับอาหาร',                                unit: 'ตัว',  formula: 'R × N' },
  { seq: 43, code: '2070008084', name: 'ขารับกล่องปรับระดับอาหาร',                          unit: 'ตัว',  formula: 'R × N' },
  { seq: 44, code: '1044020018', name: 'สายยางใสรูใน 1/4"',                                 unit: 'เมตร', formula: 'hg × 0.07 + (R × N) × 2 × 0.14' },
  { seq: 45, code: '<CABINET_CODE>', name: 'ตู้ควบคุมระบบอาหารแบบสกรู (รหัส/ชื่อตาม ratio — ดู Options Cabinet)', unit: 'EA', formula: 'N  (1 ตู้/โรงเรือน, ratio = R × N — closest match จากตาราง 1:1..1:11)' },
];

// Cabinet options (Feeding) - 0.5 HP 3PH
const OPTIONS_FEEDING_CABINET = [
  { ratio: '1:1', code: '2040401000', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:1 M. 0.5HP 3PH' },
  { ratio: '1:2', code: '2040407001', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:2 M. 0.5HP 3PH' },
  { ratio: '1:3', code: '2040403000', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:3 M. 0.5HP 3PH' },
  { ratio: '1:4', code: '2040414000', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:4 M. 0.5HP 3PH' },
  { ratio: '1:5', code: '2040404000', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:5 M. 0.5HP 3PH' },
  { ratio: '1:6', code: '2040415000', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:6 M. 0.5HP 3PH' },
  { ratio: '1:7', code: '2040415007', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:7 M. 0.5HP 3PH' },
  { ratio: '1:8', code: '2040415008', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:8 M. 0.5HP 3PH' },
  { ratio: '1:9', code: '2040417001', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:9 M. 0.5HP 3PH' },
  { ratio: '1:11', code: '2040401002', desc: 'ตู้ควบคุมระบบอาหารแบบสกรู 1:11 M. 0.5HP 3PH' },
];

// ──────────────────────────────────────────────────────────────────────
// SILO + SCREW SYSTEM
// ──────────────────────────────────────────────────────────────────────
const VARS_SILO = [
  { sym: 'Ls',    name: 'ความยาวสกรูเกลียว (= ความยาวโรงเรือน)', unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'Tdrop', name: 'จำนวน T-drop = max(3, ceil(length/24))', unit: 'ชุด',  src: 'คำนวณ' },
  { sym: 'Silo',  name: 'จำนวนไซโล (default 1)',                  unit: 'ลูก',  src: 'คำนวณ' },
  { sym: 'N',     name: 'จำนวนโรงเรือน',                          unit: 'หลัง', src: 'ผู้ใช้' },
  { sym: 'silo_ton', name: 'ขนาดไซโล',                             unit: 'ตัน',  src: 'ผู้ใช้' },
];
const OPTIONS_SILO = [];

const ITEMS_SILO = [
  { seq: 1,  code: '1054010007', name: 'ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน (200 ม./ม้วน)',           unit: 'เมตร', formula: '10 × Silo × N' },
  { seq: 2,  code: '1029010013', name: 'เหล็กฉาก 1 1/2"x3/16"x6 m.',                              unit: 'เส้น', formula: 'ceil(0.5 × N)' },
  { seq: 3,  code: '1034020042', name: 'ท่อพีวีซี 3"x4 ม. (ชั้น 5)',                              unit: 'เส้น', formula: 'ceil((Tdrop + 1) × 0.25 × N)' },
  { seq: 4,  code: '2051703006', name: 'ท่อพีวีซี 2 1/2"x4 ม. (สีขาว) กลม',                       unit: 'เส้น', formula: 'ceil((Tdrop + 1) × 0.25 × N)' },
  { seq: 5,  code: '2060099205', name: 'ท่อพีวีซีส่งอาหาร 3"x4 ม. บานหัว 1 ด้าน (สีขาว)',         unit: 'เส้น', formula: 'ceil((Ls + 2) / 4) × N' },
  { seq: 6,  code: '2091401000', name: 'ข้อต่อตรง 3" สีขาว',                                         unit: 'ตัว',  formula: 'Silo × N' },
  { seq: 7,  code: '2090203001', name: 'ชุดเอ็นดรอป 90 มม. M.1HP 3PH TRANSTECNO (มอเตอร์เกียร์)',    unit: 'ชุด',  formula: 'N' },
  { seq: 8,  code: '2090301000', name: 'ชุดทีดรอป 90 ทางลง 75 พลาสติก',                              unit: 'ชุด',  formula: 'Tdrop × N' },
  { seq: 9,  code: '2090101005F', name: 'MODEL.75/305 FATIQLESS CROSS AUGER 90 มม. 200"/ม้วน',       unit: 'ฟุต',  formula: 'ceil((Ls + 1) × 3.28) × N' },
  { seq: 10, code: 'SILO-FBG',   name: 'ไซโล FIBER GLASS SIA บู๊ชเดี่ยวตรง ({silo_ton} ตัน)',         unit: 'ลูก',  formula: 'Silo × N  (รหัสยังไม่มี — ใช้ placeholder SILO-FBG)' },
  { seq: 11, code: '1089010046', name: 'เข็มขัดรัดสายยาง No.4 (2 3/4"-3 1/2")',                       unit: 'อัน',  formula: 'ceil((Tdrop + 1) × 3 × N) + N' },
  { seq: 12, code: '1074020144', name: 'สกรูหัวหกเหลี่ยมชุบ 5/16"x1 1/2"',                            unit: 'ตัว',  formula: '26 × N' },
  { seq: 13, code: '1075040041', name: 'น๊อตหัวหกเหลี่ยมชุบ 5/16"',                                    unit: 'ตัว',  formula: '26 × N' },
  { seq: 14, code: '1076020048', name: 'แหวนอีแปะเหล็กชุบ 5/16"',                                     unit: 'ตัว',  formula: '26 × N' },
  { seq: 15, code: '1074010034', name: 'สกรูเกลียวปล่อย #7×1/2"',                                      unit: 'ตัว',  formula: 'ceil((Tdrop + 1) × 8 × N)' },
];

// ──────────────────────────────────────────────────────────────────────
// WATER SYSTEM (Nipple)
// ──────────────────────────────────────────────────────────────────────
const VARS_WATER = [
  { sym: 'L',   name: 'ความยาวไลน์น้ำ (L_water)',     unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'W',   name: 'ความกว้างไลน์น้ำ (W_water)',    unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'H',   name: 'ความสูงไลน์น้ำ (H_water)',      unit: 'ม.',   src: 'PDF / ผู้ใช้' },
  { sym: 'R',   name: 'จำนวนไลน์ Nipple (nipple_lines)', unit: 'ไลน์', src: 'PDF / ผู้ใช้' },
  { sym: 'NPL', name: 'Nipple/ไลน์ (nipples_per_line)', unit: 'ตัว',  src: 'PDF / ผู้ใช้' },
  { sym: 'sp',  name: 'ช่วงห่างจุดแขวน (default 3)',    unit: 'ม.',   src: 'ผู้ใช้' },
  { sym: 'N',   name: 'จำนวนโรงเรือน',                  unit: 'หลัง', src: 'ผู้ใช้' },
  { sym: 'h',   name: 'จำนวนรู/ท่อ Nipple (8..20)',     unit: 'รู',    src: 'ผู้ใช้' },
  { sym: 'T',   name: 'ท่อ Nipple/ไลน์ = ceil(NPL / h)', unit: 'เส้น', src: 'คำนวณ' },
  { sym: 'Y',   name: 'Y-bar/ไลน์ = ceil(L/3)',         unit: 'เส้น', src: 'คำนวณ' },
  { sym: 'hg',  name: 'จุดแขวน = (floor(L/sp)+3) × R × N', unit: 'จุด', src: 'คำนวณ' },
  { sym: 'eel',  name: 'หางปลาไหล = (3×R×N) + N',        unit: 'ตัว',  src: 'คำนวณ' },
  { sym: 'spr',  name: 'สปริง = ceil(L/30) × R × N + N', unit: 'ตัว',  src: 'คำนวณ' },
  { sym: 'ZP',   name: 'แผ่นสังกะสี = (2×Y×R×N) + (5×R×N)', unit: 'ตัว', src: 'คำนวณ' },
  { sym: 'NPS',  name: 'แผ่นดึงสลิง = ((ceil(L/30)+1) × R × N) + 3N', unit: 'แผ่น', src: 'คำนวณ' },
  { sym: 'NB1',  name: 'เข็มขัด NO.1 = (4×R×N) + 2N',     unit: 'อัน',  src: 'คำนวณ' },
];

const OPTIONS_WATER = [
  { label: 'จำนวนรู ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. (Nipple Tube)',
    choices: [
      { val: '8 รู',  code: '2100101013', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 8 รู + N' },
      { val: '9 รู',  code: '2100101001', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 9 รู + N' },
      { val: '10 รู', code: '2100101003', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 10 รู + N' },
      { val: '12 รู', code: '2100101007', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 12 รู + N' },
      { val: '14 รู', code: '2100101007', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 14 รู + N (ใช้รหัสเดียวกับ 12 รู)' },
      { val: '16 รู', code: '2100101014', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 16 รู + N' },
      { val: '18 รู (default Lubing)', code: '2100101121', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 18 รู + N (Lubing)' },
      { val: '20 รู', code: '2100101101', desc: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. เจาะ 20 รู + N' },
    ] },
];

const ITEMS_WATER = [
  { seq: 1,  code: '1054010007', name: 'ลวดสลิงเหล็ก 3 มม. 7x7 แบบอ่อน(200 ม./ม้วน)',                  unit: 'เมตร', formula: '(L + 5) × R × N' },
  { seq: 2,  code: '1033160003', name: 'หางปลาไหลประปา 1/2"',                                            unit: 'ตัว',  formula: '(3 × R × N) + N  (= eel)' },
  { seq: 3,  code: '2051703001', name: 'ท่อพีวีซี 1/2" x 4 ม. สีขาว',                                    unit: 'เส้น', formula: 'ceil(0.25 × R) × N' },
  { seq: 4,  code: '2051703000', name: 'ท่อพีวีซี 3/4" x 4 ม. สีขาว',                                    unit: 'เส้น', formula: 'ceil(N × 0.125)' },
  { seq: 5,  code: '2100102008', name: 'ท่อพีวีซีกลม 1" x 4 ม. ชั้น13.5 (สีขาว)',                       unit: 'เส้น', formula: 'ceil(((W/4) × 3 + 4) × N)' },
  { seq: 6,  code: '1035020034', name: 'ข้องอพีวีซี 90 องศา 1" สีขาว (60 ตัว/กล่อง)',                   unit: 'ตัว',  formula: '10 × N' },
  { seq: 7,  code: '1035060019', name: 'ข้อต่อลดกลมพีวีซี 1" ลด 3/4" สีขาว',                            unit: 'ตัว',  formula: '2 × N' },
  { seq: 8,  code: '1035050090', name: 'ข้อต่อตรงพีวีซีเกลียวใน 1/2" สีขาว',                            unit: 'ตัว',  formula: '(3 × R × N) + (3 × N)' },
  { seq: 9,  code: '1035050099', name: 'ข้อต่อตรงพีวีซีเกลียวใน 3/4" สีขาว',                            unit: 'ตัว',  formula: '2 × N' },
  { seq: 10, code: '1035050088', name: 'ข้อต่อตรงพีวีซีเกลียวใน 1" สีขาว',                              unit: 'ตัว',  formula: '7 × N' },
  { seq: 11, code: '1035050013', name: 'ข้อต่อตรงพีวีซี 1" สีขาว',                                       unit: 'ตัว',  formula: '2 × N' },
  { seq: 12, code: '1035100008', name: 'ข้อต่อสามทางพีวีซี 1" สีขาว',                                    unit: 'ตัว',  formula: '4 × N' },
  { seq: 13, code: '1035110011', name: 'ข้อต่อสามทางลดพีวีซี 1" ลด 1/2" สีขาว',                          unit: 'ตัว',  formula: '(3 × R × N) + (3 × N)' },
  { seq: 14, code: '1035180028', name: 'ยูเนี่ยนพีวีซี 3/4" สีฟ้า (แบบสวม)',                             unit: 'ตัว',  formula: '2 × N' },
  { seq: 15, code: '1035150013', name: 'บอลวาล์วพีวีซีแบบสวม 1/2 สีขาว',                                 unit: 'ตัว',  formula: '3 × R × N' },
  { seq: 16, code: '1035150010', name: 'บอลวาล์วพีวีซีแบบสวม 1" สีขาว',                                  unit: 'ตัว',  formula: '7 × N' },
  { seq: 17, code: '1074020095', name: 'สกรูหัวหกเหลี่ยมชุบ 1/4" x 1/2"',                                unit: 'ตัว',  formula: '(ZP × 2) + (N × R × 5) + (NPS × 2)' },
  { seq: 18, code: '1074020623', name: 'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง 3/16"x5/8"',                  unit: 'ตัว',  formula: 'NB1' },
  { seq: 19, code: '1074020345', name: 'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14x1"',                      unit: 'ตัว',  formula: '(18 × cee_rail) + plate_hng    (cee_rail = ceil(1.5×N), plate_hng = (hg+(R×N×4)) ถ้า plate)' },
  { seq: 20, code: '1074020128', name: 'สกรูหัวหกเหลี่ยมชุบ 3/8" x 1"',                                  unit: 'ตัว',  formula: '4 × WINCH  (WINCH = R × N)' },
  { seq: 21, code: '1074010033', name: 'สกรูเกลียวปล่อย #7 x 1"',                                         unit: 'ตัว',  formula: '100 × N' },
  { seq: 22, code: '1075040033', name: 'น๊อตหัวหกเหลี่ยมชุบ 1/4"',                                        unit: 'ตัว',  formula: '(ZP × 2) + (N × R × 5) + (NPS × 2)  (= สกรู 1/4")' },
  { seq: 23, code: '1075040039', name: 'น๊อตหัวหกเหลี่ยมชุบ 3/8"',                                        unit: 'ตัว',  formula: '[(2×spr) + (5×N)] + [4×WINCH]  (คลิปสกรู+สกรู 3/8")' },
  { seq: 24, code: '1234110012', name: 'แคล้มประกับรางตัวซีท่อ I.M.C. 1"',                                 unit: 'ตัว',  formula: '18 × N' },
  { seq: 25, code: '1069010002', name: 'เทปพันเกลียว (ม้วน)',                                             unit: 'ม้วน', formula: '(5 + R) × N' },
  { seq: 26, code: '1234060004', name: 'รางตัวซี 40 x 40 x 1200 มม.',                                       unit: 'เส้น', formula: 'ceil(N × 1.5)' },
  { seq: 27, code: '1232040002', name: 'พุกพลาสติก #7 (100 ตัว/กล่อง)',                                    unit: 'ตัว',  formula: '80 × N' },
  { seq: 28, code: '1089010042', name: 'เข็มขัดรัดสายยาง NO.0 (3/4"-1")',                                   unit: 'อัน',  formula: '(2 × eel) + (2 × N)' },
  { seq: 29, code: '1089010044', name: 'เข็มขัดรัดสายยาง NO.1 (1"-1 3/8")',                                 unit: 'อัน',  formula: '(4 × R × N) + (2 × N)  (= NB1)' },
  { seq: 30, code: '2120101000F', name: 'WINCH H-1500 (กว้านสลิง 1:4)',                                     unit: 'ตัว',  formula: 'R × N' },
  { seq: 32, code: '2120201002', name: 'แผ่นแขวนรอก 4.5 ซม. (ไม่พับ) 1.5x2.5100 มม.',                      unit: 'ตัว',  formula: 'IF hanger=plate → hg + (4 × R × N)  ELSE 0  (ข้ามถ้าใช้ตะขอ)' },
  { seq: 33, code: '2101503000', name: 'ตัวแขวน P อลูมิเนียม ตัว Y',                                         unit: 'ตัว',  formula: '(L + 5) × R × N' },
  { seq: 34, code: '2050202002', name: 'ตัวปรับเชือก #18',                                                    unit: 'ตัว',  formula: 'hg + (R × N × 6)' },
  { seq: 35, code: '1044020024', name: 'สายยาง 5/8"ตราช้าง(15 กก./ม้วน)',                                    unit: 'เมตร', formula: 'ceil((H + 2) × 2 × R × N)' },
  { seq: 36, code: '2101510112', name: 'สายนํ้าพีวีซีไส้เชือกขนาด 1/2"(สีเขียวอ่อน)(100 เมตร/ม้วน)',         unit: 'เมตร', formula: 'ceil(H × R × N)' },
  { seq: 37, code: '<NIPPLE_TUBE_CODE>', name: 'ท่อพีวีซีเหลี่ยม 1/2"x4064 มม. (รหัส/ชื่อตามจำนวนรู)',       unit: 'เส้น', formula: 'T × R × N  (T = ceil(NPL / h))' },
  { seq: 39, code: '2100803002', name: 'ถ้วยที่ให้น้ำไก่เล็กขาเดี่ยว-ท่อเหลี่ยม',                            unit: 'อัน',  formula: 'h × T × R × N' },
  { seq: 40, code: '2101510017', name: 'support รับรางสายไฟ',                                                  unit: 'อัน',  formula: '8 × N' },
  { seq: 41, code: '2101401000', name: 'มิเตอร์วัดน้ำ ขนาด 1"',                                                unit: 'ตัว',  formula: 'N' },
  { seq: 42, code: '2101601000F', name: 'ตัวผสมน้ำยาโดซาตรอน (D25RE2VF)',                                     unit: 'ตัว',  formula: 'N' },
  { seq: 43, code: '2101603001', name: 'Water Filters Twist II Clean T2C 1"',                                  unit: 'ตัว',  formula: 'N' },
  { seq: 44, code: '2100404104F', name: 'Pressure regulator Art-no.3226-3-00',                                  unit: 'ตัว',  formula: 'R × N' },
  { seq: 45, code: '2100404103F', name: 'Flush breather unit Art-no.4255-3-00',                                unit: 'ชุด',  formula: '2 × R × N' },
  { seq: 46, code: '1035130004', name: 'แคล้มรัดท่อพีวีซี 1"',                                                  unit: 'ตัว',  formula: '40 × N' },
  { seq: 47, code: '2101003001', name: 'ข้อต่อตรงพีวีซี 3/4"บานหัว 2 ข้างเหลี่ยม 70มม.',                       unit: 'ตัว',  formula: '(T × R × N) + (4 × N × R)' },
  { seq: 48, code: '1035160005', name: 'ปลั๊กอุดพีวีซี 1" เกลียวนอก',                                            unit: 'ตัว',  formula: '3 × N' },
  { seq: 49, code: '2101102000', name: 'แคล้มยึดท่อพีวีซี 3/4" (เหลี่ยมไม่ผ่าร่อง)',                            unit: 'ตัว',  formula: '(ceil(L/0.8) + 5) × R × N' },
  { seq: 50, code: '2100201000', name: 'แกนอลูมิเนียม Y-BAR ยาว 3 ม.',                                            unit: 'เส้น', formula: 'Y × R × N' },
  { seq: 51, code: '2101508000', name: 'แผ่นสังกะสีต่อแกนอลูมิเนียมตัว Y',                                      unit: 'ตัว',  formula: '(2 × Y × R × N) + (5 × R × N)  (= ZP)' },
  { seq: 52, code: '2091904000', name: 'สปริงดึงสลิง',                                                            unit: 'ตัว',  formula: 'ceil(L/30) × R × N + N  (= spr)' },
  { seq: 53, code: '2091905000', name: 'คลิปสกรูผ่าร่อง 1/16"',                                                   unit: 'ตัว',  formula: '(2 × spr) + (5 × N)' },
  { seq: 54, code: '2092020604F', name: 'ชุดรอก 1" (CERTAIN PULLY)',                                              unit: 'ตัว',  formula: 'hg + (3 × N × R)' },
  { seq: 55, code: '1076030002', name: 'คลิปรัดสลิง 1/8"',                                                         unit: 'ตัว',  formula: 'hg + (5 × N × R)' },
  { seq: 56, code: '1054010001', name: 'ลวดสลิงเหล็ก 1/16" (1ขด/500ม.)',                                          unit: 'เมตร', formula: '(L + 5) × R × N' },
  { seq: 57, code: '2120601000', name: 'เชือกไนล่อน HIGH TENACITY POLYSTER RPOE 3mm. WHITE (200 M/ม้วน) (1 M = 1 EA)', unit: 'เมตร', formula: 'ceil((H × hg) + (5 × R × N))' },
  { seq: 58, code: '2091919000', name: 'แผ่นดึงสลิงกันไก่เหยียบพลาสติก',                                          unit: 'แผ่น', formula: '((ceil(L/30) + 1) × R × N) + (3 × N)  (= NPS)' },
  { seq: 59, code: '1096010104', name: 'กาวดีพลาส',                                                                unit: 'หลอด', formula: '(R × N) + (4 × N)' },
  { seq: 60, code: '2091913000', name: 'มือหมุนกว้านรุ่นเจดีย์',                                                  unit: 'อัน',  formula: 'ceil(R/2) × N' },
  { seq: 61, code: '2091912001', name: 'หน้าแปลนยึดกว้าน 1:41',                                                    unit: 'อัน',  formula: 'WINCH = R × N' },
  { seq: 62, code: '1032010019', name: 'Pressure Gauge 2" 0-4 Bar เกลียว 1/4"',                                    unit: 'ตัว',  formula: '2 × N' },
  { seq: 63, code: '1030020003', name: 'ข้อลดเหลี่ยมทองเหลือง 1/2"x1/4"',                                          unit: 'ตัว',  formula: '2 × N' },
  { seq: 64, code: '1016070003', name: 'สปริงขดลวด 2 mm รู 20 mm ยาว 200 mm',                                       unit: 'อัน',  formula: 'Flush breather (= 2 × R × N)' },
  { seq: 65, code: '1016070004', name: 'สปริงขดลวด 2 mm รู 16 mm ยาว 200 mm',                                       unit: 'อัน',  formula: 'Pressure regulator (= R × N)' },
];

// ──────────────────────────────────────────────────────────────────────
// HEATER SYSTEM (LB White)
// ──────────────────────────────────────────────────────────────────────
const VARS_HEATER = [
  { sym: 'LBW', name: 'จำนวน L.B. White (num_heaters)', unit: 'ตัว',  src: 'PDF / ผู้ใช้' },
  { sym: 'MG',  name: 'จำนวนชุดเมนแก๊ส (num_main_gas, default 1)', unit: 'ชุด', src: 'ผู้ใช้' },
  { sym: 'N',   name: 'จำนวนโรงเรือน',                  unit: 'หลัง', src: 'ผู้ใช้' },
  { sym: 'cee_rail', name: 'รางตัวซี = ceil(0.5 × MG × N)', unit: 'เส้น', src: 'คำนวณ' },
];

const OPTIONS_HEATER = [
  { label: 'รุ่น Heater (heater_model)',
    choices: [
      { val: 'AW250 (default Electronic)', code: '2000301000F', desc: 'AW250AHPE110147 L.B. White Heater Electronic — 73.3 kW/ตัว' },
      { val: 'AD250 (Manual)',             code: '2000301000F', desc: 'AD250 L.B. White Heater (Manual) — 73.3 kW/ตัว (ใช้รหัสเดียวกับ AW250)' },
    ] },
];

const ITEMS_HEATER = [
  { seq: 1,  code: '<HEATER_CODE>', name: 'L.B. White Heater (รหัส/ชื่อตามรุ่น — ดู Options)',  unit: 'ตัว',     formula: 'LBW × N' },
  { seq: 2,  code: '2000302001',    name: 'ชุดขาตั้ง L.B. White Heater (ไม่มีล้อ)',              unit: 'ชุด',     formula: 'LBW × N' },
  { seq: 3,  code: '2000301121',    name: 'ตัวยึด Regulator L.B. White',                          unit: 'ตัว',     formula: 'LBW × N' },
  { seq: 4,  code: '2000101402',    name: 'ชุดควบคุมแรงดันแก๊ส HARRIS #825 LPG',                  unit: 'ชุด',     formula: 'LBW × N' },
  { seq: 5,  code: '2000303001',    name: 'ชุดท่อเมนแก๊ส 1/2" ออก 1/2" เข้า 3 ถัง',                unit: 'ชุด',     formula: 'MG × N' },
  { seq: 6,  code: '2000405101',    name: 'คานกลางโครงยึดท่อเมนแก๊ส',                              unit: 'อัน',     formula: 'MG × N' },
  { seq: 7,  code: '2000405000',    name: 'ชุดขาตั้งโครงท่อเมนแก๊ส',                                unit: 'อัน',     formula: '2 × MG × N' },
  { seq: 8,  code: '2000405102',    name: 'แป๊ปเสริมโครงยึดท่อเมนแก๊ส',                              unit: 'อัน',     formula: '2 × MG × N' },
  { seq: 9,  code: '2000304003',    name: 'แป๊ปสตีม 1/2"×20 cm. กลึงเกลียว 1 ข้าง',                  unit: 'เส้น',    formula: 'MG × N' },
  { seq: 10, code: '2000304005',    name: 'แป๊ปสตีม 1/2"×100 cm. กลึงเกลียว 1 ข้าง',                 unit: 'เส้น',    formula: 'MG × N' },
  { seq: 11, code: '2000304006',    name: 'แป๊ปสตีม 1/2"×6 m. กลึงเกลียว 1 ข้าง',                    unit: 'เส้น',    formula: 'MG × N' },
  { seq: 12, code: '1088310005',    name: 'นิปเปิ้ลไฮดรอลิคลด 1/2"×1/4" (ไฮแฟลต)',                  unit: 'ตัว',     formula: 'LBW × N' },
  { seq: 13, code: '1088310001',    name: 'นิปเปิ้ลไฮดรอลิค 1/2" เตเปอร์ 2 ด้าน',                    unit: 'ตัว',     formula: 'MG × N' },
  { seq: 14, code: '1088310003',    name: 'นิปเปิ้ลไฮดรอลิค 1/2"×3/8" เตเปอร์ 2 ด้าน',               unit: 'ตัว',     formula: 'MG × N' },
  { seq: 15, code: '1030040001',    name: 'ข้อลดกลมทองเหลือง 1/2"×3/8"',                              unit: 'ตัว',     formula: 'LBW × N' },
  { seq: 16, code: '2000101122',    name: 'ข้อต่อตรงทองเหลือง 1/2"',                                  unit: 'ตัว',     formula: '2 × MG × N' },
  { seq: 17, code: '1032060107',    name: 'ข้องอ 90° 1/2" ไร้ตะเข็บ (Sch40)',                          unit: 'ตัว',     formula: '2 × MG × N' },
  { seq: 18, code: '1035050106',    name: 'ข้อต่อตรงเกลียวใน 1/4" (ไฮดรอลิค)',                        unit: 'ตัว',     formula: 'MG × N' },
  { seq: 19, code: '1030070001',    name: 'บอลวาล์วทองเหลือง 1/2" ใช้กับแก๊ส',                        unit: 'ตัว',     formula: '4 × MG × N' },
  { seq: 20, code: '2000101506',    name: 'เกย์วัดแรงดันแก๊ส 100 ปอนด์/ตร.นิ้ว',                       unit: 'ตัว',     formula: 'MG × N' },
  { seq: 21, code: '1044031000',    name: 'สายแก๊ส 3/8"×60 cm. ออกจากถังแก๊ส',                          unit: 'เส้น',    formula: '3 × MG × N' },
  { seq: 22, code: '1044031002',    name: 'สายแก๊ส 3/8"×60 cm. ออกจากชุดควบคุมแรงดัน',                  unit: 'เส้น',    formula: 'MG × N' },
  { seq: 23, code: '1074020095',    name: 'สกรูหัวหกเหลี่ยมชุบ 1/4"×1/2"',                              unit: 'ตัว',     formula: '(2 × LBW × N) + N' },
  { seq: 24, code: '1074020345',    name: 'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1"',                  unit: 'ตัว',     formula: '24 × cee_rail' },
  { seq: 25, code: '1074020148',    name: 'สกรูหัวหกเหลี่ยมชุบ 5/16"×1/2"',                              unit: 'ตัว',     formula: '10 × MG × N' },
  { seq: 26, code: '1074010033',    name: 'สกรูเกลียวปล่อย #7×1"',                                       unit: 'ตัว',     formula: '3 × MG × N' },
  { seq: 27, code: '1075040033',    name: 'น๊อตหัวหกเหลี่ยมชุบ 1/4"',                                    unit: 'ตัว',     formula: '(2 × LBW × N) + N' },
  { seq: 28, code: '1075040041',    name: 'น๊อตหัวหกเหลี่ยมชุบ 5/16"',                                    unit: 'ตัว',     formula: '10 × MG × N' },
  { seq: 29, code: '1076020048',    name: 'แหวนอีแปะเหล็กชุบ 5/16"',                                      unit: 'ตัว',     formula: '10 × MG × N' },
  { seq: 30, code: '1076070022',    name: 'พุกเหล็ก 5/16"',                                               unit: 'ตัว',     formula: '(4 × LBW × N) + N' },
  { seq: 31, code: '1234060004',    name: 'รางตัวซี 40×40×1200 มม.',                                       unit: 'เส้น',    formula: 'ceil(0.5 × MG × N)  (= cee_rail)' },
  { seq: 32, code: '1234110011',    name: 'แคล้มประกับรางตัวซีท่อ I.M.C. 1/2"',                            unit: 'ชุด',     formula: '12 × cee_rail' },
  { seq: 33, code: '1090030001',    name: 'น้ำยา PERMATEX NO.51D 500 ml.',                                  unit: 'กระป๋อง', formula: 'cee_rail' },
  { seq: 34, code: '1069010002',    name: 'เทปพันเกลียว (ม้วน)',                                            unit: 'ม้วน',    formula: '2 × MG × N' },
  { seq: 35, code: '1232040002',    name: 'พุกพลาสติก #7 (100 ตัว/กล่อง)',                                  unit: 'ตัว',     formula: '3 × MG × N' },
  { seq: 36, code: '1089060019',    name: 'ยูโบลท์รัดแป๊ปน้ำ 3/4"',                                          unit: 'ตัว',     formula: '3 × MG × N' },
  { seq: 37, code: '1096020001',    name: 'ด้ายสายสิญจน์',                                                    unit: 'ม้วน',    formula: 'ceil(0.125 × MG × N)' },
];

// ──────────────────────────────────────────────────────────────────────
// CIRCULATION FAN
// ──────────────────────────────────────────────────────────────────────
const VARS_CIRC = [
  { sym: 'F',     name: 'จำนวนพัดลม Circulation (num_circ_fans)', unit: 'ตัว', src: 'ผู้ใช้' },
  { sym: 'model', name: 'รุ่นพัดลม (circ_fan_model: 18inch / 24inch)', unit: '—', src: 'ผู้ใช้' },
];

const OPTIONS_CIRC = [
  { label: 'รุ่น Circulation Fan',
    choices: [
      { val: '18 นิ้ว AC',  code: '2010202003F', desc: 'ZJH18-1-0.25YSP4 CIRCULATION FAN 18 INCH' },
      { val: '24 นิ้ว AC',  code: '2010307006F', desc: 'CIRCULATION FAN 24 INCH 380V 0.55KW 3-PHASE (Stainless Steel Frame)' },
    ] },
];

const ITEMS_CIRC = [
  { seq: 1, code: '2000101200',  name: 'ตะขอตัว S',                                          unit: 'ตัว', formula: 'F × 5' },
  { seq: 2, code: '<FAN_CODE>',  name: 'CIRCULATION FAN (รหัส/ชื่อตามรุ่น — ดู Options)',     unit: 'ตัว', formula: 'F' },
  { seq: 3, code: '1061100001',  name: 'โซ่ตะกั่ว #9 (30กก./กระสอบ)',                          unit: 'กระสอบ', formula: 'ceil(F × 1.6 / 20)' },
  { seq: 4, code: '1029010013',  name: 'เหล็กฉาก 1 1/2"×3/16"×6 ม.',                           unit: 'เส้น', formula: 'ceil(F × 1.4 / 6)' },
  { seq: 5, code: '1074020345',  name: 'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1"',              unit: 'ตัว', formula: 'F × 8' },
];

// ──────────────────────────────────────────────────────────────────────
// MAIN EXHAUST FAN
// ──────────────────────────────────────────────────────────────────────
const VARS_FAN = [
  { sym: 'F',     name: 'จำนวนพัดลม/หลัง (num_fans)',     unit: 'ตัว',  src: 'PDF / ผู้ใช้' },
  { sym: 'N',     name: 'จำนวนโรงเรือน',                   unit: 'หลัง', src: 'ผู้ใช้' },
  { sym: 'size',  name: 'ขนาดพัดลม (50/54/56/57")',        unit: 'นิ้ว', src: 'ผู้ใช้' },
  { sym: 'model', name: 'รุ่นพัดลม (fan_model SKU)',       unit: '—',    src: 'ผู้ใช้' },
  { sym: 'ratio', name: 'Cabinet ratio = closest match ของ F (1:3, 1:8, 1:10, 1:12, 1:15)', unit: '—', src: 'คำนวณ' },
];

const OPTIONS_FAN = [
  { label: 'รุ่นพัดลม (fan_model)',
    choices: [
      { val: '50" AC mech',  code: '2010710057F', desc: 'ZP-50-1.8ACS-125 AGRIFAN 50INCH PP FAN WITH MECHANICAL BUTTERFLY DAMPER AC MOTOR 1.8KW,380V.3PH 50HZ.' },
      { val: '50" AC elec',  code: '2010710052F', desc: 'ZP50-2-1.8YSP-125 AGRIFAN 50INCH PP FAN WITH ELECTRIC BUTTERFLY DAMPER, AC MOTOR 380V, 3PH, 1.8KW, 50HZ' },
      { val: '50" EC',       code: '2010710055F', desc: 'ZP-50-1.5ECS-100 50INCH PP FAN WITH ELECTRIC BUTTERFLY DAMPER, EC MOTOR DIRECT DRIVE, 1.5KW, IP66, 380V 3PH 50HZ.' },
      { val: '54" AC belt',  code: '2010710073F', desc: 'ZBB54-1-1.5YSP4-50 54INCH FP FAN WITH PVC SHUTTER BELT DRIVE AC MOTOR 380V, 1.5KW 3PH 50HZ.' },
      { val: '56" EC',       code: '2010710026',  desc: 'AGRIFAN 56INCH FIBERGLASS FAN WITH BUTTERFLY DAMPER, EC MOTOR (GENTEQ MOTOR), IP65, 380V 3PH, DISASSEMBLE FAN' },
      { val: '57" EC',       code: '2010710056F', desc: 'ZP-57-2.2ECS-150 57INCH FIBERGLASS FAN WITH MECHANICAL BUTTERFLY DAMPER, EC MOTOR DIRECT DRIVE, 2.2KW, IP66, 380V 3PH 50HZ.' },
    ] },
  { label: 'ตู้ควบคุมพัดลม 50" — Cabinet (closest match ตาม F)',
    choices: [
      { val: '1:3',  code: '2040128001', desc: 'ตู้ควบคุมพัดลม 50" 1:3 M. 1.5HP 3PH' },
      { val: '1:8',  code: '2040118006', desc: 'ตู้ควบคุมพัดลม 50" 1:8 M. 2.5HP 3PH (ON-OFF)' },
      { val: '1:10', code: '2040118003', desc: 'ตู้ควบคุมพัดลม 50" 1:10 M. 1HP 3PH+V+A+Phase Protection+พัดลมระบายอากาศ' },
      { val: '1:12', code: '2040118004', desc: 'ตู้ควบคุมพัดลม 50" 1:12 M. 1HP 3PH+V+A+Phase Protection+พัดลมระบายอากาศ' },
      { val: '1:15', code: '2040118002', desc: 'ตู้ควบคุมพัดลม 50" 1:15 (1:13 M. 1.5HP 3PH + 1:2 M. 0.5HP 3PH)+V+A+Phase Protection' },
    ] },
];

const ITEMS_FAN = [
  { seq: 1, code: '<FAN_MODEL>',     name: 'พัดลมหลัก (รหัส/ชื่อตามรุ่นที่เลือก — ดู Options)',  unit: 'Set', formula: 'F × N' },
  { seq: 2, code: '<CABINET_CODE>',  name: 'ตู้ควบคุมพัดลม (รหัส/ชื่อตาม ratio — ดู Options)',    unit: 'EA',  formula: 'ceil(F / matched_ratio) × N' },
  { seq: 3, code: '1074020345',      name: 'สกรูหัวหกเหลี่ยมปลายสว่านมีแหวนรอง #14×1"',           unit: 'ตัว', formula: 'F × N × 12' },
];

// ──────────────────────────────────────────────────────────────────────
// EVAPORATION COOLING PAD (Wusen)
// ──────────────────────────────────────────────────────────────────────
const VARS_EVAP = [
  { sym: 'L_side',  name: 'ความยาว PAD ด้านข้าง/ฝั่ง (evap_length_per_side)', unit: 'ม.',   src: 'ผู้ใช้' },
  { sym: 'N_side',  name: 'จำนวนฝั่ง SIDE (evap_sides: 0 หรือ 2)',             unit: 'ฝั่ง', src: 'ผู้ใช้' },
  { sym: 'L_front', name: 'ความยาว PAD ด้านหน้า/ฝั่ง (evap_length_front)',     unit: 'ม.',   src: 'ผู้ใช้' },
  { sym: 'N_front', name: 'จำนวนฝั่ง FRONT (evap_sides_front: 0/1/2)',         unit: 'ฝั่ง', src: 'ผู้ใช้' },
  { sym: 'pad_len', name: 'ความยาวแผ่น PAD (1830 หรือ 2030 mm)',                unit: 'mm',   src: 'ผู้ใช้' },
  { sym: 'angle',   name: 'มุม PAD (45/45 หรือ 45/15)',                         unit: '—',    src: 'ผู้ใช้' },
  { sym: 'color',   name: 'สี PAD (BROWN หรือ BLACK)',                          unit: '—',    src: 'ผู้ใช้' },
  { sym: 'max_L',   name: 'ความยาวสูงสุด = max(L_side, L_front)  (ใช้เลือกปั๊ม)', unit: 'ม.',  src: 'คำนวณ' },
];

const OPTIONS_EVAP = [
  { label: 'Wusen Cooling System (เลือกตามความยาว rounded — ใช้สำหรับ SIDE และ FRONT)',
    choices: [
      { val: '12 ม.', code: '2071301449F', desc: 'PVC COOLING SYSTEM WITH 12x1.83 m.(WUSEN)' },
      { val: '14 ม.', code: '2071301440F', desc: 'PVC COOLING SYSTEM WITH 14x1.8 m.( FARM 9) (WUSEN)' },
      { val: '16 ม.', code: '2071301425F', desc: 'PVC COOLING SYSTEM WITH 16x1.83 m.' },
      { val: '18 ม.', code: '2071301439F', desc: 'PVC COOLING SYSTEM WITH 18x1.8 m.(WUSEN)' },
      { val: '20 ม.', code: '2071301215F', desc: 'PVC COOLING SYSTEM WITH 20x1.83x0.15m.' },
      { val: '22 ม.', code: '2071301413F', desc: 'PVC COOLING SYSTEM WITH 22x1.8 m.x1 SET(WUSEN)' },
      { val: '23 ม.', code: '2071301443F', desc: 'PVC COOLING SYSTEM WITH 23x1.83 m.(WUSEN)' },
      { val: '24 ม.', code: '2071301427F', desc: 'PVC COOLING SYSTEM WITH 24x1.83 m.' },
      { val: '29 ม.', code: '2071301428F', desc: 'PVC COOLING SYSTEM WITH 29x1.83 m.x1SET(WUSEN)' },
      { val: '30 ม.', code: '2071301448F', desc: 'PVC COOLING SYSTEM WITH 30x1.83 m.(WUSEN)' },
    ] },
  { label: 'Water Pump (เลือกตาม max_L)',
    choices: [
      { val: 'L ≤ 18 ม.',   code: '1058010134F', desc: 'PUMP 380V 50Hz.1.1KW 3PH(WUSEN)' },
      { val: '18 < L ≤ 24', code: '1058010135F', desc: 'PUMP 380V 50Hz.1.5KW 3PH(WUSEN)' },
      { val: 'L > 24 ม.',   code: '1058010141F', desc: 'PUMP 380V 50Hz.2.2KW 3PH(WUSEN)' },
    ] },
  { label: 'KSP PAD (8 SKU = 2 length × 2 angle × 2 color)',
    choices: [
      { val: '1830/45-45/BROWN', code: '2020308041F', desc: 'KSP PAD (1800+30)x300x150mm(45/45)BROWN' },
      { val: '1830/45-45/BLACK', code: '2020308044F', desc: 'KSP PAD (1800+30)x300x150mm(45/45) BLACK' },
      { val: '1830/45-15/BROWN', code: '2020308067F', desc: 'KSP PAD (1800+30)x300x150mm(45/15)BROWN' },
      { val: '1830/45-15/BLACK', code: '2020308085F', desc: 'KSP PAD (1830)x600x150mm(45/15)BLACK' },
      { val: '2030/45-45/BROWN', code: '2020308043F', desc: 'KSP PAD (2000+30)x600x150mm(45/45)BROWN' },
      { val: '2030/45-45/BLACK', code: '2020308063F', desc: 'KSP PAD (2000+30)x600x150mm(45/45)BLACK' },
      { val: '2030/45-15/BROWN', code: '2020308069F', desc: 'KSP PAD (2000+30)x300x150mm(45/15)BROWN' },
      { val: '2030/45-15/BLACK', code: '2020308086F', desc: 'KSP PAD (2000+30)x600x150mm(45/15)BLACK' },
    ] },
  { label: 'Evap Cabinet (closest match ตาม pump count)',
    choices: [
      { val: '1:1', code: '2040203000', desc: 'ตู้ควบคุมปั๊มน้ำ 1:1 M. 1HP 3PH' },
      { val: '1:2', code: '2040205000', desc: 'ตู้ควบคุมปั๊มน้ำ 1:2 M. 1HP 3PH' },
      { val: '1:3', code: '2040210001', desc: 'ตู้ควบคุมปั๊มน้ำ 1:3 M. 1HP 3PH' },
    ] },
];

const ITEMS_EVAP = [
  { seq: 1, code: '<WUSEN_SIDE>',  name: 'PVC COOLING SYSTEM WITH L_side x 1.8/1.83 m. (WUSEN) — ดู Options Wusen', unit: 'SET', formula: 'N_side  (ถ้า L_side > 0 และ N_side > 0)' },
  { seq: 2, code: '<KSP_PAD>',     name: 'KSP PAD (รหัส/ชื่อตาม length+angle+color — ดู Options KSP)',                unit: 'EA',  formula: 'ceil(((L_side × N_side) + (L_front × N_front)) / 0.3 + 1)' },
  { seq: 3, code: '<PUMP>',        name: 'PUMP (รหัส/ชื่อตาม max_L — ดู Options Pump)',                                unit: 'SET', formula: 'N_side + N_front' },
  { seq: 4, code: '<WUSEN_FRONT>', name: 'PVC COOLING SYSTEM WITH L_front x 1.8/1.83 m. (WUSEN) — ดู Options Wusen', unit: 'SET', formula: 'N_front  (ถ้า L_front > 0 และ N_front > 0)' },
  { seq: 5, code: '1029010011',    name: 'เหล็กฉาก 1 1/2" × 1/8" × 6 ม.',                                              unit: 'EA',  formula: '2  (คงที่)' },
  { seq: 6, code: '<EVAP_CABINET>', name: 'ตู้ควบคุมปั๊มน้ำ (รหัส/ชื่อตาม ratio — ดู Options Cabinet)',                  unit: 'EA',  formula: '1  (ratio = closest match ของ pump_qty)' },
];

// ══════════════════════════════════════════════════════════════════════
// EXPORT — single object per system key (used by app.js renderFormulaView)
// ══════════════════════════════════════════════════════════════════════
window.FORMULAS_DB = {
  food_equipment: { vars: VARS_FEEDING, options: [...OPTIONS_FEEDING, { label: 'ตู้ควบคุมระบบอาหาร (closest match ของ R × N)', choices: OPTIONS_FEEDING_CABINET.map(c => ({ val: c.ratio, code: c.code, desc: c.desc })) }], items: ITEMS_FEEDING, source: 'Formula/อุปกรณ์ให้อาหารแบบจาน...xls + Data base.xlsx (Pan)' },
  silo:           { vars: VARS_SILO,    options: OPTIONS_SILO,    items: ITEMS_SILO,    source: 'Formula/สกรู 90+ไซโล FIBER GLASS.xls' },
  water:          { vars: VARS_WATER,   options: OPTIONS_WATER,   items: ITEMS_WATER,   source: 'Formula/อุปกรณ์ให้น้ำไก่เนื้อ...xls + Data base.xlsx (Water)' },
  evaporation:    { vars: VARS_EVAP,    options: OPTIONS_EVAP,    items: ITEMS_EVAP,    source: 'Formula/Evap data.xlsx (Wusen) + Data base.xlsx (Evap)' },
  circulation_fan:{ vars: VARS_CIRC,    options: OPTIONS_CIRC,    items: ITEMS_CIRC,    source: 'farm_estimator.py — calc_circulation_fan_system (อ้างอิง Blueprint/Circulation fan.xlsx)' },
  fan:            { vars: VARS_FAN,     options: OPTIONS_FAN,     items: ITEMS_FAN,     source: 'Formula/Fan สูตร.xlsx + Data base.xlsx (Fan)' },
  heater:         { vars: VARS_HEATER,  options: OPTIONS_HEATER,  items: ITEMS_HEATER,  source: 'Formula/อุปกรณ์ สำหรับ LB white.xls' },
};
