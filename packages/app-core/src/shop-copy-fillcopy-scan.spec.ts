import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHOP_COPY } from './shop-copy';

/**
 * Quét mọi chỗ gọi `fillCopy(...)` trong mã chạy thật (app-core, Mini App, web; bỏ *.spec.*) và đòi khoá có thật trong SHOP_COPY. `fillCopy` ném lỗi
 * "không có khoá" lúc chạy, nên khoá gõ sai hay vừa bị xoá khỏi SHOP_COPY chỉ lộ khi khách mở đúng màn đó. Chặn ở đây thay vì ở màn hình.
 * Bắt được: khoá chữ cố định (kể cả hai nhánh của biểu thức ba ngôi) và khoá dựng bằng mẫu `a.${x}.b` (phải khớp ít nhất một khoá có thật).
 * KHÔNG bắt: khoá truyền qua biến (`fillCopy(key)`, `fillCopy(STAMP[v]!)`); các chỗ đó nằm ở DYNAMIC_ALLOWED để thêm chỗ mới phải có chủ đích.
 */
const REPO = join(__dirname, '../../..');
const ROOTS = ['packages/app-core/src', 'apps/miniapp/src', 'apps/web/src'].map((p) => join(REPO, p));

function* sourceFiles(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next') continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) yield* sourceFiles(full);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.(spec|test)\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) yield full;
  }
}

// Đối số đầu của fillCopy: tới dấu phẩy hay ngoặc đóng ở mức ngoài cùng (cho phép một cặp ngoặc con như `x ? a : f(b)`).
const CALL = /\bfillCopy\(\s*([^,)]*(?:\([^)]*\)[^,)]*)*)/g;
const KEYISH = /^[A-Za-z]\w*(\.\w+)+$/;

interface Site {
  file: string;
  arg: string;
}

function sites(): Site[] {
  const out: Site[] = [];
  for (const root of ROOTS) {
    for (const file of sourceFiles(root)) {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('fillCopy(')) continue;
      for (const m of text.matchAll(CALL)) out.push({ file: relative(REPO, file), arg: m[1]!.trim() });
    }
  }
  return out;
}

const literalsOf = (arg: string) => [...arg.matchAll(/'([^'\n]+)'/g)].map((m) => m[1]!).filter((s) => KEYISH.test(s));
const templatesOf = (arg: string) => [...arg.matchAll(/`([^`\n]*\$\{[^`\n]*)`/g)].map((m) => m[1]!);
const escape = (p: string) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const templateRegex = (t: string) => new RegExp(`^${t.split(/\$\{[^}]*\}/).map(escape).join('[^.]+')}$`);

/**
 * Chỗ truyền khoá qua biến hay hàm: quét chữ không thấy khoá nào, nên ghim theo "tệp: đối số". Thêm chỗ mới phải sửa danh sách này
 * (và tự kiểm khoá nào có thể đi vào, vì spec này không kiểm được). Đối số trần `key` và `STAMP[v.state]!` có khoá liệt kê ngay cạnh nơi gọi.
 */
const DYNAMIC_ALLOWED: ReadonlySet<string> = new Set([
  'key',
  'STAMP[v.state]!',
  'apps/miniapp/src/components/catalog/zone-entry-cards.tsx: COPY_KEY[c.key]',
  'apps/miniapp/src/components/game/arcade-result.tsx: reason',
  'apps/miniapp/src/components/game/missions-card.tsx: dailyClaimErrorCopy(kind',
  // Bảng khoá kệ liên khu: discover.spec kiểm mọi giá trị DISCOVER_TITLE_KEY có trong SHOP_COPY.
  'apps/miniapp/src/components/catalog/discover-rails.tsx: DISCOVER_TITLE_KEY[rail.zone]',
  'apps/web/src/components/catalog/discover-rails.tsx: DISCOVER_TITLE_KEY[rail.zone]',
  'apps/miniapp/src/components/offers/offers-check-in-strip.tsx: checkInView(status',
  'apps/miniapp/src/components/orders/order-timeline-tracker.tsx: spoken',
  'apps/miniapp/src/components/review-feedback.tsx: helpfulErrorKey(statusOf(err',
  'apps/web/src/app/san-pham/[slug]/review-feedback.tsx: helpfulErrorKey(err instanceof ApiError ? err.status : undefined',
  'apps/web/src/components/game/arcade-game-overlay.tsx: reasonKey',
  'apps/web/src/components/game/missions-card.tsx: dailyClaimErrorCopy(kind',
  'apps/web/src/components/offers/offers-check-in-strip.tsx: checkInView(status',
  'apps/web/src/components/orders/order-timeline-tracker.tsx: spoken',
  'apps/web/src/lib/use-bundle-add.ts: v.errorKey',
  'packages/app-core/src/arcade/badge.ts: hint',
  'packages/app-core/src/commerce/cart-total.ts: Number.isFinite(discountSum',
  'packages/app-core/src/commerce/voucher-picker.ts: a.aria',
  'packages/app-core/src/commerce/voucher-picker.ts: a.label',
  'packages/app-core/src/shop-copy.ts: key: string',
]);

describe('fillCopy: mọi khoá nơi gọi có thật trong SHOP_COPY', () => {
  const all = sites();

  it('tìm thấy nơi gọi (quét không hỏng đường dẫn)', () => {
    expect(all.length).toBeGreaterThan(30);
  });

  it('khoá chữ cố định (kể cả nhánh ba ngôi) đều có trong SHOP_COPY', () => {
    const missing = all.flatMap((s) => literalsOf(s.arg).filter((k) => !Object.prototype.hasOwnProperty.call(SHOP_COPY, k)).map((k) => `${s.file}: "${k}"`));
    expect(missing).toEqual([]);
  });

  it('khoá dựng bằng mẫu `a.${x}.b` khớp ít nhất một khoá có thật', () => {
    const keys = Object.keys(SHOP_COPY);
    const dead = all.flatMap((s) => templatesOf(s.arg).filter((t) => !keys.some((k) => templateRegex(t).test(k))).map((t) => `${s.file}: \`${t}\``));
    expect(dead).toEqual([]);
  });

  it('nơi truyền khoá qua biến chỉ nằm trong danh sách đã biết', () => {
    const unknown = all
      .filter((s) => literalsOf(s.arg).length === 0 && templatesOf(s.arg).length === 0 && !DYNAMIC_ALLOWED.has(s.arg) && !DYNAMIC_ALLOWED.has(`${s.file}: ${s.arg}`))
      .map((s) => `${s.file}: fillCopy(${s.arg}`);
    expect(unknown).toEqual([]);
  });
});
