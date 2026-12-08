/* ══════════════════════════════════════════════════════════════════
   ย่อใบเบิกให้เหลือเท่าที่หน้ารายการต้องใช้ — ตัดไฟล์แนบออก
   ──────────────────────────────────────────────────────────────────
   8 ธ.ค. 2569 — เจ้าของงานแจ้งว่าเปิดหน้าประวัติแล้วค้างนาน ขึ้น 0 รายการ
   วัดจากฐานข้อมูล production วันนั้น:
       ใบเบิก 552 ใบ · GET /expenses ส่งออก 126.82 MB
       ในนั้นเป็น attachments 124.21 MB = 98% ของทั้งหมด
   เบราว์เซอร์ต้องโหลดครบ 126 MB ก่อนจะวาดแถวแรกได้

   แต่หน้ารายการใช้แค่ "จำนวนไฟล์แนบ" (history.html ช่องรูปแนบ)
   รูปจริงใช้ตอนสร้างเอกสารเท่านั้น จึงดึงใบเต็มทีละใบตอนจะสร้างเอกสารแทน
   ผ่าน GET /expenses/:id

   และผู้ใช้ที่เป็น admin ช้ากว่าคนอื่นมาก เพราะ /expenses คืนทุกใบในระบบ
   ส่วน role user คืนเฉพาะใบตัวเอง (server.js ที่ SELECT ... WHERE user_id = ?)

   แยกออกมาเป็นโมดูลเพื่อให้เขียนเทสต์ได้ เครื่องของเจ้าของงานเปิด backend
   พอร์ต 8080 ไม่ได้ ถ้าฝังไว้ใน server.js จะไม่มีเทสต์ไหนแตะถึงเลย
   (ใช้วิธีเดียวกับ stats-breakdown.js)

   ⚠️ จุดที่ห้ามทำพลาด: ห้ามเหลือ images ไว้เป็นอาร์เรย์ว่าง
   หน้าเว็บเช็คด้วย Array.isArray(expense.attachments.images) ถ้าเจออาร์เรย์ว่าง
   จะเข้าใจว่า "ใบนี้ไม่มีไฟล์แนบ" แล้วถ้าผู้ใช้กดบันทึกทับ
   ไฟล์แนบจริงจะหายถาวร — ต้องลบคีย์ทิ้งไปเลย ให้ Array.isArray เป็นเท็จ
   แปลว่า "ยังไม่ได้โหลดมา" ไม่ใช่ "ไม่มี"
   ══════════════════════════════════════════════════════════════════ */
'use strict';

/**
 * @param {object} obj  ใบเบิกเต็มที่แกะจาก data ในฐานข้อมูลแล้ว
 * @returns {object} สำเนาใบใหม่ที่ไม่มีรูป แต่บอกจำนวนไฟล์แนบไว้
 *                   ของเดิมไม่ถูกแก้ (ไม่ mutate)
 */
function toListItem(obj) {
  const src = (obj && typeof obj === 'object') ? obj : {};
  const att = (src.attachments && typeof src.attachments === 'object') ? src.attachments : {};
  const count = Array.isArray(att.images) ? att.images.length : 0;

  const out = Object.assign({}, src);
  const rest = Object.assign({}, att);
  delete rest.images;
  rest.count = count;

  out.attachments = rest;
  out.attachmentCount = count;
  out.attachmentsStripped = true;   // หน้าเว็บใช้ธงนี้ตัดสินใจว่าต้องไปดึงใบเต็มไหม
  return out;
}

module.exports = { toListItem };
