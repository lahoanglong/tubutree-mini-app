import { Prisma } from '@prisma/client';
import { FLOWER_OCCASIONS, FLOWER_OCCASION_SOURCE_TAGS, PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { andChannelProductSql } from './miniapp-restricted';
import { foldVietnamese, likeContainsPattern, likePrefixPattern, likeTermPatterns, VN_FOLD_FROM } from './search-text';

/**
 * Xếp hạng và mở rộng từ khoá khi cờ `catalog.search_fuzzy_enabled` bật. Cờ tắt thì CatalogService dùng `textMatchSql` cũ, không đổi gì.
 * Mọi thứ ở đây là bảng trong mã, không đọc DB: bảng do admin gõ (`search_synonyms`) vẫn chạy sau, ở `SearchMatchService.refine`.
 */

/**
 * Cách gọi theo vùng miền, hai chiều: khách gõ cụm nào trong nhóm thì tìm thêm các cụm còn lại. Chỉ cụm từ hai từ trở lên: một từ như
 * "lon" (lon nước), "bong" (bông tẩy trang) hay "lac" quá rộng. Cụm phải đứng trọn từ cả trong từ khoá lẫn trong tên hàng (`wordRegex`).
 */
export const DIALECT_GROUPS: ReadonlyArray<readonly string[]> = [
  ['ba chi', 'ba roi'],
  ['thit heo', 'thit lon'],
  ['suon heo', 'suon lon'],
  ['mo heo', 'mo lon'],
  ['gio heo', 'gio lon'],
  ['trai cay', 'hoa qua'],
  ['dua leo', 'dua chuot'],
  ['khoai mi', 'khoai san'],
  ['ngo ri', 'rau mui'],
  ['bap my', 'ngo my'],
  ['ca loc', 'ca qua'],
  ['bong hong', 'hoa hong'],
  ['bong cuc', 'hoa cuc'],
  ['bong lan', 'hoa lan'],
  ['bong ly', 'hoa ly'],
  ['bong sen', 'hoa sen'],
  ['bong huong duong', 'hoa huong duong'],
  ['bong cam chuong', 'hoa cam chuong'],
  ['bong tulip', 'hoa tulip'],
];

export interface DialectVariant {
  /** Từ khoá đã thay cụm (gấp dấu). */
  query: string;
  /** Cụm thay vào: tên hàng phải chứa cụm này trọn từ. */
  phrase: string;
  /** Biến thể thay hai nhóm cùng lúc: cụm thứ hai, tên hàng cũng phải chứa trọn từ. */
  also?: string;
}

export interface SearchExpansion {
  variants: DialectVariant[];
  /** Thẻ sản phẩm khớp thêm (thẻ dịp của khu Hoa). */
  tags: string[];
}

export const NO_EXPANSION: SearchExpansion = { variants: [], tags: [] };

/** Trần số biến thể mỗi từ khoá: mỗi biến thể thêm một nhánh OR trong cùng câu SQL. */
const MAX_VARIANTS = 4;

/**
 * Biến thể thay một nhóm đứng trước; còn chỗ trong trần thì thêm biến thể thay hai nhóm ("thit lon ba roi" → "thit heo ba chi"). Không thay ba
 * nhóm: câu như vậy hiếm và mỗi biến thể tốn một nhánh OR.
 */
export function dialectVariants(folded: string): DialectVariant[] {
  const padded = ` ${folded} `;
  const swaps = DIALECT_GROUPS.flatMap((group) => {
    const hit = group.find((p) => padded.includes(` ${p} `));
    return hit ? group.filter((p) => p !== hit).map((phrase) => ({ group, hit, phrase })) : [];
  });
  const swap = (text: string, s: (typeof swaps)[number]) => text.replace(` ${s.hit} `, ` ${s.phrase} `);
  const out: DialectVariant[] = swaps.map((s) => ({ query: swap(padded, s).trim(), phrase: s.phrase }));
  for (const [i, a] of swaps.entries()) {
    if (out.length >= MAX_VARIANTS) break;
    const once = swap(padded, a);
    for (const b of swaps.slice(i + 1)) {
      // Hai cụm chung một từ thì thay cụm đầu đã làm mất cụm sau: không có biến thể hai nhóm.
      if (b.group === a.group || !once.includes(` ${b.hit} `)) continue;
      out.push({ query: swap(once, b).trim(), phrase: a.phrase, also: b.phrase });
    }
  }
  return out.slice(0, MAX_VARIANTS);
}

/**
 * Dịp tặng (đã gấp dấu) → thẻ của khu Hoa: `dip-*` (importer) và các bộ sưu tập nguồn của dịp đó, vì hàng đồng bộ đầy đủ chỉ mang thẻ nguồn
 * (cùng bảng với bộ lọc dịp của /hoa-tuoi). "giang sinh" là cách gọi khác của Noel.
 */
const occasionTagList = (o: (typeof FLOWER_OCCASIONS)[number]) => [o.tag, ...FLOWER_OCCASION_SOURCE_TAGS[o.key]];
const OCCASION_PHRASES: ReadonlyArray<readonly [phrase: string, tags: readonly string[]]> = [
  ...FLOWER_OCCASIONS.map((o) => [foldVietnamese(o.label), occasionTagList(o)] as const),
  ['giang sinh', occasionTagList(FLOWER_OCCASIONS.find((o) => o.key === 'noel')!)],
];

/**
 * Chữ đi kèm dịp mà vẫn là ý "tìm quà/hoa": "quà sinh nhật", "bó hoa tặng sinh nhật mẹ". Có chữ khác ("bánh sinh nhật", "nến sinh nhật") thì
 * không đoán là hoa: tên hàng tự khớp như thường.
 */
const GIFT_WORDS = new Set([
  'qua', 'tang', 'hoa', 'bo', 'gio', 'hop', 'set', 'ke', 'lang', 'binh', 'chuc', 'mung', 'dip', 'ngay', 'le', 'cho', 'me', 'ba', 'vo',
  'chong', 'ban', 'nguoi', 'yeu', 'em', 'anh', 'chi', 'sep', 'dep', 'tuoi', 'y', 'nghia',
]);

export function occasionTags(folded: string): string[] {
  const padded = ` ${folded} `;
  const tags = new Set<string>();
  for (const [phrase, list] of OCCASION_PHRASES) {
    if (!padded.includes(` ${phrase} `)) continue;
    const rest = padded.replace(` ${phrase} `, ' ').trim().split(' ').filter(Boolean);
    if (rest.every((w) => GIFT_WORDS.has(w))) for (const t of list) tags.add(t);
  }
  return [...tags];
}

export function expandQuery(raw: string): SearchExpansion {
  const folded = foldVietnamese(raw);
  return { variants: dialectVariants(folded), tags: occasionTags(folded) };
}

/**
 * Chữ gõ khi bộ gõ tiếng Việt tắt: Telex ("nhaatj", "hongf", "ruwar", "ddaauf") và VNI ("ho62ng"). Chỉ dùng làm ứng viên sửa: người gọi chỉ
 * nhận kết quả khi nó dài từ 3 chữ, có trong từ vựng tên hàng và chữ gốc thì không (`correctPhrase`), nên "fuwa3e" hay "box" không bị đổi.
 */
export function telexFold(word: string): string {
  return word
    .replace(/(?<=[a-z])[1-9]+(?=[a-z]|$)/g, '')
    .replace(/dd/g, 'd')
    .replace(/uow/g, 'uo')
    .replace(/aa|aw/g, 'a')
    .replace(/ee/g, 'e')
    .replace(/oo|ow/g, 'o')
    .replace(/uw/g, 'u')
    .replace(/(?<=[aeiouy])[sfrxj](?=[bcdghklmnpqtv])/g, '')
    .replace(/(?<=..)[sfrxj]$/, '');
}

const REGEX_SPECIAL = /[\\^$.|?*+()[\]{}]/g;
const NOT_WORD = '[^a-z0-9]';

/**
 * Regex (cú pháp chung của JS và Postgres ARE) khớp cụm đã gấp dấu đứng trọn từ; giữa hai từ là một hay nhiều ký tự không chữ/số.
 * `openEnd`: từ cuối chỉ cần là đầu một từ ("dau go" khớp "dau goi"), cho lúc khách đang gõ dở.
 */
export function wordRegex(phrase: string, opts: { openEnd?: boolean } = {}): string {
  const words = phrase.split(' ').filter(Boolean).map((w) => w.replace(REGEX_SPECIAL, (c) => `\\${c}`));
  return `(^|${NOT_WORD})${words.join(`${NOT_WORD}+`)}${opts.openEnd ? '' : `($|${NOT_WORD})`}`;
}

function allTermsSql(q: string): Prisma.Sql {
  const terms = likeTermPatterns(q).map((t) => Prisma.sql`p."nameSearch" LIKE ${t} ESCAPE '!'`);
  return Prisma.sql`(${Prisma.join(terms, ' AND ')})`;
}

/**
 * 4 = cả cụm đứng trọn từ, 3 = cả cụm với từ cuối là đầu một từ, 2 = mọi từ đứng trọn từ (thứ tự nào cũng được), 1 = như 2 nhưng từ cuối là đầu
 * một từ, 0 = chỉ khớp chuỗi con ("hong" trong "khong"). Mức "đầu một từ" là cho ô gợi ý gọi theo từng phím ("dau go" ra "dầu gội"); nó phải
 * đứng dưới trọn từ, không thì "tra" xếp "trái cây", "tẩy trang" ngang "trà".
 */
function tierSql(q: string): Prisma.Sql {
  const folded = foldVietnamese(q);
  const all = folded.split(' ').filter(Boolean);
  const last = all[all.length - 1]!;
  const words = [...new Set(all)];
  const each = (openLast: boolean) =>
    Prisma.join(words.map((w) => Prisma.sql`p."nameSearch" ~ ${wordRegex(w, { openEnd: openLast && w === last })}`), ' AND ');
  // Mọi mức trên 0 đều kéo theo `each(true)`, nên dòng chỉ khớp chuỗi con dừng sau một phép thử.
  return Prisma.sql`CASE WHEN ${each(true)} THEN CASE WHEN p."nameSearch" ~ ${wordRegex(folded)} THEN 4 WHEN p."nameSearch" ~ ${wordRegex(folded, { openEnd: true })} THEN 3 WHEN ${each(false)} THEN 2 ELSE 1 END ELSE 0 END`;
}

/** Ranh giới từ trên tên còn dấu: chữ có dấu cũng là chữ, không thì "a" khớp trong "Đa". */
const NOT_VN_WORD = `[^a-z0-9A-Z${VN_FOLD_FROM}]`;

/**
 * Regex (JS và Postgres ARE) khớp cụm CÒN DẤU đứng trọn từ trong tên dạng NFC. Hoa/thường viết thành lớp ký tự vì `~*` và `lower()` không
 * hạ chữ có dấu ở collation C.
 */
export function accentedWordRegex(phrase: string): string {
  const anyCase = (w: string) =>
    [...w].map((c) => (c === c.toUpperCase() ? c.replace(REGEX_SPECIAL, (s) => `\\${s}`) : `[${c}${c.toUpperCase()}]`)).join('');
  const words = phrase.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean).map((w) => {
    const spellings = toneSpellings(w);
    return spellings.length > 1 ? `(?:${spellings.map(anyCase).join('|')})` : anyCase(w);
  });
  return `(^|${NOT_VN_WORD})${words.join(`${NOT_VN_WORD}+`)}($|${NOT_VN_WORD})`;
}

/** Hai cách đặt dấu đều đúng của oa, oe, uy ("khỏe"/"khoẻ", "hòa"/"hoà", "thủy"/"thuỷ"): [dấu ở chữ đầu, dấu ở chữ sau]. */
const TONE_PLACEMENTS: ReadonlyArray<readonly [string, string]> = ['oa', 'oe', 'uy'].flatMap(([first, second]) =>
  // Huyền, sắc, hỏi, ngã, nặng ở dạng dấu rời; NFC ghép lại thành một chữ.
  ['\u0300', '\u0301', '\u0309', '\u0303', '\u0323'].map((tone) => [`${first}${tone}${second}`.normalize('NFC'), `${first}${second}${tone}`.normalize('NFC')] as const),
);

function toneSpellings(word: string): string[] {
  for (const [a, b] of TONE_PLACEMENTS) {
    if (word.includes(a)) return [word, word.replace(a, b)];
    if (word.includes(b)) return [word, word.replace(b, a)];
  }
  return [word];
}

/**
 * Khách gõ có dấu: tên khớp khi bỏ dấu mà SAI dấu xuống dưới ("cá tra" dưới "trà"). Tên không chứa chữ gõ (khớp nhờ từ vùng miền hay thẻ dịp)
 * đứng nguyên, để còn hàng và bán chạy quyết. Gõ không dấu thì không thêm khoá xếp nào.
 */
function accentOrderSql(raw: string): Prisma.Sql {
  const typed = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const folded = foldVietnamese(typed);
  if (folded === typed) return Prisma.empty;
  return Prisma.sql`(p."nameSearch" !~ ${wordRegex(folded)} OR normalize(p.name, NFC) ~ ${accentedWordRegex(typed)}) DESC,`;
}

/** Trần số id của bước khớp (bằng `TEXT_MATCH_LIMIT` của CatalogService). */
export const RELEVANCE_MATCH_LIMIT = 2000;

/**
 * Bước khớp chính xác khi cờ bật: cùng điều kiện lọc với `textMatchSql` (mọi từ có trong tên, hoặc thẻ khớp nguyên văn), cộng biến thể vùng
 * miền và thẻ dịp trong CÙNG một câu SQL. Xếp:
 *  1. mức khớp (`tierSql`, lấy mức cao nhất giữa từ khoá gốc, các biến thể và thẻ);
 *     rồi tên đúng dấu nếu khách gõ có dấu (`accentOrderSql`);
 *  2. còn hàng (cùng luật thẻ: có phân loại đang bán, giá thật, tồn > 0);
 *  3. bán trong 30 ngày (`soldApp30d`, tín hiệu chuyển đổi gần nhất), rồi tổng đã bán, rồi nổi bật;
 *  4. tên mở đầu bằng từ khoá, khớp cả cụm chuỗi con, id: chỉ để thứ tự ổn định.
 * Mọi giá trị khách gõ là tham số ràng buộc; `ESCAPE '!'` là chữ trong câu. `isActive`/`approvalStatus` viết literal như `textMatchSql`.
 */
export function relevanceMatchSql(raw: string, exp: SearchExpansion, limit = RELEVANCE_MATCH_LIMIT): Prisma.Sql {
  const tags = [...new Set([raw.toLowerCase(), ...exp.tags])];
  const alts = exp.variants.map((v) => {
    const also = v.also ? Prisma.sql` AND p."nameSearch" ~ ${wordRegex(v.also)}` : Prisma.empty;
    return Prisma.sql`(${allTermsSql(v.query)} AND p."nameSearch" ~ ${wordRegex(v.phrase)}${also})`;
  });
  const tagHit = Prisma.sql`p.tags && ARRAY[${Prisma.join(tags)}]::text[]`;
  const match = Prisma.join([allTermsSql(raw), ...alts, tagHit], ' OR ');
  // Khớp thẻ (dịp, hay thẻ khách gõ nguyên văn) cùng mức với khớp nguyên cụm: ý định đã rõ, bán chạy quyết thứ tự.
  const tiers = Prisma.join([tierSql(raw), ...exp.variants.map((v) => tierSql(v.query)), Prisma.sql`CASE WHEN ${tagHit} THEN 4 ELSE 0 END`], ', ');
  return Prisma.sql`
    SELECT p.id FROM products p
    WHERE p."isActive" = true
      AND p."approvalStatus" = 'APPROVED'
      ${andChannelProductSql('p')}
      AND (${match})
    ORDER BY GREATEST(${tiers}) DESC,
      ${accentOrderSql(raw)}
      EXISTS (SELECT 1 FROM variations v WHERE v."productId" = p.id AND v."isActive" = true AND v.stock > 0
        AND v."retailPrice" > ${PRICE_ANOMALY_MAX_VND} AND (v."salePrice" IS NULL OR v."salePrice" > ${PRICE_ANOMALY_MAX_VND})) DESC,
      p."soldApp30d" DESC,
      (p."soldExternal" + p."soldApp") DESC,
      p."isFeatured" DESC,
      (p."nameSearch" LIKE ${likePrefixPattern(raw)} ESCAPE '!') DESC,
      (p."nameSearch" LIKE ${likeContainsPattern(raw)} ESCAPE '!') DESC,
      p.id ASC
    LIMIT ${limit}`;
}
