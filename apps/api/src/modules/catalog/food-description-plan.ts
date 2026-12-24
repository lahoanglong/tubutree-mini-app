import {
  claimsIn,
  composeDescriptionSections,
  DESCRIPTION_SECTION_KEYS,
  DESCRIPTION_SECTION_TITLES,
  normalizeCopyText,
  normalizePlainCopyText,
  parseDescriptionSections,
  splitSentences,
  type DescriptionFaq,
  type DescriptionSectionKey,
} from '@tubutree/shared-types';

/**
 * Mô tả 5 mục cho gian Chợ Deli (slug `cdl-`), THUẦN. Nguồn chỉ có hai: tên hàng (quy cách, cỡ, sơ chế, mã viết tắt) và cột Hướng dẫn bảo quản của ERP
 * (`Product.storage`) khi có. Mục không có nguồn thì bỏ; còn dưới 2 mục thì không soạn, vì `parseDescriptionSections` cần 2 đề mục.
 * Mô tả cũ KHÔNG phải nguồn: script 17/12 sinh nó từ câu mẫu theo nhóm hàng (xem `isTemplateDescription`).
 * Giờ giao không viết vào đây: ô Khung giao của trang sản phẩm đã nói, theo giờ chốt trong cấu hình.
 */
export interface FoodDescriptionRow {
  id: string;
  slug: string;
  sku: string | null;
  name: string;
  description: string;
  shortDesc: string | null;
  /** Hướng dẫn bảo quản từ ERP; thiếu thì bỏ mục Bảo quản. */
  storage?: string | null;
}

export interface FoodDraft {
  /** Rỗng khi không đủ nguồn. */
  text: string;
  /** Số tính ra từ tên (cân mỗi con, tổng thùng), để bộ kiểm phân biệt với số bịa. */
  derived: string[];
  /** Lý do không soạn dù tên có số liệu: tên tự mâu thuẫn. */
  conflict: string | null;
  /** Câu trong cột bảo quản ERP bị bộ chặn bỏ. */
  dropped: string[];
}

const NUM = '(\\d+(?:[.,]\\d+)?)';
const word = (body: string, flags = 'iu') => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, flags);

const toNum = (s: string): number => Number(s.replace(',', '.'));
const vi = (n: number): string => String(Math.round(n * 1000) / 1000).replace('.', ',');
/** Cân mỗi con chia ra từ số con một kg: làm tròn 5g từ 100g trở lên. */
const roundGram = (g: number): number => (g >= 100 ? Math.round(g / 5) * 5 : Math.round(g));
const range = (a: string, b: string | null): string => (b === null || a === b ? a : `${a}–${b}`);

interface Amount {
  value: number;
  unit: 'g' | 'ml';
  label: string;
}
function amount(value: string, unit: string): Amount {
  const n = toNum(value);
  const u = unit.toLowerCase();
  if (u === 'kg') return { value: n * 1000, unit: 'g', label: `${vi(n)}kg` };
  if (u === 'ml') return { value: n, unit: 'ml', label: `${vi(n)}ml` };
  if (u === 'l' || u === 'lít') return { value: n * 1000, unit: 'ml', label: `${vi(n)} lít` };
  return { value: n, unit: 'g', label: `${vi(n)}g` };
}
function totalLabel(a: Amount, count: number): string {
  const t = a.value * count;
  if (t < 1000) return `${vi(t)}${a.unit}`;
  return a.unit === 'g' ? `${vi(t / 1000)}kg` : `${vi(t / 1000)} lít`;
}

const AMOUNT = new RegExp(`(?<![\\d.,])${NUM}\\s*(kg|gr|g|ml|lít|l)(?!\\p{L})`, 'giu');
const UNIT_SUFFIX = /\(\s*(kg|thùng|túi|vĩ|vỉ|trái|bó|hủ|lít)\s*\)\s*$/iu;
const CARTON = /(\d+)\s*(chai|gói|can|hộp|lon|ly|tô|khay|hủ|xô|tuýp|túi|lốc|ống)\s*\/\s*thùng/iu;
const INNER = new RegExp(`(\\d+)\\s*gói\\s*x\\s*${NUM}\\s*g(?!\\p{L})`, 'iu');
const INNER_PIECES = /hộp\s*(\d+)\s*cái/iu;
const STAR = new RegExp(`${NUM}\\s*(gr|g)\\s*\\*\\s*(\\d+)`, 'iu');
const PER_KG = new RegExp(`(?<![\\d.,])${NUM}\\s*(?:[-~–]\\s*${NUM}\\s*)?(con|c|củ|trái)\\s*/\\s*kg`, 'iu');
const EACH = new RegExp(`(>)?\\s*(?<![\\d.,])${NUM}\\s*(kg|gr|g)?\\s*(?:[-~–]\\s*${NUM}\\s*(kg|gr|g)\\s*)?/\\s*(con|c|miếng|trái|bó)(?!\\p{L})`, 'iu');
const EGG_SIZE = new RegExp(`size\\s*${NUM}\\s*-\\s*${NUM}\\s*gr?(?!\\p{L})`, 'iu');
const EGG_TRAY = /(\d+)\s*trứng\s*\/\s*v[ĩỉ]|v[ĩỉ]\s*(\d+)\s*quả/iu;
const PACK_AFTER = new RegExp(`${NUM}\\s*(kg|gr|g)\\s*/\\s*(túi|hộp|vĩ|vỉ)(?!\\p{L})`, 'iu');
const PACK_BEFORE = new RegExp(`(?<!\\p{L})(túi|thùng|bao)(?:\\s+hút)?\\s*${NUM}\\s*(?:-\\s*${NUM}\\s*)?(kg|gr|g)(?!\\p{L})`, 'iu');

/** HN, BN, GN đứng đầu tên: heo, bò, gà vịt "nóng" = hàng tươi, không cấp đông (bảng mã tên món của ERP). HS là hải sản, không nói tươi hay đông. */
const FRESH_CODE = /^(?:HN|BN|GN)\s*,/u;

const PREP: readonly (readonly [RegExp, string])[] = [
  [new RegExp(`${word('LS', 'u').source}|${word('làm sạch').source}`, 'u'), 'đã làm sạch'],
  [new RegExp(`${word('K[đĐ]', 'u').source}|${word('không đầu').source}`, 'u'), 'bỏ đầu'],
  [word('phile'), 'phi lê'],
  [word('rút xương'), 'đã rút xương'],
  [word('rút sườn'), 'đã rút sườn'],
  [word('tháo khớp'), 'đã tháo khớp'],
  [word('cắt sát eo'), 'cắt sát eo'],
  [word('không da'), 'không da'],
  [word('còn da|có da'), 'còn da'],
  [word('nguyên con'), 'nguyên con'],
  [word('nguyên vỏ'), 'còn nguyên vỏ'],
  [word('nguyên củ'), 'nguyên củ'],
  [word('còn rễ'), 'còn rễ'],
  [word('gọt vỏ'), 'đã gọt vỏ'],
  [word('lột vỏ'), 'đã lột vỏ'],
  [word('lột(?! vỏ)'), 'đã lột sẵn'],
  [word('tách vỏ'), 'đã tách vỏ'],
  [word('tách hạt'), 'đã tách hạt'],
  // Tên hàng ERP viết cả hai kiểu dấu. `[y]`, `[e]`, `[a]` ở các mẫu của tệp này nhận kiểu cũ mà không vướng diacritics-style.spec.
  [word('tách nh(?:ụ[y]|uỵ)'), 'đã tách nhuỵ'],
  [word('lặt cuống'), 'đã lặt cuống'],
  [word('lặt lá'), 'đã lặt lá'],
  [word('cắt sẵn'), 'cắt sẵn'],
  [word('muối sẵn'), 'muối sẵn'],
  [word('phi sẵn'), 'phi sẵn'],
  [word('bào sợi'), 'đã bào sợi'],
  [word('bào(?! (?:sợi|ngư))'), 'đã bào'],
  [word('xay nhuyễn'), 'đã xay nhuyễn'],
  [word('(?<!để )xay(?! nhuyễn)'), 'đã xay'],
  [word('chưa rang'), 'chưa rang'],
  [word('(?<!chưa )rang'), 'đã rang'],
  [word('luộc'), 'đã luộc'],
  [word('sống dập đá'), 'hàng sống dập đá'],
  [word('(?<!sống )dập đá'), 'dập đá'],
  [word('đông lạnh'), 'hàng đông lạnh'],
  [/(?<!\p{L})khô(?=\s*(?:,|$))/iu, 'hàng khô'],
];

const USAGE: readonly (readonly [RegExp, string])[] = [
  [word('để xào'), 'Dùng để xào.'],
  [word('để xay'), 'Dùng để xay.'],
  [word('ép nước'), 'Dùng để ép nước.'],
  [word('chuyên phở'), 'Dùng cho món phở.'],
  [word('nấu phở'), 'Dùng để nấu phở.'],
  [word('trộn salad'), 'Dùng để trộn salad.'],
  [word('làm bánh'), 'Dùng để làm bánh.'],
];

/** Danh sách loại trong ngoặc. Chữ viết tắt không rõ nghĩa ("TCC", "HS"), dấu "..." hay lỗi gõ thì bỏ cả danh sách, không đoán. */
function varieties(name: string): string | null {
  for (const m of name.matchAll(/\(([^()]*,[^()]*)\)/gu)) {
    const parts = m[1]!.split(',').map((x) => x.trim());
    const unclear = (x: string) => !x || /(?<!\p{L})\p{Lu}{2,}(?!\p{L})/u.test(x) || /\.{2}|đặt biệt/iu.test(x);
    return parts.some(unclear) ? null : parts.join(', ');
  }
  return null;
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function draftFoodDescription(rawName: string, opts: { storage?: string | null } = {}): FoodDraft {
  const out: FoodDraft = { text: '', derived: [], conflict: null, dropped: [] };
  // "1kg2" là 1,2kg.
  const full = rawName.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/(\d)\s*kg(\d)(?!\d)/giu, '$1.$2kg');
  const suffix = UNIT_SUFFIX.exec(full);
  const unit = suffix ? suffix[1]!.toLowerCase().replace('vĩ', 'vỉ') : null;
  const name = (suffix ? full.slice(0, suffix.index) : full).trim();

  const lines: string[] = [];
  const faq: DescriptionFaq[] = [];
  const derive = (s: string): string => {
    out.derived.push(s);
    return s;
  };

  if (FRESH_CODE.test(name) && !word('đông lạnh|luộc').test(name)) lines.push('Hàng tươi, không cấp đông.');

  const carton = CARTON.exec(name);
  const star = STAR.exec(name);
  const whole = unit === 'thùng' ? 'bán nguyên thùng' : null;
  let packNoun: string | null = null;
  if (carton) {
    const count = Number(carton[1]);
    const noun = carton[2]!.toLowerCase();
    const head = name.slice(0, carton.index).replace(/\([^()]*\)/gu, ' ');
    const inner = INNER.exec(head);
    const pieces = INNER_PIECES.exec(head);
    let each: Amount | null = null;
    let what: string | null = null;
    if (inner) what = `mỗi ${noun} ${inner[1]} gói, mỗi gói ${amount(inner[2]!, 'g').label}`;
    else if (pieces && noun === 'hộp') what = `mỗi hộp ${pieces[1]} cái`;
    else {
      const amounts = [...head.matchAll(AMOUNT)].map((m) => amount(m[1]!, m[2]!));
      const labels = [...new Set(amounts.map((a) => a.label))];
      if (labels.length > 1) return { ...out, conflict: `Tên ghi hai mức khác nhau: ${labels.join(' và ')}` };
      const only = amounts[0];
      if (only && noun === 'lốc') what = `loại ${only.label}`;
      else if (only) {
        each = only;
        what = `mỗi ${noun} ${only.label}`;
      }
    }
    lines.push(`${capitalize([what, whole].filter(Boolean).join(', ') || `bán theo thùng`)}.`);
    faq.push({ q: `Một thùng có bao nhiêu ${noun}?`, a: `${count} ${noun}${each ? `, tổng ${derive(totalLabel(each, count))}` : ''}.` });
    packNoun = 'thùng';
  } else if (star) {
    const each = amount(star[1]!, star[2]!);
    const count = Number(star[3]);
    lines.push(`${capitalize([`mỗi phần ${each.label}`, whole].filter(Boolean).join(', '))}.`);
    faq.push({ q: 'Một thùng có bao nhiêu phần?', a: `${count} phần, tổng ${derive(totalLabel(each, count))}.` });
    packNoun = 'thùng';
  } else {
    const after = PACK_AFTER.exec(name);
    const before = PACK_BEFORE.exec(name);
    if (after) {
      packNoun = after[3]!.toLowerCase().replace('vĩ', 'vỉ');
      lines.push(`Mỗi ${packNoun} ${amount(after[1]!, after[2]!).label}.`);
    } else if (before) {
      packNoun = before[1]!.toLowerCase();
      const hi = amount(before[3] ?? before[2]!, before[4]!).label;
      lines.push(`Mỗi ${packNoun} ${before[3] ? `${vi(toNum(before[2]!))}–` : ''}${hi}.`);
    }
  }

  const prep = carton ? [] : PREP.filter(([re]) => re.test(name)).map(([, text]) => text);
  if (prep.length > 0) lines.push(`${capitalize(prep.join(', '))}.`);

  const perKg = PER_KG.exec(name);
  const each = perKg ? null : EACH.exec(name);
  const egg = /^trứng/iu.test(name) ? EGG_SIZE.exec(name) : null;
  if (perKg) {
    const noun = perKg[3]!.toLowerCase() === 'c' ? 'con' : perKg[3]!.toLowerCase();
    const few = toNum(perKg[1]!);
    const many = perKg[2] ? toNum(perKg[2]) : few;
    lines.push(`Mỗi ${noun} khoảng ${range(derive(vi(roundGram(1000 / many))), many === few ? null : derive(vi(roundGram(1000 / few))))}g.`);
    faq.push({ q: `Một kg được mấy ${noun}?`, a: `Khoảng ${range(vi(few), many === few ? null : vi(many))} ${noun}.` });
  } else if (each) {
    const [, over, a, unitA, b, unitB, rawNoun] = each;
    // "300gr-400gr/c" của phần đùi, cánh là một cái, không phải một con.
    const noun = rawNoun!.toLowerCase() !== 'c' ? rawNoun!.toLowerCase() : /đùi|cánh/iu.test(name) ? 'cái' : 'con';
    const hiUnit = (b ? unitB : unitA)?.toLowerCase().replace('gr', 'g');
    const loUnit = (unitA?.toLowerCase().replace('gr', 'g') ?? hiUnit) as string | undefined;
    if (hiUnit && loUnit === hiUnit && (!b || toNum(a!) < toNum(b))) {
      faq.push({ q: `Mỗi ${noun} nặng bao nhiêu?`, a: `${over ? 'Trên' : 'Khoảng'} ${range(vi(toNum(a!)), b ? vi(toNum(b)) : null)}${hiUnit}.` });
    }
  }
  if (egg) lines.push(`Mỗi quả khoảng ${vi(toNum(egg[1]!))}–${vi(toNum(egg[2]!))}g.`);
  const tray = EGG_TRAY.exec(name);
  if (tray) faq.push({ q: 'Một vỉ có bao nhiêu quả?', a: `${tray[1] ?? tray[2]} quả.` });

  const kinds = carton ? varieties(name) : null;
  if (kinds) lines.push(`Các loại: ${kinds}.`);

  if (unit === 'kg' && packNoun) return { ...out, conflict: `Tên vừa ghi quy cách ${packNoun} vừa tính theo kg` };
  if (unit === 'kg' && new RegExp(`${NUM}\\s*(?:kg|gr|g)\\s*/\\s*cục`, 'iu').test(name)) return { ...out, conflict: 'Tên vừa ghi cân mỗi cục vừa tính theo kg' };
  // Đã có câu "một kg được mấy con" thì đơn vị kg đã rõ. Quy cách khác đơn vị bán ("25 Kg/can (Thùng)") thì không biết một thùng mấy can.
  if (unit && !perKg && !carton && !star && (packNoun === null || packNoun === unit) && !(unit === 'thùng' && /\/\s*can|\/\s*gói|\/\s*hộp/iu.test(name))) {
    faq.push({ q: 'Giá tính theo đơn vị nào?', a: `Giá tính cho 1 ${unit}.` });
  }

  const protein = /(\d+)\s*độ đạm/iu.exec(name);
  if (protein) lines.push(`Độ đạm: ${protein[1]}.`);
  if (word('không đường').test(name)) lines.push('Không đường.');
  else if (word('có đường').test(name)) lines.push('Có đường.');
  // Độ đạm, đường và cách dùng nằm trong Điểm nổi bật chứ không mở mục riêng: đề mục Thành phần có chữ "Chứng nhận an toàn", còn mục Hướng dẫn sử dụng
  // làm trang sản phẩm tự thêm "Hạn dùng: In trên bao bì" (`pdpQuickSpecs`), sai với thịt, rau cân ký.
  const usage = USAGE.find(([re]) => re.test(name))?.[1];
  if (usage) lines.push(usage);

  const storage = erpStorage(opts.storage);
  out.dropped.push(...storage.dropped);
  const text = composeDescriptionSections({ highlights: lines.join('\n'), storage: storage.lines.join('\n'), faq });
  return parseDescriptionSections(text) ? { ...out, text } : { ...out, derived: [] };
}

/** Ghi chú cho kho hay mua hàng lẫn trong cột ERP, cùng ý với `looksInternalOnly` bên ERP. */
const INTERNAL_NOTE = word('ncc|nhà cung cấp|giá vốn|hao hụt|wo|đặt trước|nội bộ|qc|soạn hàng|nhập kho|xuất kho|tồn kho|chợ đầu mối|thu mua|po|không đạt|trả (?:lại )?hàng|cảnh báo');
/** Dấu trừ đứng trước chữ số là nhiệt độ âm ("-18°C"), không phải gạch đầu dòng. */
const BULLET = /^(?:#+|[-+•*·–]+)(?:\s+|(?=[^\d\s]))/;

/** Cột bảo quản của ERP lấy từ sheet nên có thể nhiều dòng, có gạch đầu dòng. Giữ nguyên chữ từng dòng; bỏ ghi chú nội bộ và câu có tuyên bố. */
function erpStorage(raw: string | null | undefined): { lines: string[]; dropped: string[] } {
  const out = { lines: [] as string[], dropped: [] as string[] };
  let header = '';
  for (const l of normalizeCopyText(raw ?? '').split('\n')) {
    const line = l.trim().replace(BULLET, '').trim();
    if (!line) continue;
    if (line.endsWith(':')) {
      header = `${line} `;
      continue;
    }
    const full = header + line;
    header = '';
    // "- 18°C": không rõ là gạch đầu dòng hay âm 18 độ.
    if (INTERNAL_NOTE.test(full) || /^[-–]\s+\d+\s*°/.test(l.trim())) {
      out.dropped.push(full);
      continue;
    }
    const sentences = splitSentences(full).map((s) => s.trim()).filter(Boolean);
    const kept = sentences.filter((s) => claimProblems(s).length === 0);
    out.dropped.push(...sentences.filter((s) => !kept.includes(s)));
    if (kept.length > 0) out.lines.push(kept.join(' '));
  }
  return out;
}

export type FoodProblemCode = 'suc-khoe' | 'chung-nhan' | 'nguon-goc' | 'han-dung' | 'so-la' | 'muc-rong' | 'thieu-muc' | 'de-muc-la';
export interface FoodDescriptionProblem {
  code: FoodProblemCode;
  detail: string;
}

/** Hứa hẹn sức khoẻ hay gặp ở đồ ăn mà `MEDICAL_CLAIMS` (viết cho mỹ phẩm, tẩy rửa) chưa có. */
const HEALTH = /khoẻ|khỏ[e]|giàu \p{L}|bổ dưỡng|bồi bổ|bổ máu|(?<!\p{L})mát gan|thanh nhiệt|giải nhiệt|giải độc|thanh lọc|tăng cường|đề kháng|miễn dịch|tim mạch|tiêu hoá|tiêu hó[a]|huyết áp|cholesterol|giảm cân|giữ dáng|đẹp da|chống lão hoá|chống lão hó[a]|chống oxy|vitamin|collagen|dinh dưỡng|lành mạnh|tốt cho/iu;
const ORIGIN = /nguồn gốc|xuất xứ|nhập khẩu|chính hãng|nhà vườn|nông trại|trang trại|vùng nguyên liệu|thu hoạch|đánh bắt|đà lạt|phú quốc|lý sơn|sản xuất (?:tại|ở)|hàng (?:nhật|hàn|thái|mỹ|úc|pháp|đức|trung quốc|việt|ngoại)(?!\p{L})|vietgap|globalgap/iu;
const NO_ADDITIVE = /không (?:có |chứa |dùng )?(?:chất|hoá chất|hó[a] chất|phụ gia)|hữu cơ|organic/iu;
const SHELF_LIFE = /hạn (?:sử )?dùng|dùng (?:\p{L}+ ){0,3}trong|để được|(?<!\p{L})(?:một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|vài) (?:ngày|giờ|tuần|tháng|năm)(?!\p{L})|°\s*c|(?<!\p{L})độ c(?!\p{L})|\d\s*(?:ngày|giờ|tuần|tháng|năm)(?!\p{L})/iu;

function claimProblems(text: string): FoodDescriptionProblem[] {
  const out: FoodDescriptionProblem[] = [];
  const claims = claimsIn(text, 'strict');
  const health = HEALTH.exec(text);
  if (health || claims.includes('medical')) out.push({ code: 'suc-khoe', detail: health?.[0] ?? 'công dụng y tế' });
  const additive = NO_ADDITIVE.exec(text);
  if (additive || claims.some((c) => c !== 'medical')) out.push({ code: 'chung-nhan', detail: additive?.[0] ?? claims.join(', ') });
  const origin = ORIGIN.exec(text);
  if (origin) out.push({ code: 'nguon-goc', detail: origin[0] });
  return out;
}

const numbersIn = (s: string): number[] => [...s.normalize('NFC').replace(/(\d)\s*kg(\d)(?!\d)/giu, '$1.$2kg').matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => toNum(m[0]));

interface FoodSource {
  name: string;
  storage?: string | null;
  derived: readonly string[];
}

/** Soát chữ không kể cấu trúc: tuyên bố, hạn dùng, số lạ. Dòng chép nguyên từ cột bảo quản ERP được nói nhiệt độ và số ngày. */
function wordingProblems(body: string, source: FoodSource): FoodDescriptionProblem[] {
  const out = claimProblems(body);
  const fromErp = new Set(erpStorage(source.storage).lines);
  const own = body.split('\n').filter((l) => !fromErp.has(l.trim())).join('\n');
  const shelf = SHELF_LIFE.exec(own);
  if (shelf) out.push({ code: 'han-dung', detail: shelf[0] });
  const known = new Set([1, ...numbersIn(source.name), ...source.derived.flatMap(numbersIn)]);
  const strange = numbersIn(own).filter((n) => !known.has(n));
  if (strange.length > 0) out.push({ code: 'so-la', detail: strange.join(', ') });
  return out;
}

const STANDARD_TITLES: ReadonlySet<string> = new Set(Object.values(DESCRIPTION_SECTION_TITLES));

/**
 * Cửa cuối trước khi ghi: chặn mục rỗng, hứa sức khoẻ, chứng nhận, nguồn gốc, hạn dùng và mọi con số không có trong nguồn. Rỗng = đạt.
 * Danh sách từ cấm không thể đủ cho chữ người sửa tay, nên `approvedFoodWrites` còn đòi cờ riêng khi chữ khác bản máy soạn.
 */
export function checkFoodDescription(raw: string, source: FoodSource): FoodDescriptionProblem[] {
  const out: FoodDescriptionProblem[] = [];
  const text = normalizePlainCopyText(raw);
  const sections = parseDescriptionSections(text);
  const chunks = text.split(/^##\s+/m).slice(1);
  for (const c of chunks) {
    const [title = '', ...body] = c.split('\n');
    if (!/[\p{L}\d]/u.test(body.join(''))) out.push({ code: 'muc-rong', detail: title.trim() });
  }
  const isHeading = (l: string) => /^\s*#/.test(l);
  const isStandard = (l: string) => STANDARD_TITLES.has(l.replace(/^##\s+/, '').trim());
  const lines = text.split('\n');
  const foreign = lines.filter((l) => isHeading(l) && !isStandard(l));
  if (foreign.length > 0) out.push({ code: 'de-muc-la', detail: foreign.join(', ') });
  const asked = (text.match(/^Hỏi\s*:/gim) ?? []).length;
  if (sections && asked !== sections.faq.length) out.push({ code: 'muc-rong', detail: 'câu hỏi thiếu câu đáp' });
  const filled = sections ? DESCRIPTION_SECTION_KEYS.filter((k) => sections[k].length > 0).length : 0;
  if (filled < 2) out.push({ code: 'thieu-muc', detail: `có ${filled} mục` });

  // Tên đề mục chuẩn có chữ "Chứng nhận an toàn" nên phải bỏ trước khi tìm tuyên bố.
  out.push(...wordingProblems(lines.filter((l) => !isHeading(l) || !isStandard(l)).join('\n'), source));
  return out;
}

/** Thân câu của hai script sinh mô tả hàng loạt (Top-200 ngày 16/12, 793 món ngày 17/12), không kèm nhãn đầu dòng. */
const TEMPLATE_BODIES: ReadonlySet<string> = new Set([
  'Tuyển chọn tươi mỗi sáng từ nguồn hải sản sạch Chợ Deli, thịt chắc ngọt tự nhiên, sơ chế gọn sạch.',
  'Bảo quản ngăn mát 0–4°C dùng ngon nhất trong 24 giờ, hoặc cấp đông -18°C giữ độ ngọt tươi đến 7 ngày.',
  'Hấp gừng sả, nướng mọi, áp chảo bơ tỏi, nấu canh chua hoặc lẩu hải sản.',
  'Nguồn thịt tươi mỗi ngày đạt chuẩn vệ sinh an toàn thực phẩm, không chất bảo quản, cắt đóng khay sạch sẽ.',
  'Bảo quản ngăn mát 0–4°C dùng trong 1–2 ngày hoặc ngăn đông -18°C dùng trong 14 ngày.',
  'Kho tiêu, nướng mật ong, chiên giòn, áp chảo, hầm rau củ hoặc xào đậm vị.',
  'Trứng mới thu hoạch mỗi ngày, lòng đỏ đậm béo bùi, vỏ sạch đóng vỉ chống vỡ an toàn.',
  'Bảo quản nơi thoáng mát hoặc ngăn mát tủ lạnh 6–10°C dùng ngon nhất trong 14 ngày.',
  'Ốp la, luộc lòng đào, chiên hành, kho thịt tàu hoặc làm bánh.',
  'Tuyển chọn độ chín vừa tới, vị ngọt thanh tự nhiên, vận chuyển mát giữ trọn độ tươi giòn.',
  'Bảo quản ngăn mát 4–8°C (riêng chuối/xoài xanh để thoáng mát đến khi chín tới).',
  'Ăn tươi trực tiếp, ép nước, làm sinh tố hoặc salad trái cây.',
  'Hàng chính hãng nguồn gốc rõ ràng từ kho Chợ Deli (chuyên cung cấp cho nhà hàng & quán ăn TP.HCM), date mới liên tục.',
  'Bảo quản nơi khô ráo, thoáng mát, tránh ánh nắng trực tiếp; đậy kín sau khi mở nắp.',
  'Dùng trực tiếp cho chế biến bữa cơm gia đình hoặc pha chế tiện lợi mỗi ngày.',
  'Thu hoạch mới mỗi ngày từ nhà vườn Đà Lạt & vùng nguyên liệu sạch, nhặt gọn tươi xanh không dập úa.',
  'Giữ trong túi/hộp thoáng khí ở ngăn rau củ 4–8°C, rửa sạch ngay trước khi nấu để giữ độ giòn ngọt.',
  'Luộc chấm kho quẹt, xào tỏi lửa lớn, nấu canh thanh nhiệt hoặc trộn salad.',
  'Đổi trả nhanh trong ngày nếu sản phẩm không đúng độ tươi cam kết.',
  'Bảo quản ngăn mát 0–4°C dùng trong 24h, hoặc cấp đông -18°C giữ trọn độ ngọt tươi đến 7 ngày.',
  'Hấp sả gừng, nướng mọi, xào tỏi bơ, nấu lẩu hoặc canh chua thanh mát.',
  'Tuyển chọn tươi mỗi sáng từ nguồn hải sản sạch Chợ Deli, thịt chắc ngọt tự nhiên, sơ chế sạch sẽ.',
  'Kho tiêu, chiên giòn, nướng mật ong, áp chảo, hầm rau củ hoặc xào đậm vị cho bữa cơm gia đình.',
  'Thịt tươi đạt chuẩn vệ sinh an toàn thực phẩm, không chất bảo quản, cắt đóng khay gọn sạch chuẩn bếp nhà.',
  'Bảo quản nơi khô thoáng mát hoặc ngăn mát tủ lạnh (6–10°C) dùng ngon nhất trong 14 ngày.',
  'Ốp la bữa sáng, chiên hành, luộc lòng đào, kho thịt tàu hoặc làm bánh.',
  'Trứng mới thu hoạch mỗi ngày, lòng đỏ đậm màu béo bùi, vỏ sạch đóng vỉ chống vỡ an toàn.',
  'Bảo quản ngăn mát tủ lạnh 4–8°C (trừ chuối/xoài xanh để ngoài thoáng mát đến khi chín tới).',
  'Ăn tươi trực tiếp, ép nước, làm sinh tố, salad trái cây hoặc tráng miệng lành mạnh mỗi ngày.',
  'Trái cây tuyển chọn độ chín vừa tới, vị ngọt thanh tự nhiên, giao mát giữ trọn độ tươi giòn.',
  'Giữ trong túi/hộp thoáng khí ở ngăn rau củ 4–8°C, rửa sạch ngay trước khi chế biến để giữ độ giòn.',
  'Luộc chấm kho quẹt, xào tỏi lửa lớn, nấu canh thanh nhiệt hoặc làm salad tươi giòn.',
  'Thu hoạch mới mỗi ngày từ nhà vườn Đà Lạt & vùng nguyên liệu chuẩn sạch, nhặt gọn tươi xanh.',
]);
const TEMPLATE_LABEL = /^•\s*(?:Điểm nổi bật|Đặc điểm nổi bật|Quy cách & Giao hàng|Hướng dẫn bảo quản|Gợi ý chế biến|Gợi ý món ngon|Cam kết chất lượng)\s*:\s*/u;
const TEMPLATE_DELIVERY = /\. Đặt (?:trước 21:00 )?hôm nay, giao tươi tận nhà ngày mai \(D\+1\) tại nội thành TP\.HCM\.$/u;

/** Mô tả rỗng, hoặc mọi dòng đều là câu mẫu. Có một dòng lạ thì coi là chữ người viết và không ghi đè. */
export function isTemplateDescription(raw: string): boolean {
  const lines = raw.normalize('NFC').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.every((l) => {
    const body = l.replace(TEMPLATE_LABEL, '');
    return body !== l && (TEMPLATE_BODIES.has(body) || TEMPLATE_DELIVERY.test(body));
  });
}

/** Mô tả ngắn sau khi soạn: câu mẫu ("… Chợ Deli — <câu mẫu>") thì null, vì chép Điểm nổi bật sang sẽ hiện hai lần trên trang; chữ người viết thì giữ. */
function keptShortDesc(shortDesc: string | null): string | null {
  const m = /^[^—\n]+ Chợ Deli — ([^\n]+)$/u.exec((shortDesc ?? '').normalize('NFC').trim());
  return !shortDesc?.trim() || (m && TEMPLATE_BODIES.has(m[1]!)) ? null : shortDesc;
}

/** `du`: đủ 5 mục. `thieu`: có 2–4 mục có nguồn. `khong-du-nguon`: để trống. `giu-nguyen`: chữ người viết, không đụng. */
export type FoodDescriptionStatus = 'du' | 'thieu' | 'khong-du-nguon' | 'giu-nguyen';
interface FoodCopy {
  shortDesc: string | null;
  description: string;
}
export interface FoodDescriptionItem {
  id: string;
  slug: string;
  sku: string | null;
  name: string;
  storage: string | null;
  status: FoodDescriptionStatus;
  missing: DescriptionSectionKey[];
  before: FoodCopy;
  after: FoodCopy;
  changed: boolean;
  conflict: string | null;
  dropped: string[];
}

/**
 * Gắn cột bảo quản của ERP theo SKU: `CDL-<Product.id>` (bộ đồng bộ đối tác ghi) hoặc `CDL-` + 8 ký tự cuối của id (lần nhập đầu).
 * Trùng đuôi thì không biết là món nào, nên không gắn.
 */
export function attachErpStorage(rows: readonly FoodDescriptionRow[], erp: readonly { id: string; storage: string | null }[]): FoodDescriptionRow[] {
  const bySku = new Map<string, string | null>();
  for (const p of erp) {
    const sku = `CDL-${p.id.slice(-8).toUpperCase()}`;
    bySku.set(sku, bySku.has(sku) ? null : p.storage);
    bySku.set(`CDL-${p.id.toUpperCase()}`, p.storage);
  }
  return rows.map((r) => ({ ...r, storage: (r.sku && bySku.get(r.sku.toUpperCase())) || null }));
}

/**
 * Những dòng được ghi từ tệp chủ đã duyệt. Kiểm lại từng món vì chữ có thể được sửa tay lúc duyệt; một món sai thì ném lỗi, không ghi món nào.
 * `clearEmpty`: cho phép xoá câu mẫu ở món không đủ nguồn (trang không còn khối mô tả). `allowEdited`: cho phép chữ khác bản máy soạn; chữ đó vẫn qua
 * bộ kiểm, nhưng người đặt cờ phải tự đọc lại vì bộ kiểm chỉ bắt được từ đã biết.
 */
export function approvedFoodWrites(items: readonly FoodDescriptionItem[], opts: { clearEmpty: boolean; allowEdited: boolean }): FoodDescriptionItem[] {
  const todo = items.filter((i) => i.changed && i.status !== 'giu-nguyen' && (i.after.description !== '' || opts.clearEmpty));
  const bad: string[] = [];
  for (const i of todo) {
    if (!i.slug.startsWith('cdl-')) bad.push(`${i.slug}: không phải món cdl-`);
    const { text, derived } = draftFoodDescription(i.name, { storage: i.storage });
    const source: FoodSource = { name: i.name, storage: i.storage, derived };
    const problems = i.after.description === '' ? [] : checkFoodDescription(i.after.description, source);
    const shortEdited = i.after.shortDesc !== keptShortDesc(i.before.shortDesc);
    if (shortEdited && i.after.shortDesc) problems.push(...wordingProblems(normalizePlainCopyText(i.after.shortDesc), source));
    if (!opts.allowEdited && (shortEdited || i.after.description !== text)) bad.push(`${i.slug}: chữ đã sửa tay, khác bản máy soạn`);
    if (problems.length > 0) bad.push(`${i.slug}: ${problems.map((p) => `${p.code} (${p.detail})`).join('; ')}`);
  }
  if (bad.length > 0) throw new Error(`Tệp duyệt có ${bad.length} món không qua bộ kiểm, chưa ghi gì:\n${bad.join('\n')}`);
  return todo;
}

/** Bản lùi của một tệp đã ghi: trả chữ cũ cho mọi món đã đổi. Không qua bộ kiểm vì chữ cũ chính là câu mẫu; chỉ khớp khi DB còn đúng chữ đã ghi. */
export function foodRollbackWrites(items: readonly FoodDescriptionItem[]): Pick<FoodDescriptionItem, 'id' | 'slug' | 'name' | 'before' | 'after'>[] {
  return items.filter((i) => i.changed && i.slug.startsWith('cdl-')).map((i) => ({ id: i.id, slug: i.slug, name: i.name, before: i.after, after: i.before }));
}

export interface FoodDescriptionPlan {
  items: FoodDescriptionItem[];
  counts: { total: number; du: number; thieu: number; khongDuNguon: number; giuNguyen: number };
}

export function planFoodDescriptions(rows: readonly FoodDescriptionRow[]): FoodDescriptionPlan {
  const items = rows.map((r): FoodDescriptionItem => {
    const before: FoodCopy = { shortDesc: r.shortDesc, description: r.description };
    const base = { id: r.id, slug: r.slug, sku: r.sku, name: r.name, storage: r.storage ?? null, before };
    const missingOf = (text: string): DescriptionSectionKey[] => {
      const s = parseDescriptionSections(text);
      return DESCRIPTION_SECTION_KEYS.filter((k) => !s || s[k].length === 0);
    };
    const draft = draftFoodDescription(r.name, { storage: r.storage });
    const ours = isTemplateDescription(r.description) || r.description === draft.text || r.description === draftFoodDescription(r.name).text;
    if (!ours) return { ...base, status: 'giu-nguyen', missing: missingOf(r.description), after: before, changed: false, conflict: null, dropped: [] };

    if (draft.text) {
      const problems = checkFoodDescription(draft.text, { name: r.name, storage: r.storage, derived: draft.derived });
      if (problems.length > 0) throw new Error(`Bản soạn của ${r.slug} không qua bộ kiểm: ${problems.map((p) => `${p.code} (${p.detail})`).join('; ')}`);
    }
    const after: FoodCopy = { shortDesc: keptShortDesc(r.shortDesc), description: draft.text };
    const missing = missingOf(draft.text);
    return {
      ...base,
      status: draft.text === '' ? 'khong-du-nguon' : missing.length === 0 ? 'du' : 'thieu',
      missing,
      after,
      changed: after.description !== before.description || after.shortDesc !== before.shortDesc,
      conflict: draft.conflict,
      dropped: draft.dropped,
    };
  });
  const n = (s: FoodDescriptionStatus) => items.filter((i) => i.status === s).length;
  return { items, counts: { total: items.length, du: n('du'), thieu: n('thieu'), khongDuNguon: n('khong-du-nguon'), giuNguyen: n('giu-nguyen') } };
}
