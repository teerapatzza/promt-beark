/* ══════════════════════════════════════════════════════════════════
   ทะเบียนที่ปรึกษา QC และทะเบียน QMR ส่งให้ HA Data Warehouse — อ่านอย่างเดียว
   ──────────────────────────────────────────────────────────────────
   8 ธ.ค. 2569 — HA PORTAL ถามว่า "ไม่รู้ว่าใครเป็นผู้เยี่ยม QC" และขอข้อมูลการอบรมด้วย
   ตรวจแล้วทะเบียนผู้เยี่ยมสำรวจ 199 คนไม่มีคำว่า QC เลยสักช่อง เจ้าของข้อมูลจึงส่ง
   ทะเบียน QC (147 คน) และทะเบียน QMR (396 คน) มาเป็นไฟล์แยก
   ที่ปรึกษา QC ไม่ซ้ำกับผู้เยี่ยมสำรวจเลยแม้แต่คนเดียว = คนละทะเบียน แยก endpoint ไม่ยุบรวม

   ทางเดินเหมือน /dw/surveyor* ทุกขั้น
     Excel -> scripts/convert-qc.py / convert-qmr.py -> JSON ใน /app/data/dw/
     -> API นี้ -> Pipeline ของ DW ดึงเข้าตาราง -> SQL ใน DS -> ส่ง Portal
   ต้นทางเป็น Excel สแนปชอต ไม่อัปเดตเอง เจ้าของข้อมูลแก้ไฟล์เมื่อไหร่ต้องแปลงและวางไฟล์ใหม่

   ไฟล์มีเลขบัตรประชาชน ที่อยู่บ้าน เบอร์โทร โรคประจำตัว — ไม่อยู่ใน git เพราะ repo เป็น public

   3 เส้นทาง
     /dw/qc-consultants     1 แถว = ที่ปรึกษา QC หนึ่งคน (qc_id)
     /dw/qc-registrations   1 แถว = การขึ้นทะเบียนหรือต่ออายุหนึ่งครั้ง (qc_id + round)
     /dw/qmr                1 แถว = ผู้บริหารงานระบบคุณภาพหนึ่งคน
   เลขทะเบียน qc_id ซ้ำได้ในไฟล์ต้นทาง ตัวแปลงรายงานไว้ใน issues ห้ามใช้เป็นคีย์หลักตอน join

   กุญแจ DW_REGISTER_KEY แยกจาก DW_SURVEYOR_KEY และ DW_API_KEY
   กุญแจตัวใดรั่วจะไม่ลามถึงอีกสองชุด  ไม่ตั้งกุญแจ = ปิดสนิท ตอบ 503

   ต้องติดตั้งก่อน dw-export ใน server.js เพราะตัวนั้นตรวจกุญแจของตัวเองกับทุกเส้นทางใต้ /dw
   ส่วนตัวนี้ตรวจเฉพาะเส้นทางของตัวเอง เส้นทางอื่นจึงผ่านไปถึงตัวนั้นได้

   หมายเหตุ: ตัวช่วยสี่ตัวข้างล่าง (sameKey, todayBangkok, ageOn, dwKeyOrder) เหมือน dw-surveyors.js
   ตั้งใจไม่ไปรวมเป็นไฟล์กลาง เพราะ dw-surveyors.js เสิร์ฟ Portal อยู่จริงแล้ว
   การแก้ไฟล์นั้นเพื่อความสวยงามมีแต่ความเสี่ยง ถ้าวันหลังต้องแก้พฤติกรรมของตัวช่วยพวกนี้
   ต้องแก้ทั้งสองไฟล์ และชุดเทสต์ test-dw-surveyors.mjs กับ test-dw-registers.mjs จับได้ทั้งคู่
   ══════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');

const KEY_HEADER = 'x-api-key';

function sameKey(given, expected) {
    if (typeof given !== 'string' || typeof expected !== 'string') return false;
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

/** วันนี้ตามเวลาไทย 'YYYY-MM-DD' — สถานะยังไม่หมดอายุและอายุคิดตามวันไทย ไม่ใช่ UTC */
function todayBangkok(now) {
    return new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function ageOn(birth, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(birth || ''))) return null;
    let age = Number(today.slice(0, 4)) - Number(birth.slice(0, 4));
    if (today.slice(5) < birth.slice(5)) age -= 1;
    return age;
}

/* ลำดับฟิลด์สำหรับตัวจับคู่ของ DW
   ตัวจับคู่อัตโนมัติของ DW เลือกฟิลด์ต้นทางตัวแรกในรายการที่ชื่อ "อยู่ข้างใน" ชื่อปลายทาง
   เช่น age_in_file กับ age — ถ้า age มาก่อน ช่อง age_in_file จะได้ค่าของ age
   และแก้ใน DW ด้วยมือแล้วบันทึกไม่ติด (เจอจริงกับทะเบียนผู้เยี่ยมสำรวจ 28 ต.ค. 2569)
   เลื่อนฟิลด์ที่ชื่อมีชื่อฟิลด์อื่นซ้อนอยู่ไปไว้ก่อนตัวนั้น ชื่อและค่าไม่เปลี่ยน เปลี่ยนแค่ลำดับ */
function dwKeyOrder(keys) {
    const out = keys.slice();
    let moved = true;
    while (moved) {
        moved = false;
        for (let i = 0; i < out.length && !moved; i++) {
            const k = out[i];
            const j = out.findIndex(o => o !== k && k.includes(o));
            if (j !== -1 && j < i) {
                out.splice(i, 1);
                out.splice(j, 0, k);
                moved = true;
            }
        }
    }
    return out;
}

module.exports = ({ apiKey, qcFile, qmrFile }) => {
    const router = express.Router();
    const key = String(apiKey || '').trim();

    // อ่านไฟล์ครั้งเดียวต่อไฟล์ อ่านใหม่เมื่อไฟล์ถูกแทนที่ (เวลาแก้ไขเปลี่ยน) ไม่ต้อง restart
    const cache = {};
    function load(file) {
        const st = fs.statSync(file);
        const stamp = st.mtimeMs + ':' + st.size;
        const hit = cache[file];
        if (!hit || hit.stamp !== stamp) {
            cache[file] = { stamp, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
        }
        return cache[file].data;
    }

    /* ตรวจกุญแจก่อน แล้วค่อยอ่านไฟล์ของเส้นทางนั้น
       ไฟล์ตัวหนึ่งยังไม่ได้วาง ต้องไม่ทำให้อีกตัวใช้ไม่ได้ */
    const guard = file => (req, res, next) => {
        if (!key) {
            return res.status(503).json({
                error: 'ช่องส่งทะเบียน QC/QMR ยังไม่ได้เปิดใช้งาน ผู้ดูแลระบบต้องตั้งค่า DW_REGISTER_KEY ก่อน'
            });
        }
        if (!sameKey(req.get(KEY_HEADER) || '', key)) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        try {
            req.registerData = load(file);
        } catch (e) {
            return res.status(503).json({ error: 'ยังไม่มีไฟล์ข้อมูลทะเบียนนี้บนเซิร์ฟเวอร์' });
        }
        next();
    };

    /* ?format=data ห่อเป็น { data, meta } แบบเดียวกับที่ DS ของ HA ส่งออก
       Pipeline ของ DW อ่านรายการชั้นนอกสุดได้ตอนแสดงตัวอย่าง แต่ตอนเขียนจริงได้แถวว่างแถวเดียว
       (เจอจริงกับทะเบียนผู้เยี่ยมสำรวจ 28 ต.ค. 2569)  ไม่ใส่พารามิเตอร์ = รูปแบบเดิมทุกไบต์ */
    const send = (req, res, rows) => {
        const generatedAt = new Date().toISOString();
        const order = dwKeyOrder(Object.keys(Object.assign({}, rows[0] || {}, { generated_at: '' })));
        const out = rows.map(r => {
            const o = {};
            order.forEach(k => { o[k] = k === 'generated_at' ? generatedAt : r[k]; });
            return o;
        });
        if (req.query.format === 'data') {
            return res.json({ data: out, meta: { total_count: out.length, generated_at: generatedAt } });
        }
        res.json(out);
    };

    /* ที่ปรึกษา QC รายคน + สถานะคำนวณ ณ วันที่ดึง
       age   = อายุเต็มปี ณ วันที่ดึง (ไฟล์ต้นทางมีอายุแบบค่านิ่งซึ่งจะผิดไปเรื่อย ๆ เก็บไว้ชื่อ age_in_file)
       qc_active = วันหมดอายุของรอบล่าสุดยังไม่ผ่านไป (นับวันไทย)
                   คนที่ต้นทางพิมพ์ "อยู่ระหว่างต่ออายุ" ลงช่องวันที่จะไม่มีวันหมดอายุ = false
                   ให้ดู current_status ประกอบ ไม่ใช่ตัดทิ้งว่าหมดอายุ */
    router.get('/qc-consultants', guard(qcFile), (req, res) => {
        const today = todayBangkok(new Date());
        send(req, res, (req.registerData.consultants || []).map(c => Object.assign({}, c, {
            age: ageOn(c.birth_date, today),
            qc_active: c.current_expire_date ? c.current_expire_date >= today : false
        })));
    });
    router.get('/qc-registrations', guard(qcFile), (req, res) => send(req, res, req.registerData.registrations || []));
    router.get('/qmr', guard(qmrFile), (req, res) => send(req, res, req.registerData.people || []));

    return router;
};
