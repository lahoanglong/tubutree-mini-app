#!/usr/bin/env node
// API giả cho phần dựng phía máy chủ (SSR/ISR) của web khi chạy tests/cam-nang.web.spec.ts và tests/clips.web.spec.ts: /cam-nang, /cam-nang/chu-de/:slug,
// /cam-nang/:slug, khối "Cẩm nang liên quan" của trang sản phẩm, lưới /cam-nang/video và trang /cam-nang/video/:id gọi API từ máy chủ Next nên mock trình
// duyệt (support/mock-api.ts) không chặn được. Dữ liệu ở tests/support/cam-nang-fixture.json (bài) và tests/support/clips-fixture.json (video); sản phẩm
// (trang sản phẩm, thẻ giữa bài, thẻ sản phẩm của video) lấy từ tests/support/mss-catalog-fixture.json.
//
// Chạy (cổng mẫu; Playwright tự bật `next dev` trỏ vào API giả này vì E2E_API_PORT khớp và /api/health đã trả lời):
//   PORT=3141 node apps/e2e/scripts/cam-nang-fixture-api.mjs &
//   cd apps/e2e && E2E_SCOPE=web E2E_API_PORT=3141 E2E_WEB_PORT=3142 npx playwright test tests/cam-nang.web.spec.ts tests/clips.web.spec.ts --project="Web Customer" --project="Web Customer Mobile"
// Đường không khai ở dưới bị cắt kết nối, y như API chưa lên (cùng cách của mss-preview-fixture-api.mjs). apps/web/.next/cache/fetch-cache giữ phản hồi theo URL
// qua các lần chạy: đổi dữ liệu mẫu thì đổi PORT (hoặc xoá thư mục đó).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const read = (name) => JSON.parse(readFileSync(new URL(`../tests/support/${name}`, import.meta.url), 'utf8'));
const fx = read('cam-nang-fixture.json');
const clipsFx = read('clips-fixture.json');
const mss = read('mss-catalog-fixture.json');
const port = Number(process.env.PORT ?? 3141);

const P = mss.product;
const CARD = { id: P.id, slug: P.slug, brand: P.brand, name: P.name, thumbnail: null, basePrice: P.basePrice, salePrice: P.salePrice, isFeatured: false, inStock: true, repVariationId: P.variations[0].id };
// Món gắn vào bài nhưng không có thẻ trong thân bài: chỉ nó nằm ở khối "Mua chính hãng" cuối bài (món đã chèn giữa bài không lặp lại ở đó).
const EXTRA = { ...CARD, id: `${P.id}-extra`, slug: fx.extraProduct.slug, name: fx.extraProduct.name };
const FIRST = fx.articles[0];
// Sản phẩm gắn vào video đánh dấu `withMssProduct`: cùng sản phẩm của trang sản phẩm mẫu.
const CLIP_PRODUCT = { id: P.id, slug: P.slug, name: P.name, price: P.basePrice, salePrice: P.salePrice, image: null };
const toClip = ({ withMssProduct, ...c }) => ({ ...c, products: withMssProduct ? [CLIP_PRODUCT] : [] });
const CLIPS = clipsFx.clips.map(toClip);
const CLIPS_PAGE2 = clipsFx.page2.map(toClip);
const RELATED = fx.articles.slice(1, 3);

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
const notFound = (res, message) => send(res, 404, { statusCode: 404, message });

const page = (data, total) => ({ data, meta: { page: 1, limit: 12, total } });

function list(res, topic) {
  if (topic === fx.topic.slug) return send(res, 200, page(fx.articles.filter((a) => a.topic?.slug === topic), fx.topic.articleCount));
  if (topic) return send(res, 200, page([], 0));
  // total 13 với trang 12 bài: dù chỉ 3 bài hiện ra, "Xem thêm" vẫn có để spec bấm tải trang hai (trình duyệt, mock).
  return send(res, 200, page(fx.articles, 13));
}

function clipList(res, params) {
  if (params.get('topic')) return send(res, 200, { items: [], nextCursor: null });
  const product = params.get('product');
  if (product) return send(res, 200, { items: CLIPS.filter((c) => c.products.some((p) => p.slug === product)), nextCursor: null });
  if (params.get('cursor') === clipsFx.nextCursor) return send(res, 200, { items: CLIPS_PAGE2, nextCursor: null });
  return send(res, 200, { items: CLIPS, nextCursor: clipsFx.nextCursor });
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://fixture.local');
  const path = url.pathname.replace(/^\/api(?=\/)/, '');
  if (req.method !== 'GET') return req.socket.destroy();
  if (path === '/health') return send(res, 200, { status: 'ok' });
  if (path === '/clips') return clipList(res, url.searchParams);
  if (path === '/clips/home') return send(res, 200, CLIPS);
  if (path === '/clips/public-ids') return send(res, 200, CLIPS.filter((c) => c.indexable).map((c) => ({ id: c.id, updatedAt: c.publishedAt })));
  if (path.startsWith('/clips/')) {
    const id = decodeURIComponent(path.slice('/clips/'.length));
    const found = [...CLIPS, ...CLIPS_PAGE2].find((c) => c.id === id);
    return found ? send(res, 200, found) : notFound(res, 'Không tìm thấy video');
  }
  if (path === '/articles') return list(res, url.searchParams.get('topic'));
  // Bảng của middleware chỉ có slug cũ thứ nhất; slug thứ hai giả lúc middleware chưa kịp có bảng mới (trang tự chuyển hướng).
  if (path === '/articles/public-redirects') return send(res, 200, [{ from: fx.mergedSlug, to: FIRST.slug }]);
  if (path === '/articles/topics') return send(res, 200, [fx.topic, fx.emptyTopic]);
  if (path.startsWith('/articles/topics/')) {
    const slug = decodeURIComponent(path.slice('/articles/topics/'.length));
    return slug === fx.topic.slug ? send(res, 200, fx.topic) : notFound(res, 'Không tìm thấy chủ đề');
  }
  if (path.startsWith('/articles/for-product/')) {
    return send(res, 200, decodeURIComponent(path.slice('/articles/for-product/'.length)) === P.slug ? [FIRST] : []);
  }
  if (path.startsWith('/articles/')) {
    const slug = decodeURIComponent(path.slice('/articles/'.length));
    const hidden = slug === fx.noindexSlug;
    if (!hidden && ![FIRST.slug, fx.mergedSlug, fx.lateMergedSlug].includes(slug)) return notFound(res, 'Không tìm thấy bài viết');
    return send(res, 200, { ...FIRST, ...(hidden ? { slug, noindex: true } : {}), ...fx.detail, products: [CARD, EXTRA], related: RELATED });
  }
  if (path === '/products' && url.searchParams.has('slugs')) {
    const slugs = (url.searchParams.get('slugs') ?? '').split(',');
    return send(res, 200, { data: slugs.includes(P.slug) ? [CARD] : [], meta: { page: 1, limit: slugs.length, total: slugs.includes(P.slug) ? 1 : 0 } });
  }
  // Playwright chờ Trang chủ (webServer.url "/") trả 2xx trước khi chạy ca nào, mà `next dev` dựng Trang chủ lỗi 500 khi cả Bán chạy lẫn Danh mục đều không đọc được
  // (không như `next build`, dựng bản rỗng): hai đường này trả dữ liệu tối thiểu để Trang chủ lên được.
  if (path === '/products') return send(res, 200, { data: [CARD], meta: { page: 1, limit: 24, total: 1 } });
  if (path === '/categories') return send(res, 200, []);
  if (path === `/products/${P.slug}`) return send(res, 200, P);
  return req.socket.destroy();
}).listen(port, () => {
  console.log(`cam-nang-fixture-api: http://localhost:${port}/api (bài ${FIRST.slug}, video ${CLIPS[0].id}, sản phẩm ${P.slug})`);
});
