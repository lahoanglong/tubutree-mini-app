import { nextFeedPriceChange } from '@tubutree/app-core/commerce/feed-price';
import { ApiNotFoundError, createServerHttp } from './core-http-server';
import { feedEntries, productFeedXml, type FeedProduct } from './product-feed';

const MIN = 60_000;
const FRESH_MS = 15 * MIN;
const OFF_MS = MIN;
const RETRY_MS = MIN;
/** Mọi người đọc chờ chung một lượt dựng: API treo thì bỏ cuộc sớm để còn trả bản cũ. */
const TIMEOUT_MS = 20_000;
/** API hỏng lâu hơn mức này thì thôi trả bản cũ: giá và tồn đã quá lệch để chạy quảng cáo. */
const STALE_MAX_MS = 6 * 60 * MIN;

/**
 * `xml: null` = cờ tắt. `builtAt` là lúc đọc API, `until` là lúc phải hỏi lại API. `xmlUntil` là lúc một đợt Giờ vàng hết: dựng lại XML từ `products` đã nhớ,
 * không chờ `until`.
 */
interface Slot {
  products: readonly FeedProduct[];
  xml: string | null;
  xmlUntil: number;
  builtAt: number;
  until: number;
}

function render(products: readonly FeedProduct[], now: number): Pick<Slot, 'products' | 'xml' | 'xmlUntil'> {
  const entries = feedEntries(products, now);
  // Feed rỗng làm Google và Meta gỡ hết món đang chạy quảng cáo: coi như lỗi.
  if (entries.length === 0) throw new Error('feed sản phẩm rỗng');
  return { products, xml: productFeedXml(entries), xmlUntil: nextFeedPriceChange(products.flatMap((p) => p.variations), now) };
}

function xmlOf(s: Slot): string | null {
  const now = Date.now();
  if (s.xml !== null && now >= s.xmlUntil) Object.assign(s, render(s.products, now));
  return s.xml;
}

let slot: Slot | null = null;
let inflight: Promise<string | null> | null = null;
/** Lỗi gần nhất khi không có bản nào để trả; tới `until` mới hỏi lại API. */
let failure: { error: unknown; until: number } | null = null;

async function build(): Promise<string | null> {
  try {
    // revalidate 0: bản nhớ ở đây thay cho bộ đệm fetch của Next, vốn bỏ phản hồi trên 2 MB (cả danh mục kèm mô tả).
    // wave-preflight-ignore mock-api-fallback: chỉ máy chủ web gọi khi có lượt đọc /feed/san-pham.xml, không màn nào của khách gọi
    const { items } = await createServerHttp({ revalidate: 0, timeoutMs: TIMEOUT_MS }).get<{ items: FeedProduct[] }>('/products/merchant-feed');
    const now = Date.now();
    slot = { ...render(items, now), builtAt: now, until: now + FRESH_MS };
  } catch (err) {
    const now = Date.now();
    if (err instanceof ApiNotFoundError) {
      slot = { products: [], xml: null, xmlUntil: Infinity, builtAt: now, until: now + OFF_MS };
    } else {
      console.error('[feed/san-pham.xml]', err instanceof Error ? err.message : 'lỗi lạ');
      if (!slot?.xml || now - slot.builtAt > STALE_MAX_MS) {
        failure = { error: err, until: now + RETRY_MS };
        throw err;
      }
      slot = { ...slot, until: now + RETRY_MS };
    }
  }
  return xmlOf(slot);
}

/**
 * XML của feed, nhớ trong RAM của tiến trình web; null khi cờ `catalog.merchant_feed_enabled` tắt. Hết hạn thì người đọc chờ dựng lại chứ không nhận bản
 * cũ: Google đọc mỗi ngày một lần, trả bản cũ trước thì ngày nào cũng là giá hôm qua.
 */
export async function getProductFeedXml(): Promise<string | null> {
  if (slot && Date.now() < slot.until) return xmlOf(slot);
  if (failure && Date.now() < failure.until) throw failure.error;
  inflight ??= build().finally(() => {
    inflight = null;
  });
  return inflight;
}
