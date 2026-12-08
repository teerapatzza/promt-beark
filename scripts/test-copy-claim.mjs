// ทำซ้ำใบเบิก — คัดลอกใบเดิมมาเป็นใบใหม่ โดยถามชื่อกิจกรรมและวันที่ก่อน
//
// 4 ธ.ค. 2569 — พี่ MAI ขอว่า "เพิ่ม ทำซ้ำ รายการให้พี่ได้มั้ย"
// แล้วขยายความว่า "คัดลอกรายการ และ popup สร้างชื่อใหม่ได้มั้ย"
// เหตุผลจริงคือ "บางคนต้องทำซ้ำเป็น 10 ฉบับ เพราะมีคนมาประชุมเป็น 10"
//
// ตรวจฐานข้อมูล production 514 ใบที่มีข้อมูลเดินทาง
//   55 ใบ (11%) เป็นคนเดิม + เส้นทางเดิม ซ้ำกับใบก่อนหน้า
// แปลว่าการกรอกซ้ำเกิดขึ้นจริงเป็นประจำ ไม่ใช่เคสสมมุติ
//
// ⚠️ จุดที่เสี่ยงที่สุด — ไฟล์แนบผิดคน
//   เจ้าของงานสั่งให้คัดลอกไฟล์แนบไปด้วย เพราะไม่งั้นทำซ้ำ 10 ใบก็ยังต้องแนบ 10 รอบ
//   แต่เคส "ประชุม 10 คน" คือคนละคนกัน ใบเสร็จและบิลโรงแรมเป็นของใครของมัน
//   ถ้าคัดลอกไฟล์แนบข้ามคนโดยไม่มีใครทัก = ใบของคนหนึ่งไปแนบบิลของอีกคน
//   ตกลงกันว่า: คัดลอกได้ แต่ถ้า "ชื่อผู้ขอเบิก" ถูกเปลี่ยนจากใบต้นฉบับ
//   ต้องถามยืนยันตอนกดบันทึก ไม่ลบให้เอง ไม่ห้ามบันทึก แค่ถามตรงจังหวะที่เสี่ยง
//
// สิ่งที่ห้ามพัง
//   - ?edit= ต้องทำงานเหมือนเดิมทุกประการ (บันทึกแล้วต้องเป็นการแก้ใบเดิม)
//   - ทำซ้ำต้องสร้าง "ใบใหม่" ไม่ใช่เขียนทับใบต้นฉบับ
//
//   cd public && python -m http.server <port> --bind 127.0.0.1
//   APP_URL=http://127.0.0.1:<port> node scripts/test-copy-claim.mjs
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9694, PROFILE = 'C:/Users/teerapat/AppData/Local/Temp/pb-copyclaim';
const APP = process.env.APP_URL || 'http://127.0.0.1:8099';
const NL = String.fromCharCode(10);

const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + PROFILE, '--no-first-run', '--disable-gpu',
  '--window-size=1500,1200', 'about:blank'], { stdio: 'ignore' });

let ws, id = 0; const pending = new Map(); const pageErrors = [];
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p }));
  return new Promise((r, j) => pending.set(i, { r, j })); };
const ev = async e => {
  const r = await send('Runtime.evaluate',
    { expression: '(async()=>{' + e + '})()', awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
const results = [];
const ok = (n, pass, d) => { results.push(pass);
  console.log((pass ? '  ผ่าน  ' : '  ตก    ') + n + (d ? '  -> ' + d : '')); };

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** ใบต้นฉบับที่จะเอามาทำซ้ำ */
const SRC = {
  id: 9801, requestedBy: 'นางสาววัชราภรณ์ เหมือนคิด', amount: 4240,
  category: 'TRAVEL001', date: '2026-12-04', status: 'OBLIGATED', userId: 1,
  createdAt: '2026-12-04T01:00:00.000Z', description: 'กิจกรรมอบรม',
  inputMetadata: {
    _pdfTemplates: ['REPORT', 'TRANSPORT_RECEIPT'],
    _budgetCategoryId: 'TRAVEL001',
    _activityName: 'กิจกรรมอบรม', _extraActivities: [],
    _position: 'ผู้เยี่ยมสำรวจ', _affiliation: 'สรพ.', _docDate: '2026-12-04',
    _addr: { no: '141/36', soi: '', road: '', sub: 'บางปะกอก',
             dist: 'ราษฎร์บูรณะ', prov: 'กรุงเทพมหานคร', zip: '10140' },
    /* วันที่จัดกิจกรรมอยู่ใน _travel.periodStart/_travel.periodEnd (expense.html:5691)
       ไม่ใช่คีย์ระดับบนอย่าง _activityStart ที่เดาไว้ตอนแรก */
    _travel: { startDate: '2026-11-20', endDate: '2026-11-21',
               startTime: '08:00', endTime: '17:00',
               periodStart: '2026-11-20', periodEnd: '2026-11-21',
               from: 'บ้าน', to: 'สรพ.', distOut: '10', distRet: '10' },
    _carType: 'ไป-กลับ', _fuelMethod: 'distance',
    _costs: { hotelEntries: { entries: [] }, fuelRate: '5', taxiEntries: [],
              airAmount: 0, tollAmount: 0, parkingAmount: 0, otherAmount: 0 }
  },
  attachments: { images: [IMG, IMG] }
};

/** ใบที่เคยถูกทำซ้ำมาแล้ว — ใช้ตรวจป้าย "สำเนา" ในหน้าประวัติ */
const COPIED = (function () {
  const c = JSON.parse(JSON.stringify(SRC));
  c.id = 9802; c.requestedBy = 'นพ.ทวีเกียรติ บุญยไพศาลเจริญ';
  c.inputMetadata._activityName = 'กิจกรรมอบรม รุ่นที่ 2';
  c.inputMetadata._copiedFrom = 9801;
  return c;
})();

const STUB = [
  "localStorage.setItem('token','x');",
  "window.__hits = []; window.__saved = null; window.__savedMethod = null;",
  "const SRC = " + JSON.stringify(SRC) + ";",
  "const COPIED = " + JSON.stringify(COPIED) + ";",
  "const of = window.fetch;",
  "window.fetch = function (u, i) {",
  "  const s = (typeof u === 'string') ? u : (u && u.url) || '';",
  "  const m = (i && i.method) || 'GET';",
  "  window.__hits.push(m + ' ' + s);",
  "  if (s.indexOf('/auth/me') >= 0) return Promise.resolve(new Response(",
  "    JSON.stringify({id:1,email:'t@ha.or.th',name:'ทดสอบ',role:'admin'}),",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/budget-categories') >= 0) return Promise.resolve(new Response(",
  "    JSON.stringify([{ id:'TRAVEL001', name:'เบิกค่าเดินทาง+ที่พัก', fuelRate: 5,",
  "      pdfTemplates:['REPORT','TRANSPORT_RECEIPT'], attachmentRules:{}, attachmentOrder:[] }]),",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if ((m === 'POST' || m === 'PUT') && s.indexOf('/expenses') >= 0) {",
  "    window.__saved = i.body; window.__savedMethod = m + ' ' + s;",
  "    return new Promise(function () {}); }",
  /* 8 ธ.ค. 2569 — ทั้งโหมดแก้ไขและโหมดทำซ้ำเปลี่ยนไปดึงใบเดียวผ่าน GET /expenses/:id
     ใบเดียวต้องคืน "ออบเจ็กต์" ส่วนรายการคืน "อาร์เรย์" ห้ามสลับกัน */
  "  var mOne = s.match(/\\/expenses\\/(\\d+)(\\?|$)/);",
  "  if (mOne && m === 'GET') { var one = [SRC, COPIED].find(function (x) { return String(x.id) === mOne[1]; });",
  "    return Promise.resolve(one ? new Response(JSON.stringify(one),",
  "      {status:200, headers:{'Content-Type':'application/json'}})",
  "      : new Response('{\"error\":\"not found\"}', {status:404})); }",
  "  if (s.indexOf('/expenses') >= 0 && m === 'GET') return Promise.resolve(new Response(",
  "    JSON.stringify([SRC, COPIED]), {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/profiles') >= 0) return Promise.resolve(new Response('[]',",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  return of(u, i);",
  "};",
  "window.routeLeg = async function () { return { km: 10, meters: 10000, coords: [] }; };",
  "window.renderRouteMapImage = async function () { return null; };"
].join(NL);

/** ตั้งใบสั่งทำซ้ำไว้เอง แล้วเปิดหน้ากรอกด้วย ?copy= เหมือนที่หน้าประวัติทำ */
const PLAN = {
  id: 9801,
  activityName: 'ประชุมคณะอนุกรรมการ ครั้งที่ 5',
  travelStart: '2026-12-15', travelEnd: '2026-12-16',
  periodStart: '2026-12-15', periodEnd: '2026-12-16'
};

try {
  let u;
  for (let i = 0; i < 80; i++) {
    try { const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const p = l.find(t => t.type === 'page'); if (p) { u = p.webSocketDebuggerUrl; break; } } catch {}
    await sleep(250);
  }
  ws = new WebSocket(u); await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { r, j } = pending.get(m.id); pending.delete(m.id);
      m.error ? j(new Error(m.error.message)) : r(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown')
      pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Page.javascriptDialogOpening')
      send('Page.handleJavaScriptDialog', { accept: true }); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

  // ══════════════════════════════════════════════════════════
  console.log('=== 1. หน้าประวัติ: ปุ่มทำซ้ำ และป้ายบอกว่าใบไหนเป็นสำเนา ===');
  await send('Page.navigate', { url: APP + '/history.html' }); await sleep(6500);
  const row = await ev([
    "const rows = [...document.querySelectorAll('tr')];",
    "const src = rows.find(r => (r.textContent||'').indexOf('วัชราภรณ์') >= 0);",
    "const cp  = rows.find(r => (r.textContent||'').indexOf('ทวีเกียรติ') >= 0);",
    "return { มีปุ่มทำซ้ำ: !!(src && src.innerHTML.indexOf('ทำซ้ำ') >= 0),",
    "         ใบต้นฉบับมีป้ายสำเนา: !!(src && (src.textContent||'').indexOf('สำเนา') >= 0),",
    "         ใบสำเนามีป้ายสำเนา: !!(cp && (cp.textContent||'').indexOf('สำเนา') >= 0) };"
  ].join(NL));
  ok('มีปุ่ม "ทำซ้ำ" ในแถวรายการ', row['มีปุ่มทำซ้ำ'] === true, JSON.stringify(row));
  ok('ใบที่คัดลอกมา ขึ้นป้าย "สำเนา"', row['ใบสำเนามีป้ายสำเนา'] === true, JSON.stringify(row));
  ok('ใบต้นฉบับไม่ขึ้นป้ายสำเนา', row['ใบต้นฉบับมีป้ายสำเนา'] === false, JSON.stringify(row));

  console.log('');
  console.log('=== 2. กดทำซ้ำ ต้องขึ้น popup ถามชื่อกิจกรรมและวันที่ ===');
  const pop = await ev([
    "if (typeof openCopyModal !== 'function') return { มีฟังก์ชัน: false };",
    "openCopyModal('9801');",
    "await new Promise(r => setTimeout(r, 600));",
    "const q = s => document.querySelector(s);",
    "const box = q('#copyModal');",
    "const warn = q('#copyModalWarn');",
    "return { มีฟังก์ชัน: true,",
    "         เห็นPopup: !!(box && !box.classList.contains('hidden')),",
    "         ชื่อกิจกรรม: (q('#copyActivityName')||{}).value,",
    "         มีช่องวันเดินทาง: !!(q('#copyTravelStart') && q('#copyTravelEnd')),",
    "         มีช่องวันจัดกิจกรรม: !!(q('#copyPeriodStart') && q('#copyPeriodEnd')),",
    "         วันเดินทางที่เติมให้: (q('#copyTravelStart')||{}).value + ' .. ' + (q('#copyTravelEnd')||{}).value,",
    "         วันจัดกิจกรรมที่เติมให้: (q('#copyPeriodStart')||{}).value + ' .. ' + (q('#copyPeriodEnd')||{}).value,",
    "         เห็นคำเตือน: !!(warn && !warn.classList.contains('hidden')),",
    "         คำเตือน: warn ? (warn.textContent||'').replace(/\\s+/g,' ').trim() : '' };"
  ].join(NL));
  ok('มีฟังก์ชันเปิด popup ทำซ้ำ', pop['มีฟังก์ชัน'] === true, JSON.stringify(pop));
  ok('popup แสดงขึ้นมา', pop['เห็นPopup'] === true, JSON.stringify(pop));
  ok('ช่องชื่อกิจกรรมเติมชื่อเดิมไว้ให้แก้', /กิจกรรมอบรม/.test(pop['ชื่อกิจกรรม'] || ''),
     pop['ชื่อกิจกรรม'] || '(ว่าง)');
  ok('มีช่องวันเดินทาง', pop['มีช่องวันเดินทาง'] === true, String(pop['มีช่องวันเดินทาง']));
  ok('มีช่องวันที่จัดกิจกรรม', pop['มีช่องวันจัดกิจกรรม'] === true, String(pop['มีช่องวันจัดกิจกรรม']));
  /* 4 ธ.ค. 2569 — เจ้าของงานสั่งเปลี่ยนจาก "ปล่อยว่าง" เป็น "คัดลอกมาให้แล้วแก้เอง"
     เพราะเคสจริงคือประชุมเดียวกันคนละคน 10 ใบ วันที่เหมือนกันทุกใบ
     ปล่อยว่างเท่ากับบังคับกรอกวันเดิมซ้ำ 10 รอบ */
  ok('วันเดินทางถูกคัดลอกมาจากใบเดิมให้แก้',
     pop['วันเดินทางที่เติมให้'] === '2026-11-20 .. 2026-11-21',
     pop['วันเดินทางที่เติมให้'] || '(ว่าง)');
  ok('วันที่จัดกิจกรรมถูกคัดลอกมาจากใบเดิมให้แก้',
     pop['วันจัดกิจกรรมที่เติมให้'] === '2026-11-20 .. 2026-11-21',
     pop['วันจัดกิจกรรมที่เติมให้'] || '(ว่าง)');
  ok('มีคำเตือนให้ตรวจวันที่ก่อนสร้าง',
     pop['เห็นคำเตือน'] === true && /วันที่คัดลอกมา/.test(pop['คำเตือน'] || ''),
     pop['คำเตือน'] || '(ไม่มี)');

  // ══════════════════════════════════════════════════════════
  console.log('');
  console.log('=== 3. หน้ากรอกแบบ ?copy= : เติมของเดิม + ใช้ค่าใหม่จาก popup ===');
  await ev("sessionStorage.setItem('pbCopyPlan', '" + JSON.stringify(PLAN).replace(/'/g, "\\'") + "'); return 1;");
  await send('Page.navigate', { url: APP + '/expense.html?copy=9801' }); await sleep(8000);
  const f = await ev([
    "const v = i => (document.getElementById(i)||{}).value || '';",
    "return { ผู้ขอเบิก: v('requestedBy'),",
    "         ชื่อกิจกรรม: v('activityName'),",
    "         วันเดินทางเริ่ม: v('dateStart'), วันเดินทางจบ: v('dateEnd'),",
    "         วันจัดกิจกรรมเริ่ม: v('periodStart'), วันจัดกิจกรรมจบ: v('periodEnd'),",
    "         ไฟล์แนบที่คัดลอกมา: (typeof existingAttachments !== 'undefined') ? existingAttachments.length : -1,",
    "         โหมดแก้ใบเดิม: (typeof editingExpenseId !== 'undefined') ? editingExpenseId : 'ไม่มีตัวแปร',",
    /* ต้องดูที่ตัวแถบจริง ห้ามค้นจาก document.body.textContent
       เพราะเนื้อใน <script> ที่อยู่ใน body ก็ถูกนับเป็น textContent ด้วย
       คอมเมนต์ในโค้ดที่มีคำเดียวกันจึงทำให้เทสต์ผ่าน/ตกโดยไม่เกี่ยวกับของจริง */
    "         มีแถบเตือนว่าเป็นสำเนา: (function () {",
    "            const b = document.getElementById('copyModeBanner');",
    "            if (!b || b.classList.contains('hidden')) return false;",
    "            return (b.textContent || '').indexOf('คัดลอกมาจากใบ') >= 0; })() };"
  ].join(NL));
  ok('คัดลอกชื่อผู้ขอเบิกมาจากใบเดิม', f['ผู้ขอเบิก'] === 'นางสาววัชราภรณ์ เหมือนคิด', f['ผู้ขอเบิก'] || '(ว่าง)');
  ok('ใช้ชื่อกิจกรรมใหม่จาก popup ไม่ใช่ชื่อเดิม',
     f['ชื่อกิจกรรม'] === PLAN.activityName, f['ชื่อกิจกรรม'] || '(ว่าง)');
  ok('ใช้วันเดินทางใหม่จาก popup',
     f['วันเดินทางเริ่ม'] === '2026-12-15' && f['วันเดินทางจบ'] === '2026-12-16',
     f['วันเดินทางเริ่ม'] + ' .. ' + f['วันเดินทางจบ']);
  ok('ใช้วันที่จัดกิจกรรมใหม่จาก popup',
     f['วันจัดกิจกรรมเริ่ม'] === '2026-12-15' && f['วันจัดกิจกรรมจบ'] === '2026-12-16',
     f['วันจัดกิจกรรมเริ่ม'] + ' .. ' + f['วันจัดกิจกรรมจบ']);
  ok('ไฟล์แนบถูกคัดลอกมาครบ 2 ไฟล์', f['ไฟล์แนบที่คัดลอกมา'] === 2, String(f['ไฟล์แนบที่คัดลอกมา']));
  ok('ไม่ผูกกับใบเดิม (ไม่ใช่โหมดแก้ไข)',
     !f['โหมดแก้ใบเดิม'] || f['โหมดแก้ใบเดิม'] === 'ไม่มีตัวแปร', String(f['โหมดแก้ใบเดิม']));
  ok('มีแถบเตือนบอกว่าใบนี้คัดลอกมา', f['มีแถบเตือนว่าเป็นสำเนา'] === true,
     String(f['มีแถบเตือนว่าเป็นสำเนา']));

  console.log('');
  console.log('=== 4. ชื่อผู้ขอเบิกเดิม — บันทึกได้เลย ไม่ต้องถาม ===');
  const same = await ev([
    "let asked = 0;",
    "const realConfirm = window.confirm; window.confirm = function () { asked++; return true; };",
    "window.__saved = null; window.__savedMethod = null;",
    "let msgs = [];",
    "const realAlert = window.alert; window.alert = function (m) { msgs.push(String(m)); };",
    /* ห้าม await ตัวนี้ — stub ของการบันทึกจงใจไม่ตอบกลับ เพื่อให้หน้าเว็บไม่เด้งไปหน้าอื่น
       ถ้า await จะค้างตลอดกาล (เคยทำให้เทสต์รันเกิน 5 นาทีแล้วถูกตัด)
       ยิงแล้วรอเวลาพอให้ประมวลผลไฟล์เสร็จ แล้วค่อยอ่านสิ่งที่ถูกส่งออกไป */
    "try { submitExpense(); } catch (e) { msgs.push('EX: ' + e.message); }",
    "await new Promise(r => setTimeout(r, 2000));",
    "window.confirm = realConfirm; window.alert = realAlert;",
    "let body = null; try { body = window.__saved ? JSON.parse(window.__saved) : null; } catch (e) {}",
    "return { ถามกี่ครั้ง: asked, วิธีที่ส่ง: window.__savedMethod, ข้อความ: msgs.join(' | '),",
    "         คัดลอกมาจาก: body && body.inputMetadata ? body.inputMetadata._copiedFrom : null,",
    "         จำนวนไฟล์ที่ส่ง: (body && body.attachments && Array.isArray(body.attachments.images))",
    "            ? body.attachments.images.length : -1 };"
  ].join(NL));
  ok('ชื่อเดิม ไม่ถูกถามยืนยันไฟล์แนบ', same['ถามกี่ครั้ง'] === 0, JSON.stringify(same));
  ok('บันทึกเป็นใบใหม่ (POST) ไม่ใช่เขียนทับใบเดิม (PUT)',
     /^POST /.test(same['วิธีที่ส่ง'] || ''), same['วิธีที่ส่ง'] || '(ไม่ได้ส่ง)');
  ok('ไฟล์แนบถูกส่งไปด้วยครบ 2 ไฟล์', same['จำนวนไฟล์ที่ส่ง'] === 2, String(same['จำนวนไฟล์ที่ส่ง']));
  ok('บันทึกว่าคัดลอกมาจากใบ 9801', String(same['คัดลอกมาจาก']) === '9801',
     String(same['คัดลอกมาจาก']));

  console.log('');
  console.log('=== 5. เปลี่ยนชื่อผู้ขอเบิก — ต้องถามยืนยันก่อน (เคสประชุม 10 คน) ===');
  const diff = await ev([
    "document.getElementById('requestedBy').value = 'นพ.ทวีเกียรติ บุญยไพศาลเจริญ';",
    "let asked = 0, askedText = '';",
    "const realConfirm = window.confirm;",
    "window.confirm = function (m) { asked++; askedText = String(m); return true; };",
    "window.__saved = null; window.__savedMethod = null;",
    "const realAlert = window.alert; let msgs = [];",
    "window.alert = function (m) { msgs.push(String(m)); };",
    "try { submitExpense(); } catch (e) { msgs.push('EX: ' + e.message); }",
    "await new Promise(r => setTimeout(r, 2000));",
    "window.confirm = realConfirm; window.alert = realAlert;",
    "return { ถามกี่ครั้ง: asked, ข้อความที่ถาม: askedText,",
    "         ส่งออกไปไหม: !!window.__saved, ข้อความอื่น: msgs.join(' | ') };"
  ].join(NL));
  ok('เปลี่ยนชื่อแล้วถูกถามยืนยัน 1 ครั้ง', diff['ถามกี่ครั้ง'] === 1, JSON.stringify(diff));
  ok('ข้อความถามบอกทั้งชื่อเดิมและชื่อใหม่',
     /วัชราภรณ์/.test(diff['ข้อความที่ถาม'] || '') && /ทวีเกียรติ/.test(diff['ข้อความที่ถาม'] || ''),
     diff['ข้อความที่ถาม'] || '(ไม่ได้ถาม)');
  ok('ตอบยืนยันแล้วบันทึกได้ ไม่ถูกห้าม', diff['ส่งออกไปไหม'] === true, JSON.stringify(diff));

  console.log('');
  console.log('=== 6. ตอบ "ไม่ใช่" ตอนถูกถาม ต้องไม่บันทึก ===');
  const refuse = await ev([
    "const realConfirm = window.confirm; window.confirm = function () { return false; };",
    "window.__saved = null;",
    "const realAlert = window.alert; window.alert = function () {};",
    "try { submitExpense(); } catch (e) {}",
    "await new Promise(r => setTimeout(r, 2000));",
    "window.confirm = realConfirm; window.alert = realAlert;",
    "return { ส่งออกไปไหม: !!window.__saved };"
  ].join(NL));
  ok('ตอบไม่ยืนยัน แล้วไม่มีการบันทึก', refuse['ส่งออกไปไหม'] === false, JSON.stringify(refuse));

  // ══════════════════════════════════════════════════════════
  console.log('');
  console.log('=== 7. ของเดิมต้องไม่พัง: ?edit= ยังเป็นการแก้ใบเดิม ===');
  await send('Page.navigate', { url: APP + '/expense.html?edit=9801' }); await sleep(8000);
  const edit = await ev([
    "const v = i => (document.getElementById(i)||{}).value || '';",
    "window.__saved = null; window.__savedMethod = null;",
    "const realConfirm = window.confirm; let asked = 0;",
    "window.confirm = function () { asked++; return true; };",
    "const realAlert = window.alert; let msgs = [];",
    "window.alert = function (m) { msgs.push(String(m)); };",
    "try { submitExpense(); } catch (e) { msgs.push('EX: ' + e.message); }",
    "await new Promise(r => setTimeout(r, 2000));",
    "window.confirm = realConfirm; window.alert = realAlert;",
    "return { โหมดแก้ใบเดิม: (typeof editingExpenseId !== 'undefined') ? String(editingExpenseId) : 'ไม่มี',",
    "         ชื่อกิจกรรม: v('activityName'), วิธีที่ส่ง: window.__savedMethod,",
    "         ถามกี่ครั้ง: asked, ข้อความ: msgs.join(' | ') };"
  ].join(NL));
  ok('?edit= ยังผูกกับใบเดิม', edit['โหมดแก้ใบเดิม'] === '9801', String(edit['โหมดแก้ใบเดิม']));
  ok('?edit= ใช้ชื่อกิจกรรมเดิม ไม่ถูกแผนทำซ้ำแย่งไป',
     edit['ชื่อกิจกรรม'] === 'กิจกรรมอบรม', edit['ชื่อกิจกรรม'] || '(ว่าง)');
  ok('?edit= บันทึกเป็นการแก้ใบเดิม (PUT)', /^PUT /.test(edit['วิธีที่ส่ง'] || ''),
     edit['วิธีที่ส่ง'] || '(ไม่ได้ส่ง)');
  ok('?edit= ไม่ถูกถามยืนยันไฟล์แนบ', edit['ถามกี่ครั้ง'] === 0, JSON.stringify(edit));

  console.log('');
  console.log('=== 8. เปิดหน้ากรอกเปล่า ๆ ต้องปกติ ===');
  await send('Page.navigate', { url: APP + '/expense.html' }); await sleep(6000);
  const blank = await ev([
    "const v = i => (document.getElementById(i)||{}).value || '';",
    "const b = document.getElementById('copyModeBanner');",
    "return { ชื่อกิจกรรม: v('activityName'), ผู้ขอเบิก: v('requestedBy'),",
    "         มีแถบสำเนา: !!(b && !b.classList.contains('hidden')),",
    "         จำใบต้นฉบับไว้ไหม: (typeof copiedFromId !== 'undefined') ? copiedFromId : 'ไม่มีตัวแปร',",
    "         ไฟล์แนบ: (typeof existingAttachments !== 'undefined') ? existingAttachments.length : -1 };"
  ].join(NL));
  ok('ใบใหม่เปล่า ไม่มีข้อมูลเก่าค้าง',
     !blank['ชื่อกิจกรรม'] && blank['ไฟล์แนบ'] === 0 && blank['มีแถบสำเนา'] === false,
     JSON.stringify(blank));
  ok('ใบใหม่เปล่า ไม่ถูกจำว่าเป็นสำเนาของใคร',
     !blank['จำใบต้นฉบับไว้ไหม'], String(blank['จำใบต้นฉบับไว้ไหม']));

  console.log('');
  ok('ไม่มี JavaScript error ตลอดการทดสอบ', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  console.log('');
  console.log('══════════════════════════════════════════════════');
  console.log('  ผ่าน ' + results.filter(Boolean).length + ' / ' + results.length);
  console.log('══════════════════════════════════════════════════');
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (e) { console.error('ล้มเหลว:', e.message); process.exitCode = 2; }
finally { try { ws.close(); } catch {} chrome.kill(); }
