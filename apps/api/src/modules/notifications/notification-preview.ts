import { TEMPLATE_VARIABLES, VARIABLE_LABELS, templateVariableProblem } from './notification-variables';

/**
 * Giá trị GIẢ để dựng bản xem trước tin gửi khách: mỗi biến của TEMPLATE_VARIABLES có một giá trị trông như thật (không dùng dữ liệu khách). Biến chỉ là
 * "câu ghi chú" (kết thúc bằng `_note`) có cả bản đầy đủ lẫn bản RỖNG, vì mã điền chuỗi rỗng khi không có gì để nói (đơn COD, không có thuế...): xem `OPTIONAL_NOTES`.
 */
export const SAMPLE_VALUES: Readonly<Record<string, string>> = {
  amount: '350.000đ',
  author: 'Lan Anh',
  bank: 'Vietcombank',
  bank_ref: 'FT26338123456',
  bottle: 'chai thuỷ tinh 500ml',
  brand_slug: 'visante',
  business: 'Cửa hàng Xanh Mới',
  company: 'Công ty TNHH Lá Xanh',
  cause: 'đơn đã hoàn trả',
  cleared: '1.200.000đ',
  code: 'TUBU50K',
  companion_code: 'FREESHIPSN',
  count: '3',
  created: '03/12/2026',
  date: '12/12/2026',
  days: '7',
  deadline: '20:00 ngày 04/12',
  dealer: 'Đại lý Hoa Mai',
  debt: '120',
  debt_note: ' (120 điểm chưa thu được vì số dư thiếu)',
  detail: 'chi tiết mẫu',
  oldest: '10/12/2026',
  discount: '10%',
  due_date: '10/12/2026',
  error: 'lỗi mẫu',
  expires: '31/12/2026',
  freezes: '2',
  friend: 'Minh',
  gift: 'Túi vải Tubu',
  gift_name: 'Túi vải Tubu',
  hours: '24',
  item_count: '2',
  urgency: ' Hoàn tất đơn ngay trước khi hết hàng nhé.',
  items: 'Nước rửa chén 500ml x2',
  job: 'cron-mau',
  memo: 'TUBU DL0012',
  message: 'lời nhắn mẫu',
  milestone: 'Mốc 50 triệu',
  min_order_note: ' cho đơn từ 199.000đ',
  missing: '50.000đ',
  mode: 'giao tận nơi',
  month: '12/2026',
  need: '300.000đ',
  next_step: 'gửi hàng về điểm nhận',
  note: 'ghi chú mẫu',
  order_code: 'TB20261204001',
  orders: 'TB20261204001 (đặt 04/12/2026), TB20261205002 (đặt 05/12/2026)',
  order_note: ' cho đơn TB20261204001',
  owner: 'Nguyễn Văn An',
  paid: '300.000đ',
  payment_note: ' Tubu Tree đã nhận đủ thanh toán.',
  payment: 'trả khi nhận hàng (COD)',
  stock_note: ' Có 1 món Pancake báo tồn 0, cần kiểm kho trước.',
  period: 'Quý 4/2026',
  pct: '12',
  phone: '09xx xxx 678',
  point: 'Điểm nhận Quận 1',
  points: '120',
  points_note: ' Bạn được cộng 120 Điểm Xanh.',
  review_note: ' Chụp ảnh thật đánh giá, nhận +50 Điểm Xanh khi Tubu duyệt.',
  preview: 'Dạ shop gửi bạn thông tin…',
  price_note: ' từ 99.000đ xuống 89.000đ',
  product_ids: 'p1,p2',
  coupon_ids: 'cp1',
  product_id: 'p1',
  product_slug: 'nuoc-rua-chen',
  percent: '20',
  product: 'Nước rửa chén 500ml',
  product_name: 'Nước rửa chén 500ml',
  quantity: '120',
  quarter: 'Quý 4/2026',
  reason: 'lý do mẫu',
  reason_note: ' Lý do: Đổi ý, không muốn mua nữa.',
  reclaim_note: ' Doanh số lên lại ngưỡng thì bạn nhận lại được.',
  ref: 'REF123456',
  refund_note: ' Đã hoàn 350.000đ vào Ví Tubu.',
  remaining: '1.500.000đ',
  result: 'đã duyệt',
  retry: 'lần 2',
  revenue: '80.000.000đ',
  reward: 'Voucher 100.000đ',
  reward_note: ' Bạn nhận thêm 20 Điểm Xanh thưởng.',
  sample: 'Nước giặt 1L',
  since: '08:30',
  since_note: ' kể từ khi nhận lại và kiểm tra hàng',
  state: 'mất kết nối',
  step: 'đóng gói',
  store: 'Gian hàng Mộc Xanh',
  streak: '5',
  summary: 'Visante và Hector có 2 món mới và 1 món đang giảm giá',
  tax: '5.000đ',
  tax_note: ' (đã khấu trừ thuế TNCN 5.000đ)',
  taken_note: '100 Điểm Xanh thưởng mốc đã được thu lại',
  tier: 'Bạc',
  title: 'Cách pha nước rửa chén thiên nhiên',
  total: '650.000đ',
  until: '18:00 ngày 06/12',
  user: 'Trần Thị Bình',
  value: '50.000đ',
  volume: '80.000.000đ',
  xu: '500',
};

/** Biến "câu ghi chú" mà mã điền chuỗi rỗng khi không có gì để nói: bản xem trước dựng thêm bản để trống của chúng. */
const NEVER_EMPTY_NOTES: ReadonlySet<string> = new Set(['taken_note']); // luôn có chữ (không thu lại được thì "đã được ghi nợ")
export function optionalNoteKeys(code: string): string[] {
  return (TEMPLATE_VARIABLES[code] ?? []).filter((k) => (k.endsWith('_note') && !NEVER_EMPTY_NOTES.has(k)) || /rỗng/.test(VARIABLE_LABELS[k] ?? ''));
}

export interface TemplatePreview {
  code: string;
  channel: string;
  /** Nội dung với giá trị giả đầy đủ. */
  text: string;
  /** Nội dung khi các câu ghi chú tuỳ chọn để trống (chỉ có khi mẫu dùng chúng). */
  textWithoutNotes: string | null;
  /** Vấn đề tìm thấy, nói bằng chữ thường; rỗng = ổn. */
  problems: string[];
}

const render = (body: string, data: Record<string, string>): string => body.replace(/\{\{(\w+)\}\}/g, (_, k: string) => data[k] ?? '');

const BAD_WORDS = /\b(undefined|null|NaN|\[object Object\])\b/;
/** Từ tiếng Việt không dấu thường gặp: cả câu dài mà toàn chữ không dấu và có các từ này thì gần như chắc quên gõ dấu. */
const UNACCENTED_VI = /\b(ban|don hang|cam on|khong|duoc|cua ban|da duoc|thanh toan|giao hang|van chuyen|tai khoan|diem|xin chao)\b/i;
const HAS_DIACRITIC = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const LONG_TEXT = 500;

/** Lỗi nhìn thấy được của MỘT đoạn chữ đã dựng (khách sẽ đọc đúng đoạn này). `label` nói đoạn nào để admin biết. */
export function textProblems(text: string, label: string): string[] {
  const out: string[] = [];
  const t = text.trim();
  if (t.length === 0) return [`${label}: nội dung trống`];
  if (/\{\{|\}\}|\{\w+\}/.test(text)) out.push(`${label}: còn dấu ngoặc nhọn, khách sẽ thấy nguyên chữ biến`);
  if (BAD_WORDS.test(text)) out.push(`${label}: có chữ "undefined", "null" hoặc "NaN", biến đang điền sai`);
  if (/ {2,}/.test(text.replace(/\n/g, ' ').replace(/^\s+/, ''))) out.push(`${label}: có hai dấu cách liền nhau (biến rỗng làm hở chỗ)`);
  if (/\s[,.;:!?]/.test(text)) out.push(`${label}: có dấu câu đứng sau dấu cách ("${/\s[,.;:!?]/.exec(text)?.[0].trim()}")`);
  if (/[,;]\s*[,;]|\.\s*\./.test(text.replace(/\.\.\./g, '…'))) out.push(`${label}: hai dấu câu liền nhau`);
  if (/\(\s*\)|\[\s*\]/.test(text)) out.push(`${label}: có cặp ngoặc trống`);
  if (/^[\s,.;:!?)\]-]/.test(text)) out.push(`${label}: bắt đầu bằng dấu câu`);
  if (t.length > LONG_TEXT) out.push(`${label}: dài ${t.length} ký tự (trên ${LONG_TEXT}), khách khó đọc hết`);
  if (t.length > 25 && !HAS_DIACRITIC.test(t) && UNACCENTED_VI.test(t)) out.push(`${label}: có vẻ thiếu dấu tiếng Việt`);
  return out;
}

/** Xem trước một mẫu trong bảng NotificationTemplate bằng giá trị giả, kèm mọi vấn đề (biến sai, chỗ trống, dấu câu, thiếu dấu, quá dài). */
export function buildTemplatePreview(code: string, channel: string, bodyTemplate: string): TemplatePreview {
  const problems: string[] = [];
  const known = TEMPLATE_VARIABLES[code];
  const varProblem = templateVariableProblem(code, bodyTemplate);
  if (varProblem) problems.push(varProblem);
  if (!known) problems.push('mẫu chưa có trong danh sách biến nên không kiểm được biến');
  const used = [...bodyTemplate.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!);
  const missing = [...new Set(used)].filter((k) => !(k in SAMPLE_VALUES));
  if (missing.length > 0) problems.push(`biến ${missing.map((k) => `{{${k}}}`).join(', ')} chưa có giá trị mẫu để xem trước`);
  const data = { ...SAMPLE_VALUES };
  const text = render(bodyTemplate, data);
  problems.push(...textProblems(text, 'Bản đầy đủ'));
  const optional = optionalNoteKeys(code).filter((k) => used.includes(k));
  let textWithoutNotes: string | null = null;
  if (optional.length > 0) {
    textWithoutNotes = render(bodyTemplate, { ...data, ...Object.fromEntries(optional.map((k) => [k, ''])) });
    for (const p of textProblems(textWithoutNotes, 'Khi câu ghi chú để trống')) if (!problems.includes(p)) problems.push(p);
  }
  return { code, channel, text, textWithoutNotes, problems: [...new Set(problems)] };
}

export interface CustomerMessagePreview extends TemplatePreview {
  /** template = mẫu trong bảng NotificationTemplate (Zalo/in-app); email = thư dựng bằng mã (đơn hàng, mã đăng nhập). */
  kind: 'template' | 'email';
  subject: string | null;
}

export interface PreviewReport {
  items: CustomerMessagePreview[];
  summary: { total: number; withProblems: number };
}

export function toReport(items: CustomerMessagePreview[]): PreviewReport {
  return { items, summary: { total: items.length, withProblems: items.filter((i) => i.problems.length > 0).length } };
}
