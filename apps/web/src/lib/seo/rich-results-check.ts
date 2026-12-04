/**
 * Bộ kiểm cục bộ cho dữ liệu có cấu trúc của trang sản phẩm theo các điều kiện của Google (Product snippet, Merchant listing, Breadcrumb, FAQ) mà
 * công cụ Rich Results Test kiểm: chạy được không cần mạng, nên đưa vào test. Trả về danh sách lỗi (rỗng = đạt). Chỉ kiểm điều kiện BẮT BUỘC và các lỗi
 * làm Google bỏ khối hoặc coi là đánh dấu gây hiểu nhầm; không thay cho Rich Results Test thật trên bản đã deploy.
 */

type Json = Record<string, unknown>;

const SCHEMA_AVAILABILITY = new Set(['InStock', 'OutOfStock', 'Discontinued', 'PreOrder', 'BackOrder', 'SoldOut', 'LimitedAvailability', 'OnlineOnly', 'InStoreOnly', 'PreSale'].map((a) => `https://schema.org/${a}`));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const absoluteHttps = (v: unknown): boolean => {
  if (typeof v !== 'string') return false;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
};

/** Chuỗi `undefined`/`NaN`/`null` lọt vào JSON hay số âm là dấu hiệu dữ liệu hỏng; kiểm toàn bộ cây. */
function scanValues(node: unknown, path: string, out: string[]): void {
  if (node === undefined) out.push(`${path}: undefined`);
  else if (typeof node === 'number' && !Number.isFinite(node)) out.push(`${path}: số không hữu hạn`);
  else if (node === null) out.push(`${path}: null`);
  else if (Array.isArray(node)) node.forEach((x, i) => scanValues(x, `${path}[${i}]`, out));
  else if (isObj(node)) for (const [k, v] of Object.entries(node)) scanValues(v, `${path}.${k}`, out);
}

function checkOffer(o: unknown, path: string, out: string[], opts: { needUrl: boolean }): void {
  if (!isObj(o)) return void out.push(`${path}: không phải đối tượng`);
  if (o['@type'] !== 'Offer') out.push(`${path}: @type phải là Offer`);
  if (!isNum(o.price) || o.price < 0) out.push(`${path}.price: phải là số >= 0`);
  else if (o.price === 0) out.push(`${path}.price: 0 đồng (giá lỗi) không được khai`);
  if (o.priceCurrency !== 'VND') out.push(`${path}.priceCurrency: phải là VND`);
  if (!SCHEMA_AVAILABILITY.has(String(o.availability))) out.push(`${path}.availability: không thuộc schema.org/ItemAvailability`);
  if (opts.needUrl && !absoluteHttps(o.url)) out.push(`${path}.url: phải là URL https tuyệt đối`);
  if (o.priceValidUntil !== undefined && (typeof o.priceValidUntil !== 'string' || !ISO_DATE.test(o.priceValidUntil))) out.push(`${path}.priceValidUntil: phải là YYYY-MM-DD`);
}

function checkProduct(p: Json, canonical: string | undefined, out: string[]): void {
  if (!isStr(p.name)) out.push('Product.name: bắt buộc');
  if (!isStr(p.description)) out.push('Product.description: không được rỗng');
  if (p.image !== undefined && !(Array.isArray(p.image) && p.image.length > 0 && p.image.every((i) => typeof i === 'string' && /^https?:\/\//.test(i)))) out.push('Product.image: danh sách URL http(s) không rỗng');
  if (!absoluteHttps(p.url)) out.push('Product.url: phải là URL https tuyệt đối');
  if (canonical && p.url !== canonical) out.push(`Product.url: phải bằng canonical (${canonical})`);
  if (p['@id'] !== undefined && typeof p['@id'] === 'string' && !String(p['@id']).startsWith(String(p.url))) out.push('Product.@id: phải bắt đầu bằng url');
  if (!isObj(p.brand) || !isStr(p.brand.name)) out.push('Product.brand.name: bắt buộc');

  const offers = p.offers;
  if (!isObj(offers)) out.push('Product.offers: bắt buộc (Offer hoặc AggregateOffer)');
  else if (offers['@type'] === 'AggregateOffer') {
    const list = offers.offers;
    if (!isNum(offers.lowPrice) || !isNum(offers.highPrice) || offers.lowPrice > offers.highPrice) out.push('AggregateOffer: lowPrice <= highPrice, cả hai là số');
    if (offers.priceCurrency !== 'VND') out.push('AggregateOffer.priceCurrency: phải là VND');
    if (!Array.isArray(list) || list.length < 2) out.push('AggregateOffer.offers: cần từ 2 Offer (một Offer thì dùng Offer)');
    else {
      if (offers.offerCount !== list.length) out.push('AggregateOffer.offerCount: phải bằng số Offer');
      list.forEach((o, i) => checkOffer(o, `AggregateOffer.offers[${i}]`, out, { needUrl: false }));
      const prices = list.map((o) => (isObj(o) ? o.price : undefined)).filter(isNum);
      if (prices.length === list.length && (Math.min(...prices) !== offers.lowPrice || Math.max(...prices) !== offers.highPrice)) out.push('AggregateOffer: lowPrice/highPrice phải khớp giá các Offer');
    }
  } else {
    checkOffer(offers, 'Product.offers', out, { needUrl: true });
  }
  if (isObj(offers)) {
    const rp = offers.hasMerchantReturnPolicy;
    if (rp !== undefined) {
      if (!isObj(rp) || rp['@type'] !== 'MerchantReturnPolicy' || !isStr(rp.returnPolicyCategory) || rp.applicableCountry !== 'VN') out.push('hasMerchantReturnPolicy: cần MerchantReturnPolicy có applicableCountry và returnPolicyCategory');
      else if (String(rp.returnPolicyCategory).endsWith('FiniteReturnWindow') && !(Number.isInteger(rp.merchantReturnDays) && (rp.merchantReturnDays as number) > 0)) out.push('MerchantReturnPolicy: FiniteReturnWindow cần merchantReturnDays > 0');
    }
    const sd = offers.shippingDetails;
    if (sd !== undefined) {
      const sdo = isObj(sd) ? sd : undefined;
      const rate = sdo && isObj(sdo.shippingRate) ? sdo.shippingRate : undefined;
      if (!rate || !isNum(rate.value) || rate.value < 0 || rate.currency !== 'VND' || !isObj(sdo?.shippingDestination)) out.push('shippingDetails: cần shippingRate (value >= 0, VND) và shippingDestination');
    }
  }
  const ar = p.aggregateRating;
  if (ar !== undefined) {
    if (!isObj(ar) || ar['@type'] !== 'AggregateRating') out.push('aggregateRating: @type sai');
    else {
      const best = isNum(ar.bestRating) ? ar.bestRating : 5;
      const worst = isNum(ar.worstRating) ? ar.worstRating : 1;
      if (!isNum(ar.ratingValue) || ar.ratingValue < worst || ar.ratingValue > best) out.push('aggregateRating.ratingValue: ngoài thang');
      if (!Number.isInteger(ar.reviewCount) || (ar.reviewCount as number) < 1) out.push('aggregateRating.reviewCount: số nguyên >= 1');
    }
  }
  // Đánh giá viết lại từ trang khác không được khai; phần `review` rời chỉ hợp lệ khi nội dung nằm trong HTML ban đầu: trang này vẽ đánh giá ở trình duyệt nên không khai.
  if (p.review !== undefined) out.push('Product.review: không khai (danh sách đánh giá vẽ ở trình duyệt, không có trong HTML ban đầu)');
}

function checkBreadcrumb(b: Json, out: string[]): void {
  const list = b.itemListElement;
  if (!Array.isArray(list) || list.length < 1) return void out.push('BreadcrumbList.itemListElement: cần ít nhất một mục');
  list.forEach((it, i) => {
    if (!isObj(it) || it['@type'] !== 'ListItem' || it.position !== i + 1 || !isStr(it.name)) out.push(`BreadcrumbList[${i}]: cần ListItem có position ${i + 1} liên tục và name`);
    // Mục cuối được bỏ `item`; các mục khác phải có URL tuyệt đối.
    else if (i < list.length - 1 && !absoluteHttps(it.item)) out.push(`BreadcrumbList[${i}].item: URL https tuyệt đối`);
    else if (it.item !== undefined && !absoluteHttps(it.item)) out.push(`BreadcrumbList[${i}].item: URL https tuyệt đối`);
  });
}

function checkFaq(f: Json, out: string[]): void {
  const main = f.mainEntity;
  if (!Array.isArray(main) || main.length < 1) return void out.push('FAQPage.mainEntity: cần ít nhất một câu hỏi');
  const seen = new Set<string>();
  main.forEach((q, i) => {
    const name = isObj(q) ? q.name : undefined;
    const text = isObj(q) && isObj(q.acceptedAnswer) ? q.acceptedAnswer.text : undefined;
    if (!isObj(q) || q['@type'] !== 'Question' || !isStr(name) || !isObj(q.acceptedAnswer) || q.acceptedAnswer['@type'] !== 'Answer' || !isStr(text)) out.push(`FAQPage[${i}]: cần Question có name và acceptedAnswer.text không rỗng`);
    else if (seen.has(name.trim().toLowerCase())) out.push(`FAQPage[${i}]: câu hỏi trùng`);
    else seen.add(name.trim().toLowerCase());
  });
}

/**
 * Kiểm các khối JSON-LD của một trang sản phẩm. `canonical` (nếu có) là URL canonical: `Product.url` phải khớp. Yêu cầu đúng một Product, một khối
 * BreadcrumbList trở lên và tối đa một FAQPage.
 */
export function checkProductJsonLd(blocks: readonly Record<string, unknown>[], canonical?: string): string[] {
  const out: string[] = [];
  const types = blocks.map((b) => b['@type']);
  if (types.filter((t) => t === 'Product').length !== 1) out.push('cần đúng một khối Product');
  if (!types.includes('BreadcrumbList')) out.push('cần BreadcrumbList');
  if (types.filter((t) => t === 'FAQPage').length > 1) out.push('chỉ một FAQPage');
  blocks.forEach((b, i) => {
    if (b['@context'] !== 'https://schema.org') out.push(`khối ${i}: @context phải là https://schema.org`);
    scanValues(b, `khối ${i}`, out);
    if (b['@type'] === 'Product') checkProduct(b, canonical, out);
    else if (b['@type'] === 'BreadcrumbList') checkBreadcrumb(b, out);
    else if (b['@type'] === 'FAQPage') checkFaq(b, out);
    else out.push(`khối ${i}: @type lạ (${String(b['@type'])})`);
  });
  return out;
}
