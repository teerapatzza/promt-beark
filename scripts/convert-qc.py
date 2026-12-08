# แปลงทะเบียนที่ปรึกษา QC (Excel แผ่น "ทะเบียน QC") เป็น JSON สำหรับ API /dw/qc-*
#
# 8 ธ.ค. 2569 — HA PORTAL ถามว่า "ไม่รู้ว่าใครเป็นผู้เยี่ยม QC"
# ตรวจแล้วพบว่าทะเบียนผู้เยี่ยมสำรวจไม่มีคำว่า QC เลยสักช่อง
# เจ้าของข้อมูลจึงส่งทะเบียนที่ปรึกษา QC มาเป็นไฟล์แยก (ฉบับ 4 พ.ย. 2569)
# ตรวจแล้ว: ที่ปรึกษา QC 147 คน ไม่ซ้ำกับผู้เยี่ยมสำรวจ 199 คนเลยแม้แต่คนเดียว
# จึงเป็นคนละทะเบียน ต้องแยก endpoint ไม่ยุบรวมเป็นตารางเดียว
#
# ไฟล์ต้นทางและไฟล์ที่ได้มีเลขบัตรประชาชน ที่อยู่บ้าน เบอร์โทร โรคประจำตัว
# ห้ามเข้า git (repo เป็น public) ตัวแปลงจึงไม่มีค่าตายตัวของใครอยู่ในตัว
#
# รูปแบบไฟล์ที่ต้องรู้:
#   - หัวตารางอยู่ "แถวที่ 2" ไม่ใช่แถวแรก แถวแรกเป็นป้ายกลุ่มของช่องที่ถูกรวม
#   - คอลัมน์ 22-37 คือประวัติต่ออายุ 8 ครั้ง จับคู่ (วันหมดอายุ, วันที่ขึ้นทะเบียน)
#     ครั้งที่ 8 = ล่าสุด เรียงถอยหลังไปถึงครั้งที่ 1
#     กางออกเป็นรายการแทนที่จะเป็น 16 คอลัมน์ที่ส่วนใหญ่ว่าง
#
# กันข้อมูลหล่น (กฎเดียวกับ convert-surveyors.py):
#   - หัวคอลัมน์ทุกช่องต้องตรงกับที่ออกแบบไว้ ไม่ตรงหยุดทันที
#   - คอลัมน์ไหนมีข้อมูลแต่ไม่ได้ถูกนำไปใช้ หยุดทันที
#   - ทุกการปรับค่าถูกบันทึกลง issues (อ้างด้วยเลขทะเบียน ไม่มีชื่อ)
#
#   python -I scripts/convert-qc.py <ไฟล์.xlsx> <ผลลัพธ์.json>
import datetime
import json
import re
import sys

import openpyxl


def norm(s):
    return re.sub(r'\s+', ' ', str(s if s is not None else '')).strip()


def text(v):
    """ตัวเลขที่ Excel เก็บเป็น 123.0 ต้องได้ '123' ไม่ใช่ '123.0'"""
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    s = norm(v)
    return s or None


PLACEHOLDERS = {'-', '–', '—', '--'}


def thai_id_ok(d):
    if not re.fullmatch(r'\d{13}', d):
        return False
    s = sum(int(d[i]) * (13 - i) for i in range(12))
    return (11 - s % 11) % 10 == int(d[12])


def num(v):
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, (int, float)):
        return int(v) if float(v).is_integer() else float(v)
    s = norm(v)
    if re.fullmatch(r'-?\d+', s):
        return int(s)
    raise ValueError('ไม่ใช่ตัวเลข: ' + s)


def date(v):
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    raise ValueError('ไม่ใช่วันที่')


def flag(v):
    """ช่องความถนัด ติ๊กเป็น 1 หรือข้อความ ว่าง = ไม่ถนัด"""
    if v is None:
        return False
    if isinstance(v, (int, float)):
        return float(v) != 0
    return bool(norm(v)) and norm(v) not in PLACEHOLDERS


# ── ผังคอลัมน์ (เลขคอลัมน์เริ่มที่ 1 ตามที่เห็นใน Excel) ──
COLS = [
    (1,  'HACC',               'hacc',            text),
    (2,  'QC แบ่งรุ่น',         'qc_batch',        text),
    (3,  'สมรรถนะ',            'competency',      text),
    (4,  'ลำดับ',              'seq',             num),
    (6,  'ปีขึ้นทะเบียน',       'registered_year', text),
    (7,  'อายุงาน',            'years_of_service', num),
    (8,  'เลขทะเบียน',         'qc_id',           text),
    (9,  'เขต',                'health_zone',     num),
    (10, 'ภาค',                'region',          text),
    (11, 'เพศ',                'gender',          text),
    (12, 'คำนำหน้า',           'title',           text),
    (13, 'ชื่อ-สกุล',          'full_name',       text),
    (14, 'ชื่อภาษาอังกฤษ',      'name_en',         text),
    (15, 'ชื่อเล่น',           'nickname',        text),
    (16, 'หน่วยงาน',           'organization',    text),
    (17, 'วิชาชีพ',            'profession',      text),
    (18, None,                 'skill_back_office', flag),   # หัวยาว เช็คด้วยคำสำคัญแทน
    (19, None,                 'skill_clinic',      flag),
    (20, None,                 'skill_primary_care', flag),
    (21, 'ประสบการณ์/ ความชำนาญ', 'expertise',     text),
    (38, 'โทร',                'phone',           text),
    (39, 'e-mail',             'email',           text),
    (40, 'ที่อยู่ส่งเอกสาร',    'mail_address',    text),
    (41, 'ตำบล/แขวง',          'mail_subdistrict', text),
    (42, 'อำเภอ/เขต',          'mail_district',   text),
    (43, 'จังหวัด',            'mail_province',   text),
    (44, 'รหัสไปรษณีย์',       'mail_postcode',   text),
    (45, 'ทะเบียนรถ',          'car_plate',       text),
    (46, 'หมายเลขบัตรประชาชน',  'national_id',     text),
    (47, 'วันเกิด',            'birth_date',      date),
    (48, 'อายุ',               'age_in_file',     num),
    (49, 'เลขที่ MOU',         'mou_no',          text),
    (50, 'โรคประจำตัว',        'health_condition', text),
    (51, 'อาหาร',              'food_restriction', text),
    (52, 'บ้านเลขที่',         'home_address',    text),
]

# หัวคอลัมน์ความถนัดยาวและมีวรรคไม่แน่นอน จึงตรวจด้วยคำสำคัญ
SKILL_KEYWORDS = {18: 'Back Office', 19: 'Clinic', 20: 'ปฐมภูมิ'}

# ประวัติต่ออายุ: (ครั้งที่, คอลัมน์วันหมดอายุ, คอลัมน์วันขึ้นทะเบียน)
RENEWALS = [(8, 22, 23), (7, 24, 25), (6, 26, 27), (5, 28, 29),
            (4, 30, 31), (3, 32, 33), (2, 34, 35), (1, 36, 37)]

HEADER_ROW = 2
DATA_FROM = 3


def main(src, dst):
    wb = openpyxl.load_workbook(src, data_only=True)
    if 'ทะเบียน QC' not in wb.sheetnames:
        sys.exit('ไม่พบแผ่นงาน "ทะเบียน QC" — มีแต่ ' + ', '.join(wb.sheetnames))
    ws = wb['ทะเบียน QC']
    ncol = ws.max_column

    # ── ด่านที่ 1: หัวคอลัมน์ต้องตรงกับผัง ──
    head = {j: norm(ws.cell(HEADER_ROW, j).value) for j in range(1, ncol + 1)}
    for col, want, key, _conv in COLS:
        got = head.get(col, '')
        if want is None:
            kw = SKILL_KEYWORDS[col]
            if kw not in got:
                sys.exit('คอลัมน์ {} ควรมีคำว่า "{}" แต่หัวคือ "{}"'.format(col, kw, got))
        elif got != want:
            sys.exit('คอลัมน์ {} ควรเป็น "{}" แต่หัวคือ "{}"'.format(col, want, got))
    for _n, ce, cr in RENEWALS:
        if norm(head.get(ce, '')) != 'วันหมดอายุ':
            sys.exit('คอลัมน์ {} ควรเป็น "วันหมดอายุ" แต่หัวคือ "{}"'.format(ce, head.get(ce)))
        if norm(head.get(cr, '')) != 'วันที่ขึ้นทะเบียน':
            sys.exit('คอลัมน์ {} ควรเป็น "วันที่ขึ้นทะเบียน" แต่หัวคือ "{}"'.format(cr, head.get(cr)))

    rows = []
    for i in range(DATA_FROM, ws.max_row + 1):
        vals = [ws.cell(i, j).value for j in range(1, ncol + 1)]
        if any(v is not None and norm(v) for v in vals):
            rows.append((i, vals))

    # ── ด่านที่ 2: คอลัมน์ที่มีข้อมูลแต่ไม่ได้ใช้ ──
    used = set(c for c, _w, _k, _f in COLS)
    for _n, ce, cr in RENEWALS:
        used.add(ce); used.add(cr)
    skipped = []
    for j in range(1, ncol + 1):
        if j in used:
            continue
        filled = sum(1 for _i, v in rows if j <= len(v) and v[j - 1] is not None and norm(v[j - 1]))
        if filled:
            skipped.append({'column': j, 'header': head.get(j, ''), 'filled': filled})
    # คอลัมน์ 5 ไม่มีหัวแต่มีตัวเลข เป็นเลขลำดับซ้ำของไฟล์ต้นทาง ไม่ใช่ข้อมูลของคน
    allowed_skip = {5}
    hard = [s for s in skipped if s['column'] not in allowed_skip]
    if hard:
        sys.exit('มีคอลัมน์ที่มีข้อมูลแต่ไม่ได้ถูกนำไปใช้: ' + json.dumps(hard, ensure_ascii=False))

    issues = []
    consultants = []
    registrations = []
    trimmed = 0          # ต้นทางมีช่องว่างหัว/ท้ายเกือบทุกช่อง นับรวมพอ ไม่ต้องจดทีละอัน
    dropped = []         # แถวที่ไม่ใช่คน เช่น บรรทัดสรุปท้ายตาราง

    # ข้อความสถานะที่ต้นทางพิมพ์ลงในช่องวันที่ ต้องเก็บไว้ ไม่ใช่ทิ้ง
    STATUS_IN_DATE = {'อยู่ระหว่างต่ออายุ', 'อยู่ระหว่างลาพัก'}

    for i, v in rows:
        def cell(c):
            return v[c - 1] if c <= len(v) else None

        qid = text(cell(8))
        if not qid:
            # บรรทัดท้ายตาราง เช่น "QC 147 คน อัพเดทวันที่ ..." ไม่ใช่คน
            summary = ' '.join(norm(x) for x in v if x is not None and norm(x))[:120]
            dropped.append({'row': i, 'content': summary})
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
                    issues.append({'qc_id': qid, 'field': key, 'issue': 'ค่า "-" แปลว่าไม่มี ส่งเป็นค่าว่าง'})
                    raw = None
            try:
                rec[key] = conv(raw)
            except ValueError as e:
                issues.append({'qc_id': qid, 'field': key, 'issue': str(e) + ' (ส่งเป็นข้อความตามต้นทาง)'})
                rec[key] = text(raw)

        # เลขบัตรประชาชน: ต้นทางใส่เว้นวรรคคั่น ตัดออกแล้วตรวจหลักสุดท้าย
        nid = rec.get('national_id')
        if nid:
            digits = re.sub(r'\D', '', nid)
            if len(digits) == 13:
                if not thai_id_ok(digits):
                    issues.append({'qc_id': qid, 'field': 'national_id',
                                   'issue': 'หลักตรวจสอบไม่ผ่าน (ส่งตามต้นทาง)'})
                rec['national_id'] = digits
            else:
                issues.append({'qc_id': qid, 'field': 'national_id',
                               'issue': 'ไม่ใช่ 13 หลัก (ส่งตามต้นทาง)'})

        # เบอร์โทร: ถ้าช่องถูกเก็บเป็นตัวเลข Excel ตัดเลข 0 หน้าทิ้ง ต้องเติมคืน
        # แล้วทำให้เหลือรูปแบบเดียวแบบเดียวกับทะเบียนผู้เยี่ยมสำรวจ ปลายทางจะได้เทียบกันได้
        if rec.get('phone'):
            if phone_was_number:
                rec['phone'] = '0' + rec['phone']
                issues.append({'qc_id': qid, 'field': 'phone',
                               'issue': 'Excel ตัดเลข 0 หน้าเบอร์ทิ้ง เติมคืนแล้ว'})
            d = re.sub(r'[\s-]', '', rec['phone'])
            if re.fullmatch(r'0\d{8,9}', d):
                rec['phone'] = d
            else:
                issues.append({'qc_id': qid, 'field': 'phone',
                               'issue': 'เบอร์โทรไม่ใช่รูปแบบเบอร์เดียว 9-10 หลัก (ส่งตามต้นทาง)'})
        # อีเมลเป็นตัวพิมพ์เล็กให้เหมือนกันทุกทะเบียน ไม่งั้นเทียบคนข้ามไฟล์ไม่ตรง
        if rec.get('email'):
            rec['email'] = norm(rec['email']).lower()

        # ── ประวัติต่ออายุ กางเป็นรายการ ──
        # เก็บเฉพาะของคนนี้ไว้ต่างหาก ห้ามไปไล่หาใน registrations ทั้งก้อน
        # (เลขทะเบียนซ้ำกันได้ จะหยิบของคนอื่นมาปน และยิ่งช้าเมื่อไฟล์โตขึ้น)
        mine = []
        for n, ce, cr in RENEWALS:
            rawe, rawr = cell(ce), cell(cr)
            note = None
            # ต้นทางพิมพ์สถานะลงในช่องวันที่ เช่น "อยู่ระหว่างต่ออายุ"
            # 32 คนในไฟล์นี้เป็นแบบนั้น ถ้าทิ้งไปจะกลายเป็นคนที่ไม่มีทะเบียนเลย
            for raw in (rawe, rawr):
                if isinstance(raw, str) and norm(raw) in STATUS_IN_DATE:
                    note = norm(raw)
            try:
                exp = date(rawe)
            except ValueError:
                exp = None
                if note is None:
                    issues.append({'qc_id': qid, 'field': 'renewal_' + str(n),
                                   'issue': 'วันหมดอายุไม่ใช่วันที่และไม่ใช่สถานะที่รู้จัก: ' + norm(rawe)})
            try:
                reg = date(rawr)
            except ValueError:
                reg = None
                if note is None:
                    issues.append({'qc_id': qid, 'field': 'renewal_' + str(n),
                                   'issue': 'วันขึ้นทะเบียนไม่ใช่วันที่และไม่ใช่สถานะที่รู้จัก: ' + norm(rawr)})
            if exp is None and reg is None and note is None:
                continue
            swapped = bool(exp and reg and exp < reg)
            if swapped:
                issues.append({'qc_id': qid, 'field': 'renewal_' + str(n),
                               'issue': 'วันหมดอายุมาก่อนวันขึ้นทะเบียน ต้นทางน่าจะกรอกสลับช่อง (ส่งตามต้นทาง)'})
            mine.append({'qc_id': qid, 'round': n, 'registered_date': reg,
                         'expire_date': exp, 'status_note': note,
                         'source_order_swapped': swapped})
        registrations.extend(mine)

        # รอบล่าสุด ใช้ตอบคำถาม "ยังไม่หมดอายุไหม" โดยไม่ต้องไล่ 8 ช่องเอง
        latest = max(mine, key=lambda r: r['round']) if mine else None
        rec['current_registered_date'] = latest['registered_date'] if latest else None
        rec['current_expire_date'] = latest['expire_date'] if latest else None
        rec['current_status'] = (latest['status_note'] or 'ปกติ') if latest else None
        rec['renewal_rounds'] = len(mine)

        consultants.append(rec)

    # เลขทะเบียนซ้ำได้ในไฟล์ต้นทาง ไม่ใช่เหตุให้หยุดแปลง แต่ปลายทางต้องรู้
    # ถ้า DS เอา qc_id ไป join เป็นคีย์หลักโดยไม่รู้ จำนวนแถวจะบานโดยไม่มีใครสังเกต
    seen = {}
    for r in consultants:
        seen[r['qc_id']] = seen.get(r['qc_id'], 0) + 1
    for dup_id, n in seen.items():
        if n > 1:
            issues.append({'qc_id': dup_id, 'field': 'qc_id',
                           'issue': 'เลขทะเบียนซ้ำ {} แถว ห้ามใช้เป็นคีย์หลักตอน join'.format(n)})

    out = {
        'source': {'file': src.replace('\\', '/').split('/')[-1], 'sheet': 'ทะเบียน QC',
                   'header_row': HEADER_ROW,
                   'converted_at': datetime.datetime.now(datetime.timezone.utc)
                                   .replace(microsecond=0).isoformat()},
        'skipped_columns': [{'column': 5, 'header': '(ไม่มีหัว)',
                             'reason': 'เลขลำดับซ้ำของไฟล์ต้นทาง ไม่ใช่ข้อมูลของบุคคล'}],
        'dropped_rows': dropped,
        'counts': {'consultants': len(consultants), 'registrations': len(registrations),
                   'trimmed_spaces': trimmed},
        'consultants': consultants,
        'registrations': registrations,
        'issues': issues,
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False)
    # พิมพ์แบบ ASCII ล้วน คอนโซล Windows ภาษาไทย (cp874) พิมพ์อักขระอย่าง "·" ไม่ได้
    print(json.dumps(out['counts'], ensure_ascii=True))
    print('issues', len(issues), 'dropped_rows', len(dropped))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('ใช้: python -I scripts/convert-qc.py <ไฟล์.xlsx> <ผลลัพธ์.json>')
    main(sys.argv[1], sys.argv[2])
