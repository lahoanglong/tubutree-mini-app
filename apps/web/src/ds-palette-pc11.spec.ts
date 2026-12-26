import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { withoutMetadataBuilders } from './test-utils/metadata-scope';

// C-097 (Q-25): admin/merchant/brand sang Design System v2. Danh sách là "bánh cóc": file nào đã chuyển thì
// không được quay lại palette v1/stock Tailwind, white/black thô, màu cứng hay emoji làm icon. Chuyển thêm
// file nào thì THÊM vào đây TRƯỚC khi sửa (thấy đỏ), sửa xong thấy xanh, commit spec + file chung một lần.
// Không kiểm cỡ chữ: admin tối ưu cho máy tính (Q-29) nên chữ 11px dày đặc của bảng được giữ nguyên.
// Ngoại lệ có chủ ý, static-scan vẫn đếm nhưng không phải icon/màu giao diện: `merchant/theme-colors.ts` là dữ liệu
// màu lưu ở Storefront.themeColor (không nằm trong MIGRATED); dấu ✓ trong <title> của hàm dựng thẻ meta brand (METADATA_SCOPED
// bên dưới); placeholder 🌿 của Content Kit ghi bằng escape \u{1F33F} vì là chữ mẫu cho CTV, không phải icon.
const CORE: string[] = [
  'app/admin/layout.tsx',
  'app/merchant/layout.tsx',
  'app/merchant/page.tsx',
  'app/admin/page.tsx',
  'app/admin/admin-tabs.ts',
  'app/admin/admin-url-state.ts',
  'app/admin/_tabs/academy-tab.tsx',
  'app/admin/_tabs/brands-tab.tsx',
  'app/admin/_tabs/config-tab.tsx',
  'app/admin/_tabs/content-kit-tab.tsx',
  'app/admin/_tabs/coupons-tab.tsx',
  'components/admin/reports-stats-row.tsx',
  'app/admin/_tabs/dealers-tab.tsx',
  'app/admin/_tabs/faq-tab.tsx',
  'app/admin/_tabs/flash-sales-tab.tsx',
  'app/admin/_tabs/order-status.tsx',
  'app/admin/_tabs/orders-tab.tsx',
  'app/admin/_tabs/quick-reply-tab.tsx',
  'app/admin/_tabs/returns-tab.tsx',
  'app/admin/_tabs/shared.tsx',
  'app/admin/_tabs/users-tab.tsx',
  'components/admin/ui.tsx',
  'components/admin/confirm-dialog.tsx',
  'components/admin/page-nav.tsx',
  'components/admin/search-picker.tsx',
  'components/admin/dealer-tier-select.tsx',
  'components/admin/config-item.tsx',
  'components/admin/invoice-filter-select.tsx',
  'components/admin/evidence-images.tsx',
  'components/admin/ns1-card.tsx',
  'components/admin/loyalty-config-card.tsx',
  'components/admin/gomdon-config-card.tsx',
  'components/admin/order-status-actions.tsx',
  'components/admin/dealer-credit-panel.tsx',
  'components/admin/dealer-payment-panel.tsx',
  'components/admin/payout-admin-tab.tsx',
  'components/admin/dealer-claims-tab.tsx',
  'components/admin/order-detail-extras.tsx',
  'components/admin/recycling-panel.tsx',
  'components/admin/pos-credits-tab.tsx',
  'components/admin/pos-screen.tsx',
  'app/admin/pos/page.tsx',
  'components/admin/account-deletion-panel.tsx',
  'components/admin/merchant-products-tab.tsx',
  'components/admin/reviews-tab.tsx',
  'components/admin/subscriptions-tab.tsx',
  'components/admin/cashback-tab.tsx',
  'components/admin/customer-refunds-tab.tsx',
  'components/admin/customer-refund-paid-dialog.tsx',
  'lib/admin-pickers.ts',
  'app/admin/analytics-tab.tsx',
  'components/geo-picker.tsx',
  'components/admin/user-picker.tsx',
  'components/admin/product-picker.tsx',
  'components/admin/waste-tab.tsx',
  'lib/waste-labels.ts',
  'components/admin/waste-items-section.tsx',
  'components/admin/waste-point-form.tsx',
  'components/admin/waste-points-section.tsx',
  'components/admin/waste-point-detail.tsx',
  'components/admin/waste-requests-section.tsx',
  'components/admin/waste-request-detail.tsx',
  'components/admin/waste-gifts-section.tsx',
  'components/admin/waste-config-card.tsx',
];
const SHOP: string[] = [];
const ORDER: string[] = [];
const ACCOUNT: string[] = [];
const LOYALTY: string[] = [];
const COMMUNITY: string[] = [];
const AFFILIATE: string[] = [];
const GAME: string[] = [];
const PRO: string[] = [
  'app/dai-ly/dealer-page.tsx',
  'components/dealer/dealer-guest-landing.tsx',
  'components/dealer/dealer-shell.tsx',
  'components/dealer/dealer-apply.tsx',
  'components/dealer/dealer-hub.tsx',
  'components/dealer/price-tab.tsx',
  'components/dealer/orders-tab.tsx',
  'components/dealer/credit-tab.tsx',
  'components/dealer/report-tab.tsx',
  'components/dealer/rewards-card.tsx',
  'lib/dealer-view.ts',
  'app/nhan-vien/page.tsx',
  'components/staff/staff-shell.tsx',
  'components/staff/staff-hub.tsx',
  'components/staff/today-card.tsx',
  'components/staff/shift-sheets.tsx',
  'app/nhan-vien/bang-luong/page.tsx',
  'components/staff/payroll-hub.tsx',
  'lib/week.ts',
  'app/chu-thuong-hieu/page.tsx',
  'components/brand-owner/brand-owner-hub.tsx',
  'components/brand-owner/profile-tab.tsx',
  'components/brand-owner/sales-tab.tsx',
  'components/brand-owner/brand-image-field.tsx',
  'components/brand-owner/view-brand-link.tsx',
  'lib/brand-owner-view.ts',
  'components/admin/staff-roster-tab.tsx',
  'components/admin/shift-approval-tab.tsx',
  'components/admin/payroll-admin-tab.tsx',
  'components/admin/payroll-csv.ts',
];
const RECYCLE: string[] = ['app/doi-rac/quay/page.tsx', 'app/doi-rac/quay/layout.tsx', 'components/recycle/recycle-desk.tsx', 'components/recycle/recycle-desk-perk.tsx'];
const MIGRATED = [...CORE, ...SHOP, ...ORDER, ...ACCOUNT, ...LOYALTY, ...COMMUNITY, ...AFFILIATE, ...GAME, ...PRO, ...RECYCLE];

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`./${rel}`, import.meta.url)), 'utf8');

const UTILITIES = 'bg|text|border|ring|from|to|via|fill|stroke|divide|outline|shadow|accent|decoration|placeholder';
const LEGACY_PALETTE = new RegExp(
  `\\b(?:${UTILITIES})-(?:primary|leaf|clay|sun|neutral|green|emerald|red|amber|blue|yellow|orange|rose|sky|indigo|violet|purple)-\\d{2,3}\\b`,
  'g',
);
// `white`/`black` thô của Tailwind không phải token: nền/chữ trắng là stone-0, lớp phủ tối là stone-900.
const RAW_WHITE_BLACK = new RegExp(`\\b(?:${UTILITIES})-(?:white|black)(?![\\w-])`, 'g');
// #rgb, #rgba, #rrggbb và #rrggbbaa (static-scan đếm cả dạng có kênh alpha).
const RAW_COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?)\(/g;
// Dải của scripts/uiux/static-scan.mjs (cột emoji) cộng hình học ■-◿ và mũi tên/ký hiệu khối ⬀-⯿: ▲▼ cũng là icon
// ghép trong chữ nút nên phải đi qua lucide-react như emoji.
const EMOJI = /[\u{1F300}-\u{1FAFF}☀-➿■-◿⬀-⯿]/gu;

// Trang có `generateMetadata`: hàm dựng thẻ meta SEO (generateMetadata, hàm trả `Metadata`, hàm phụ chỉ chúng gọi) ghép chữ vào <title>/og,
// vd dấu ✓ của nhãn chính hãng: đó là chữ (không chèn được SVG), không phải icon trong giao diện. Cắt theo cây cú pháp
// (test-utils/metadata-scope.ts), không theo vị trí dòng, nên dời hàm lên trên/xuống dưới không làm lọt hay làm đỏ (W21-04 §3.2).
const METADATA_SCOPED: string[] = ['app/brand/[slug]/page.tsx'];

function guard(getText: () => string) {
  it('không còn lớp palette v1/stock (primary/leaf/clay/sun/neutral/green/red/amber/blue...)', () => {
    expect(getText().match(LEGACY_PALETTE) ?? []).toEqual([]);
  });

  it('không dùng white/black thô của Tailwind — dùng stone-0/stone-900', () => {
    expect(getText().match(RAW_WHITE_BLACK) ?? []).toEqual([]);
  });

  it('không có màu cứng (hex/rgb/hsl) — màu đi qua token', () => {
    expect(getText().match(RAW_COLOR) ?? []).toEqual([]);
  });

  it('không dùng emoji/ký hiệu làm icon — dùng lucide-react', () => {
    expect(getText().match(EMOJI) ?? []).toEqual([]);
  });
}

describe.each(MIGRATED)('admin DS v2 — %s', (file) => guard(() => read(file)));

describe.each(METADATA_SCOPED)('admin DS v2 (trừ hàm dựng thẻ meta SEO) — %s', (file) => guard(() => withoutMetadataBuilders(read(file), file)));
