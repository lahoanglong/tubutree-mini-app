import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fillTemplate } from '@tubutree/app-core/copy-template';
import { WEB_ONLY_COPY } from '@tubutree/app-core/commerce/web-only-copy';
import { SHOP_COPY } from '@tubutree/app-core/shop-copy';

const { inlineCopy } = createRequire(import.meta.url)('../inline-copy-loader.cjs') as { inlineCopy: (source: string, file: string) => string };

const FROM = "import { fillCopy } from '@tubutree/app-core/shop-copy';\n";
/** Chạy biểu thức sau khi biến đổi. `fillCopy` cố ý không có trong phạm vi: lỡ còn gọi là ném lỗi. */
const run = (expr: string, on?: boolean) => {
  const body = inlineCopy(`${FROM}return ${expr};`, 'x.tsx').split('\n').slice(1).join('\n');
  return new Function('__fillTemplate', 'on', body)(fillTemplate, on) as string;
};

describe('inlineCopy: câu chữ nằm ngay trong mô-đun dùng nó, không kéo cả bảng SHOP_COPY', () => {
  it('khoá viết thẳng: ra đúng câu trong bảng, có và không có biến', () => {
    expect(run("fillCopy('flash.slotLive')")).toBe(SHOP_COPY['flash.slotLive']);
    expect(run("fillCopy('flash.limit', { n: 3 })")).toBe(fillTemplate(SHOP_COPY['flash.limit']!, { n: 3 }));
  });

  it('chọn một trong hai khoá: cả hai nhánh đều đúng', () => {
    const expr = "fillCopy(on ? 'coupon.copiedToast' : 'coupon.copyShowToast', { code: 'A1' })";
    expect(run(expr, true)).toBe(fillTemplate(SHOP_COPY['coupon.copiedToast']!, { code: 'A1' }));
    expect(run(expr, false)).toBe(fillTemplate(SHOP_COPY['coupon.copyShowToast']!, { code: 'A1' }));
  });

  it('khoá ghép lúc chạy, khoá không có trong bảng, hàm trùng tên từ nơi khác: giữ nguyên lời gọi', () => {
    for (const src of [`${FROM}fillCopy(\`trust.\${k}.title\`);`, `${FROM}fillCopy('khong.co');`, `${FROM}fillCopy(on ? 'flash.limit' : k);`, "import { fillCopy } from './khac';\nfillCopy('flash.limit');"]) {
      expect(inlineCopy(src, 'x.ts')).toBe(src);
    }
  });

  it("giữ nguyên số dòng và chỉ thị 'use client' ở đầu tệp", () => {
    const src = `'use client';\n${FROM}\nconst a = fillCopy(\n  'flash.slotLive',\n);\nconst b = 1;`;
    const out = inlineCopy(src, 'x.ts');
    expect(out).not.toBe(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out.startsWith("'use client';")).toBe(true);
  });

  it('chữ web-only và chữ gói đầu cũng được thay', () => {
    expect(inlineCopy("import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';\nfillWebCopy('wait.slow');", 'x.ts')).toContain(JSON.stringify(WEB_ONLY_COPY['wait.slow']));
    expect(inlineCopy("import { fillBootCopy } from '../shop-copy-boot';\nfillBootCopy('flash.title');", 'x.ts')).toContain('"Giờ vàng"');
  });
});

const SRC = __dirname;
const CORE = join(SRC, '../../../packages/app-core/src');

/** Tệp nhập tĩnh từ `entry` (bỏ `import type` và `import()`), trong apps/web/src và app-core; không đi tiếp qua tệp mà `stop` nhận. */
function staticFiles(entry: string, stop?: (file: string) => boolean): string[] {
  const seen = new Set<string>();
  const queue = [join(SRC, entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (stop?.(file)) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)) {
      const id = m[1]!;
      const base = id.startsWith('@/') ? join(SRC, id.slice(2)) : id.startsWith('@tubutree/app-core/') ? join(CORE, id.slice(19)) : id.startsWith('.') ? join(file, '..', id) : null;
      const next = base && ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => base + ext).find((f) => existsSync(f));
      if (next) queue.push(next);
    }
  }
  return [...seen];
}

describe('trang chi tiết: bộ kịch bản câu chuyện chỉ tải ở món có câu chuyện', () => {
  it('không khối client nào của trang nhập tĩnh bộ kịch bản', () => {
    const isClient = (f: string) => /^'use client'/.test(readFileSync(f, 'utf8'));
    const clients = staticFiles('app/san-pham/[slug]/page.tsx', isClient).filter(isClient);
    expect(clients.length).toBeGreaterThan(20);
    const heavy = clients.filter((f) => staticFiles(relative(SRC, f)).some((g) => /commerce\/story-presets/.test(g)));
    expect(heavy.map((f) => relative(SRC, f))).toEqual([]);
  });
});

describe('khối chưa cần lúc mở trang không chen đường truyền của nút mua', () => {
  // `next/dynamic` phát sẵn thẻ tải trước cho chunk của nó trong HTML, nên chunk về cùng lúc với mã của nút; `React.lazy` chỉ tải khi React vẽ tới.
  it.each(['app/san-pham/[slug]/product-reviews-lazy.tsx', 'app/san-pham/[slug]/pdp-story-lazy.tsx', 'app/san-pham/[slug]/pdp-story-band.tsx'])('%s không dùng next/dynamic', (file) => {
    expect(readFileSync(join(SRC, file), 'utf8')).not.toContain("from 'next/dynamic'");
  });

  it('nội dung hai trang 404 không nằm trong JS mở trang', () => {
    for (const entry of ['app/not-found.tsx', 'app/san-pham/[slug]/not-found.tsx']) {
      expect(staticFiles(entry).filter((f) => /empty-state|suggested-rail|site-search/.test(f)).map((f) => relative(SRC, f))).toEqual([]);
    }
  });
});

describe('khung trang chung và các trang mua hàng không kéo cả bảng SHOP_COPY', () => {
  it.each(['app/layout-shell.tsx', 'components/home/home-view-client.tsx', 'components/catalog/browse-view.tsx', 'components/add-to-cart.tsx', 'app/san-pham/[slug]/pdp-extras.tsx', 'app/san-pham/[slug]/product-reviews.tsx', 'app/gio-hang/cart-page.tsx', 'app/thanh-toan/page.tsx'])(
    '%s: mọi lời gọi fillCopy đều thay được',
    (entry) => {
      const files = staticFiles(entry).filter((f) => !/shop-copy(-boot)?\.ts$/.test(f));
      expect(files.length).toBeGreaterThan(50);
      const left = files.filter((f) => /\bfillCopy\(/.test(inlineCopy(readFileSync(f, 'utf8'), f).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '')));
      expect(left.map((f) => relative(SRC, f))).toEqual([]);
    },
  );
});
