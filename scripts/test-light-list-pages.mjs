// หน้าประวัติ หน้าแก้ไข และหน้าทำซ้ำ ต้องทำงานได้แม้รายการไม่มีไฟล์แนบติดมาแล้ว
//
// 8 ธ.ค. 2569 — ตัดไฟล์แนบออกจาก GET /expenses เพื่อให้หน้าประวัติเร็วขึ้น
// (ดูเหตุผลเต็มใน backend/expense-list.js — 552 ใบ 126.82 MB ในนั้นเป็นรูป 98%)
// รายการจึงไม่มีรูปแล้ว หน้าเว็บต้องไปดึงใบเต็มเองตอนจำเป็น
//
// ⚠️ จุดที่พังแล้วข้อมูลหายถาวร
//   expense.html ส่ง attachmentsComplete ตอนบันทึก แปลว่า
//   "รายการไฟล์ที่ส่งมาคือรายการที่ตั้งใจให้เหลือ"
//   ถ้าเปิดใบมาแก้แล้วดึงไฟล์แนบเดิมไม่สำเร็จ existingAttachments จะว่าง
//   พอกดบันทึก เซิร์ฟเวอร์จะเชื่อธงนั้นแล้วลบไฟล์แนบจริงทิ้งทั้งหมด
//   (ตาข่ายกันข้อมูลหายใน PUT /expenses/:id ไม่ช่วย เพราะมีธงนี้)
//   จึงต้องไม่ติดธง เว้นแต่โหลดไฟล์แนบเดิมมาได้จริง
//
//   cd public && python -m http.server 8331 --bind 127.0.0.1
//   APP_URL=http://127.0.0.1:8331 node scripts/test-light-list-pages.mjs
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9698, PROFILE = 'C:/Users/teerapat/AppData/Local/Temp/pb-lightlist';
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

/** ใบเต็ม — มีรูป 2 รูป (นี่คือสิ่งที่ GET /expenses/:id ต้องคืน) */
const FULL = {
  id: 9601, requestedBy: 'ทดสอบ รายการเบา', amount: 600,
  category: 'TRAVEL001', date: '2026-12-08', status: 'OBLIGATED', userId: 1,
  createdAt: '2026-12-08T01:00:00.000Z',
  inputMetadata: {
    _pdfTemplates: ['REPORT'], _budgetCategoryId: 'TRAVEL001',
    _activityName: 'ประชุม', _extraActivities: [],
    _position: 'ผู้เยี่ยมสำรวจ', _affiliation: 'สรพ.', _docDate: '2026-12-08',
    _addr: { no: '141/36', soi: '', road: '', sub: 'บางปะกอก',
             dist: 'ราษฎร์บูรณะ', prov: 'กรุงเทพมหานคร', zip: '10140' },
    _travel: { startDate: '2026-12-08', endDate: '2026-12-08', startTime: '08:00',
               endTime: '17:00', periodStart: '2026-12-08', periodEnd: '2026-12-08',
               from: 'บ้าน', to: 'สรพ.', distOut: '10', distRet: '10' },
    _carType: 'ไป-กลับ', _fuelMethod: 'distance',
    _costs: { hotelEntries: { name: 'โรงแรมไทรโยค',
                entries: [{ type: 'พักเดี่ยว', rate: '600', nights: '1', withWho: '' }] },
              fuelRate: '5', taxiEntries: [], airAmount: 0,
              tollAmount: 0, parkingAmount: 0, otherAmount: 0 }
  },
  attachments: { images: [IMG, IMG] }
};

/** ใบย่อ — หน้าตาเดียวกับที่ backend/expense-list.js คืนออกมา */
const LITE = (function () {
  const o = JSON.parse(JSON.stringify(FULL));
  o.attachments = { count: 2 };
  o.attachmentCount = 2;
  o.attachmentsStripped = true;
  return o;
})();

const STUB = [
  "localStorage.setItem('token','x');",
  "window.__hits = []; window.__saved = null; window.__savedMethod = null;",
  /* สวิตช์จำลอง "ดึงใบเต็มไม่สำเร็จ" ต้องเก็บใน sessionStorage ไม่ใช่ตัวแปรบน window
     เพราะเปิดหน้าใหม่แล้วตัวแปรบน window ถูกล้างทิ้ง สวิตช์จะกลับเป็นเท็จ
     แล้วเคสอันตรายจะไม่เคยถูกทดสอบเลยทั้งที่เทสต์รายงานว่าผ่าน */
  "window.__setFail = function (on) { sessionStorage.setItem('pbFailFull', on ? '1' : '0'); };",
  "window.__isFail = function () { return sessionStorage.getItem('pbFailFull') === '1'; };",
  "const LITE = " + JSON.stringify(LITE) + ";",
  "const FULL = " + JSON.stringify(FULL) + ";",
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
  "      pdfTemplates:['REPORT'], attachmentRules:{}, attachmentOrder:[] }]),",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (/\\/expenses\\/9601(\\?|$)/.test(s) && m === 'GET') {",
  "    if (window.__isFail()) return Promise.resolve(new Response('{\"error\":\"boom\"}',{status:500}));",
  "    return Promise.resolve(new Response(JSON.stringify(FULL),",
  "      {status:200, headers:{'Content-Type':'application/json'}}));",
  "  }",
  "  if ((m === 'PUT' || m === 'POST') && s.indexOf('/expenses') >= 0) {",
  "    window.__saved = i.body; window.__savedMethod = m + ' ' + s;",
  "    return new Promise(function () {}); }",
  "  if (s.indexOf('/expenses') >= 0 && m === 'GET') return Promise.resolve(new Response(",
  "    JSON.stringify([LITE]), {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/profiles') >= 0) return Promise.resolve(new Response('[]',",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  return of(u, i);",
  "};",
  "window.routeLeg = async function () { return { km: 20, meters: 20000, coords: [] }; };",
  "window.renderRouteMapImage = async function () { return null; };"
].join(NL);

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
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

  // ══════════════════════════════════════════════════════════
  console.log('=== 1. หน้าประวัติ: นับไฟล์แนบได้ถูกแม้รายการไม่มีรูป ===');
  await send('Page.navigate', { url: APP + '/history.html' }); await sleep(6500);
  const cnt = await ev([
    "const rows = [...document.querySelectorAll('tr')];",
    "const hit = rows.find(r => (r.textContent||'').indexOf('ทดสอบ รายการเบา') >= 0);",
    "return hit ? (hit.textContent||'').replace(/\\s+/g,' ').trim() : '(ไม่เจอแถว)';"
  ].join(NL));
  ok('หน้าประวัติแสดงใบที่โหลดมาได้', cnt.indexOf('ทดสอบ รายการเบา') >= 0, cnt.slice(0, 120));
  ok('แถวในรายการบอกจำนวนไฟล์แนบ 2 รูป', /2\s*รูป/.test(cnt), cnt.slice(0, 160));

  console.log('');
  console.log('=== 2. เปิดใบดูเอกสาร ต้องไปดึงใบเต็มมาก่อน ===');
  await ev("window.__hits = []; return 1;");
  await ev("await openDetailsModal('9601'); await new Promise(r=>setTimeout(r,1800)); return 1;");
  const hits = await ev("return window.__hits.slice();");
  ok('มีการเรียก GET /expenses/9601 เพื่อเอาใบเต็ม',
     hits.some(h => /GET .*\/expenses\/9601/.test(h)), JSON.stringify(hits));
  const doc = await ev([
    "const box = document.getElementById('detailsContent');",
    "const html = box ? box.innerHTML : '';",
    "return { มีเอกสาร: html.indexOf('pdf-page') >= 0,",
    "         รูปในเอกสาร: (html.match(/iVBORw0KGgo/g) || []).length };"
  ].join(NL));
  ok('สร้างเอกสารได้', doc['มีเอกสาร'] === true, String(doc['มีเอกสาร']));
  ok('รูปแนบอยู่ในเอกสารครบ 2 รูป', doc['รูปในเอกสาร'] === 2, String(doc['รูปในเอกสาร']));

  // ══════════════════════════════════════════════════════════
  console.log('');
  console.log('=== 3. หน้าแก้ไขใบ: ดึงใบเดียว ไม่ดึงทั้งรายการ ===');
  await send('Page.navigate', { url: APP + '/expense.html?edit=9601' }); await sleep(8000);
  const editHits = await ev("return window.__hits.slice();");
  ok('เรียก GET /expenses/9601',
     editHits.some(h => /GET .*\/expenses\/9601/.test(h)), JSON.stringify(editHits));
  ok('ไม่ดึงรายการทั้งหมดมาหาใบเดียว',
     !editHits.some(h => /GET .*\/expenses(\?[^/]*)?$/.test(h)), JSON.stringify(editHits));
  const att = await ev([
    "return { ไฟล์เดิมที่โหลดมา: (typeof existingAttachments !== 'undefined') ? existingAttachments.length : -1,",
    "         รู้ว่ามีไฟล์อะไรบ้าง: (typeof attachmentsKnown !== 'undefined') ? attachmentsKnown : 'ไม่มีตัวแปร',",
    "         ปุ่มบันทึกถูกปิด: !!(document.getElementById('submitBtn')||{}).disabled };"
  ].join(NL));
  ok('ไฟล์แนบเดิมถูกโหลดมาครบ 2 ไฟล์', att['ไฟล์เดิมที่โหลดมา'] === 2, String(att['ไฟล์เดิมที่โหลดมา']));
  ok('ระบบรู้ว่าใบนี้มีไฟล์อะไรบ้าง', att['รู้ว่ามีไฟล์อะไรบ้าง'] === true, String(att['รู้ว่ามีไฟล์อะไรบ้าง']));
  ok('ปุ่มบันทึกใช้งานได้ตามปกติ', att['ปุ่มบันทึกถูกปิด'] === false, String(att['ปุ่มบันทึกถูกปิด']));

  // ══════════════════════════════════════════════════════════
  console.log('');
  console.log('=== 4. ทำซ้ำใบ: ต้องได้ไฟล์แนบมาด้วย ===');
  await send('Page.navigate', { url: APP + '/expense.html' }); await sleep(3000);
  await ev("sessionStorage.setItem('pbCopyPlan', JSON.stringify({id:9601,activityName:'ประชุมสำเนา',travelStart:'',travelEnd:'',periodStart:'',periodEnd:''})); return 1;");
  await ev("window.__hits = []; return 1;");
  await send('Page.navigate', { url: APP + '/expense.html?copy=9601' }); await sleep(8000);
  const cp = await ev([
    "return { เรียกใบเดียว: window.__hits.some(h => /GET .*\\/expenses\\/9601/.test(h)),",
    "         ไฟล์แนบที่คัดลอกมา: (typeof existingAttachments !== 'undefined') ? existingAttachments.length : -1,",
    "         จำใบต้นฉบับ: (typeof copiedFromId !== 'undefined') ? copiedFromId : 'ไม่มีตัวแปร',",
    "         ชื่อกิจกรรม: (document.getElementById('activityName')||{}).value };"
  ].join(NL));
  ok('ทำซ้ำดึงใบเดียวแบบเต็ม', cp['เรียกใบเดียว'] === true, JSON.stringify(cp));
  ok('ไฟล์แนบถูกคัดลอกมาครบ 2 ไฟล์ (ไม่หายเพราะการตัดรูป)',
     cp['ไฟล์แนบที่คัดลอกมา'] === 2, String(cp['ไฟล์แนบที่คัดลอกมา']));
  ok('ยังจำได้ว่าคัดลอกมาจากใบ 9601', String(cp['จำใบต้นฉบับ']) === '9601', String(cp['จำใบต้นฉบับ']));
  ok('ใช้ชื่อกิจกรรมใหม่จาก popup', cp['ชื่อกิจกรรม'] === 'ประชุมสำเนา', cp['ชื่อกิจกรรม'] || '(ว่าง)');

  // ══════════════════════════════════════════════════════════
  console.log('');
  console.log('=== 5. เคสอันตราย: ดึงใบเต็มไม่สำเร็จ ห้ามลบไฟล์แนบทิ้ง ===');
  await send('Page.navigate', { url: APP + '/expense.html' }); await sleep(3000);
  await ev("window.__setFail(true); return window.__isFail();");
  await send('Page.navigate', { url: APP + '/expense.html?edit=9601' }); await sleep(8000);
  const stillFailing = await ev("return window.__isFail();");
  ok('สวิตช์จำลองความล้มเหลวยังติดอยู่หลังเปิดหน้าใหม่', stillFailing === true, String(stillFailing));
  const asked = await ev("return window.__hits.filter(h => h.indexOf('/expenses/9601') >= 0);");
  ok('หน้าแก้ไขพยายามดึงใบเต็มจริง (แล้วเจอ 500)', asked.length > 0, JSON.stringify(asked));
  const danger = await ev([
    "const btn = document.getElementById('submitBtn');",
    "return { ปุ่มถูกปิด: !!(btn && btn.disabled),",
    "         ข้อความปุ่ม: btn ? (btn.textContent||'').trim() : '',",
    "         โหมดแก้ใบเดิม: (typeof editingExpenseId !== 'undefined') ? String(editingExpenseId) : 'ไม่มี' };"
  ].join(NL));
  ok('ปุ่มบันทึกถูกปิด กันไม่ให้บันทึกทับจนไฟล์หาย', danger['ปุ่มถูกปิด'] === true, JSON.stringify(danger));
  await ev("window.__setFail(false); return 1;");

  console.log('');
  ok('ไม่มี JavaScript error ตลอดการทดสอบ', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  console.log('');
  console.log('══════════════════════════════════════════════════');
  console.log('  ผ่าน ' + results.filter(Boolean).length + ' / ' + results.length);
  console.log('══════════════════════════════════════════════════');
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (e) { console.error('ล้มเหลว:', e.message); process.exitCode = 2; }
finally { try { ws.close(); } catch {} chrome.kill(); }
