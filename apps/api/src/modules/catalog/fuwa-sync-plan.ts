import { normalizeHeader, parseCsvRecords, parseVnd } from './price-sheet-diff';

/**
 * Kế hoạch đồng bộ mô tả + ảnh + giá bán lẻ cho SKU Fuwa3e. Chỉ tính toán thuần trên chữ đã đọc từ tệp: không DB, không mạng, không ghi gì.
 * Đầu vào là bảng giá của chủ (chỉ đọc 3 cột: mã hàng, tên hàng, giá bán lẻ), ảnh chụp đối chiếu PROD đã có (price-diff-prod), bảng kê ảnh nguồn
 * (manifest.csv) và đề xuất mô tả. Đầu ra là bảng "việc cần làm" từng SKU để người duyệt; việc ghi thật làm ở Pancake (giá) hoặc bằng công cụ
 * `images:import` / admin (ảnh, mô tả) SAU khi chủ duyệt.
 */

export interface SheetItem {
  sku: string;
  name: string;
  retailPrice: number;
}

export type PriceAction = 'OK' | 'FIX_IN_PANCAKE' | 'MISSING_ON_PROD';
export type ImageAction = 'READY' | 'MAIN_NEEDS_CLEAN' | 'PARTIAL' | 'NO_SOURCE';
export type DescAction = 'HAS_PROPOSAL' | 'NO_PROPOSAL';

export interface ProdLine {
  sku: string;
  prodSelling: number;
  prodList: number;
  note: string;
}

export interface ProdSnapshot {
  /** Dòng lệch giá (một SKU có thể có nhiều biến thể). */
  mismatched: ProdLine[];
  /** Mã không thấy trên PROD. */
  missing: string[];
  /** Mã ghép nhờ tên gần đúng (cần người xác nhận). */
  fuzzy: string[];
}

export interface ManifestRow {
  sheetCode: string;
  fit: string;
  flags: string;
  files: string[];
}

export interface DescriptionProposal {
  title: string;
  appliesTo: string[];
}

export interface SkuPlan {
  sku: string;
  name: string;
  sheetPrice: number;
  price: { action: PriceAction; prodSelling: number | null; delta: number | null; variants: number; fuzzy: boolean };
  image: { action: ImageAction; files: number; reason: string };
  description: { action: DescAction; proposal: string | null };
}

export interface FuwaPlan {
  items: SkuPlan[];
  totals: Record<PriceAction, number> & { imgReady: number; imgNeedsClean: number; imgNoSource: number; descProposal: number; descNone: number };
  /** Việc chặn ghi thật: luôn đúng cho tới khi chủ có văn bản đồng ý dùng ảnh của hãng. */
  blockers: string[];
}

export const stripAccents = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');

/** Khoá so tên: không dấu, hạ chữ, chỉ chữ + số, "3,8L" = "38l". */
export const nameKey = (s: string): string => stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Đọc đúng ba cột của bảng giá; cột giá khác (CTV, đại lý, NPP) không bao giờ được đọc. Dòng thiếu mã hoặc giá không đọc được bị bỏ. */
export function parseSheetItems(csv: string): { items: SheetItem[]; rejected: number } {
  const records = parseCsvRecords(csv);
  const headerAt = records.findIndex((r) => {
    const n = r.cells.map(normalizeHeader);
    return n.includes(normalizeHeader('MÃ HÀNG')) && n.includes(normalizeHeader('GIÁ BÁN LẺ'));
  });
  if (headerAt < 0) throw new Error('Bảng giá thiếu cột MÃ HÀNG hoặc GIÁ BÁN LẺ');
  const names = records[headerAt]!.cells.map(normalizeHeader);
  const col = (h: string) => names.indexOf(normalizeHeader(h));
  const iSku = col('MÃ HÀNG');
  const iName = col('TÊN HÀNG');
  const iPrice = col('GIÁ BÁN LẺ');
  const items: SheetItem[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  for (const r of records.slice(headerAt + 1)) {
    const sku = (r.cells[iSku] ?? '').trim();
    const price = parseVnd(r.cells[iPrice]);
    if (!sku || price === null) {
      if (sku || r.cells.some((c) => c.trim())) rejected++;
      continue;
    }
    if (seen.has(sku)) continue;
    seen.add(sku);
    items.push({ sku, name: iName >= 0 ? (r.cells[iName] ?? '').trim() : '', retailPrice: price });
  }
  return { items, rejected };
}

const cellsOf = (line: string): string[] => line.split('|').slice(1, -1).map((c) => c.trim());
const moneyOf = (s: string): number => Number(s.replace(/[^\d]/g, ''));

/** Đọc báo cáo đối chiếu PROD (markdown 3 bảng của price-diff-prod-0712.md). Bảng không có dòng nào thì trả mảng rỗng. */
export function parseProdSnapshot(md: string): ProdSnapshot {
  const out: ProdSnapshot = { mismatched: [], missing: [], fuzzy: [] };
  let section: 'mismatch' | 'missing' | 'fuzzy' | null = null;
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) {
      section = /Lệch giá/.test(line) ? 'mismatch' : /Không thấy trên PROD/.test(line) ? 'missing' : /gần đúng/.test(line) ? 'fuzzy' : null;
      continue;
    }
    if (!section || !line.startsWith('|') || /^\|[-\s|:]+\|?$/.test(line)) continue;
    const c = cellsOf(line);
    if (c[0] === 'Mã' || c[0] === 'Mã sheet') continue;
    if (section === 'mismatch' && c.length >= 7) out.mismatched.push({ sku: c[0]!, prodSelling: moneyOf(c[3]!), prodList: moneyOf(c[4]!), note: c[6] ?? '' });
    else if (section === 'missing' && c[0]) out.missing.push(c[0]);
    else if (section === 'fuzzy' && c[0]) out.fuzzy.push(...c[0].split(',').map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

export function parseManifest(csv: string): ManifestRow[] {
  const records = parseCsvRecords(csv);
  const head = records[0]?.cells.map((h) => h.trim()) ?? [];
  const iCode = head.indexOf('sheet_code');
  const iFit = head.indexOf('fit');
  const iFlags = head.indexOf('flags');
  const iFiles = head.indexOf('local_files');
  if (iCode < 0 || iFit < 0 || iFiles < 0) throw new Error('manifest thiếu cột sheet_code, fit hoặc local_files');
  return records
    .slice(1)
    .filter((r) => (r.cells[iCode] ?? '').trim())
    .map((r) => ({
      sheetCode: r.cells[iCode]!.trim(),
      fit: (r.cells[iFit] ?? '').trim(),
      flags: iFlags >= 0 ? (r.cells[iFlags] ?? '').trim() : '',
      files: (r.cells[iFiles] ?? '').split('|').map((f) => f.trim()).filter(Boolean),
    }));
}

/** Đọc `descriptions-proposals.md`: mỗi mục `## Tiêu đề` có dòng `Áp cho: tên; tên; …`. */
export function parseDescriptionProposals(md: string): DescriptionProposal[] {
  const out: DescriptionProposal[] = [];
  let title: string | null = null;
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) title = line.slice(3).trim();
    else if (title && line.startsWith('Áp cho:')) out.push({ title, appliesTo: line.slice(7).split(';').map((s) => s.trim()).filter(Boolean) });
  }
  return out;
}

/** Ảnh #1 hay có "MUA NGAY", ảnh #2 có giá in sẵn: nhãn đó nghĩa là ảnh chính chưa sạch, giá đổi là ảnh sai. */
const AD_FLAG = /MUA NGAY|giá in sẵn/i;

function imagePlan(rows: ManifestRow[]): SkuPlan['image'] {
  const row = rows[0];
  if (!row || row.fit === 'NONE' || row.files.length === 0) return { action: 'NO_SOURCE', files: 0, reason: 'chưa có ảnh nguồn, xin hãng bộ ảnh bao bì' };
  if (row.fit === 'PARTIAL') return { action: 'PARTIAL', files: row.files.length, reason: 'ảnh chỉ khớp một phần (khác dung tích hoặc combo), cần chụp/ghép' };
  if (AD_FLAG.test(row.flags)) return { action: 'MAIN_NEEDS_CLEAN', files: row.files.length, reason: 'ảnh có nhãn "MUA NGAY" hoặc giá in sẵn: chỉ làm ảnh phụ, xin bản sạch cho ảnh chính' };
  return { action: 'READY', files: row.files.length, reason: 'ảnh nguồn khớp, chờ văn bản đồng ý của hãng' };
}

export function buildFuwaPlan(input: { sheet: readonly SheetItem[]; prod: ProdSnapshot; manifest: readonly ManifestRow[]; descriptions: readonly DescriptionProposal[] }): FuwaPlan {
  const bySku = new Map<string, ProdLine[]>();
  for (const l of input.prod.mismatched) bySku.set(l.sku, [...(bySku.get(l.sku) ?? []), l]);
  const missing = new Set(input.prod.missing);
  const fuzzy = new Set(input.prod.fuzzy);
  const byCode = new Map<string, ManifestRow[]>();
  for (const m of input.manifest) byCode.set(m.sheetCode, [...(byCode.get(m.sheetCode) ?? []), m]);

  const items: SkuPlan[] = input.sheet.map((s) => {
    const lines = bySku.get(s.sku) ?? [];
    let price: SkuPlan['price'];
    if (missing.has(s.sku)) price = { action: 'MISSING_ON_PROD', prodSelling: null, delta: null, variants: 0, fuzzy: false };
    else if (lines.length) {
      const sell = lines[0]!.prodSelling;
      price = { action: 'FIX_IN_PANCAKE', prodSelling: sell, delta: sell - s.retailPrice, variants: lines.length, fuzzy: fuzzy.has(s.sku) };
    } else price = { action: 'OK', prodSelling: s.retailPrice, delta: 0, variants: 1, fuzzy: fuzzy.has(s.sku) };

    const key = nameKey(s.name);
    const prop = key ? input.descriptions.find((d) => d.appliesTo.some((n) => nameKey(n) === key)) : undefined;
    return {
      sku: s.sku,
      name: s.name,
      sheetPrice: s.retailPrice,
      price,
      image: imagePlan(byCode.get(s.sku) ?? []),
      description: { action: prop ? 'HAS_PROPOSAL' : 'NO_PROPOSAL', proposal: prop?.title ?? null },
    };
  });

  const count = <T extends string>(pick: (i: SkuPlan) => T, v: T) => items.filter((i) => pick(i) === v).length;
  return {
    items,
    totals: {
      OK: count((i) => i.price.action, 'OK'),
      FIX_IN_PANCAKE: count((i) => i.price.action, 'FIX_IN_PANCAKE'),
      MISSING_ON_PROD: count((i) => i.price.action, 'MISSING_ON_PROD'),
      imgReady: count((i) => i.image.action, 'READY'),
      imgNeedsClean: count((i) => i.image.action, 'MAIN_NEEDS_CLEAN') + count((i) => i.image.action, 'PARTIAL'),
      imgNoSource: count((i) => i.image.action, 'NO_SOURCE'),
      descProposal: count((i) => i.description.action, 'HAS_PROPOSAL'),
      descNone: count((i) => i.description.action, 'NO_PROPOSAL'),
    },
    blockers: [
      'Chưa có văn bản hãng đồng ý cho Tubu dùng ảnh/chữ mô tả: không nhập ảnh, không ghi mô tả.',
      'Giá bán lẻ sửa ở Pancake (biến thể gắn Pancake bị đồng bộ ghi đè ~15 phút), không ghi thẳng PROD.',
      'Đối chiếu PROD là ảnh chụp 07/12: chạy lại price:sheet-diff khi chủ cho phép đọc PROD.',
    ],
  };
}

const vnd = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;
const cell = (s: string): string => s.replace(/\|/g, '/').replace(/[\r\n]+/g, ' ');

export function renderPlanMarkdown(plan: FuwaPlan, generatedFrom: string): string {
  const t = plan.totals;
  const lines = [
    '# Kế hoạch đồng bộ Fuwa3e (DRY-RUN: không ghi PROD, không ghi Pancake, không gọi mạng)',
    '',
    `Nguồn: ${generatedFrom}`,
    `- ${plan.items.length} SKU. Giá: khớp ${t.OK}, lệch ${t.FIX_IN_PANCAKE}, thiếu trên PROD ${t.MISSING_ON_PROD}.`,
    `- Ảnh: sẵn ${t.imgReady}, ảnh chính chưa sạch/chỉ một phần ${t.imgNeedsClean}, chưa có nguồn ${t.imgNoSource}.`,
    `- Mô tả: có đề xuất ${t.descProposal}, chưa có ${t.descNone}.`,
    '',
    '## Chặn ghi thật',
    ...plan.blockers.map((b) => `- ${b}`),
    '',
    '## Từng SKU',
    '| Mã | Tên | Giá bảng | Giá PROD | Chênh | Giá | Ảnh | Mô tả |',
    '|---|---|---:|---:|---:|---|---|---|',
    ...plan.items.map((i) => {
      const p = i.price;
      const delta = p.delta === null || p.delta === 0 ? '' : `${p.delta > 0 ? '+' : ''}${vnd(p.delta)}`;
      const price = p.action + (p.variants > 1 ? ` (${p.variants} biến thể)` : '') + (p.fuzzy ? ' · ghép theo tên' : '');
      return `| ${cell(i.sku)} | ${cell(i.name)} | ${vnd(i.sheetPrice)} | ${p.prodSelling === null ? '' : vnd(p.prodSelling)} | ${delta} | ${price} | ${i.image.action} (${i.image.files}) | ${i.description.action} |`;
    }),
    '',
    '## Ảnh cần xử lý',
    ...plan.items.filter((i) => i.image.action !== 'READY').map((i) => `- ${cell(i.sku)}: ${i.image.action}: ${i.image.reason}`),
    '',
  ];
  return lines.join('\n');
}
