import type { DiscoverIntentKey, DiscoverZone } from '@tubutree/shared-types';
import { wordRegex } from './search-relevance';
import { foldVietnamese } from './search-text';

/** Khu đối tác có cờ công khai riêng (Hoa La Vie Est Belle, Thực phẩm Chợ Deli). "gift" là hàng Tubu nên không cần cờ khu. */
export type DiscoverOpenZone = Exclude<DiscoverZone, 'gift'>;

export type DiscoverGroupPlan = { zone: DiscoverZone; terms: string[] };
export type DiscoverRule = { key: DiscoverIntentKey; match: readonly string[]; groups: readonly DiscoverGroupPlan[] };

/** Cờ bật kệ liên khu ở trang kết quả tìm (seed tắt). Chỉ API đọc: hai app chỉ gọi `/search/discover`, cờ tắt thì nhận rỗng. */
export const DISCOVER_SEARCH_FLAG = 'catalog.discover_search_enabled';

/** Số thẻ tối đa của một kệ: đủ một lượt vuốt ở 375px, kệ thứ hai vẫn lọt màn đầu. */
export const DISCOVER_RAIL_LIMIT = 6;
const MIN_CHARS = 2;

const GIFT_TERMS = ['hộp quà', 'quà tặng', 'set quà'];

/**
 * Bảng nhu cầu → khu và từ khoá tìm trong khu. Nhu cầu cụ thể đứng trước nhu cầu chung (dòng đầu khớp thắng): "quà tặng sinh nhật" là sinh nhật.
 * `match` là cụm đã gấp dấu, khớp theo từ nguyên vẹn: "lau" một mình bị bỏ vì trùng "nước lau sàn", "qua" một mình trùng "quả".
 * Từ khoá của nhóm đi qua đúng đường tìm của `/products` (không dấu, đồng nghĩa, chịu gõ sai), nên đổi tên hàng không phải sửa bảng.
 */
export const DISCOVER_INTENTS: readonly DiscoverRule[] = [
  {
    key: 'birthday',
    match: ['sinh nhat', 'mung tuoi', 'tuoi moi', 'qua sn'],
    groups: [
      { zone: 'flower', terms: ['hoa sinh nhật', 'bó hoa', 'hộp hoa'] },
      { zone: 'gift', terms: GIFT_TERMS },
    ],
  },
  {
    key: 'love',
    match: ['ky niem', 'valentine', 'nguoi yeu', 'tinh nhan', 'cau hon', 'vo yeu', 'ban gai'],
    groups: [
      { zone: 'flower', terms: ['hoa hồng', 'bó hoa', 'hộp hoa'] },
      { zone: 'gift', terms: GIFT_TERMS },
    ],
  },
  {
    key: 'celebrate',
    match: ['khai truong', 'tan gia', 'thang chuc', 'chuc mung', '20/10', '8/3', '20/11', 'phu nu', 'tang me', 'co giao', 'thay co'],
    groups: [
      { zone: 'flower', terms: ['lẵng hoa', 'bó hoa', 'chậu hoa'] },
      { zone: 'gift', terms: GIFT_TERMS },
    ],
  },
  {
    key: 'sympathy',
    match: ['chia buon', 'vieng', 'dam tang', 'tang le'],
    groups: [{ zone: 'flower', terms: ['chia buồn', 'hoa trắng', 'vòng hoa'] }],
  },
  {
    key: 'gift',
    // Không có "do tang": gấp dấu thì "đồ tang" (viếng) trùng "đồ tặng".
    match: ['qua tang', 'tang qua', 'qua bieu', 'mon qua', 'hop qua', 'set qua', 'gio qua', 'qua tet'],
    groups: [
      { zone: 'gift', terms: GIFT_TERMS },
      { zone: 'flower', terms: ['bó hoa', 'hộp hoa', 'giỏ hoa'] },
    ],
  },
  {
    key: 'quick_dinner',
    match: ['bua toi', 'an toi', 'com toi', 'nau nhanh', 'mon nhanh', 'bua com', 'com nha', 'nau com', 'bua trua', 'an trua'],
    groups: [{ zone: 'food', terms: ['thịt', 'cá', 'rau', 'trứng', 'đậu hũ'] }],
  },
  {
    key: 'breakfast',
    match: ['bua sang', 'an sang', 'dien sang'],
    groups: [{ zone: 'food', terms: ['bánh mì', 'trứng', 'sữa', 'ngũ cốc'] }],
  },
  {
    key: 'party',
    match: ['an lau', 'nau lau', 'mon lau', 'tiec', 'nuong', 'bbq', 'lien hoan', 'do nhau'],
    groups: [{ zone: 'food', terms: ['lẩu', 'thịt bò', 'nấm', 'hải sản', 'rau'] }],
  },
  {
    key: 'healthy',
    // Không có "ăn chay": từ khoá nhóm có ức gà. "ăn chay" đi đường tên món (chữ khách gõ trong từng khu).
    match: ['eat clean', 'an kieng', 'giam can', 'healthy', 'an lanh'],
    groups: [{ zone: 'food', terms: ['rau', 'ức gà', 'hạt', 'đậu hũ', 'trái cây'] }],
  },
];

const padded = (folded: string) => ` ${folded.replace(/[^\p{L}\p{N}/]+/gu, ' ').trim()} `;

/** Nhu cầu của từ khoá đã gấp dấu (`foldVietnamese`), null khi không khớp nhu cầu nào. */
export function detectIntent(folded: string): DiscoverRule | null {
  const hay = padded(folded);
  return DISCOVER_INTENTS.find((r) => r.match.some((p) => hay.includes(` ${p} `))) ?? null;
}

export type DiscoverPlan = { intent: DiscoverIntentKey | null; raw: string; groups: DiscoverGroupPlan[] };

/**
 * Các kệ cần tìm cho một từ khoá. Chữ khách gõ (`raw`) luôn là từ khoá đầu ở mọi khu đối tác đang mở: hàng khu bị ẩn khỏi tìm kiếm chung, nên đây là
 * lối duy nhất để "hoa hồng" hay "sườn nướng" gõ ở ô tìm chung thấy hàng khu. Có nhu cầu thì thêm từ khoá của bảng sau chữ khách gõ ("bánh kem sinh
 * nhật" vẫn có kệ Thực phẩm). Hàng Tubu chỉ có kệ khi nhu cầu cần (Hộp quà xanh), vì lưới kết quả bên dưới đã có hàng Tubu theo chữ khách gõ.
 */
export function discoverPlan(raw: string, open: ReadonlySet<DiscoverOpenZone>): DiscoverPlan {
  const q = raw.trim();
  const folded = foldVietnamese(q);
  if (folded.length < MIN_CHARS) return { intent: null, raw: q, groups: [] };
  const usable = (z: DiscoverZone) => z === 'gift' || open.has(z);
  const rule = detectIntent(folded);
  const groups: DiscoverGroupPlan[] = (rule?.groups ?? []).filter((g) => usable(g.zone)).map((g) => ({ zone: g.zone, terms: [q, ...g.terms.filter((t) => t !== q)] }));
  for (const zone of ['flower', 'food'] as const) if (usable(zone) && !groups.some((g) => g.zone === zone)) groups.push({ zone, terms: [q] });
  return { intent: rule?.key ?? null, raw: q, groups };
}

/** `fn` cho từng phần tử, tối đa `limit` lời gọi cùng lúc, giữ thứ tự đầu vào: một lượt tìm không chiếm quá `limit` kết nối DB. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

const wordsOf =(s: string) => s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Tên có đủ các từ của từ khoá bảng (nguyên từ, giữ dấu) không. Đường khớp chữ chung so chuỗi con không dấu, nên "cá" khớp "cà rốt", "cải"; từ khoá
 * của bảng nhu cầu đi qua lọc này, chữ khách gõ thì không (khách có thể gõ thiếu dấu, sai chính tả). Tên không dấu nào thì so không dấu.
 *
 * Tên viết dấu nửa vời ("Thit bo xay Úc"): từ không dấu trong tên có thể là thiếu dấu, cũng có thể là chữ thật ("ca cao", "Việt Nam"). Chỉ nhận khi chắc:
 * từ khoá nhiều từ thì các từ phải đứng liền nhau; từ khoá một từ thì chữ phải kết bằng p, t, c, ch (âm tiết như vậy luôn có dấu sắc hay nặng).
 */
export function nameHasTerm(name: string, term: string): boolean {
  const plain = foldVietnamese(name) === name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const words = wordsOf(plain ? foldVietnamese(name) : name);
  const wanted = wordsOf(plain ? foldVietnamese(term) : term);
  if (wanted.every((w) => words.includes(w))) return true;
  if (plain) return false;
  const bare = wanted.map((w) => foldVietnamese(w));
  if (wanted.length === 1) return /(?:p|t|c|ch)$/.test(bare[0]!) && words.includes(bare[0]!);
  return words.some((_, at) => wanted.every((w, i) => words[at + i] === w || words[at + i] === bare[i]));
}

/** Từ đơn tới chừng này chữ thì trùng chuỗi con gần như luôn là trùng ngẫu nhiên. */
const SHORT_WORD_MAX = 4;

/**
 * Chữ khách gõ là một từ ngắn chỉ nằm lọt trong từ khác ("trà" trong "Tràn", "Astral"): món đó không được dựng kệ. Món khớp nhờ thẻ, đồng nghĩa
 * hay sửa chính tả (tên không chứa chữ gõ) giữ nguyên.
 */
export function isSubstringOnlyHit(name: string, typed: string): boolean {
  const word = foldVietnamese(typed);
  if (word.includes(' ') || word.length > SHORT_WORD_MAX) return false;
  const folded = foldVietnamese(name);
  return folded.includes(word) && !new RegExp(wordRegex(word)).test(folded);
}

/**
 * Chọn id thẻ cho từng kệ từ danh sách khớp (đã xếp theo độ liên quan) của từng từ khoá. Lấy xen kẽ từng từ khoá để kệ "bữa tối" có cả thịt, cá, rau
 * thay vì sáu món thịt. `storefrontOf` chỉ chứa hàng còn công khai trong kênh đang gọi: id vắng mặt là hàng đã ẩn, bị bỏ.
 * `zoneOf` là gian hàng của khu Hoa/Thực phẩm (cả khi đang đóng); `hiddenStorefronts` là mọi gian hàng khu đang ẩn khỏi danh mục chung:
 * kệ Hộp quà xanh chỉ nhận hàng không thuộc hai tập đó.
 */
export function pickRails(
  plan: readonly DiscoverGroupPlan[],
  idsByTerm: ReadonlyMap<string, readonly string[]>,
  storefrontOf: ReadonlyMap<string, string | null>,
  zoneOf: ReadonlyMap<string, DiscoverOpenZone>,
  hiddenStorefronts: ReadonlySet<string> = new Set(),
  limit = DISCOVER_RAIL_LIMIT,
): { zone: DiscoverZone; ids: string[] }[] {
  const member = (zone: DiscoverZone, id: string): boolean => {
    if (!storefrontOf.has(id)) return false;
    const sf = storefrontOf.get(id) ?? null;
    if (zone === 'gift') return sf === null || (!zoneOf.has(sf) && !hiddenStorefronts.has(sf));
    return sf !== null && zoneOf.get(sf) === zone;
  };
  const out: { zone: DiscoverZone; ids: string[] }[] = [];
  for (const g of plan) {
    const lists = g.terms.map((t) => (idsByTerm.get(t) ?? []).filter((id) => member(g.zone, id)));
    const picked: string[] = [];
    const seen = new Set<string>();
    const cursor = lists.map(() => 0);
    let progressed = true;
    while (picked.length < limit && progressed) {
      progressed = false;
      for (let i = 0; i < lists.length && picked.length < limit; i++) {
        const list = lists[i]!;
        while (cursor[i]! < list.length && seen.has(list[cursor[i]!]!)) cursor[i]!++;
        if (cursor[i]! >= list.length) continue;
        const id = list[cursor[i]!++]!;
        seen.add(id);
        picked.push(id);
        progressed = true;
      }
    }
    if (picked.length > 0) out.push({ zone: g.zone, ids: picked });
  }
  return out;
}
