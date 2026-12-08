// API ทะเบียนที่ปรึกษา QC และทะเบียน QMR สำหรับ HA Data Warehouse (/dw/qc-*, /dw/qmr)
//
// 8 ธ.ค. 2569 — HA PORTAL ถามว่า "ไม่รู้ว่าใครเป็นผู้เยี่ยม QC" และขอข้อมูลการอบรมด้วย
// ตรวจแล้วทะเบียนผู้เยี่ยมสำรวจ 199 คนไม่มีคำว่า QC เลยสักช่อง เจ้าของข้อมูลจึงส่ง
// ทะเบียนที่ปรึกษา QC (147 คน) และทะเบียน QMR (396 คน) มาเป็นไฟล์แยก
// ที่ปรึกษา QC ไม่ซ้ำกับผู้เยี่ยมสำรวจเลยแม้แต่คนเดียว จึงเป็นคนละทะเบียน แยก endpoint ไม่ยุบรวม
//
// ทางเดินเหมือน /dw/surveyor* ทุกขั้น: Excel -> ตัวแปลง -> JSON ใน /app/data/dw/
// -> API อ่านอย่างเดียว -> Pipeline ของ DW ดึงเข้าตาราง -> SQL ใน DS -> ส่ง Portal
//
// ต้นทางมีเลขบัตรประชาชน ที่อยู่บ้าน เบอร์โทร โรคประจำตัว ไฟล์จริงเข้า repo ไม่ได้
// ชุดนี้จึงสร้าง Excel ปลอมที่หัวคอลัมน์เหมือนของจริงทุกช่อง (คนสมมติทั้งหมด)
//
// ตรวจสี่ชั้น
//   1. ตัวแปลง QC: แปลงครบ กางประวัติต่ออายุ เก็บสถานะที่พิมพ์ลงช่องวันที่ และหยุดเมื่อไฟล์ไม่ตรงแบบ
//   2. ตัวแปลง QMR: รวมชื่อ-สกุล ไม่หล่นแถว และหยุดเมื่อไฟล์ไม่ตรงแบบ
//   3. API: กุญแจแยกจากของเดิม ไม่มีกุญแจ = ปิด ข้อมูลตรงไฟล์ ลำดับฟิลด์ถูกใจตัวจับคู่ DW
//   4. server.js: ติดตั้งก่อน dw-export และของเดิม (/dw/surveyors, /dw/expense-summary) ไม่กระทบ
//
//   NODE_PATH=<repo>/backend/node_modules node scripts/test-dw-registers.mjs
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const require = createRequire(path.join(ROOT, 'backend', 'package.json'));
const PY = process.env.PYTHON || 'python';
const SERVERS = [];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-dwreg-'));

const results = [];
const ok = (n, pass, d = '') => { results.push(!!pass);
  console.log((pass ? '  ผ่าน  ' : '  ตก    ') + n + (d !== '' ? '  -> ' + d : '')); };

/* ── Excel ปลอม ── 'D:YYYY-MM-DD' กลายเป็นวันที่จริงในไฟล์ ไม่ใช่ข้อความ */
const MAKE = String.raw`
import openpyxl, sys, json, datetime
spec = json.loads(open(sys.argv[1], encoding='utf-8').read())
wb = openpyxl.Workbook(); ws = wb.active; ws.title = spec['sheet']
for row in spec['rows']:
    ws.append([datetime.datetime.fromisoformat(v[2:]) if isinstance(v, str) and v.startswith('D:') else v for v in row])
wb.save(sys.argv[2])
`;
fs.writeFileSync(path.join(TMP, 'make.py'), MAKE);

let madeCount = 0;
async function makeXlsx(rows, sheet) {
  const base = 'x' + (++madeCount);
  const spec = path.join(TMP, base + '.json'), out = path.join(TMP, base + '.xlsx');
  fs.writeFileSync(spec, JSON.stringify({ sheet, rows }));
  const r = spawnSync(PY, ['-I', path.join(TMP, 'make.py'), spec, out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('สร้าง Excel ไม่ได้: ' + r.stderr);
  return out;
}
const run = (script, xlsx, out) => spawnSync(PY, ['-X', 'utf8', path.join(ROOT, 'scripts', script), xlsx, out],
  { encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8' }) });

const get = (port, p, key) => new Promise((res, rej) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, headers: key ? { 'x-api-key': key } : {} }, r => {
    let b = ''; r.setEncoding('utf8'); r.on('data', c => { b += c; });
    r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) {} res({ status: r.statusCode, body: j }); });
  });
  req.on('error', rej); req.end();
});

/* ══ หัวตาราง QC: 52 คอลัมน์ หัวอยู่แถวที่ 2 แถวแรกเป็นป้ายกลุ่มของช่องที่ถูกรวม ══ */
const QCW = 52;
const QC_H1 = Array(QCW).fill(null); QC_H1[21] = 'ประวัติการขึ้นทะเบียน/ต่ออายุ';
const QC_H2 = Array(QCW).fill(null);
const qh = (col, v) => { QC_H2[col - 1] = v; };
[[1, 'HACC'], [2, 'QC แบ่งรุ่น'], [3, 'สมรรถนะ'], [4, 'ลำดับ'], [6, 'ปีขึ้นทะเบียน'], [7, 'อายุงาน'],
 [8, 'เลขทะเบียน'], [9, 'เขต'], [10, 'ภาค'], [11, 'เพศ'], [12, 'คำนำหน้า'], [13, 'ชื่อ-สกุล'],
 [14, 'ชื่อภาษาอังกฤษ'], [15, 'ชื่อเล่น'], [16, 'หน่วยงาน'], [17, 'วิชาชีพ'],
 [18, 'ความถนัด Back Office'], [19, 'ความถนัด Clinic'], [20, 'ความถนัด ปฐมภูมิ'],
 [21, 'ประสบการณ์/ ความชำนาญ'],
 [38, 'โทร'], [39, 'e-mail'], [40, 'ที่อยู่ส่งเอกสาร'], [41, 'ตำบล/แขวง'], [42, 'อำเภอ/เขต'],
 [43, 'จังหวัด'], [44, 'รหัสไปรษณีย์'], [45, 'ทะเบียนรถ'], [46, 'หมายเลขบัตรประชาชน'],
 [47, 'วันเกิด'], [48, 'อายุ'], [49, 'เลขที่ MOU'], [50, 'โรคประจำตัว'], [51, 'อาหาร'],
 [52, 'บ้านเลขที่']].forEach(([c, v]) => qh(c, v));
// คอลัมน์ 22-37 = ต่ออายุ 8 ครั้ง ครั้งที่ 8 อยู่ซ้ายสุด คู่ละ (วันหมดอายุ, วันที่ขึ้นทะเบียน)
for (let c = 22; c <= 37; c += 2) { qh(c, 'วันหมดอายุ'); qh(c + 1, 'วันที่ขึ้นทะเบียน'); }

const qcRow = o => { const r = Array(QCW).fill(null); Object.entries(o).forEach(([k, v]) => { r[+k - 1] = v; }); return r; };
const idWithCheck = d12 => { let s = 0; for (let i = 0; i < 12; i++) s += +d12[i] * (13 - i); return d12 + ((11 - s % 11) % 10); };
const QID_A = idWithCheck('110000000001');

const QC_A = qcRow({ 1: 'HACC-1', 2: 'รุ่น 1', 3: 'สมรรถนะ ก', 4: 1, 5: 1, 6: '2560', 7: 5, 8: 'Q001',
  9: 4, 10: 'กลาง', 11: 'ชาย', 12: 'นาย', 13: 'ทดสอบ หนึ่ง', 14: 'Test One', 15: 'หนึ่ง',
  16: 'โรงพยาบาลทดสอบ', 17: 'แพทย์', 18: 1, 20: 'x', 21: '  ความชำนาญ  ',
  22: 'D:2099-12-31', 23: 'D:2025-01-01',      // ครั้งที่ 8 (ล่าสุด)
  24: 'D:2024-12-31', 25: 'D:2022-01-01',      // ครั้งที่ 7
  26: 'D:2018-01-01', 27: 'D:2020-01-01',      // ครั้งที่ 6 — กรอกสลับช่อง
  38: '081-111-1111', 39: 'ONE@Example.Invalid', 40: 'ที่อยู่ส่งเอกสาร', 43: 'นนทบุรี', 44: 11000,
  46: QID_A.replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/, '$1 $2 $3 $4 $5'),
  47: 'D:1989-02-21', 48: 99, 49: 'MOU-1', 52: 'บ้านเลขที่ 1' });

const QC_B = qcRow({ 1: 'HACC-2', 4: 2, 5: 2, 6: '2565', 7: 1, 8: 'Q002', 9: 2, 10: 'เหนือ', 11: 'หญิง',
  12: 'นาง', 13: 'ทดสอบ สอง', 16: 'หน่วยงานทดสอบ', 17: 'พยาบาล', 21: '-',
  22: 'อยู่ระหว่างต่ออายุ', 23: 'D:2024-01-01',
  38: 811111111, 39: 'two@example.invalid', 46: '1100000000011', 47: 'D:1970-01-15', 48: 55 });

// บรรทัดสรุปท้ายตาราง ไม่มีเลขทะเบียน = ไม่ใช่คน
const QC_SUMMARY = qcRow({ 13: 'QC 147 คน อัพเดทวันที่ 22 ตุลาคม 2569' });

/* ══ หัวตาราง QMR: 21 คอลัมน์ หัวอยู่แถวที่ 2 ══ */
const QMRW = 21;
const QMR_SHEET = 'ฐานข้อมูล QMR รวม';
const QMR_H1 = Array(QMRW).fill(null); QMR_H1[0] = 'ฐานข้อมูล QMR';
const QMR_H2 = ['ลำดับ', 'ปีงบประมาณ', 'คำนำหน้า', 'ชื่อ', 'สกุล', 'เพศ', 'วิชาชีพ', 'ตำแหน่งปัจจุบัน',
  'ต้นสังกัด', 'โทร', 'e-mail', 'จังหวัดต้นสังกัด', 'เขตสุขภาพ', 'สังกัด', 'ชนิดรพ', 'เตียง_(ตามกรอบ)',
  'เตียงเปิดจริง', 'ขั้นเผยแพร่', 'ขั้นปัจจุบัน HA', 'หมายเหตุ', 'หมายเหตุข้อความการอบรม'];

const qmrRow = o => { const r = Array(QMRW).fill(null); Object.entries(o).forEach(([k, v]) => { r[+k - 1] = v; }); return r; };
const QMR_A = qmrRow({ 1: 1, 2: '2569', 3: 'นาย', 4: 'ทดสอบ', 5: 'สาม', 6: 'ชาย', 7: 'พยาบาล',
  8: 'หัวหน้างานคุณภาพ', 9: 'โรงพยาบาลทดสอบ', 10: 812345678, 11: 'THREE@Example.Invalid',
  12: 'นนทบุรี', 13: 4, 14: 'สป.สธ.', 15: 'รพช.', 16: 30, 17: 25, 18: 'ขั้น 2', 19: 'HA',
  20: '-', 21: '  อบรมแล้ว  ' });
const QMR_B = qmrRow({ 1: 2, 2: '2569', 3: 'นาง', 4: 'ทดสอบสี่', 7: 'เภสัชกร', 9: 'หน่วยงานทดสอบ',
  10: '02-111-2222', 13: 1 });
const QMR_BLANK = qmrRow({ 2: '2569', 9: 'แถวที่ไม่มีชื่อคน' });

try {
  /* ═══════════════════════════════════════════════════════════════ */
  console.log('═══ 1. ตัวแปลง QC ═══');
  const qcXlsx = await makeXlsx([QC_H1, QC_H2, QC_A, QC_B, QC_SUMMARY], 'ทะเบียน QC');
  const qcJson = path.join(TMP, 'qc.json');
  const c1 = run('convert-qc.py', qcXlsx, qcJson);
  ok('แปลงสำเร็จ', c1.status === 0, (c1.stderr || c1.stdout).trim().slice(0, 200));
  const QC = c1.status === 0 ? JSON.parse(fs.readFileSync(qcJson, 'utf8'))
    : { consultants: [], registrations: [], issues: [], dropped_rows: [] };
  const a = QC.consultants.find(x => x.qc_id === 'Q001') || {};
  const b = QC.consultants.find(x => x.qc_id === 'Q002') || {};

  ok('ได้ 2 คน บรรทัดสรุปท้ายตารางถูกข้ามและถูกบันทึก',
     QC.consultants.length === 2 && QC.dropped_rows.length === 1 && /147 คน/.test(QC.dropped_rows[0].content),
     QC.consultants.length + ' คน / ตก ' + QC.dropped_rows.length + ' แถว');
  ok('เบอร์โทรที่ Excel เก็บเป็นตัวเลข ต้องได้ 0 หน้าคืน', b.phone === '0811111111', JSON.stringify(b.phone));
  ok('เบอร์โทรที่มีขีดคั่น เหลือตัวเลขล้วนรูปแบบเดียวเหมือนทะเบียนผู้เยี่ยมสำรวจ',
     a.phone === '0811111111', JSON.stringify(a.phone));
  ok('อีเมลเป็นตัวพิมพ์เล็ก', a.email === 'one@example.invalid', JSON.stringify(a.email));
  ok('เลขบัตรประชาชนเหลือ 13 หลักล้วน', a.national_id === QID_A, a.national_id);
  ok('หลักตรวจสอบไม่ผ่าน: ส่งตามต้นทางและรายงาน',
     b.national_id === '1100000000011'
     && QC.issues.some(i => i.qc_id === 'Q002' && i.field === 'national_id' && /หลักตรวจสอบ/.test(i.issue)));
  ok('ช่องว่างหัวท้ายถูกตัด', a.expertise === 'ความชำนาญ', JSON.stringify(a.expertise));
  ok('ค่า "-" แปลว่าไม่มี เป็นค่าว่างและถูกรายงาน',
     b.expertise === null && QC.issues.some(i => i.qc_id === 'Q002' && i.field === 'expertise'));
  ok('ความถนัดเป็นจริงเท็จ', a.skill_back_office === true && a.skill_clinic === false
     && a.skill_primary_care === true && b.skill_back_office === false);
  ok('รหัสไปรษณีย์ตัวเลขเป็นข้อความ', a.mail_postcode === '11000', JSON.stringify(a.mail_postcode));
  ok('อายุในไฟล์เก็บแยกชื่อ ไม่ทับอายุที่คำนวณ', a.age_in_file === 99 && !('age' in a));

  const rA = QC.registrations.filter(r => r.qc_id === 'Q001');
  ok('กางประวัติต่ออายุเป็นรายการ เฉพาะครั้งที่มีค่า', rA.length === 3, rA.map(r => r.round).join(','));
  const r8 = rA.find(r => r.round === 8) || {};
  ok('ครั้งที่ 8 คือรอบล่าสุด วันที่ถูกช่อง',
     r8.registered_date === '2025-01-01' && r8.expire_date === '2099-12-31' && r8.source_order_swapped === false,
     JSON.stringify(r8));
  ok('รอบที่กรอกสลับช่อง: ส่งตามต้นทางและติดธงไว้',
     (rA.find(r => r.round === 6) || {}).source_order_swapped === true
     && QC.issues.some(i => i.qc_id === 'Q001' && /สลับช่อง/.test(i.issue)));
  ok('สถานะที่พิมพ์ลงช่องวันที่ถูกเก็บ ไม่ทิ้งทั้งรอบ',
     QC.registrations.some(r => r.qc_id === 'Q002' && r.status_note === 'อยู่ระหว่างต่ออายุ'
       && r.expire_date === null && r.registered_date === '2024-01-01'));
  ok('สถานะที่รู้จักไม่ถูกรายงานเป็นปัญหา',
     !QC.issues.some(i => i.qc_id === 'Q002' && /ไม่ใช่วันที่/.test(i.issue)));
  ok('รอบล่าสุดถูกสรุปไว้ในข้อมูลรายคน',
     a.current_expire_date === '2099-12-31' && a.current_registered_date === '2025-01-01'
     && a.current_status === 'ปกติ' && a.renewal_rounds === 3
     && b.current_status === 'อยู่ระหว่างต่ออายุ' && b.current_expire_date === null,
     JSON.stringify([a.current_status, b.current_status]));

  console.log('');
  console.log('═══ 1ข. ตัวแปลง QC ต้องหยุดเมื่อไฟล์ไม่ตรงแบบ ไม่แปลงผิดเงียบ ๆ ═══');
  const bad = async (label, rows, sheet, needle) => {
    const r = run('convert-qc.py', await makeXlsx(rows, sheet || 'ทะเบียน QC'), path.join(TMP, 'bad.json'));
    const msg = (r.stdout + r.stderr);
    ok(label, r.status !== 0 && (!needle || msg.includes(needle)), r.status + ' ' + msg.trim().slice(0, 90));
  };
  const h = QC_H2.slice(); h[15] = 'ชื่อหน่วยงาน';
  await bad('หัวคอลัมน์ไม่ตรง: หยุด', [QC_H1, h, QC_A], null, '16');
  const h2 = QC_H2.slice(); h2[17] = 'ความถนัดอย่างอื่น';
  await bad('หัวช่องความถนัดไม่มีคำสำคัญ: หยุด', [QC_H1, h2, QC_A], null, '18');
  const h3 = QC_H2.slice(); h3[23] = 'วันที่ขึ้นทะเบียน';
  await bad('หัวคู่ต่ออายุสลับ: หยุด', [QC_H1, h3, QC_A], null, '24');
  const wide = QC_A.slice(); wide[59] = 'ข้อมูลในคอลัมน์ที่ไม่มีในแบบ';
  await bad('มีข้อมูลในคอลัมน์ที่ไม่อยู่ในแบบ: หยุด', [QC_H1, QC_H2.concat(Array(8).fill(null)), wide], null, '60');
  await bad('ชื่อแผ่นงานไม่ตรง: หยุด', [QC_H1, QC_H2, QC_A], 'อื่น');

  const dupXlsx = await makeXlsx([QC_H1, QC_H2, QC_A, QC_A], 'ทะเบียน QC');
  const dupOut = path.join(TMP, 'dup.json');
  const cdup = run('convert-qc.py', dupXlsx, dupOut);
  const DUP = cdup.status === 0 ? JSON.parse(fs.readFileSync(dupOut, 'utf8')) : { issues: [], registrations: [] };
  ok('เลขทะเบียนซ้ำ: แปลงต่อได้ แต่ต้องรายงานไว้ (ปลายทางจะได้ไม่เอาไป join เป็นคีย์หลัก)',
     cdup.status === 0 && DUP.issues.some(i => i.qc_id === 'Q001' && /ซ้ำ/.test(i.issue)),
     cdup.status + ' issues=' + DUP.issues.filter(i => /ซ้ำ/.test(i.issue)).length);
  ok('เลขทะเบียนซ้ำ: ประวัติต่ออายุของคนหนึ่งต้องไม่ปนของอีกคน',
     DUP.registrations.filter(r => r.qc_id === 'Q001').length === 6, DUP.registrations.length + ' แถว');

  /* ═══════════════════════════════════════════════════════════════ */
  console.log('');
  console.log('═══ 2. ตัวแปลง QMR ═══');
  const qmrXlsx = await makeXlsx([QMR_H1, QMR_H2, QMR_A, QMR_B, QMR_BLANK], QMR_SHEET);
  const qmrJson = path.join(TMP, 'qmr.json');
  const c2 = run('convert-qmr.py', qmrXlsx, qmrJson);
  ok('แปลงสำเร็จ', c2.status === 0, (c2.stderr || c2.stdout).trim().slice(0, 200));
  const QMR = c2.status === 0 ? JSON.parse(fs.readFileSync(qmrJson, 'utf8'))
    : { people: [], issues: [], dropped_rows: [] };
  const p1 = QMR.people[0] || {}, p2 = QMR.people[1] || {};
  ok('ได้ 2 คน แถวที่ไม่มีชื่อถูกข้ามและถูกบันทึก',
     QMR.people.length === 2 && QMR.dropped_rows.length === 1, QMR.people.length + ' คน');
  ok('รวมชื่อ-สกุลให้ปลายทางใช้ง่าย โดยไม่ทิ้งช่องแยกเดิม',
     p1.full_name === 'ทดสอบ สาม' && p1.first_name === 'ทดสอบ' && p1.last_name === 'สาม');
  ok('มีแต่ชื่อไม่มีสกุล: ยังได้ full_name ไม่ใช่ค่าว่าง', p2.full_name === 'ทดสอบสี่', JSON.stringify(p2.full_name));
  ok('เบอร์โทรที่ Excel เก็บเป็นตัวเลข ต้องได้ 0 หน้าคืน', p1.phone === '0812345678', JSON.stringify(p1.phone));
  ok('เบอร์บ้านที่มีขีดคั่น เหลือตัวเลขล้วนรูปแบบเดียว', p2.phone === '021112222', JSON.stringify(p2.phone));
  ok('อีเมลเป็นตัวพิมพ์เล็ก', p1.email === 'three@example.invalid');
  ok('ช่องว่างหัวท้ายถูกตัด / ค่า "-" เป็นค่าว่างและถูกรายงาน',
     p1.training_note === 'อบรมแล้ว' && p1.note === null && QMR.issues.some(i => i.field === 'note'));
  ok('ตัวเลขเตียงและเขตเป็นตัวเลข', p1.beds_licensed === 30 && p1.beds_in_service === 25 && p1.health_zone === 4);

  console.log('');
  console.log('═══ 2ข. ตัวแปลง QMR ต้องหยุดเมื่อไฟล์ไม่ตรงแบบ ═══');
  const badQ = async (label, rows, sheet, needle) => {
    const r = run('convert-qmr.py', await makeXlsx(rows, sheet || QMR_SHEET), path.join(TMP, 'bad.json'));
    const msg = (r.stdout + r.stderr);
    ok(label, r.status !== 0 && (!needle || msg.includes(needle)), r.status + ' ' + msg.trim().slice(0, 90));
  };
  const qh2 = QMR_H2.slice(); qh2[6] = 'อาชีพ';
  await badQ('หัวคอลัมน์ไม่ตรง: หยุด', [QMR_H1, qh2, QMR_A], null, '7');
  const qwide = QMR_A.slice(); qwide[24] = 'ข้อมูลนอกแบบ';
  await badQ('มีข้อมูลในคอลัมน์ที่ไม่อยู่ในแบบ: หยุด', [QMR_H1, QMR_H2.concat(Array(4).fill(null)), qwide], null, '25');
  await badQ('ชื่อแผ่นงานไม่ตรง: หยุด', [QMR_H1, QMR_H2, QMR_A], 'อื่น');

  /* ═══════════════════════════════════════════════════════════════ */
  console.log('');
  console.log('═══ 3. API ═══');
  const express = require('express');
  const surJson = path.join(TMP, 'surveyors.json');
  fs.writeFileSync(surJson, JSON.stringify({ surveyors: [{ surveyor_id: 'S1', birth_date: '1980-01-01',
    surveyor_expire_date: '2099-01-01', team_leader_expire_date: null, trainer_expire_date: null }],
    visits: [], trainings: [], registrations: [] }));
  const mk = (regKey, qcFile, qmrFile, surKey, expKey) => {
    const app = express();
    const fakeDb = { prepare: q => ({ all: () => /budget_categories/.test(q)
      ? [{ id: 'T1', data: JSON.stringify({ name: 'หมวด' }) }]
      : [{ data: JSON.stringify({ amount: 100, inputMetadata: { _budgetCategoryId: 'T1' } }), created_at: '2026-10-01 00:00:00' }] }) };
    app.use('/dw', require(path.join(ROOT, 'backend', 'dw-registers'))({ apiKey: regKey, qcFile, qmrFile }));
    app.use('/dw', require(path.join(ROOT, 'backend', 'dw-surveyors'))({ apiKey: surKey, file: surJson }));
    app.use('/dw', require(path.join(ROOT, 'backend', 'dw-export'))({ db: fakeDb, apiKey: expKey }));
    return new Promise(r => { const s = app.listen(0, '127.0.0.1', () => { SERVERS.push(s); r(s); }); });
  };
  const RK = 'reg-key-' + 'a'.repeat(40), SK = 'sur-key-' + 'b'.repeat(40), EK = 'exp-key-' + 'c'.repeat(40);
  const srv = await mk(RK, qcJson, qmrJson, SK, EK);
  const port = srv.address().port;
  const P = ['/dw/qc-consultants', '/dw/qc-registrations', '/dw/qmr'];

  for (const p of P) {
    const r0 = await get(port, p), r1 = await get(port, p, 'wrong-key'),
          r2 = await get(port, p, EK), r3 = await get(port, p, SK), r4 = await get(port, p, RK);
    ok(p + ': ไม่มีกุญแจ / ผิด / กุญแจค่าเบิก / กุญแจผู้เยี่ยม = 401 ทั้งหมด, กุญแจถูก = 200',
       r0.status === 401 && r1.status === 401 && r2.status === 401 && r3.status === 401 && r4.status === 200,
       [r0, r1, r2, r3, r4].map(x => x.status).join(' '));
    ok(p + ': ได้เป็นรายการ generated_at เท่ากันทุกแถว',
       Array.isArray(r4.body) && r4.body.length > 0 && new Set(r4.body.map(x => x.generated_at)).size === 1);
  }

  const counts = await Promise.all(P.map(p => get(port, p, RK)));
  ok('จำนวนแถวตรงกับไฟล์ทุกตาราง',
     counts.map(x => x.body.length).join(',') === [QC.consultants.length, QC.registrations.length, QMR.people.length].join(','),
     counts.map(x => x.body.length).join(','));

  const wrapped = await Promise.all(P.map(p => get(port, p + '?format=data', RK)));
  ok('?format=data: ทุกตารางได้ { data: [...], meta } จำนวนแถวเท่ารูปแบบเดิม',
     wrapped.every((w, i) => w.status === 200 && Array.isArray(w.body.data)
       && w.body.data.length === counts[i].body.length && w.body.meta.total_count === counts[i].body.length),
     wrapped.map(w => w.status + ':' + (w.body && w.body.data ? w.body.data.length : '-')).join(','));
  ok('?format=data: แถวข้างในเหมือนรูปแบบเดิมทุกช่อง (ยกเว้นเวลา generated_at)',
     wrapped.every((w, i) => JSON.stringify(w.body.data.map(r => Object.assign({}, r, { generated_at: 0 })))
       === JSON.stringify(counts[i].body.map(r => Object.assign({}, r, { generated_at: 0 })))));
  ok('?format=data ไม่มีกุญแจยังได้ 401', (await get(port, '/dw/qc-consultants?format=data')).status === 401);

  /* ตัวจับคู่ของ DW เลือกฟิลด์ต้นทางตัวแรกที่ชื่อ "อยู่ข้างใน" ชื่อปลายทาง
     ฟิลด์ชื่อยาวต้องมาก่อนฟิลด์ชื่อสั้นที่ซ้อนอยู่ ไม่งั้นแก้ใน DW ด้วยมือแล้วบันทึกไม่ติด */
  const badOrder = [], pairs = [];
  [...counts, ...wrapped].forEach((x, i) => {
    const keys = Object.keys((Array.isArray(x.body) ? x.body : x.body.data)[0]);
    keys.forEach(k1 => keys.forEach(k2 => {
      if (k1 !== k2 && k2.includes(k1)) {
        pairs.push(P[i % 3] + ':' + k2 + '>' + k1);
        if (keys.indexOf(k2) > keys.indexOf(k1)) badOrder.push(P[i % 3] + ' ' + k2 + ' อยู่หลัง ' + k1);
      }
    }));
  });
  ok('มีคู่ชื่อซ้อนให้ตรวจจริง (age_in_file/age, training_note/note)',
     ['age_in_file>age', 'training_note>note'].every(p => pairs.some(x => x.endsWith(':' + p))), pairs.length + ' คู่');
  ok('ทุกตาราง ฟิลด์ชื่อยาวมาก่อนฟิลด์ชื่อสั้นที่ซ้อนอยู่ข้างใน', badOrder.length === 0, badOrder.slice(0, 4).join(' | '));

  const sameValues = counts.every((x, i) => {
    const want = [QC.consultants, QC.registrations, QMR.people][i];
    return x.body.every((row, n) => Object.entries(want[n]).every(([k, v]) => JSON.stringify(row[k]) === JSON.stringify(v)));
  });
  ok('เรียงใหม่แล้วชื่อและค่าทุกช่องยังตรงกับไฟล์', sameValues);

  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const wantAge = (+today.slice(0, 4) - 1989) - (today.slice(5) < '02-21' ? 1 : 0);
  const apiA = counts[0].body.find(x => x.qc_id === 'Q001') || {};
  const apiB = counts[0].body.find(x => x.qc_id === 'Q002') || {};
  ok('อายุคิด ณ วันที่ดึง ไม่ใช่ค่านิ่งในไฟล์', apiA.age === wantAge && apiA.age_in_file === 99,
     apiA.age + ' (ควรเป็น ' + wantAge + ')');
  ok('สถานะยังไม่หมดอายุคิด ณ วันที่ดึง', apiA.qc_active === true && apiB.qc_active === false,
     JSON.stringify([apiA.qc_active, apiB.qc_active]));
  ok('ไม่มีรายงานปัญหาหรือเลขบัตรของคนอื่นหลุดออกมาเกินตาราง',
     !counts.some(x => JSON.stringify(x.body).includes('"issue"')));

  const sur = await get(port, '/dw/surveyors', SK), surWrong = await get(port, '/dw/surveyors', RK);
  ok('/dw/surveyors ยังใช้กุญแจเดิมได้ และกุญแจชุดใหม่เปิดไม่ได้',
     sur.status === 200 && Array.isArray(sur.body) && sur.body.length === 1 && surWrong.status === 401,
     sur.status + ' / ' + surWrong.status);
  const ex = await get(port, '/dw/expense-summary', EK), exWrong = await get(port, '/dw/expense-summary', RK);
  ok('/dw/expense-summary ยังใช้กุญแจเดิมได้ และกุญแจชุดใหม่เปิดไม่ได้',
     ex.status === 200 && ex.body[0].totalAmount === 100 && exWrong.status === 401,
     ex.status + ' / ' + exWrong.status);
  srv.close();

  const srv2 = await mk('', qcJson, qmrJson, SK, EK);
  const off = await get(srv2.address().port, '/dw/qc-consultants', RK);
  const offSur = await get(srv2.address().port, '/dw/surveyors', SK);
  ok('ไม่ตั้งกุญแจชุดใหม่ = ปิดสนิท 503 และไม่ไปปิดของเดิม', off.status === 503 && offSur.status === 200,
     off.status + ' / ' + offSur.status);
  srv2.close();

  const srv3 = await mk(RK, path.join(TMP, 'ไม่มีไฟล์.json'), qmrJson, SK, EK);
  const miss = await get(srv3.address().port, '/dw/qc-consultants', RK);
  const stillQmr = await get(srv3.address().port, '/dw/qmr', RK);
  ok('ยังไม่ได้วางไฟล์ QC = 503 พร้อมข้อความ ไม่ล่ม และ /dw/qmr ยังใช้ได้',
     miss.status === 503 && stillQmr.status === 200, miss.status + ' / ' + stillQmr.status);
  srv3.close();

  /* ═══════════════════════════════════════════════════════════════ */
  console.log('');
  console.log('═══ 4. การติดตั้งใน server.js และค่าตั้ง ═══');
  const server = fs.readFileSync(path.join(ROOT, 'backend', 'server.js'), 'utf8');
  const iReg = server.indexOf("require('./dw-registers')");
  const iSur = server.indexOf("require('./dw-surveyors')");
  const iExp = server.indexOf("require('./dw-export')");
  ok('ติดตั้ง dw-registers ใต้ /dw และก่อน dw-export',
     iReg > 0 && iExp > 0 && iReg < iExp && /app\.use\('\/dw',\s*require\('\.\/dw-registers'\)/.test(server));
  ok('ของเดิม dw-surveyors ยังอยู่และยังมาก่อน dw-export', iSur > 0 && iSur < iExp);
  ok('กุญแจอ่านจาก DW_REGISTER_KEY ไม่ใช่กุญแจของชุดอื่น',
     /dw-registers'\)\(\{[\s\S]{0,200}?process\.env\.DW_REGISTER_KEY/.test(server)
     && !/dw-registers'\)\(\{[\s\S]{0,200}?process\.env\.DW_(API|SURVEYOR)_KEY/.test(server));
  const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
  ok('docker-compose ส่ง DW_REGISTER_KEY เข้า backend', /DW_REGISTER_KEY=\$\{DW_REGISTER_KEY:-\}/.test(compose));
  ok('docker-compose ยังส่ง DW_SURVEYOR_KEY เหมือนเดิม', /DW_SURVEYOR_KEY=\$\{DW_SURVEYOR_KEY:-\}/.test(compose));
  const nginx = fs.readFileSync(path.join(ROOT, 'docker', 'nginx.conf'), 'utf8');
  ok('nginx ส่ง /dw/... ถึง backend อยู่แล้ว', /\|dw\|/.test(nginx));
  const tracked = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n');
  ok('ไม่มีไฟล์ข้อมูล QC/QMR หรือ Excel อยู่ใน git',
     !tracked.some(f => /(^|\/)(qc|qmr|surveyors)\.json$|\.xlsx$/i.test(f)),
     tracked.filter(f => /(^|\/)(qc|qmr|surveyors)\.json$|\.xlsx$/i.test(f)).join(','));

  console.log('');
  console.log('══════════════════════════════════════════════════');
  console.log('  ผ่าน ' + results.filter(Boolean).length + ' / ' + results.length);
  console.log('══════════════════════════════════════════════════');
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (e) { console.error('ล้มเหลว:', e.stack || e.message); process.exitCode = 2; }
finally { SERVERS.forEach(s => { try { s.closeAllConnections(); s.close(); } catch {} }); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} }
