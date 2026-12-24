#!/usr/bin/env node
// API giả cho phần dựng phía máy chủ của tests/flower-occasion.web.spec.ts: trang /hoa-tuoi/<dịp>, /hoa-tuoi, trang món hoa và phép hỏi của middleware.
// Dữ liệu ở tests/support/flower-occasion-fixture.json: mỗi dịp một số mẫu (có dịp thiếu mẫu và dịp trống), lọc theo `tags` như API thật.
//
//   PORT=3301 node apps/e2e/scripts/flower-occasion-fixture-api.mjs &
//   cd apps/e2e && E2E_SCOPE=web E2E_API_PORT=3301 E2E_WEB_PORT=3302 npx playwright test tests/flower-occasion.web.spec.ts --project="Web Customer Mobile"
// Đường không khai bị cắt kết nối, y như API chưa lên. Đổi dữ liệu mẫu thì đổi PORT (apps/web/.next/cache giữ phản hồi theo URL).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const read = (name) => JSON.parse(readFileSync(new URL(`../tests/support/${name}`, import.meta.url), 'utf8'));
const fx = read('flower-occasion-fixture.json');
const base = read('mss-catalog-fixture.json').product;
const port = Number(process.env.PORT ?? 3301);
const fulfiller = { kind: 'MERCHANT', name: fx.merchant, shippingFee: null, freeShipFrom: null };

const PRODUCTS = fx.groups.flatMap((g) =>
  Array.from({ length: g.count }, (_, i) => {
    const slug = `${g.slug}-${i + 1}`;
    return {
      tag: g.tag,
      card: { id: slug, slug, brand: fx.merchant, name: `${g.name} ${i + 1}`, thumbnail: `${fx.imageHost}/${slug}.jpg`, basePrice: g.price + i * g.step, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${slug}`, fulfiller },
    };
  }),
);
const detail = ({ card, tag }) => ({
  ...base,
  ...card,
  shortDesc: null,
  description: '<p>Hoa tươi gói theo mẫu.</p>',
  images: [card.thumbnail],
  videos: [],
  certifications: [],
  ingredients: [],
  tags: [tag],
  storefrontSlug: 'la-vie-est-belle',
  fulfilment: 'MERCHANT',
  ratingAvg: 0,
  reviewCount: 0,
  variations: [{ id: card.repVariationId, sku: `LVEB-${card.slug}`, name: 'Mặc định', attributes: {}, retailPrice: card.basePrice, salePrice: null, stock: 10 }],
});

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function list(res, q) {
  const tags = q.get('tags')?.split(',');
  const limit = Number(q.get('limit') ?? 24);
  const page = Number(q.get('page') ?? 1);
  const min = Number(q.get('minPrice') ?? 0);
  const max = Number(q.get('maxPrice') ?? Infinity);
  const rows = PRODUCTS.filter((p) => (!tags || tags.includes(p.tag)) && p.card.basePrice >= min && p.card.basePrice <= max).map((p) => p.card);
  return send(res, 200, { data: rows.slice((page - 1) * limit, page * limit), meta: { page, limit, total: rows.length } });
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://fixture.local');
  const path = url.pathname.replace(/^\/api(?=\/)/, '');
  if (req.method !== 'GET') return req.socket.destroy();
  if (path === '/health') return send(res, 200, { status: 'ok' });
  if (path === '/config/public') return send(res, 200, fx.config);
  if (path === '/categories') return send(res, 200, []);
  if (path === '/products') return list(res, url.searchParams);
  const found = PRODUCTS.find((p) => path === `/products/${p.card.slug}`);
  if (found) return send(res, 200, detail(found));
  if (path.startsWith('/articles/for-product/')) return send(res, 200, []);
  return req.socket.destroy();
}).listen(port, () => {
  console.log(`flower-occasion-fixture-api: http://localhost:${port}/api (${PRODUCTS.length} mẫu hoa)`);
});
