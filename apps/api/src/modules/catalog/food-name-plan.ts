/**
 * Bỏ mã kho ERP (HS, HN, GN, BN) ở đầu tên món gian Chợ Deli. THUẦN: không DB, không mạng.
 *
 * Phần còn lại của tên giữ nguyên từng ký tự: bộ đồng bộ đối tác đọc đơn vị ngay trong tên (`unitInName`, partner-sync.plan.ts), nên mất đơn vị là
 * mất đường nhận món. Mã chưa rõ nghĩa (LS, KĐ, KCN…) chỉ liệt kê để chủ giải nghĩa.
 */
const WAREHOUSE_PREFIX = /^(?:\s*(?:HS|HN|GN|BN)\s*,)+\s*/u;
const NAME_MAX = 200;
export const CHODELI_SLUG_PREFIX = 'cdl-';

export interface FoodNameRow {
  id: string;
  slug: string;
  sku: string | null;
  name: string;
  /** Thiếu (bản xuất từ API công khai) thì coi là đã duyệt. */
  approvalStatus?: string;
}

export interface FoodNameItem {
  id: string;
  slug: string;
  sku: string | null;
  before: string;
  after: string;
  codes: string[];
  /** Mã kho là chỗ duy nhất nói thịt con gì: bỏ mã xong tên không còn chữ đó. */
  missingAnimal: string | null;
}

export interface FoodNamePlan {
  items: FoodNameItem[];
  /** Các nhóm slug sẽ mang cùng một tên, có ít nhất một món vừa đổi. */
  duplicates: string[][];
  notApproved: string[];
}

export interface FoodNameWrite {
  id: string;
  slug: string;
  from: string;
  to: string;
}

export function cleanChodeliName(name: string): string {
  const rest = name.replace(WAREHOUSE_PREFIX, '');
  return rest.trim() === '' ? name : rest;
}

export const nameKey = (name: string): string => name.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

const UNIT_ALIAS: Record<string, string> = { gr: 'g', gram: 'g', con: 'c', cái: 'c' };

/** Số và đơn vị trong tên, theo thứ tự. "gr" bằng "g"; "con", "cái" bằng "c". */
export function measuresIn(name: string): string[] {
  const found = name.normalize('NFC').toLowerCase().match(/\d+(?:[.,]\d+)?|(?<!\p{L})(?:kg|gram|gr|g|con|cái|c|miếng|bộ)(?!\p{L})/gu) ?? [];
  return found.map((t) => UNIT_ALIAS[t] ?? t);
}

export function unclearCodes(name: string): string[] {
  const found = name.normalize('NFC').match(/(?<![\p{L}\d])(?:\p{Lu}{2,4}|Kđ|tề)(?![\p{L}\d])/gu) ?? [];
  return [...new Set(found.map((c) => (c === 'Kđ' ? 'KĐ' : c)))];
}

const ANIMALS: Record<string, { label: string; words: RegExp }> = {
  HN: { label: 'heo', words: /(?<!\p{L})heo(?!\p{L})/iu },
  BN: { label: 'bò', words: /(?<!\p{L})bò(?!\p{L})/iu },
  GN: { label: 'gà', words: /(?<!\p{L})(?:gà|vịt)(?!\p{L})/iu },
};

function missingAnimal(before: string, after: string): string | null {
  const animal = ANIMALS[before.trimStart().slice(0, 2)];
  return animal && !animal.words.test(after.normalize('NFC')) ? animal.label : null;
}

function sameNameGroups(list: { slug: string; name: string }[], touched: ReadonlySet<string>): string[][] {
  const groups = new Map<string, string[]>();
  for (const { slug, name } of list) groups.set(nameKey(name), [...(groups.get(nameKey(name)) ?? []), slug]);
  return [...groups.values()].filter((g) => g.length > 1 && g.some((slug) => touched.has(slug)));
}

/** Nhóm slug trùng tên sau khi áp `writes` lên các món đang có. */
export function duplicatesAfter(rows: readonly Pick<FoodNameRow, 'slug' | 'name'>[], writes: readonly { slug: string; to: string }[]): string[][] {
  const to = new Map(writes.map((w) => [w.slug, w.to]));
  return sameNameGroups(rows.map((r) => ({ slug: r.slug, name: to.get(r.slug) ?? r.name })), new Set(to.keys()));
}

export function planFoodNames(rows: readonly FoodNameRow[]): FoodNamePlan {
  const items: FoodNameItem[] = [];
  const notApproved: string[] = [];
  for (const r of rows) {
    const after = cleanChodeliName(r.name);
    if (after === r.name) continue;
    if ((r.approvalStatus ?? 'APPROVED') !== 'APPROVED') {
      notApproved.push(r.slug);
      continue;
    }
    items.push({ id: r.id, slug: r.slug, sku: r.sku, before: r.name, after, codes: unclearCodes(after), missingAnimal: missingAnimal(r.name, after) });
  }
  return { items, duplicates: duplicatesAfter(rows, items.map((i) => ({ slug: i.slug, to: i.after }))), notApproved };
}

function problemOf(i: FoodNameItem, allowEdited: boolean): string | null {
  if (!i.slug.startsWith(CHODELI_SLUG_PREFIX)) return 'món ngoài gian Chợ Deli';
  if (i.after.trim() === '') return 'tên mới rỗng';
  if (i.after !== i.after.trim()) return 'tên mới thừa khoảng trắng ở đầu hoặc cuối';
  if (i.after.length > NAME_MAX) return `tên mới dài quá ${NAME_MAX} ký tự`;
  if (cleanChodeliName(i.after) !== i.after) return 'tên mới còn mã kho';
  if (measuresIn(i.after).join('|') !== measuresIn(i.before).join('|')) return 'số đo hoặc đơn vị khác tên cũ';
  if (!allowEdited && i.after !== cleanChodeliName(i.before)) return 'tên đã sửa tay, cần --allow-edited';
  return null;
}

/** Danh sách ghi từ tệp chủ đã duyệt. Một dòng sai thì từ chối cả tệp. */
export function foodNameWrites(items: readonly FoodNameItem[], opts: { allowEdited: boolean }): FoodNameWrite[] {
  const problems = items.flatMap((i) => {
    const why = problemOf(i, opts.allowEdited);
    return why ? [`${i.slug}: ${why}`] : [];
  });
  const same = sameNameGroups(items.map((i) => ({ slug: i.slug, name: i.after })), new Set(items.map((i) => i.slug)));
  for (const g of same) problems.push(`trùng tên: ${g.join(', ')}`);
  if (problems.length > 0) throw new Error(`Tệp duyệt bị từ chối:\n${problems.join('\n')}`);
  return items.filter((i) => i.after !== i.before).map((i) => ({ id: i.id, slug: i.slug, from: i.before, to: i.after }));
}

export function foodNameRollback(items: readonly FoodNameItem[]): FoodNameWrite[] {
  return items.map((i) => ({ id: i.id, slug: i.slug, from: i.after, to: i.before }));
}
