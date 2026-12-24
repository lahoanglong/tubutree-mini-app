import { getProductFeedXml } from '@/lib/product-feed-cache';

// Không dựng sẵn lúc build: API chưa chạy khi `next build`, và bản dựng sẵn sẽ giữ 404 của lúc cờ còn tắt.
export const dynamic = 'force-dynamic';

const failed = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } });

/** Danh sách sản phẩm theo khuôn Google Merchant (RSS 2.0, thẻ `g:`), Meta đọc được cùng tệp. Cờ `catalog.merchant_feed_enabled` tắt thì 404. */
export async function GET(): Promise<Response> {
  try {
    const xml = await getProductFeedXml();
    if (xml === null) return failed(404);
    return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'private, no-cache', 'x-robots-tag': 'noindex' } });
  } catch {
    return failed(503, { 'retry-after': '300' });
  }
}
