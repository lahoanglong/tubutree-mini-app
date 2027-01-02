import { parseDescriptionSections } from '@tubutree/shared-types';
import type { ProductDetail, VariationDetail } from './api';
import { SITE_URL } from './site';
import { formatVnd } from './format-vnd';

const MAX_GALLERY = 12;
const JSON_LD_DESCRIPTION_MAX = 500;
const HTTP_URL = /^https?:\/\//i;

/**
 * Ảnh sản phẩm theo thứ tự hiển thị: ảnh đại diện trước, rồi các ảnh còn lại, bỏ trùng. Chỉ nhận http(s) vì URL ảnh do
 * đối tác/Pancake nhập (javascript:/data: không được lọt vào src hay JSON-LD).
 */
export function galleryImages(p: Pick<ProductDetail, 'thumbnail' | 'images'>): string[] {
  const seen = new Set<string>();
  for (const raw of [p.thumbnail, ...(p.images ?? [])]) {
    const url = typeof raw === 'string' ? raw.trim() : '';
    if (HTTP_URL.test(url)) seen.add(url);
    if (seen.size >= MAX_GALLERY) break;
  }
  return [...seen];
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * Mô tả từ Pancake có thể là HTML. Đổi sang văn bản thường (hiển thị bằng whitespace-pre-line) thay vì
 * dangerouslySetInnerHTML: không cần tin nội dung đối tác và không cần thư viện làm sạch.
 */
export function plainText(html: string | null | undefined): string {
  if (!html) return '';
  const text = html
    // Đề mục `## <mục>` của mô tả 5 mục: bỏ dấu "##" để meta description và JSON-LD không mang ký hiệu soạn thảo.
    .replace(/^##[ \t]+/gm, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\u0001')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\n*\u0001/g, '\n• ')
    .replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return ENTITY[e.toLowerCase()] ?? m;
    });
  return text
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const IN_STOCK = 'https://schema.org/InStock';
const OUT_OF_STOCK = 'https://schema.org/OutOfStock';
const DISCONTINUED = 'https://schema.org/Discontinued';

const BRAND_NAME = 'Tubu Tree';
export const META_DESCRIPTION_MAX = 160;

/**
 * Cắt mô tả meta ở ranh giới từ (không bỏ lửng giữa từ), gộp xuống một dòng và thêm "…" khi có cắt; kết quả luôn ≤ `max` ký tự.
 */
export function trimAtWord(text: string, max = META_DESCRIPTION_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max - 1);
  // Ký tự ngay sau điểm cắt là khoảng trắng nghĩa là đã cắt đúng ranh giới từ; ngược lại lùi về khoảng trắng gần nhất.
  const cut = flat[max - 1] === ' ' ? head : head.includes(' ') ? head.slice(0, head.lastIndexOf(' ')) : head;
  return `${cut.replace(/[\s,;:.\-–—]+$/, '')}…`;
}

/** Trần của `metaTitle`/`metaDesc` đã duyệt trong Admin (khớp `SEO_TITLE_MAX`/`SEO_DESC_MAX` ở apps/api): giá trị nhập ngoài Admin vượt trần thì cắt an toàn. */
export const META_TITLE_APPROVED_MAX = 65;
export const META_DESC_APPROVED_MAX = 155;

/**
 * SEO đã duyệt trong DB. API trả cả hai trường nhưng `ProductDetail` chưa khai, nên nhận qua kiểu cấu trúc tùy chọn:
 * trang truyền nguyên `product` nên giá trị tới nơi mà không cần đổi nơi gọi.
 */
export interface ApprovedSeo {
  metaTitle?: string | null;
  metaDesc?: string | null;
}

// Template tiêu đề gốc đã thêm " — Tubu Tree", nên hậu tố thương hiệu của chính `metaTitle` ("| Tubu Tree", "— Tubu Tree") phải gỡ để khỏi lặp.
const OWN_BRAND_SUFFIX = new RegExp(`\\s*[|—–-]\\s*${BRAND_NAME}\\s*$`, 'i');

const GENUINE = 'chính hãng';
/** Tiêu đề hay mô tả đã có chữ "chính hãng" (cả dạng không dấu, cả chữ ghép dấu kiểu NFD từ nguồn nhập ngoài) thì không nối thêm. */
const hasGenuine = (s: string): boolean => /chính hãng|chinh hang/i.test(s.normalize('NFC'));

/** Cờ `seo.hide_genuine_claim` (mặc định tắt = như cũ): bật thì mọi tiêu đề và mô tả meta của sản phẩm/thương hiệu không còn chữ "chính hãng". */
export interface SeoClaimOptions {
  hideGenuineClaim?: boolean;
  /** Khoá `checkout.ordering_paused`: mô tả không hứa mua, không hứa giao. */
  orderingPaused?: boolean;
}

/** Bỏ mọi chữ "chính hãng" (và dạng không dấu) kèm khoảng trắng đứng trước, rồi gọn lại khoảng trắng và dấu câu bị hở. "Hàng chính hãng tại X" → "Hàng tại X". */
function stripGenuine(text: string): string {
  // "không chính hãng" (cảnh báo hàng giả) không phải lời hứa nên giữ nguyên. Chữ không có lời hứa thì trả đúng bản gốc, không chỉnh gì khác.
  const claim = /\s*(?<!(?:không|khong)\s+(?:phải\s+)?)(?:chính\s+hãng|chinh\s+hang)/giu;
  const nfc = text.normalize('NFC');
  if (!claim.test(nfc)) return text;
  return nfc
    .replace(claim, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+([,.;:!?…])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[\s,.;:—–-]+/, '')
    .replace(/[\s,;:—–-]+$/, '')
    .trim();
}
/**
 * Tiêu đề (chưa gồm " — Tubu Tree", 12 ký tự) dài tối đa bao nhiêu thì còn chỗ nối " chính hãng" mà cả <title> không quá 65 ký tự, mức Google
 * thường hiện đủ ở kết quả tìm kiếm. Tên dài hơn thì giữ nguyên tên: tên và công dụng quan trọng hơn chữ "chính hãng".
 */
const GENUINE_TITLE_MAX = 65 - ' — Tubu Tree'.length - ` ${GENUINE}`.length;

const isOwnBrand = (brand: string | null | undefined): boolean => !brand?.trim() || brand.trim().toLowerCase() === BRAND_NAME.toLowerCase();
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` có `word` đứng thành từ riêng (không tính "an" trong "an toàn" là nhãn "An", hay "Co" trong "Coconut"). */
const containsWord = (text: string, word: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word.normalize('NFC'))}(?![\\p{L}\\p{N}])`, 'iu').test(text.normalize('NFC'));

type SellerInfo = Pick<ProductDetail, 'fulfilment' | 'fulfiller' | 'partnerOwned'>;

/**
 * Hàng Tubu Tree tự bán và đang nhận đơn: chỉ khi đó tiêu đề và mô tả meta mới hứa "chính hãng", "giao nhanh toàn quốc". Hàng gian hàng đối tác
 * (kể cả Tubu giao hộ) không được hứa "chính hãng" (cùng luật huy hiệu ở `storefront-badge.ts`) và giao theo phí riêng; gian hàng tạm nghỉ hay đã
 * ngừng bán thì không giao được. API cũ chưa trả `fulfiller` thì theo `fulfilment`.
 */
function tubuSells(p: SellerInfo): boolean {
  if (p.partnerOwned) return false;
  return p.fulfiller ? p.fulfiller.kind === 'TUBU' : p.fulfilment !== 'MERCHANT';
}

/**
 * `metaTitle` soạn tự động có dạng "Tên | Nhãn" dù tên đã chứa tên nhãn ("Nước giặt cho bé Pineboo 2,1L | Pineboo"): bỏ đuôi "| Nhãn"/"— Nhãn"
 * khi phần trước đã có tên nhãn, để tiêu đề không lặp một từ và còn chỗ cho chữ khác.
 */
function dropRepeatedBrand(title: string, brand: string | null | undefined): string {
  const b = brand?.trim();
  if (!b) return title;
  const suffix = new RegExp(`\\s*[|—–-]\\s*${escapeRegExp(b)}\\s*$`, 'i');
  const head = title.replace(suffix, '').trim();
  return head !== title && containsWord(head, b) ? head : title;
}

// Từ cuối cho thấy `metaTitle` trong DB bị cắt giữa câu ("… 500ml – Cho", "… x 10 bổ", "… 400g gồm"): dùng tiêu đề dựng từ tên thay vì để Google hiện câu cụt.
const DANGLING_LAST_WORD = /(?:^|[\s–—-])(?:cho|bổ|gồm|và|với|của|từ|để|giúp|có|là|x)$/iu;
const isCutOffTitle = (t: string | null | undefined): boolean => {
  const v = t?.trim();
  return !!v && (/[\s–—-]$/.test(v) || DANGLING_LAST_WORD.test(v.normalize('NFC')));
};

/**
 * Tiêu đề trang sản phẩm (chưa gồm hậu tố "— Tubu Tree" của template gốc). Có `metaTitle` đã duyệt thì dùng giá trị đó (bỏ đuôi tên nhãn lặp lại,
 * cắt an toàn nếu vượt trần); không thì dựng từ tên + nhãn, không lặp tên nhãn khi tên đã có hoặc nhãn là Tubu Tree. Hàng Tubu Tree tự bán thì
 * nối " chính hãng" khi còn chỗ và tiêu đề chưa có chữ đó.
 */
export function productTitle(p: Pick<ProductDetail, 'name' | 'brand'> & Partial<SellerInfo> & ApprovedSeo, opts: SeoClaimOptions = {}): string {
  const approved = isCutOffTitle(p.metaTitle) ? undefined : p.metaTitle?.trim();
  const brand = p.brand?.trim();
  let core: string;
  if (approved) {
    core = trimAtWord(dropRepeatedBrand(approved.replace(OWN_BRAND_SUFFIX, '').trim() || approved, brand), META_TITLE_APPROVED_MAX);
  } else {
    core = !isOwnBrand(brand) && !containsWord(p.name, brand!) ? `${p.name} — ${brand}` : p.name;
  }
  if (opts.hideGenuineClaim) return stripGenuine(core) || core;
  if (!tubuSells(p) || hasGenuine(core) || core.endsWith('…') || core.length > GENUINE_TITLE_MAX) return core;
  return `${core} ${GENUINE}`;
}

/** Mô tả meta ngắn hơn mức này thì Google hay tự lấy một đoạn trong trang thay vào; nối thêm câu về nơi bán cho đủ dài. */
const META_DESCRIPTION_MIN = 120;
// Câu riêng "Mua tại Tubu Tree." ở cuối mô tả soạn tự động: bỏ trước khi nối câu nơi bán để tên Tubu Tree không lặp hai lần. Chỉ bỏ khi nó là cả
// một câu (đầu chuỗi hoặc sau dấu chấm câu): "Có thể mua tại Tubu Tree" giữ nguyên.
const SHOP_SENTENCE = /(^|[.!?…])\s*(?:mua|bán|có bán) tại Tubu Tree\.?$/i;

/**
 * Nối `tail` thành câu sau `text` khi `text` ngắn dưới 120 ký tự và cả hai vừa trong `max`; không vừa thì trả `text` nguyên (không cắt câu nối
 * giữa chừng). Dấu ":", "—", "," cuối `text` được bỏ trước khi chấm câu.
 */
function appendSentence(text: string, tail: string, max: number): string {
  if (text.length >= META_DESCRIPTION_MIN) return text;
  const core = text.replace(/[\s:;,—–-]+$/, '');
  const sentence = core && !/[.!?…]$/.test(core) ? `${core}.` : core;
  const joined = sentence ? `${sentence} ${tail}` : tail;
  return joined.length <= max ? joined : text;
}

const BUY_PROMISE_SENTENCE = /(^|[.!?…])\s*mua tại Tubu Tree(?:, giao nhanh toàn quốc)?\.?$/i;

/** Vế mời mua hay hứa giao trong mô tả đã duyệt; "Giao…" cụt là câu giao hàng bị cắt giữa chừng. */
const PROMISE_CLAUSE = /^(?:giao (?:hàng|tận|toàn quốc)|giao(?=…|\.|$)|mua(?=…|\.{3}| \d| nhiều)|miễn phí (?:giao|ship)|freeship)|giao nhanh/i;

/** Tạm ngưng đặt hàng: bỏ chữ "Mua" mở đầu, và từ vế mời mua hay hứa giao tới hết câu đó. */
function dropBuyPromises(text: string): string {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((sentence) => {
      // Dấu phẩy không có khoảng trắng là dấu thập phân ("2,1L").
      const clauses = sentence.split(/,\s+/);
      const at = clauses.findIndex((c) => PROMISE_CLAUSE.test(c));
      if (at < 0) return sentence;
      return at === 0 ? '' : `${clauses.slice(0, at).join(', ')}.`;
    })
    .filter(Boolean)
    .join(' ')
    .replace(/^Mua (?!tại )(?=.*?tại Tubu Tree)/, '');
}

/** Mô tả quá ngắn của hàng Tubu Tree tự bán: bỏ câu "Mua tại Tubu Tree." cũ rồi nối câu nơi bán. Hàng khác giữ nguyên mô tả. */
function withShopSentence(text: string, max: number, promise: boolean, hideGenuine = false, paused = false): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (paused) {
    const source = hideGenuine ? stripGenuine(flat) : flat;
    const core = dropBuyPromises(source.replace(BUY_PROMISE_SENTENCE, '$1').trim());
    // Mô tả vốn đã có câu nơi mua thì chỉ cắt câu đó, không nối câu khác thay vào.
    if (hideGenuine || !promise || core !== source || flat.length >= META_DESCRIPTION_MIN || hasGenuine(core)) return core;
    return appendSentence(core, `Hàng ${GENUINE} tại Tubu Tree.`, max);
  }
  if (hideGenuine) {
    // Cờ bật: không hứa "chính hãng"; câu nơi bán vẫn nối như hàng đối tác (không có chữ đó).
    const clean = stripGenuine(flat);
    if (!promise || clean.length >= META_DESCRIPTION_MIN) return clean;
    const joined = appendSentence(clean.replace(SHOP_SENTENCE, '$1').trim(), 'Mua tại Tubu Tree, giao nhanh toàn quốc.', max);
    return joined === clean.replace(SHOP_SENTENCE, '$1').trim() ? clean : joined;
  }
  if (!promise || flat.length >= META_DESCRIPTION_MIN) return flat;
  const core = flat.replace(SHOP_SENTENCE, '$1').trim();
  const tail = hasGenuine(core) ? 'Mua tại Tubu Tree, giao nhanh toàn quốc.' : `Hàng ${GENUINE} tại Tubu Tree, giao nhanh toàn quốc.`;
  const joined = appendSentence(core, tail, max);
  return joined === core ? flat : joined;
}

type DescribedProduct = Pick<ProductDetail, 'name' | 'brand' | 'shortDesc' | 'description'> & Partial<SellerInfo> & ApprovedSeo;

/**
 * Mô tả soạn tự động mở bằng đúng tên sản phẩm rồi nhắc lại tên ở câu sau ("Nước giặt cho bé Pineboo 2,1L. Nước giặt sinh học cho bé Pineboo…"):
 * bỏ câu đầu khi phần còn lại đủ nội dung (>= 40 ký tự). Mô tả chỉ có tên thì giữ nguyên.
 */
function dropNameEcho(text: string, name: string): string {
  const m = /^(.+?[.!?])\s+(\S[\s\S]*)$/u.exec(text);
  if (!m) return text;
  const norm = (x: string) => x.normalize('NFC').toLowerCase().replace(/[\s.!?:;,]+$/u, '').trim();
  return norm(m[1]!) === norm(name) && m[2]!.length >= 40 ? m[2]! : text;
}

/**
 * Chữ của chính sản phẩm cho máy tìm kiếm: mô tả ngắn, rồi mô tả đầy đủ. Mô tả 5 mục chỉ lấy tên và Điểm nổi bật: cả chuỗi thì kết quả tìm kiếm mở
 * bằng tên đề mục và nhãn "Hỏi:/Đáp:".
 */
function ownText(p: Pick<ProductDetail, 'name' | 'shortDesc' | 'description'>): string {
  const short = plainText(p.shortDesc);
  if (short) return short;
  const sections = parseDescriptionSections(p.description);
  if (!sections) return plainText(p.description);
  const highlights = plainText(sections.highlights).replace(/\s+/g, ' ');
  return !highlights || highlights.toLowerCase().startsWith(p.name.trim().toLowerCase()) ? highlights : `${p.name}. ${highlights}`;
}

/** Mô tả gốc và trần độ dài của nó: `metaDesc` đã duyệt, rồi mô tả ngắn, rồi mô tả đầy đủ (chuỗi rỗng từ Pancake không rơi xuống `??`), cuối cùng dựng từ tên + nhãn. */
function baseDescription(p: DescribedProduct): [text: string, max: number] {
  const approved = p.metaDesc?.trim();
  if (approved) return [trimAtWord(approved, META_DESC_APPROVED_MAX), META_DESC_APPROVED_MAX];
  const own = dropNameEcho(ownText(p), p.name);
  if (own) return [trimAtWord(own), META_DESCRIPTION_MAX];
  return [nameLine(p), META_DESCRIPTION_MAX];
}

function nameLine(p: Pick<DescribedProduct, 'name' | 'brand'>): string {
  const brand = p.brand?.trim();
  return isOwnBrand(brand) ? `${p.name} — sản phẩm thiên nhiên.` : `${p.name} — ${brand}.`;
}

/** Mô tả meta: mô tả gốc (`baseDescription`); hàng Tubu Tree tự bán mà mô tả dưới 120 ký tự thì nối câu nơi bán (`withShopSentence`). */
export function productMetaDescription(p: DescribedProduct, opts: SeoClaimOptions = {}): string {
  const [text, max] = baseDescription(p);
  // Tạm ngưng mà mô tả chỉ gồm lời hứa thì cắt xong còn rỗng.
  return withShopSentence(text, max, tubuSells(p), opts.hideGenuineClaim === true, opts.orderingPaused === true) || nameLine(p);
}

const SHARE_CARD_MAX = 200;
/** Giá từ 1.000đ trở xuống là giá lỗi sót từ đồng bộ (cùng ngưỡng `PRICE_ANOMALY_MAX_VND` của API): không lên thẻ chia sẻ. */
const SANE_SHARE_PRICE_MIN = 1_001;

/**
 * Mô tả cho thẻ chia sẻ (og:description, twitter): mở bằng dòng giá ("Giá 150.000đ." hoặc "Giá từ 90.000đ." khi nhiều phân loại giá khác nhau) để
 * khách thấy giá ngay trong tin Zalo/Facebook, rồi tới mô tả. Giá là giá niêm yết đang bán của phân loại còn hàng (`salePrice ?? retailPrice`), không tính Giờ vàng
 * (trang dựng tĩnh 5 phút, không biết đợt). Không có giá hợp lệ thì chỉ trả mô tả. Mô tả meta của <head> giữ nguyên (đã chỉnh cho SEO).
 */
export function shareCardDescription(p: { variations: readonly Pick<VariationDetail, 'retailPrice' | 'salePrice' | 'stock'>[] }, description: string): string {
  // Giá khách mua được ngay: chỉ phân loại còn hàng; hết cả thì lùi về mọi phân loại (thẻ vẫn có giá thay vì trống).
  const buyable = p.variations.filter((v) => v.stock > 0);
  const prices = (buyable.length > 0 ? buyable : p.variations).map((v) => v.salePrice ?? v.retailPrice).filter((n) => Number.isFinite(n) && n >= SANE_SHARE_PRICE_MIN);
  if (prices.length === 0) return description;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const fmt = (n: number) => formatVnd(n);
  const lead = `${low === high ? 'Giá' : 'Giá từ'} ${fmt(low)}.`;
  return trimAtWord(`${lead} ${description}`, SHARE_CARD_MAX);
}

/** Tình trạng bán cho JSON-LD: gian hàng tạm nghỉ → hết hàng, đã ngừng bán → Discontinued, còn lại theo tồn kho. */
export function productAvailability(p: Pick<ProductDetail, 'variations' | 'fulfiller'>): string {
  const f = p.fulfiller;
  if (f?.kind === 'UNAVAILABLE') return f.reason === 'STORE_PAUSED' ? OUT_OF_STOCK : DISCONTINUED;
  return p.variations.some((v) => v.stock > 0) ? IN_STOCK : OUT_OF_STOCK;
}

/**
 * Mô tả meta của trang thương hiệu: khẩu hiệu, rồi câu giới thiệu, cuối cùng dựng từ tên (+ xuất xứ nếu có). Bản ngắn dưới 120 ký tự (khẩu hiệu
 * thường chỉ vài chữ) thì nối câu mời mua tại Tubu Tree khi vừa 160 ký tự; chữ "chính hãng" chỉ có khi thương hiệu đã được xác minh.
 */
export function brandMetaDescription(b: { name: string; tagline?: string | null; story?: string | null; origin?: string | null; isVerified?: boolean }, opts: SeoClaimOptions = {}): string {
  const out = brandMetaDescriptionRaw(b, opts.hideGenuineClaim === true, opts.orderingPaused === true);
  return opts.hideGenuineClaim ? stripGenuine(out) || out : out;
}

function brandMetaDescriptionRaw(b: { name: string; tagline?: string | null; story?: string | null; origin?: string | null; isVerified?: boolean }, hide: boolean, paused: boolean): string {
  const tagline = plainText(b.tagline);
  const story = plainText(b.story);
  const origin = b.origin?.trim();
  const tail = `Mua sản phẩm ${b.name}${b.isVerified && !hide ? ` ${GENUINE}` : ''} tại Tubu Tree, giao nhanh toàn quốc.`;
  // Câu giới thiệu chỉ nói "trên Tubu Tree" khi không có câu nối (câu nối đã có tên Tubu Tree).
  const short = trimAtWord(tagline || (story ? `${b.name}: ${story}` : `${b.name}${origin ? ` đến từ ${origin}` : ''} — thương hiệu sống xanh.`));
  const joined = paused ? short : appendSentence(short, tail, META_DESCRIPTION_MAX);
  if (joined !== short) return joined;
  return !tagline && story ? trimAtWord(`${b.name} trên Tubu Tree: ${story}`) : short;
}

export interface Crumb {
  name: string;
  /** Đường dẫn trong site (có thể kèm query); bỏ trống ở mục cuối nếu không có URL riêng. */
  href?: string;
}

/** Dữ liệu có cấu trúc BreadcrumbList; mọi URL được đổi sang tuyệt đối. */
export function breadcrumbJsonLd(items: readonly Crumb[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      ...(c.href ? { item: `${SITE_URL}${c.href}` } : {}),
    })),
  };
}

/**
 * Chính sách đổi trả và vận chuyển để khai trong Offer. Mỗi phần chỉ được khai khi có số thật từ cấu hình công khai (thiếu thì bỏ phần đó,
 * không đoán). Trang gọi hàm không truyền gì cho sản phẩm của gian hàng đối tác: họ giao riêng với phí và hạn đổi trả riêng.
 */
export interface ProductPolicySeo {
  /** Số ngày được đổi/trả kể từ khi giao (returns.window_days); 0 = không nhận đổi trả. */
  returnWindowDays?: number;
  shipping?: {
    /** Từ mức tiền hàng này phần hàng Tubu Tree giao được miễn phí vận chuyển. */
    freeThreshold?: number;
    /** Phí cố định khi chưa đạt ngưỡng. */
    flatFee?: number;
  };
}

const isMoney = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** schema.org/MerchantReturnPolicy trỏ về trang chính sách đổi trả; số ngày không hợp lệ thì không khai gì. */
function returnPolicyLd(days: number | undefined): Record<string, unknown> | undefined {
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 0 || days > 365) return undefined;
  const base = { '@type': 'MerchantReturnPolicy', applicableCountry: 'VN', merchantReturnLink: `${SITE_URL}/chinh-sach/doi-tra` };
  return days === 0
    ? { ...base, returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' }
    : { ...base, returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: days };
}

/**
 * schema.org/OfferShippingDetails cho MỘT đơn vị hàng: giá của mọi phân loại đều đạt ngưỡng thì miễn phí (rate 0), đều dưới ngưỡng thì phí cố định.
 * Giá nằm hai bên ngưỡng (một sản phẩm nhiều phân loại) thì không khai, vì cùng một Offer không thể vừa miễn phí vừa tính phí. Thiếu ngưỡng hoặc phí thì không khai.
 * Dựa trên giá niêm yết của trang: giá Giờ vàng là tạm thời và checkout tính ngưỡng trên giá lúc đó, nên một sản phẩm sát ngưỡng có thể bị tính phí trong khung Giờ vàng.
 * Không khai `deliveryTime`: Google cần cả `handlingTime` lẫn `transitTime`, còn cấu hình công khai chỉ có một khoảng ngày giao dự kiến (tổng, không tách chuẩn bị hàng và vận chuyển).
 */
function shippingLd(prices: number[], shipping: ProductPolicySeo['shipping']): Record<string, unknown> | undefined {
  const free = shipping?.freeThreshold;
  const fee = shipping?.flatFee;
  if (!isMoney(free) || !isMoney(fee) || prices.length === 0 || !prices.every(isMoney)) return undefined;
  const allFree = prices.every((p) => p >= free);
  const allPaid = prices.every((p) => p < free);
  if (!allFree && !allPaid) return undefined;
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: allFree ? 0 : fee, currency: 'VND' },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'VN' },
  };
}

/**
 * Giá khách thấy của một phân loại lúc dựng trang (giá Giờ vàng khi đợt đang chạy và rẻ hơn) và mốc hết hạn ISO của giá đó khi nó có hạn thật.
 * Trang truyền vào để file này không phụ thuộc quy tắc Giờ vàng; thiếu thì dùng giá đang bán (salePrice ?? retailPrice).
 */
export type VariationPriceSeo = (v: VariationDetail) => { price: number; endAt?: string };

const NEW_CONDITION = 'https://schema.org/NewCondition';
const VN_OFFSET_MS = 7 * 3_600_000;

/** Ngày YYYY-MM-DD theo giờ Việt Nam (+07, không đổi giờ theo mùa) của một mốc ISO; mốc thiếu hoặc hỏng thì undefined. */
export function vnDateOf(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + VN_OFFSET_MS).toISOString().slice(0, 10) : undefined;
}

/** Ngày cuối (giờ Việt Nam) còn giá có hạn tới `endAt`. `endAt` là mốc loại trừ: đợt hết lúc 00:00 ngày 22 thì ngày cuối là 21. */
function lastVnDayBefore(endAt: string | undefined): string | undefined {
  const t = endAt ? Date.parse(endAt) : NaN;
  return Number.isFinite(t) ? vnDateOf(new Date(t - 1).toISOString()) : undefined;
}

/** Tình trạng một phân loại: gian hàng chưa nhận đơn thì theo cả sản phẩm (hết hàng/ngừng bán), còn lại theo tồn của chính phân loại. */
function variationAvailability(p: Pick<ProductDetail, 'variations' | 'fulfiller'>, v: VariationDetail): string {
  if (p.fulfiller?.kind === 'UNAVAILABLE') return productAvailability(p);
  return v.stock > 0 ? IN_STOCK : OUT_OF_STOCK;
}

/**
 * Dữ liệu có cấu trúc schema.org/Product để Google hiện giá, tình trạng hàng, đổi trả, vận chuyển và đánh giá ở kết quả tìm kiếm.
 * Giá phải khớp giá hiển thị: `priceOf` đưa giá Giờ vàng vào khi đợt đang chạy, và chỉ khi đó mới có `priceValidUntil` (ngày kết thúc đợt). Giá thường
 * không có hạn nên không khai ngày nào. Nhiều phân loại: AggregateOffer kèm một Offer cho mỗi phân loại (sku, giá, tồn kho riêng).
 * Ngưỡng miễn phí vận chuyển xét trên chính giá đã khai (giá khách trả): giá Giờ vàng dưới ngưỡng thì phí ship không được ghi 0 đ.
 */
export function productJsonLd(p: ProductDetail & ApprovedSeo, url: string, policy?: ProductPolicySeo, priceOf?: VariationPriceSeo): Record<string, unknown> {
  const images = galleryImages(p);
  const listed = p.variations.map((v) => v.salePrice ?? v.retailPrice);
  const priced = p.variations.map((v, i) => ({ v, ...(priceOf?.(v) ?? { price: listed[i]! }) }));
  const prices = priced.map((x) => x.price);
  const availability = productAvailability(p);

  let offers: Record<string, unknown>;
  if (p.variations.length > 1) {
    offers = {
      '@type': 'AggregateOffer',
      priceCurrency: 'VND',
      lowPrice: Math.min(...prices),
      highPrice: Math.max(...prices),
      offerCount: p.variations.length,
      availability,
      offers: priced.map(({ v, price, endAt }) => {
        const offer: Record<string, unknown> = { '@type': 'Offer' };
        const name = v.name?.trim();
        if (name) offer.name = name;
        const sku = v.sku?.trim();
        if (sku) offer.sku = sku;
        Object.assign(offer, { priceCurrency: 'VND', price, availability: variationAvailability(p, v), itemCondition: NEW_CONDITION });
        const until = lastVnDayBefore(endAt);
        if (until) offer.priceValidUntil = until;
        return offer;
      }),
    };
  } else {
    offers = { '@type': 'Offer', url, priceCurrency: 'VND', price: prices[0] ?? p.salePrice ?? p.basePrice, availability, itemCondition: NEW_CONDITION };
    const until = lastVnDayBefore(priced[0]?.endAt);
    if (until) offers.priceValidUntil = until;
  }
  const returnPolicy = returnPolicyLd(policy?.returnWindowDays);
  if (returnPolicy) offers.hasMerchantReturnPolicy = returnPolicy;
  const shippingDetails = shippingLd(prices.length > 0 ? prices : [p.salePrice ?? p.basePrice], policy?.shipping);
  if (shippingDetails) offers.shippingDetails = shippingDetails;

  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name: p.name,
    url,
    brand: { '@type': 'Brand', name: p.brand?.trim() || BRAND_NAME },
    // Chuỗi rỗng từ Pancake không rơi xuống `??`; mô tả JSON-LD không bao giờ rỗng vì Google coi thiếu `description` là cảnh báo.
    // Không dùng mô tả meta: câu nơi bán ("Hàng chính hãng tại Tubu Tree…") là lời mời cho kết quả tìm kiếm, không phải mô tả sản phẩm.
    description: (ownText(p) || baseDescription(p)[0]).slice(0, JSON_LD_DESCRIPTION_MAX),
    offers,
  };
  if (images.length > 0) ld.image = images;
  if (p.variations.length === 1 && p.variations[0]!.sku) ld.sku = p.variations[0]!.sku;
  // AggregateRating chỉ lấy từ đánh giá khách viết trong app (`appRating`): hướng dẫn dữ liệu có cấu trúc của Google không cho khai đánh giá
  // lấy từ trang khác (đánh giá nhập từ sàn vẫn hiện trên trang với nhãn "Từ sàn"). Chưa có đánh giá trong app, hoặc API cũ không trả `appRating`,
  // thì không khai gì. `appRating` chỉ đếm đánh giá đang hiển thị. Số lệch thang 1–5 (dữ liệu hỏng) cũng không khai.
  // Google đòi số khai trùng số khách thấy: trang in `ratingAvg`/`reviewCount` (gộp cả sàn), nên có lẫn đánh giá sàn thì hai số lệch và không khai.
  const reviewCount = p.appRating?.count ?? 0;
  const ratingAvg = p.appRating?.average ?? 0;
  const matchesPage = reviewCount === p.reviewCount && ratingAvg === p.ratingAvg;
  if (matchesPage && Number.isInteger(reviewCount) && reviewCount >= 1 && ratingAvg >= 1 && ratingAvg <= 5) {
    ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: ratingAvg, reviewCount, bestRating: 5, worstRating: 1 };
  }
  return ld;
}

/** JSON an toàn để đặt trong <script type="application/ld+json">: thoát "<" để chuỗi trong dữ liệu không đóng được thẻ script. */
export const jsonLdScript = (data: unknown): string => JSON.stringify(data).replace(/</g, '\\u003c');
