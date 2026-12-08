# แปลงทะเบียนผู้บริหารงานระบบคุณภาพ QMR (Excel แผ่น "ฐานข้อมูล QMR รวม") เป็น JSON
# สำหรับ API /dw/qmr
#
# 8 ธ.ค. 2569 — เจ้าของงานสั่งให้ส่งทั้ง QC และ QMR ให้ HA PORTAL
# ไฟล์นี้มี 5 แผ่นงาน ใช้แผ่นเดียวคือ "ฐานข้อมูล QMR รวม" เพราะแผ่นอื่นเป็นมุมมองที่สรุปมา
#   ฐานข้อมูล QMR (เฉพาะรัฐ) = ชุดย่อยของแผ่นรวม คอลัมน์เหมือนกันทุกช่อง
#   แยกตามเขตสุขภาพ          = ตารางนับจำนวน ไม่ใช่รายชื่อ
#   central profile          = ทะเบียนโรงพยาบาล 1,508 แห่ง ไม่ใช่รายชื่อคน คนละเรื่องกัน
#
# ไฟล์ต้นทางและไฟล์ที่ได้มีเบอร์โทรและอีเมลส่วนบุคคล ห้ามเข้า git (repo เป็น public)
#
# รูปแบบที่ต้องรู้:
#   - หัวตารางอยู่ "แถวที่ 2" แถวแรกเป็นหัวเรื่องของเอกสาร
#   - ชื่อกับสกุลแยกคนละช่อง รวมให้เป็น full_name ด้วยเพื่อให้ใช้ง่ายฝั่งปลายทาง
#   - ไม่มีเลขทะเบียนประจำตัว ใช้ลำดับในไฟล์เป็นตัวอ้างอิงแทน
#
# กันข้อมูลหล่น (กฎเดียวกับ convert-surveyors.py):
#   - หัวคอลัมน์ทุกช่องต้องตรงกับที่ออกแบบไว้ ไม่ตรงหยุดทันที
#   - คอลัมน์ไหนมีข้อมูลแต่ไม่ได้ถูกนำไปใช้ หยุดทันที
#   - ทุกการปรับค่าถูกบันทึกลง issues (อ้างด้วยลำดับ ไม่มีชื่อ)
#
#   python -I scripts/convert-qmr.py <ไฟล์.xlsx> <ผลลัพธ์.json>
import datetime
import json
import re
import sys

import openpyxl


def norm(s):
    return re.sub(r'\s+', ' ', str(s if s is not None else '')).strip()


def text(v):
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    s = norm(v)
    return s or None


PLACEHOLDERS = {'-', '–', '—', '--'}


def num(v):
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, (int, float)):
        return int(v) if float(v).is_integer() else float(v)
    s = norm(v)
    if re.fullmatch(r'-?\d+', s):
        return int(s)
    raise ValueError('ไม่ใช่ตัวเลข: ' + s)


# ── ผังคอลัมน์ (เลขคอลัมน์เริ่มที่ 1 ตามที่เห็นใน Excel) ──
COLS = [
    (1,  'ลำดับ',                   'seq',               num),
    (2,  'ปีงบประมาณ',              'fiscal_year',       text),
    (3,  'คำนำหน้า',                'title',             text),
    (4,  'ชื่อ',                    'first_name',        text),
    (5,  'สกุล',                    'last_name',         text),
    (6,  'เพศ',                     'gender',            text),
    (7,  'วิชาชีพ',                 'profession',        text),
    (8,  'ตำแหน่งปัจจุบัน',          'current_position',  text),
    (9,  'ต้นสังกัด',               'organization',      text),
    (10, 'โทร',                     'phone',             text),
    (11, 'e-mail',                  'email',             text),
    (12, 'จังหวัดต้นสังกัด',         'province',          text),
    (13, 'เขตสุขภาพ',               'health_zone',       num),
    (14, 'สังกัด',                  'affiliation',       text),
    (15, 'ชนิดรพ',                  'hospital_type',     text),
    (16, 'เตียง_(ตามกรอบ)',         'beds_licensed',     num),
    (17, 'เตียงเปิดจริง',           'beds_in_service',   num),
    (18, 'ขั้นเผยแพร่',             'published_level',   text),
    (19, 'ขั้นปัจจุบัน HA',          'ha_current_level',  text),
    (20, 'หมายเหตุ',                'note',              text),
    (21, 'หมายเหตุข้อความการอบรม',   'training_note',     text),
]

SHEET = 'ฐานข้อมูล QMR รวม'
HEADER_ROW = 2
DATA_FROM = 3


def main(src, dst):
    wb = openpyxl.load_workbook(src, data_only=True)
    if SHEET not in wb.sheetnames:
        sys.exit('ไม่พบแผ่นงาน "{}" — มีแต่ {}'.format(SHEET, ', '.join(wb.sheetnames)))
    ws = wb[SHEET]
    ncol = ws.max_column

    # ── ด่านที่ 1: หัวคอลัมน์ต้องตรงกับผัง ──
    head = {j: norm(ws.cell(HEADER_ROW, j).value) for j in range(1, ncol + 1)}
    for col, want, _key, _conv in COLS:
        if head.get(col, '') != want:
            sys.exit('คอลัมน์ {} ควรเป็น "{}" แต่หัวคือ "{}"'.format(col, want, head.get(col)))

    rows = []
    for i in range(DATA_FROM, ws.max_row + 1):
        vals = [ws.cell(i, j).value for j in range(1, ncol + 1)]
        if any(v is not None and norm(v) for v in vals):
            rows.append((i, vals))

    # ── ด่านที่ 2: คอลัมน์ที่มีข้อมูลแต่ไม่ได้ใช้ ──
    used = set(c for c, _w, _k, _f in COLS)
    hard = []
    for j in range(1, ncol + 1):
        if j in used:
            continue
        filled = sum(1 for _i, v in rows if j <= len(v) and v[j - 1] is not None and norm(v[j - 1]))
        if filled:
            hard.append({'column': j, 'header': head.get(j, ''), 'filled': filled})
    if hard:
        sys.exit('มีคอลัมน์ที่มีข้อมูลแต่ไม่ได้ถูกนำไปใช้: ' + json.dumps(hard, ensure_ascii=False))

    issues = []
    people = []
    dropped = []
    trimmed = 0

    for i, v in rows:
        def cell(c):
            return v[c - 1] if c <= len(v) else None

        seq = cell(1)
        first = text(cell(4))
        last = text(cell(5))
        # ไม่มีเลขทะเบียน ใช้ลำดับในไฟล์เป็นตัวอ้างอิงใน issues แทน (ไม่เอ่ยชื่อ)
        ref = norm(seq) or ('แถว' + str(i))

        if not first and not last:
            dropped.append({'row': i,
                            'content': ' '.join(norm(x) for x in v if x is not None and norm(x))[:120]})
            continue

        rec = {}
        phone_was_number = False
        for col, _want, key, conv in COLS:
            raw = cell(col)
            if key == 'phone' and isinstance(raw, (int, float)):
                phone_was_number = True
            if isinstance(raw, str):
                if raw != raw.strip():
                    trimmed += 1
                if norm(raw) in PLACEHOLDERS:
                    issues.append({'ref': ref, 'field': key, 'issue': 'ค่า "-" แปลว่าไม่มี ส่งเป็นค่าว่าง'})
                    raw = None
            try:
                rec[key] = conv(raw)
            except ValueError as e:
                issues.append({'ref': ref, 'field': key, 'issue': str(e) + ' (ส่งเป็นข้อความตามต้นทาง)'})
                rec[key] = text(raw)

        # รวมชื่อให้ฝั่งปลายทางใช้ง่าย โดยไม่ทิ้งช่องแยกเดิม
        rec['full_name'] = ' '.join(x for x in (first, last) if x) or None

        # เบอร์โทร: ถ้าช่องถูกเก็บเป็นตัวเลข Excel ตัดเลข 0 หน้าทิ้ง ต้องเติมคืน
        # แล้วทำให้เหลือรูปแบบเดียวแบบเดียวกับทะเบียนผู้เยี่ยมสำรวจและ QC
        if rec.get('phone'):
            if phone_was_number:
                rec['phone'] = '0' + rec['phone']
                issues.append({'ref': ref, 'field': 'phone',
                               'issue': 'Excel ตัดเลข 0 หน้าเบอร์ทิ้ง เติมคืนแล้ว'})
            d = re.sub(r'[\s-]', '', rec['phone'])
            if re.fullmatch(r'0\d{8,9}', d):
                rec['phone'] = d
            else:
                issues.append({'ref': ref, 'field': 'phone',
                               'issue': 'เบอร์โทรไม่ใช่รูปแบบเบอร์เดียว 9-10 หลัก (ส่งตามต้นทาง)'})
        if rec.get('email'):
            rec['email'] = norm(rec['email']).lower()

        people.append(rec)

    out = {
        'source': {'file': src.replace('\\', '/').split('/')[-1], 'sheet': SHEET,
                   'header_row': HEADER_ROW,
                   'other_sheets_ignored': [s for s in wb.sheetnames if s != SHEET],
                   'converted_at': datetime.datetime.now(datetime.timezone.utc)
                                   .replace(microsecond=0).isoformat()},
        'dropped_rows': dropped,
        'counts': {'people': len(people), 'trimmed_spaces': trimmed},
        'people': people,
        'issues': issues,
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False)
    # พิมพ์แบบ ASCII ล้วน คอนโซล Windows ภาษาไทย (cp874) พิมพ์อักขระพิเศษไม่ได้
    print(json.dumps(out['counts'], ensure_ascii=True))
    print('issues', len(issues), 'dropped_rows', len(dropped))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('ใช้: python -I scripts/convert-qmr.py <ไฟล์.xlsx> <ผลลัพธ์.json>')
    main(sys.argv[1], sys.argv[2])
