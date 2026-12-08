// รายการใบเบิกในหน้าประวัติต้องไม่แบกไฟล์แนบมาด้วย
//
// 8 ธ.ค. 2569 — เจ้าของงานแจ้งว่า "เปิดหน้าประวัติโหลดนานมาก" ขึ้น 0 รายการค้างอยู่
// วัดจากฐานข้อมูล production: ใบเบิก 552 ใบ · GET /expenses ส่งออก 126.82 MB
// ในนั้นเป็น attachments 124.21 MB = 98% ของทั้งหมด
// หน้ารายการใช้แค่ "จำนวนไฟล์แนบ" ส่วนรูปจริงใช้ตอนสร้างเอกสารเท่านั้น
//
// กฎที่ห้ามพัง
//   - ฟิลด์อื่นทุกฟิลด์ต้องเหมือนเดิมเป๊ะ เปลี่ยนแค่เรื่องไฟล์แนบ
//   - ห้ามแก้ของเดิมในหน่วยความจำ (ต้องไม่ mutate) ไม่งั้นใบในฐานข้อมูลเพี้ยน
//   - ต้องไม่เหลือคีย์ images ไว้เป็นอาร์เรย์ว่าง เพราะหน้าเว็บจะเข้าใจผิดว่า
//     "ใบนี้ไม่มีไฟล์แนบ" แล้วถ้าบันทึกทับ ไฟล์แนบจริงจะหายถาวร
//
//   node scripts/test-expense-list-strip.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { toListItem } = require('../backend/expense-list.js');

const results = [];
const ok = (n, pass, d) => { results.push(pass);
  console.log((pass ? '  ผ่าน  ' : '  ตก    ') + n + (d ? '  -> ' + d : '')); };
const big = n => 'data:image/jpeg;base64,' + 'A'.repeat(n);

const FULL = {
  id: 470, requestedBy: 'ทดสอบ', amount: 1980, status: 'OBLIGATED',
  description: 'ค่าที่พัก', createdAt: '2026-10-01T00:00:00.000Z',
  projectId: null, userId: 7, ownerEmail: 'someone@example.invalid',
  inputMetadata: { _activityName: 'ประชุม', _costs: { fuelRate: '5' }, _copiedFrom: 123 },
  attachments: { images: [big(50000), big(50000), big(50000)] }
};

console.log('=== 1. ตัดรูปออก แต่บอกจำนวนไว้ ===');
const lite = toListItem(FULL);
ok('ไม่มีคีย์ images เหลืออยู่', lite.attachments.images === undefined,
   JSON.stringify(Object.keys(lite.attachments)));
ok('บอกจำนวนไฟล์แนบไว้ 3', lite.attachmentCount === 3, String(lite.attachmentCount));
ok('มีจำนวนอยู่ในก้อน attachments ด้วย', lite.attachments.count === 3, String(lite.attachments.count));
ok('ติดธงบอกว่าถูกตัดรูปออกแล้ว', lite.attachmentsStripped === true, String(lite.attachmentsStripped));

const fullSize = Buffer.byteLength(JSON.stringify(FULL), 'utf8');
const liteSize = Buffer.byteLength(JSON.stringify(lite), 'utf8');
ok('ขนาดเล็กลงอย่างน้อย 100 เท่า', fullSize / liteSize > 100,
   Math.round(fullSize / 1024) + ' KB -> ' + liteSize + ' ไบต์ (' +
   Math.round(fullSize / liteSize) + ' เท่า)');

console.log('');
console.log('=== 2. ฟิลด์อื่นต้องเหมือนเดิมทุกตัวอักษร ===');
const a = Object.assign({}, FULL); delete a.attachments;
const b = Object.assign({}, lite); delete b.attachments;
delete b.attachmentCount; delete b.attachmentsStripped;
ok('ฟิลด์อื่นทั้งหมดเหมือนเดิม', JSON.stringify(a) === JSON.stringify(b),
   JSON.stringify(b).slice(0, 110));
ok('ธงสำเนา (_copiedFrom) ยังอยู่ หน้าประวัติใช้ขึ้นป้าย',
   lite.inputMetadata && lite.inputMetadata._copiedFrom === 123,
   String(lite.inputMetadata && lite.inputMetadata._copiedFrom));

console.log('');
console.log('=== 3. ห้ามแก้ของเดิมในหน่วยความจำ ===');
ok('ใบต้นฉบับยังมีรูปครบ 3 รูป',
   Array.isArray(FULL.attachments.images) && FULL.attachments.images.length === 3,
   String(FULL.attachments && FULL.attachments.images && FULL.attachments.images.length));
ok('ใบต้นฉบับไม่ถูกติดธงเพิ่ม', FULL.attachmentsStripped === undefined,
   String(FULL.attachmentsStripped));

console.log('');
console.log('=== 4. ข้อมูลพิกล ต้องไม่พัง ===');
ok('ใบที่ไม่มีไฟล์แนบเลย -> นับได้ 0',
   toListItem({ id: 1 }).attachmentCount === 0, String(toListItem({ id: 1 }).attachmentCount));
ok('attachments เป็น null -> ไม่ throw และนับ 0',
   toListItem({ id: 1, attachments: null }).attachmentCount === 0);
ok('images ไม่ใช่อาร์เรย์ -> นับ 0 และตัดทิ้ง',
   toListItem({ id: 1, attachments: { images: 'ไม่ใช่อาร์เรย์' } }).attachmentCount === 0);
ok('attachments มีคีย์อื่นด้วย ต้องเก็บไว้',
   toListItem({ id: 1, attachments: { images: [big(10)], note: 'เก็บไว้นะ' } }).attachments.note === 'เก็บไว้นะ');
ok('ส่ง null เข้าไป ไม่ throw', toListItem(null) !== undefined);
ok('ส่ง undefined เข้าไป ไม่ throw', toListItem(undefined) !== undefined);

console.log('');
console.log('=== 5. ใบที่มีรูปแต่เป็นค่าว่าง ต้องนับตามจริง ===');
ok('images = [] -> นับ 0 และไม่มีคีย์ images',
   toListItem({ id: 1, attachments: { images: [] } }).attachmentCount === 0 &&
   toListItem({ id: 1, attachments: { images: [] } }).attachments.images === undefined);

console.log('');
const pass = results.filter(Boolean).length;
console.log('══════════════════════════════════════════════════');
console.log('  ผ่าน ' + pass + ' / ' + results.length);
console.log('══════════════════════════════════════════════════');
process.exitCode = pass === results.length ? 0 : 1;
