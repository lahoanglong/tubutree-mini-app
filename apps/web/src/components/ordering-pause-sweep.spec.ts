import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const BUY_CALL = /\b(addToCart|addGuestLine|buyNowGuestLine|addCartItemsBatch|useQuickAdd|useBundleAdd|useReorder)\b/;
const READS_FLAG = /\b(useOrderingPaused|orderingPaused)\b/;

/** Tệp gọi hàm thêm giỏ mà không tự đọc khoá, kèm lý do không còn lối mời mua khi khoá bật. */
const VIA_SHARED = 'nút vẽ bằng thành phần dùng chung đã đọc khoá';
const LOGIC = 'chỉ là hàm, không vẽ nút; nơi gọi nút đã đọc khoá';
const EXEMPT: Record<string, string> = {
  'app/bo-qua-tang/gift-combos-view.tsx': `${VIA_SHARED} (ComboCard)`,
  'app/gio-hang/freeship-addons-view.tsx': `${VIA_SHARED} (AddOnRow)`,
  'app/gio-hang/guest-freeship-addons-view.tsx': `${VIA_SHARED} (AddOnRow)`,
  'app/gio-vang/flash-slots-view.tsx': `${VIA_SHARED} (FlashSlotItem)`,
  'app/san-pham/[slug]/pdp-fbt.tsx': `${VIA_SHARED} (AddOnRow)`,
  'app/tai-khoan/don-hang/[code]/order-actions.tsx': `${VIA_SHARED} (OrderActionBar)`,
  'app/tet/tet-gift-sets-view.tsx': `${VIA_SHARED} (ComboCard)`,
  'components/articles/article-product-slot.tsx': `${VIA_SHARED} (ProductCard)`,
  'components/gift/gift-ai-sheet.tsx': `${VIA_SHARED} (ComboCard)`,
  'components/home/home-combos.tsx': `${VIA_SHARED} (ComboCard)`,
  'components/home/home-quick-add.tsx': `${VIA_SHARED} (ProductCard)`,
  'components/home/home-story-reel.tsx': `${VIA_SHARED} (ProductStoryShowcase)`,
  'components/points/scan-shop-shelf.tsx': `${VIA_SHARED} (ProductCard)`,
  'components/reorder/quick-reorder-block.tsx': `${VIA_SHARED} (QuickReorderStrip)`,
  'components/refill/use-cart-refill.ts': LOGIC,
  'components/refill/use-refill-offer-add.tsx': LOGIC,
  'components/reorder/use-reorder.ts': LOGIC,
  'lib/account-buy-now.ts': LOGIC,
  'lib/cart-share.ts': LOGIC,
  'lib/guest-cart/after-login.ts': 'thêm tiếp món khách đã bấm trước khi đăng nhập; chỉ vào giỏ, không đặt được đơn',
  'lib/guest-cart/merge.ts': LOGIC,
  'lib/guest-cart/reorder.ts': LOGIC,
  'lib/guest-cart/store.ts': LOGIC,
  'lib/shop-combo.ts': LOGIC,
  'lib/use-bundle-add.ts': LOGIC,
};

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test-utils' ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.(spec|test|d)\.tsx?$/.test(e.name) ? [path] : [];
  });

const code = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*$/gm, '');

describe('khoá tạm ngưng đặt hàng: không sót lối thêm giỏ', () => {
  const unguarded = sources(SRC)
    .filter((path) => BUY_CALL.test(code(path)) && !READS_FLAG.test(code(path)))
    .map((path) => relative(SRC, path));

  it('tệp nào gọi hàm thêm giỏ cũng đọc khoá, trừ danh sách miễn', () => {
    expect(unguarded.filter((f) => !(f in EXEMPT))).toEqual([]);
  });

  it('danh sách miễn không còn mục thừa', () => {
    expect(Object.keys(EXEMPT).filter((f) => !unguarded.includes(f))).toEqual([]);
  });
});
