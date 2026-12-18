/**
 * Mô tả chi tiết sản phẩm theo 5 mục chuẩn. Không thêm cột DB: mô tả vẫn nằm trong `products.description` (Text) dưới dạng chữ có đề mục
 * `## <tên mục>`; mục Hỏi đáp viết từng cặp `Hỏi: …` rồi `Đáp: …`. Chuỗi không có đề mục chuẩn (HTML Pancake, chữ thường) thì
 * `parseDescriptionSections` trả null và trang sản phẩm vẽ như cũ.
 */

export const DESCRIPTION_SECTION_KEYS = ['highlights', 'ingredients', 'usage', 'storage', 'faq'] as const;
export type DescriptionSectionKey = (typeof DESCRIPTION_SECTION_KEYS)[number];

export const DESCRIPTION_SECTION_TITLES: Record<DescriptionSectionKey, string> = {
  highlights: 'Điểm nổi bật',
  ingredients: 'Thành phần & Chứng nhận an toàn',
  usage: 'Hướng dẫn sử dụng',
  storage: 'Bảo quản & Giao hàng',
  faq: 'Câu hỏi thường gặp',
};

export interface DescriptionFaq {
  q: string;
  a: string;
}

export interface DescriptionSections {
  highlights: string;
  ingredients: string;
  usage: string;
  storage: string;
  faq: DescriptionFaq[];
}

const TITLE_TO_KEY = new Map<string, DescriptionSectionKey>([
  ...DESCRIPTION_SECTION_KEYS.map((k) => [DESCRIPTION_SECTION_TITLES[k].toLowerCase(), k] as const),
  ['hỏi đáp', 'faq'],
  ['faq', 'faq'],
]);

const HEADING_RE = /^##\s+(.+?)\s*$/;

function parseFaq(body: string): DescriptionFaq[] {
  const out: DescriptionFaq[] = [];
  let cur: { q: string; a: string } | null = null;
  let field: 'q' | 'a' = 'q';
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const q = /^Hỏi\s*:\s*(.*)$/i.exec(line);
    const a = /^Đáp\s*:\s*(.*)$/i.exec(line);
    if (q) {
      if (cur && cur.q && cur.a) out.push(cur);
      cur = { q: q[1]!.trim(), a: '' };
      field = 'q';
    } else if (a && cur) {
      cur.a = a[1]!.trim();
      field = 'a';
    } else if (line && cur) {
      cur[field] = `${cur[field]} ${line}`.trim();
    }
  }
  if (cur && cur.q && cur.a) out.push(cur);
  return out;
}

/** Đọc mô tả có đề mục chuẩn. Cần ít nhất 2 đề mục chuẩn mới coi là cấu trúc; ngược lại null. Mục thiếu = rỗng. */
export function parseDescriptionSections(source: string | null | undefined): DescriptionSections | null {
  if (!source) return null;
  const buckets = new Map<DescriptionSectionKey, string[]>();
  let current: DescriptionSectionKey | null = null;
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const m = HEADING_RE.exec(line.trim());
    if (m) {
      current = TITLE_TO_KEY.get(m[1]!.toLowerCase()) ?? null;
      if (current && !buckets.has(current)) buckets.set(current, []);
      continue;
    }
    if (current) buckets.get(current)!.push(line);
  }
  if (buckets.size < 2) return null;
  const text = (k: DescriptionSectionKey) => (buckets.get(k) ?? []).join('\n').trim();
  return {
    highlights: text('highlights'),
    ingredients: text('ingredients'),
    usage: text('usage'),
    storage: text('storage'),
    faq: parseFaq(text('faq')),
  };
}

/** Ghép 5 mục thành chuỗi lưu DB. Mục rỗng bị bỏ; không còn mục nào thì trả chuỗi rỗng. */
export function composeDescriptionSections(s: Partial<DescriptionSections>): string {
  const parts: string[] = [];
  for (const k of DESCRIPTION_SECTION_KEYS) {
    if (k === 'faq') {
      const faq = (s.faq ?? []).filter((f) => f.q.trim() && f.a.trim());
      if (faq.length) parts.push(`## ${DESCRIPTION_SECTION_TITLES.faq}\n${faq.map((f) => `Hỏi: ${f.q.trim()}\nĐáp: ${f.a.trim()}`).join('\n\n')}`);
    } else {
      const t = (s[k] ?? '').trim();
      if (t) parts.push(`## ${DESCRIPTION_SECTION_TITLES[k]}\n${t}`);
    }
  }
  return parts.join('\n\n');
}

export interface DescriptionDraftInput {
  name: string;
  brand?: string | null;
  description?: string | null;
  shortDesc?: string | null;
  ingredients?: string[];
  certifications?: string[];
  /** Hàng tươi sống/lạnh cần ghi bảo quản lạnh. */
  chilled?: boolean;
}

const HTML_TAG = /<\/?[a-z][^>]*>/gi;

/** Chữ gốc để làm "Điểm nổi bật": bỏ thẻ HTML, giữ nguyên ý cũ để không mất nội dung đã viết. */
export function plainDescription(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/<\s*(br|\/p|\/li|\/h[1-6]|\/div)\s*\/?>/gi, '\n')
    .replace(HTML_TAG, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Soạn bản 5 mục từ dữ liệu có sẵn. Chỉ dùng chữ thật của sản phẩm (mô tả cũ, thành phần, chứng nhận); mục không có dữ liệu thì dùng câu
 * chung an toàn, không bịa số liệu hay thành phần. Mô tả đã có đủ cấu trúc thì trả nguyên (chạy lại không đổi gì).
 */
export function draftDescriptionSections(input: DescriptionDraftInput): string {
  if (parseDescriptionSections(input.description)) return input.description!.trim();
  const base = plainDescription(input.description) || (input.shortDesc ?? '').trim();
  const highlights = base || `${input.name}${input.brand ? ` của ${input.brand}` : ''}, tuyển chọn kỹ và giao tận nhà.`;
  const ing = (input.ingredients ?? []).map((x) => x.trim()).filter(Boolean);
  const certs = (input.certifications ?? []).map((x) => x.trim()).filter(Boolean);
  const ingLines = [
    ing.length ? `Thành phần: ${ing.join(', ')}.` : 'Thành phần ghi đầy đủ trên bao bì sản phẩm.',
    certs.length ? `Chứng nhận: ${certs.join(', ')}.` : 'Sản phẩm có nguồn gốc rõ ràng, lưu hành hợp pháp.',
  ];
  const storage = input.chilled
    ? 'Bảo quản ngăn mát 0–4°C, dùng sớm trong ngày mở túi. Giao nhanh nội thành TP.HCM, kiểm hàng khi nhận.'
    : 'Bảo quản nơi khô ráo, thoáng mát, tránh ánh nắng trực tiếp. Đậy kín sau khi mở. Giao nhanh nội thành TP.HCM, kiểm hàng khi nhận.';
  return composeDescriptionSections({
    highlights,
    ingredients: ingLines.join('\n'),
    usage: 'Xem hướng dẫn in trên bao bì. Dùng đúng liều lượng, ngưng dùng nếu thấy khó chịu.',
    storage,
    faq: [
      { q: 'Giao hàng mất bao lâu?', a: 'Nội thành TP.HCM thường giao trong ngày hoặc hôm sau, tuỳ giờ đặt.' },
      { q: 'Nhận hàng lỗi thì sao?', a: 'Nhắn Tubu Tree trong 24 giờ kèm ảnh, bên mình đổi hoặc hoàn tiền.' },
    ],
  });
}
