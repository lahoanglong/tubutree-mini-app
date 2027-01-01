import { normalizeHeader, parseCsvRecords } from '../price-sheet-diff';
import { SHOP_NAME_MAX, linkError, type MarketplacePlatform } from './marketplace-links.core';

export const MARKETPLACE_LINKS_IMPORT_MAX_ROWS = 5000;
const COLUMNS = ['product', 'platform', 'url', 'shopname'] as const;

export interface LinkRow {
  line: number;
  product: string;
  platform: string;
  url: string;
  shopName: string;
  /** Số ô nhiều hơn tiêu đề: thường là dấu phẩy không bọc nháy, cắt mất chữ. */
  extraCells: boolean;
}

export interface LinkTarget {
  id: string;
  slug: string;
  marketplaceLinks: { platform: string; url: string; shopName: string }[];
}

export type LinkRowResult = { line: number; product: string; platform: string } & (
  | { action: 'create' | 'update' | 'unchanged'; productId: string; url: string; shopName: string }
  | { action: 'error'; reason: string }
);

/** Tiêu đề thiếu cột hoặc tệp rỗng là ném: tệp hỏng không được đọc thành "không có gì để nhập". */
export function readLinksCsv(text: string): LinkRow[] {
  const [head, ...body] = parseCsvRecords(text);
  const headers = head?.cells.map(normalizeHeader) ?? [];
  const at = COLUMNS.map((c) => headers.indexOf(c));
  if (at.includes(-1)) throw new Error('tiêu đề phải có đủ: product,platform,url,shopName');
  if (body.length === 0) throw new Error('tệp không có dòng dữ liệu nào');
  if (body.length > MARKETPLACE_LINKS_IMPORT_MAX_ROWS)
    throw new Error(`tối đa ${MARKETPLACE_LINKS_IMPORT_MAX_ROWS} dòng mỗi tệp`);
  return body.map(({ cells, line }) => {
    const [product, platform, url, shopName] = at.map((i) => (cells[i] ?? '').trim()) as [
      string,
      string,
      string,
      string,
    ];
    return {
      line,
      product,
      platform: platform.toLowerCase(),
      url,
      shopName,
      extraCells: cells.slice(headers.length).some((c) => c.trim() !== ''),
    };
  });
}

function rowError(row: LinkRow): string | null {
  if (row.extraCells) return 'thừa ô so với tiêu đề (ô có dấu phẩy phải bọc nháy kép)';
  if (!row.product) return 'thiếu product';
  // eslint-disable-next-line no-control-regex -- cố ý: nháy kép không đóng sẽ nuốt cả dòng sau vào ô
  if (/[\u0000-\u001f\u007f]/u.test(row.product + row.url + row.shopName))
    return 'ô có xuống dòng hoặc ký tự điều khiển';
  const bad = linkError(row.platform, row.url);
  if (bad) return bad;
  if (!row.shopName || row.shopName.length > SHOP_NAME_MAX)
    return `shopName cần từ 1 đến ${SHOP_NAME_MAX} ký tự`;
  return null;
}

export function planLinksImport(
  rows: readonly LinkRow[],
  targets: readonly LinkTarget[],
): LinkRowResult[] {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const bySlug = new Map(targets.map((t) => [t.slug, t]));
  const seen = new Set<string>();
  return rows.map((row): LinkRowResult => {
    const { line, product, platform, url, shopName } = row;
    const base = { line, product, platform };
    const error = (reason: string): LinkRowResult => ({ ...base, action: 'error', reason });
    const bad = rowError(row);
    if (bad) return error(bad);
    const a = byId.get(product);
    const b = bySlug.get(product);
    if (a && b && a.id !== b.id) return error('vừa là id vừa là slug của hai món khác nhau');
    const target = a ?? b;
    if (!target) return error('không tìm thấy sản phẩm');
    // Khoá theo id đã tra: cùng một món ghi bằng id và bằng slug vẫn là trùng.
    const key = `${target.id}\n${platform}`;
    if (seen.has(key)) return error('trùng món và sàn với một dòng phía trên');
    seen.add(key);
    const old = target.marketplaceLinks.find((l) => l.platform === platform);
    const action = !old
      ? 'create'
      : old.url === url && old.shopName === shopName
        ? 'unchanged'
        : 'update';
    return { ...base, action, productId: target.id, url, shopName };
  });
}

/** Có một dòng lỗi thì không ghi dòng nào. */
export function linkWrites(results: readonly LinkRowResult[]) {
  if (results.some((r) => r.action === 'error')) return [];
  return results.flatMap((r) =>
    r.action === 'create' || r.action === 'update'
      ? [
          {
            productId: r.productId,
            platform: r.platform as MarketplacePlatform,
            url: r.url,
            shopName: r.shopName,
          },
        ]
      : [],
  );
}
