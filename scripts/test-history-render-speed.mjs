// หน้าประวัติต้องวาดตารางหลายร้อยแถวได้ในเวลาที่ยอมรับได้
//
// 9 ธ.ค. 2569 — เจ้าของงานแจ้งว่า "เปิดหน้าประวัติแล้วยังโหลดนาน" ทั้งที่เพิ่งลดขนาดข้อมูลไปแล้ว
// วัดจากเครื่องจริง (555 ใบ): ข้อมูลมาถึงตั้งแต่ 991 ms แต่หน้าเสร็จจริงที่ 32,330 ms
// DOMContentLoaded 503 ms · Load 523 ms — เวลาทั้งหมดอยู่หลังข้อมูลมาถึง ไม่ใช่ที่เครือข่าย
//
// ต้นเหตุ: draw() เขียน `tbody.innerHTML += ...` อยู่ในลูป
// การต่อท้าย innerHTML หนึ่งครั้ง = เบราว์เซอร์แปลงตารางทั้งใบเป็นข้อความ ต่อข้อความ
// แล้วแยกวิเคราะห์สร้าง DOM ใหม่ทั้งตาราง  แถวที่ N จึงเสียงานเท่ากับตารางขนาด N
// รวมทั้งลูปจึงโตแบบกำลังสอง ยิ่งใบเยอะยิ่งช้าทวีคูณ และแต่ละแถวมีปุ่ม 5 ปุ่มพร้อม SVG เต็ม
// ทำให้ข้อความที่ต้องแปลงไปกลับยาวมาก
//
// ชุดนี้วัด draw() ตรง ๆ ไม่ผ่านเครือข่าย จึงไม่แกว่งตามความเร็วเน็ต
// และตรวจด้วยว่าวาดครบทุกแถวจริง ไม่ใช่เร็วเพราะวาดน้อยลง
//
//   cd public && python -m http.server 8099 --bind 127.0.0.1
//   APP_URL=http://127.0.0.1:8099 node scripts/test-history-render-speed.mjs
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9702, PROFILE = 'C:/Users/teerapat/AppData/Local/Temp/pb-renderspeed';
const APP = process.env.APP_URL || 'http://127.0.0.1:8099';
const NL = String.fromCharCode(10);

/* จำนวนใบที่ใช้ทดสอบ ใกล้เคียงของจริงบน production (555 ใบ ณ 9 ธ.ค. 2569) */
const N = 500;
/* เพดานเวลา: ของจริงก่อนแก้ใช้ ~30 วินาทีกับ 555 ใบ หลังแก้ควรเหลือหลักสิบมิลลิวินาที
   ตั้งไว้ 5 วินาทีเพื่อเผื่อเครื่องที่ช้าหรือมีงานอื่นแย่ง ยังห่างจากของเดิมหลายเท่า */
const LIMIT_MS = 5000;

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
const ok = (n, pass, d) => { results.push(!!pass);
  console.log((pass ? '  ผ่าน  ' : '  ตก    ') + n + (d ? '  -> ' + d : '')); };

/* ใบย่อหน้าตาเดียวกับที่ backend/expense-list.js คืนออกมา */
const ITEM = {
  id: 1, requestedBy: 'ผู้ขอเบิก', amount: 1234.5,
  category: 'TRAVEL001', date: '2026-12-08', status: 'OBLIGATED', userId: 1,
  createdAt: '2026-12-08T01:00:00.000Z',
  description: 'ค่าใช้จ่ายทั่วไป',
  attachments: { count: 2 }, attachmentCount: 2, attachmentsStripped: true,
  inputMetadata: { _activityName: 'ประชุม', _budgetCategoryId: 'TRAVEL001', _pdfTemplates: ['REPORT'] }
};

const STUB = [
  "localStorage.setItem('token','x');",
  "const BASE = " + JSON.stringify(ITEM) + ";",
  "const LIST = [];",
  "for (let i = 1; i <= " + N + "; i++) {",
  "  const o = JSON.parse(JSON.stringify(BASE));",
  "  o.id = 9000 + i;",
  "  o.requestedBy = 'ผู้ขอเบิก ' + i;",
  "  o.inputMetadata._activityName = 'กิจกรรม ' + i;",
  /* ครึ่งหนึ่งเป็นสำเนา เพื่อให้ป้าย "สำเนาจากใบ" ถูกวาดด้วย ไม่ใช่วัดแถวแบบง่ายสุด */
  "  if (i % 2 === 0) o.inputMetadata._copiedFrom = 8000 + i;",
  "  LIST.push(o);",
  "}",
  "window.__want = LIST.length;",
  "const of = window.fetch;",
  "window.fetch = function (u, i) {",
  "  const s = (typeof u === 'string') ? u : (u && u.url) || '';",
  "  const m = (i && i.method) || 'GET';",
  "  if (s.indexOf('/auth/me') >= 0) return Promise.resolve(new Response(",
  "    JSON.stringify({id:1,email:'t@ha.or.th',name:'ทดสอบ',role:'admin'}),",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/budget-categories') >= 0) return Promise.resolve(new Response(",
  "    JSON.stringify([{ id:'TRAVEL001', name:'เบิกค่าเดินทาง+ที่พัก', fuelRate: 5,",
  "      pdfTemplates:['REPORT'], attachmentRules:{}, attachmentOrder:[] }]),",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/expenses') >= 0 && m === 'GET') return Promise.resolve(new Response(",
  "    JSON.stringify(LIST), {status:200, headers:{'Content-Type':'application/json'}}));",
  "  if (s.indexOf('/profiles') >= 0) return Promise.resolve(new Response('[]',",
  "    {status:200, headers:{'Content-Type':'application/json'}}));",
  "  return of(u, i);",
  "};"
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

  console.log('=== 1. วาดตาราง ' + N + ' แถว ===');
  await send('Page.navigate', { url: APP + '/history.html' });

  /* รอให้วาดรอบแรกเสร็จก่อน ให้เวลาเผื่อถึง 90 วินาที เพราะก่อนแก้ของจริงใช้ ~30 วินาที
     ถ้ารีบตัดจบจะกลายเป็นวัดตอนวาดยังไม่เสร็จ แล้วสรุปผิดว่าเร็ว */
  let ready = false, waited = 0;
  while (waited < 90000) {
    await sleep(500); waited += 500;
    try {
      const n = await ev("return document.querySelectorAll('#tbody tr').length;");
      if (n >= N) { ready = true; break; }
    } catch (e) { /* หน้ายังไม่พร้อม */ }
  }
  ok('วาดรอบแรกเสร็จ ภายใน 90 วินาที', ready, ready ? 'ใช้เวลาไม่เกิน ' + waited + ' ms' : 'ไม่เสร็จใน 90 วินาที');

  const pre = await ev([
    "return { raw: (typeof raw !== 'undefined' && raw) ? raw.length : -1,",
    "         want: window.__want,",
    "         hasDraw: typeof draw === 'function' };"
  ].join(NL));
  ok('หน้าได้รับข้อมูลครบ ' + N + ' ใบ และมีฟังก์ชัน draw()',
     pre.raw === N && pre.want === N && pre.hasDraw,
     'raw=' + pre.raw + ' want=' + pre.want + ' draw=' + pre.hasDraw);

  /* วัด draw() ตรง ๆ ไม่ผ่านเครือข่าย — เรียกซ้ำ 3 ครั้งแล้วเอาค่าที่เร็วที่สุด
     เพื่อไม่ให้ผลแกว่งเพราะงานอื่นของเครื่องแย่งไปชั่วขณะ */
  const m = await ev([
    "const times = [];",
    "for (let k = 0; k < 3; k++) {",
    "  const t0 = performance.now();",
    "  draw();",
    "  times.push(performance.now() - t0);",
    "}",
    "return { best: Math.min.apply(null, times), all: times.map(t => Math.round(t)),",
    "         rows: document.querySelectorAll('#tbody tr').length };"
  ].join(NL));

  ok('draw() วาด ' + N + ' แถวได้ครบ ไม่ตกหล่น', m.rows === N, m.rows + ' แถว');
  ok('draw() ใช้เวลาไม่เกิน ' + LIMIT_MS + ' ms', m.best < LIMIT_MS,
     Math.round(m.best) + ' ms (วัด 3 ครั้ง: ' + m.all.join(', ') + ')');

  console.log('');
  console.log('=== 2. เนื้อหาในตารางต้องถูกต้อง ไม่ใช่เร็วเพราะวาดไม่ครบ ===');
  const c = await ev([
    "const rows = [...document.querySelectorAll('#tbody tr')];",
    "const first = (rows[0] ? rows[0].textContent : '').replace(/\\s+/g,' ');",
    "const last  = (rows[rows.length-1] ? rows[rows.length-1].textContent : '').replace(/\\s+/g,' ');",
    "const nums = rows.map(r => (r.querySelector('td') || {}).textContent)",
    "               .map(t => parseInt(String(t||'').trim(), 10));",
    "return { first: first.slice(0, 80), last: last.slice(0, 80),",
    "         firstNum: nums[0], lastNum: nums[nums.length-1],",
    "         numsOk: nums.every((v, i) => v === i + 1),",
    "         buttons: document.querySelectorAll('#tbody button, #tbody a').length,",
    "         copies: document.querySelectorAll('#tbody tr').length ?",
    "                 [...document.querySelectorAll('#tbody tr')]",
    "                   .filter(r => (r.textContent||'').indexOf('สำเนาจากใบ') >= 0).length : 0,",
    "         count: (document.getElementById('count')||{}).innerText };"
  ].join(NL));
  ok('ลำดับแถวเรียง 1 ถึง ' + N + ' ครบไม่ข้าม', c.numsOk, 'แถวแรก=' + c.firstNum + ' แถวท้าย=' + c.lastNum);
  ok('แถวแรกเป็นใบที่ 1 และแถวท้ายเป็นใบที่ ' + N,
     c.first.indexOf('ผู้ขอเบิก 1') >= 0 && c.last.indexOf('ผู้ขอเบิก ' + N) >= 0,
     c.last.slice(0, 50));
  ok('ปุ่มในแต่ละแถวถูกสร้างครบ (5 ปุ่มต่อแถว)', c.buttons === N * 5, c.buttons + ' ปุ่ม');
  ok('ป้าย "สำเนาจากใบ" ขึ้นเฉพาะใบที่คัดลอกมา', c.copies === N / 2, c.copies + ' ใบ');
  ok('ตัวเลขจำนวนรายการตรงกับที่วาด', String(c.count) === String(N), c.count);

  console.log('');
  console.log('=== 3. รูปแบบที่ทำให้ช้าต้องไม่กลับมาอีก ===');
  /* เทสต์เวลาอย่างเดียวจับไม่ได้ถ้าวันหลังมีคนเขียน += กลับมาในที่ที่ข้อมูลยังน้อย
     ด่านนี้อ่านไฟล์จริงเพื่อกันการถอยกลับ ไม่ได้แทนการวัดเวลา แต่เสริมกัน */
  const srcRaw = fs.readFileSync(path.join(ROOT, 'public', 'history.html'), 'utf8');
  /* ต้องตัดคอมเมนต์ทิ้งก่อนตรวจ ไม่งั้นคำอธิบายที่เล่าว่า "เดิมเขียน tbody.innerHTML += แล้วช้า"
     จะถูกนับเป็นโค้ดจริง แล้วเทสต์ตกทั้งที่แก้ถูกแล้ว (เจอตอนรันรอบแรกหลังแก้ 9 ธ.ค. 2569) */
  const src = srcRaw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  const drawStart = src.indexOf('function draw()');
  const drawBody = drawStart >= 0 ? src.slice(drawStart, drawStart + 14000) : '';
  ok('หาโค้ดฟังก์ชัน draw() ในไฟล์เจอ', drawStart > 0, 'ตำแหน่ง ' + drawStart);
  ok('ใน draw() ไม่มีการต่อท้าย innerHTML ซ้ำ ๆ (tbody.innerHTML +=)',
     !/tbody\.innerHTML\s*\+=/.test(drawBody));
  ok('ใน populateDropdowns() ไม่มีการต่อท้าย innerHTML ซ้ำ ๆ',
     !/(reqList|projList)\.innerHTML\s*\+=/.test(src));
  /* กันตัวตรวจเองพัง: ถ้าการตัดคอมเมนต์ทำให้โค้ดหายไปด้วย ด่านข้างบนจะผ่านแบบไม่มีความหมาย */
  ok('ตัดคอมเมนต์แล้วโค้ดวาดแถวยังอยู่ครบ (ตัวตรวจไม่ได้ผ่านเพราะหาอะไรไม่เจอ)',
     /rowsHtml\.push\(/.test(drawBody) && /tbody\.innerHTML\s*=\s*rowsHtml\.join/.test(drawBody));

  console.log('');
  ok('ไม่มี JavaScript error ตลอดการทดสอบ', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  console.log('');
  console.log('══════════════════════════════════════════════════');
  console.log('  ผ่าน ' + results.filter(Boolean).length + ' / ' + results.length);
  console.log('══════════════════════════════════════════════════');
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (e) {
  console.error('ล้มเหลว:', e.stack || e.message);
  process.exitCode = 2;
} finally {
  try { ws && ws.close(); } catch {}
  try { chrome.kill(); } catch {}
}
