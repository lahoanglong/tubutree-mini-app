'use client';

// Nguồn: apps/miniapp/src/pages/ds-gallery.tsx
import { useState, type ReactNode } from 'react';
import { Truck } from 'lucide-react';
import { type FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import type { QuickReorderItem } from '@tubutree/app-core/commerce/quick-reorder';
import {
  GALLERY_ADVENT,
  GALLERY_STORY_PRODUCTS,
  GALLERY_COMBO_ITEMS,
  GALLERY_PICKER_ROWS,
  GALLERY_QUICK_SPECS,
  GALLERY_SLIDES,
  GALLERY_SORT_OPTIONS,
  GALLERY_VOUCHERS,
  galleryCombo,
  galleryEnd,
  type GalleryVoucher,
} from '@tubutree/app-core/commerce/ds-gallery-data';
import { cartComboBlocks } from '@tubutree/app-core/commerce/cart-combo';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { CartComboBlock } from '@/components/cart-combo-block';
import type { CartVoucherHint } from '@tubutree/app-core/commerce/cart-voucher-hint';
import { productTrustStrip } from '@tubutree/app-core/commerce/product-trust-strip';
import { pdpRefillOffer } from '@tubutree/app-core/refill/refill-saving';
import { PdpRefillOffer } from '@/components/mini/pdp-refill-offer';
import { OrderTrackingPill } from '@/components/orders/order-tracking-pill';
import { StorefrontTrustChips } from '@/components/shop-page/storefront-trust-chips';
import { PdpBuyModes } from '@/components/mini/pdp-buy-modes';
import { PdpHighlights } from '@/components/mini/pdp-highlights';
import { PdpDetailRow } from '@/components/mini/pdp-detail-row';
import { PointsToggleRow } from '@/components/mini/points-toggle-row';
import { AdventGreenStrip, ChristmasHomeHero } from '@/components/home/season/christmas-home';
import { TetHomeHero } from '@/components/home/season/tet-home';
import { GiftAiSheet } from '@/components/gift/gift-ai-sheet';
import { CartShipTo } from '@/components/cart/cart-ship-to';
import { ParcelHeader } from '@/components/cart/parcel-header';
import { cartShipToView } from '@tubutree/app-core/commerce/cart-ship-to';
import { OrderConsent } from '@/components/order-consent';
import { pdpBuyModes } from '@tubutree/app-core/commerce/pdp-buy-modes';
import { pdpHighlights } from '@tubutree/app-core/commerce/pdp-highlights';
import { ecoSwapView } from '@tubutree/shared-types';
import { EcoSwapCard } from '@/components/mini/eco-swap-card';
import { Button } from '@/components/mini/button';
import { Burst } from '@/components/game/burst';
import { GardenHero } from '@/components/game/garden-hero';
import { SoundToggle } from '@/components/game/sound-toggle';
import { TierMedallion } from '@/components/loyalty/tier-medallion';
import { WasteRulesSheet, WasteStepStrip } from '@/components/recycle/waste-steps';
import { GreenPlayHub } from '@/components/home/green-play-hub';
import { pdpQuickSpecs } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { pdpOriginCopy } from '@tubutree/app-core/commerce/pdp-origin-copy';
import { PdpQuickSpecs } from '../san-pham/[slug]/pdp-quick-specs';
import { PdpDescription } from '../san-pham/[slug]/pdp-sections';

const GALLERY_DESCRIPTION = [
  '## Điểm nổi bật',
  'Chiết xuất bồ hòn và vỏ bưởi, dịu nhẹ với da tay, không mùi hắc. Phân huỷ sinh học, an toàn cho bể phốt và nguồn nước sinh hoạt.',
  '## Thành phần & Chứng nhận an toàn',
  'Nước, chiết xuất bồ hòn, tinh dầu vỏ bưởi, muối khoáng. Không paraben, không SLS.',
  '## Hướng dẫn sử dụng',
  'Pha 1 nắp với 5 lít nước. Dùng cho chén bát, bình sữa, rau củ quả. Rửa lại bằng nước sạch.',
  '## Bảo quản & Giao hàng',
  'Bảo quản nơi khô ráo, thoáng mát, tránh ánh nắng trực tiếp. Giao toàn quốc, đóng gói chống tràn.',
  '## Câu hỏi thường gặp',
  'Hỏi: Có dùng được cho bình sữa không?',
  'Đáp: Có, rửa lại kỹ bằng nước sạch.',
].join('\n');
const GALLERY_SPEC_PRODUCT = {
  slug: 'nuoc-rua-chen-bo-hon',
  brand: 'Tubu Tree',
  name: 'Nước rửa chén bồ hòn vỏ bưởi',
  description: GALLERY_DESCRIPTION,
  variations: [{ name: 'Chai 500ml' }, { name: 'Túi Refill 1L' }],
};
// Dựng sẵn thay vì gọi `pdpOriginView` ở client: nó kéo `brand-origins` vào JS trình duyệt và làm webpack chép khối cấu hình chung vào mọi route.
const GALLERY_ORIGIN = {
  rows: [
    { key: 'usage' as const, label: pdpOriginCopy('usage'), lines: ['Pha 1 nắp với 5 lít nước.', 'Dùng cho chén bát, bình sữa, rau củ quả.', 'Rửa lại bằng nước sạch.'] },
    { key: 'storage' as const, label: pdpOriginCopy('storage'), lines: ['Bảo quản nơi khô ráo, thoáng mát, tránh ánh nắng trực tiếp.'] },
  ],
  map: null,
};
const GALLERY_SPECS = pdpQuickSpecs({ product: GALLERY_SPEC_PRODUCT, originView: GALLERY_ORIGIN, fulfillerKind: 'TUBU' });
import { BannerCarousel, CartVoucherHintStrip, ComboCard, Countdown, FlashSoldBar, Heading, FreeShippingProgressBar, FreeshipAddonRail, FrequentlyBoughtTogether, ProductStoryShowcase, ProductTrustStrip, QuantityTierStrip, QuickReorderStrip, Section, SectionHeader, SortBar, StoryReelStrip, Text, VoucherPicker, VoucherTicket } from '@/components/mini';
import { ReviewHead } from '@/components/review-head';
import { ReviewAiSummary } from '@/components/review-ai-summary';

const GALLERY_REEL_ITEMS = [
  { slug: 'rau-muong', name: 'Rau muống', thumbnail: null, seen: false },
  { slug: 'mat-ong', name: 'Mật ong rừng nguyên chất', thumbnail: null, seen: true },
  { slug: 'dau-goi', name: 'Dầu gội bưởi', thumbnail: null, seen: false },
  { slug: 'nuoc-rua-chen', name: 'Nước rửa chén sinh học', thumbnail: null, seen: false },
];
const GALLERY_VOUCHER_HINT: CartVoucherHint = {
  apply: { code: 'GIAM45', label: 'GIAM45', saving: 45_000, text: '🎟️ Bạn có mã giảm giá 45.000đ đủ điều kiện', ariaLabel: 'Áp dụng ngay mã GIAM45' },
  unlock: { code: 'GIAM80', missing: 30_000, pct: 90, text: 'Mua thêm 30.000đ để mở mã giảm giá 80.000đ', barAria: 'Đã đạt 90% đơn tối thiểu của mã giảm giá' },
};
const GALLERY_REFILL_OFFER = {
  productId: 'p-refill', slug: 'refill-nuoc-rua-chen-10l', name: 'Túi Refill nước rửa chén 10L', thumbnail: null, variationId: 'v-refill',
  price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true,
};
const GALLERY_REFILL_VIEW = pdpRefillOffer({ name: 'Nước rửa chén 500ml', price: 68_000 }, GALLERY_REFILL_OFFER)!;
const GALLERY_REFILL_PLAIN = pdpRefillOffer({ name: 'Nước rửa chén bồ hòn', price: 68_000 }, GALLERY_REFILL_OFFER)!;
const GALLERY_BUY_MODES = pdpBuyModes({ refill: GALLERY_REFILL_VIEW, subscribe: true, subscribePct: 12 })!;
const GALLERY_HIGHLIGHTS = pdpHighlights({
  benefit: 'Sạch dầu mỡ nhanh, dịu da tay. Không chứa chất tạo màu.',
  certifications: ['Hữu cơ', 'Không thử trên động vật'],
  eco: [{ kind: 'REFILL_PACK', text: 'Có túi Refill 10L, giảm 20 chai nhựa', sourceUrl: 'https://tubutree.com/tiet-kiem-refill', sourceHost: 'tubutree.com' }],
});
const GALLERY_HIGHLIGHTS_SHORT = pdpHighlights({ benefit: 'Sạch dịu nhẹ', certifications: [], eco: [] });
const GALLERY_ECO_SWAP = ecoSwapView({
  ecoFacts: [{ kind: 'PLASTIC_AVOIDED', variationId: null, valueGrams: 1180, baselineText: 'so với 20 chai 500ml cùng loại', sourceUrl: 'https://tubutree.com/tiet-kiem-refill' }],
  variationId: null,
  ingredients: [{ name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt mịn' }, { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' }, { name: 'Nước' }],
})!;
const GALLERY_ADDON_ITEMS = [
  { slug: 'rau-muong', name: 'Rau muống', thumbnail: null, price: 29_000, variationId: 'v1' },
  { slug: 'mat-ong', name: 'Mật ong rừng', thumbnail: null, price: 39_000, compareAt: 49_000, variationId: 'v2' },
  { slug: 'dau-goi', name: 'Dầu gội bưởi', thumbnail: null, price: 45_000, variationId: 'v3' },
];
const quickItem = (n: number, over: Partial<QuickReorderItem> = {}): QuickReorderItem => ({
  key: `v${n}`, productId: `p${n}`, slug: `sp-${n}`, variationId: `v${n}`, name: `Sản phẩm ${n}`, thumbnail: null,
  price: 49_000, compareAt: null, savePct: 0, isFlash: false, timesBought: 1, source: 'purchased', ...over,
});
const GALLERY_QUICK_ITEMS: QuickReorderItem[] = [
  quickItem(1, { name: 'Rau muống sạch', timesBought: 4 }),
  quickItem(2, { name: 'Mật ong rừng nguyên chất', price: 39_000, compareAt: 49_000, savePct: 20 }),
  quickItem(3, { name: 'Dầu gội bưởi', price: 45_000, compareAt: 75_000, savePct: 40, isFlash: true }),
  quickItem(4, { name: 'Nước rửa chén sinh học Fuwa3eKhongDauCach0123456789' }),
];
const fbtLine = (n: number, over: Partial<FbtLine> = {}): FbtLine => ({
  key: `v${n}`, productId: `p${n}`, slug: `sp-${n}`, variationId: `v${n}`, name: `Sản phẩm ${n}`, thumbnail: null, price: 49_000, compareAt: null, isCurrent: false, ...over,
});
const GALLERY_FBT_LINES: FbtLine[] = [
  fbtLine(0, { name: 'Dầu gội bưởi', price: 45_000, isCurrent: true }),
  fbtLine(1, { name: 'Mật ong rừng nguyên chất', price: 39_000, compareAt: 49_000 }),
  fbtLine(2, { name: 'Nước rửa chén sinh học' }),
];
const GALLERY_FBT_ITEMS = GALLERY_FBT_LINES.filter((l) => !l.isCurrent);
const GALLERY_FBT_PLAIN = GALLERY_FBT_ITEMS.map((l) => ({ ...l, compareAt: null }));

/**
 * Trang dev `/ds-gallery`: vẽ mọi biến thể và trạng thái của bộ section-kit bằng dữ liệu giả (app-core/commerce/ds-gallery-data),
 * để thiết kế duyệt và để so Mini App với web ở 375px. `page.tsx` trả 404 ở production.
 */

const noop = () => {};

/** Khối combo ở giỏ: ba trạng thái dựng bằng đúng hàm chia khối của giỏ, dòng bên trong là khung giữ chỗ (dòng thật là CartLineRow). */
const COMBO_LINES = [{ id: 'a' }, { id: 'b' }];
const comboGroupOf = (title: string) => ({ id: 'g', kind: 'STOREFRONT' as const, title, discount: 65250, lineIds: ['a', 'b'], keyLineIds: ['a', 'b'] });
const comboApplied = cartComboBlocks(COMBO_LINES, [comboGroupOf('Bộ giặt sạch')]).blocks[0]!;
const comboBroken = cartComboBlocks(COMBO_LINES, [comboGroupOf('Bộ giặt sạch')], new Set(['b'])).blocks[0]!;
const comboLong = cartComboBlocks(COMBO_LINES, [comboGroupOf('Bộ giặt tẩy sinh học dành cho gia đình đông người Fuwa3eKhongDauCach0123456789')]).blocks[0]!;
const comboRows = COMBO_LINES.map((l) => (
  <div key={l.id} style={{ background: 'var(--color-bg-surface)', borderRadius: 'var(--radius-card)', padding: 12, boxShadow: 'var(--elevation-1)' }}>
    <Text variant="body-sm" as="div">Dòng giỏ {l.id.toUpperCase()}</Text>
  </div>
));

const GALLERY_ECO = { progress: 24, target: 60, treeType: 'Cây Dứa Fuwa3e', treesPlanted: 2 };
const GALLERY_RHYTHM = { lastCheckInAt: '2026-11-28T03:00:00.000Z', activeToday: true };
const GALLERY_WASTE_STEPS = ['Chọn các món bạn muốn đổi.', 'Mang tới điểm nhận hoặc gửi theo hướng dẫn.', 'Nhận Điểm Xanh sau khi Tubu kiểm hàng.'];
const GALLERY_WASTE_METHODS = [
  { label: 'Mang tới điểm nhận', line: 'Đưa trực tiếp tới quầy gần bạn.' },
  { label: 'Gửi qua đường bưu điện', line: 'Đóng gói và gửi về kho Tubu.' },
];
const GALLERY_WASTE_ITEMS = [
  { name: 'Chai nhựa PET', notes: ['Rửa sạch, bỏ nắp.', 'Tối thiểu 5 chai mỗi lần.'] },
  { name: 'Hộp giấy', notes: ['Gấp phẳng, không dính dầu mỡ.'] },
];

function RulesSheetDemo({ full }: { full: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onPress={() => setOpen(true)}>
        Mở thể lệ
      </Button>
      <WasteRulesSheet
        open={open}
        onClose={() => setOpen(false)}
        steps={full ? GALLERY_WASTE_STEPS : []}
        methods={full ? GALLERY_WASTE_METHODS : []}
        items={GALLERY_WASTE_ITEMS}
        rulesHref="/ds-gallery"
      />
    </>
  );
}

/** Tấm thật: chọn đủ người nhận và ngân sách thì gọi `POST /bundles/ai-gift-combo` của API đang chạy. */
function GiftAiSheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onPress={() => setOpen(true)}>
        Mở tấm AI lắp combo
      </Button>
      <GiftAiSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function BurstDemo() {
  const [n, setN] = useState(0);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <div style={{ position: 'relative', width: 64, height: 64 }}>
        <Burst key={n} />
      </div>
      <Button variant="secondary" onPress={() => setN((v) => v + 1)}>
        Phát lại
      </Button>
    </div>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Section id={`ds-${name}`} spacing="section" label={name}>
      <Text variant="label" tone="brand" as="div" style={{ marginBottom: 4 }}>
        {name}
      </Text>
      {children}
    </Section>
  );
}

function Variant({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-variant={label} style={{ marginTop: 12 }}>
      <Text variant="caption" tone="tertiary" as="div" style={{ marginBottom: 6 }}>
        {label}
      </Text>
      {children}
    </div>
  );
}

function Placeholder({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        padding: '12px 16px',
        border: '1px dashed var(--color-border-strong)',
        borderRadius: 'var(--radius-media)',
        background: 'var(--color-bg-surface)',
        color: 'var(--color-text-secondary)',
        fontSize: 'var(--type-body-sm-size)',
      }}
    >
      {children}
    </div>
  );
}

function SortDemo({ filterCount, withFilter }: { filterCount?: number; withFilter: boolean }) {
  const [value, setValue] = useState('popular');
  return <SortBar value={value} options={GALLERY_SORT_OPTIONS} onChange={setValue} filterCount={filterCount} onFilter={withFilter ? noop : undefined} />;
}

const primaryOf = (v: GalleryVoucher) =>
  v.view.state === 'collectable' ? { label: 'Lưu mã', onClick: noop } : v.view.state === 'saved' || v.view.state === 'ineligible' ? { label: 'Dùng ngay', onClick: noop } : undefined;

const byId = (...ids: string[]) => ids.map((id) => GALLERY_VOUCHERS.find((v) => v.id === id)!);

export function DsGallery() {
  const [now] = useState(() => Date.now());
  const end = (ms: number) => galleryEnd(ms, now);
  const three = galleryCombo(GALLERY_COMBO_ITEMS.slice(0, 3), 10);
  const five = galleryCombo(GALLERY_COMBO_ITEMS, 15);
  const two = galleryCombo(GALLERY_COMBO_ITEMS.slice(0, 2), 0);

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '16px 16px 96px' }}>
      <div>
        <Heading variant="title-lg" as="h1">
          Thư viện thành phần
        </Heading>
        <Text variant="caption" tone="tertiary" as="p" style={{ marginTop: 4 }}>
          Chỉ có ở bản dev. Dữ liệu giả, không gọi mạng.
        </Text>

        <Group name="section-header">
          <Variant label="mặc định, có Xem tất cả">
            <SectionHeader title="Bán chạy nhất" action={{ to: '/ds-gallery' }} />
          </Variant>
          <Variant label="promo, icon tia chớp, đồng hồ">
            <SectionHeader title="Giờ vàng" icon="zap" tone="promo" trailing={<Countdown endAt={end(7_533_000)} mode="clock" />} action={{ to: '/ds-gallery' }} />
          </Variant>
          <Variant label="tiêu đề dài, icon tuỳ chọn, phụ đề">
            <SectionHeader title="Sản phẩm chăm sóc da mặt thuần chay cho da nhạy cảm" icon={Truck} subtitle="Cập nhật mỗi ngày" action={{ to: '/ds-gallery' }} />
          </Variant>
          <Variant label="không hành động, h3">
            <SectionHeader title="Gợi ý cho bạn" as="h3" />
          </Variant>
        </Group>

        <Group name="section">
          <Variant label="block 16px rồi section 24px">
            <div style={{ padding: 8, background: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-media)' }}>
              <Placeholder>Khối A</Placeholder>
              <Section id="ds-section-demo-block" spacing="block">
                <Placeholder>Khối B: cách trên 16px (block)</Placeholder>
              </Section>
              <Section id="ds-section-demo-section" spacing="section" label="Khối C">
                <Placeholder>Khối C: cách trên 24px (section), có tên vùng</Placeholder>
              </Section>
            </div>
          </Variant>
          <Variant label="mặc định là block">
            <div style={{ padding: 8, background: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-media)' }}>
              <Placeholder>Khối A</Placeholder>
              <Section id="ds-section-demo-default">
                <Placeholder>Khối B: cách trên 16px</Placeholder>
              </Section>
            </div>
          </Variant>
        </Group>

        <Group name="countdown">
          <Variant label="clock, còn hơn 2 giờ">
            <div style={{ display: 'flex' }}>
              <Countdown endAt={end(7_533_000)} mode="clock" />
            </div>
          </Variant>
          <Variant label="clock, dưới 1 phút">
            <div style={{ display: 'flex' }}>
              <Countdown endAt={end(45_000)} mode="clock" />
            </div>
          </Variant>
          <Variant label="text, kết thúc sau">
            <div style={{ display: 'flex' }}>
              <Countdown endAt={end(11_520_000)} mode="text" />
            </div>
          </Variant>
          <Variant label="text, bắt đầu sau">
            <div style={{ display: 'flex' }}>
              <Countdown endAt={end(5_400_000)} mode="text" kind="starts" />
            </div>
          </Variant>
          <Variant label="đã hết giờ: không vẽ gì trong khung">
            <div style={{ display: 'flex', minHeight: 24, border: '1px dashed var(--color-border-strong)', borderRadius: 'var(--radius-tag)' }}>
              <Countdown endAt={end(-1000)} mode="clock" onEnd={noop} />
            </div>
          </Variant>
        </Group>

        <Group name="flash-sold-bar">
          {[
            ['chưa bán', 0, false],
            ['35%', 35, false],
            ['80%', 80, false],
            ['100% chưa đánh dấu hết', 100, false],
            ['hết suất', 100, true],
          ].map(([label, pct, soldOut]) => (
            <Variant key={String(label)} label={String(label)}>
              <div style={{ width: 160 }}>
                <FlashSoldBar soldPct={pct as number} soldOut={soldOut as boolean} />
              </div>
            </Variant>
          ))}
        </Group>

        <Group name="sort-bar">
          <Variant label="có nút Lọc, 3 bộ lọc đang bật">
            <SortDemo withFilter filterCount={3} />
          </Variant>
          <Variant label="có nút Lọc, chưa bật bộ lọc">
            <SortDemo withFilter filterCount={0} />
          </Variant>
          <Variant label="không nút Lọc">
            <SortDemo withFilter={false} />
          </Variant>
        </Group>

        <Group name="voucher-ticket">
          {GALLERY_VOUCHERS.map((v) => (
            <Variant key={`t-${v.id}`} label={`ticket · ${v.view.kind} · ${v.view.state}`}>
              <VoucherTicket voucher={v.view} variant="ticket" primary={primaryOf(v)} reason={v.reason} expiring={v.expiring} onDetail={noop} />
            </Variant>
          ))}
          <Variant label="ticket · đang lưu (busy)">
            <VoucherTicket voucher={GALLERY_VOUCHERS[0]!.view} variant="ticket" primary={{ label: 'Lưu mã', onClick: noop, busy: true }} />
          </Variant>
          <Variant label="chip · collectable, saved, expired, ineligible">
            <div className="scroll-x" style={{ gap: 8 }}>
              {byId('TUBU10', 'FREESHIP', 'HETHAN', 'CHUADU').map((v) => (
                <VoucherTicket key={v.id} voucher={v.view} variant="chip" primary={primaryOf(v)} reason={v.reason} expiring={v.expiring} />
              ))}
            </div>
          </Variant>
          {byId('SHOP10', 'TUBU10', 'CHUADU').map((v) => (
            <Variant key={`r-${v.id}`} label={`row · ${v.view.kind} · ${v.view.state}`}>
              <VoucherTicket voucher={v.view} variant="row" primary={primaryOf(v)} reason={v.reason} expiring={v.expiring} />
            </Variant>
          ))}
        </Group>

        <Group name="voucher-picker">
          <Variant label="đang dùng, chưa đủ (có lý do), không áp dụng; hạn có năm khi khác năm">
            <VoucherPicker rows={GALLERY_PICKER_ROWS} onUse={noop} onRemove={noop} />
          </Variant>
          <Variant label="đang đổi mã (busy)">
            <VoucherPicker rows={GALLERY_PICKER_ROWS} onUse={noop} onRemove={noop} busy />
          </Variant>
        </Group>

        <Group name="combo-card">
          <Variant label="3 món, giảm 10%">
            <ComboCard title="Combo giặt sạch" items={GALLERY_COMBO_ITEMS.slice(0, 3)} pct={10} total={three.total} comboTotal={three.comboTotal} onAddAll={noop} />
          </Variant>
          <Variant label="giá từng món (itemPrices: trang sản phẩm, Bộ quà tặng)">
            <ComboCard title="Combo giặt sạch" items={GALLERY_COMBO_ITEMS.slice(0, 3)} pct={10} total={three.total} comboTotal={three.comboTotal} onAddAll={noop} itemPrices />
          </Variant>
          <Variant label="5 món (còn +2), có món hết hàng nên nút thành Combo tạm hết, có Xem từng món">
            <ComboCard title="Combo cả nhà" items={GALLERY_COMBO_ITEMS} pct={15} total={five.total} comboTotal={five.comboTotal} onAddAll={noop} onSeeItems={noop} />
          </Variant>
          <Variant label="2 món, không giảm (không có dòng Tiết kiệm)">
            <ComboCard title="Combo đôi" items={GALLERY_COMBO_ITEMS.slice(0, 2)} pct={0} total={two.total} comboTotal={two.comboTotal} onAddAll={noop} />
          </Variant>
          <Variant label="đang thêm vào giỏ (busy)">
            <ComboCard title="Combo giặt sạch" items={GALLERY_COMBO_ITEMS.slice(0, 3)} pct={10} total={three.total} comboTotal={three.comboTotal} onAddAll={noop} busy />
          </Variant>
        </Group>

        <Group name="green-play-hub">
          <Variant label="khách chưa đăng nhập: 7 chấm trống, quà Ngày 7, Chẩn đoán tổ ấm, 5 game">
            <GreenPlayHub />
          </Variant>
        </Group>

        <Group name="pdp-quick-specs">
          <Variant label="hàng Tubu: Sống xanh, 4 ô thông số, Cách dùng, mô tả 5 mục gập kèm Xem thêm">
            <section data-pdp-group="details" className="tubu-pdp-details">
              <h2 className="tubu-pdp-details-title">Chi tiết sản phẩm</h2>
              <PdpQuickSpecs view={GALLERY_SPECS} map={null} />
              <PdpDescription source={GALLERY_DESCRIPTION} />
            </section>
          </Variant>
          {GALLERY_QUICK_SPECS.map((g) => (
            <Variant key={g.label} label={g.label}>
              <section data-pdp-group="details" className="tubu-pdp-details">
                <PdpQuickSpecs view={g.view} map={null} />
              </section>
            </Variant>
          ))}
        </Group>

        <Group name="cart-combo-block">
          <Variant label="bộ đang áp: đầu nhóm ghi Tiết kiệm">
            <CartComboBlock block={comboApplied}>{comboRows}</CartComboBlock>
          </Variant>
          <Variant label="bỏ chọn một món của bộ: không ghi Tiết kiệm, nhắc chọn đủ món">
            <CartComboBlock block={comboBroken}>{comboRows}</CartComboBlock>
          </Variant>
          <Variant label="tên combo dài không dấu cách: xuống dòng, không tràn">
            <CartComboBlock block={comboLong}>{comboRows}</CartComboBlock>
          </Variant>
        </Group>

        <Group name="banner-carousel">
          <Variant label="3 slide: tự chuyển, nút Dừng, chấm">
            <BannerCarousel slides={GALLERY_SLIDES} />
          </Variant>
          <Variant label="1 slide: không chấm, không nút Dừng">
            <BannerCarousel slides={GALLERY_SLIDES.slice(0, 1)} />
          </Variant>
        </Group>

        <Group name="product-story-showcase">
          {GALLERY_STORY_PRODUCTS.map((g) => (
            <Variant key={g.product.id} label={g.label}>
              <ProductStoryShowcase product={g.product} config={g.config} />
            </Variant>
          ))}
        </Group>

        <Group name="story-reel-strip">
          <Variant label="đang tải">
            <StoryReelStrip items={[]} loading onOpen={() => undefined} />
          </Variant>
          <Variant label="chưa xem (viền xanh) và đã xem (viền xám)">
            <StoryReelStrip items={GALLERY_REEL_ITEMS} onOpen={() => undefined} />
          </Variant>
        </Group>

        <Group name="free-shipping-progress-bar">
          <Variant label="còn thiếu 35.000đ">
            <FreeShippingProgressBar base={164_000} threshold={199_000} />
          </Variant>
          <Variant label="còn thiếu, có nút Mua thêm">
            <FreeShippingProgressBar base={164_000} threshold={199_000} onShopMore={() => undefined} />
          </Variant>
          <Variant label="vừa bắt đầu">
            <FreeShippingProgressBar base={0} threshold={199_000} />
          </Variant>
          <Variant label="chỉ phần Tubu giao">
            <FreeShippingProgressBar base={120_000} threshold={199_000} tubuOnly />
          </Variant>
          <Variant label="đã đạt">
            <FreeShippingProgressBar base={210_000} threshold={199_000} />
          </Variant>
          <Variant label="hai mốc: chưa Miễn phí giao hàng (vạch mốc đầu, chữ hai mốc dưới thanh)">
            <FreeShippingProgressBar base={150_000} threshold={199_000} giftThreshold={299_000} />
          </Variant>
          <Variant label="hai mốc: đã Miễn phí giao hàng, còn tới Quà dùng thử">
            <FreeShippingProgressBar base={240_000} threshold={199_000} giftThreshold={299_000} />
          </Variant>
        </Group>

        <Group name="pdp-refill-offer">
          <Variant label="so được lượng: số tiết kiệm, phần trăm, số chai nhựa thay thế">
            <PdpRefillOffer view={GALLERY_REFILL_VIEW} busy={false} onAdd={() => undefined} />
          </Variant>
          <Variant label="tên chai không ghi lượng: chỉ cỡ gói và giá">
            <PdpRefillOffer view={GALLERY_REFILL_PLAIN} busy={false} onAdd={() => undefined} />
          </Variant>
          <Variant label="đang thêm">
            <PdpRefillOffer view={GALLERY_REFILL_VIEW} busy onAdd={() => undefined} />
          </Variant>
        </Group>

        <Group name="pdp-buy-modes">
          <Variant label="Mua lẻ đang chọn: không có dòng chi tiết">
            <PdpBuyModes modes={GALLERY_BUY_MODES} mode="retail" onModeChange={() => undefined} />
          </Variant>
          <Variant label="Túi Refill đang chọn: thẻ gói Refill ngay dưới">
            <PdpBuyModes modes={GALLERY_BUY_MODES} mode="refill" onModeChange={() => undefined}>
              <PdpRefillOffer view={GALLERY_REFILL_VIEW} busy={false} onAdd={() => undefined} trackShown={false} />
            </PdpBuyModes>
          </Variant>
        </Group>

        <Group name="pdp-highlights">
          <Variant label="ba dòng: lợi ích, Điểm cộng xanh, chứng nhận">
            <PdpHighlights rows={GALLERY_HIGHLIGHTS} productSlug="ds-gallery" />
          </Variant>
          <Variant label="một dòng lợi ích">
            <PdpHighlights rows={GALLERY_HIGHLIGHTS_SHORT} productSlug="ds-gallery" />
          </Variant>
          <Variant label="thẻ Đổi xanh: nhựa bớt được + hai thành phần chính">
            <EcoSwapCard view={GALLERY_ECO_SWAP} />
          </Variant>
        </Group>

        <Group name="pdp-detail-row">
          <Variant label="gập sẵn kèm gợi ý">
            <PdpDetailRow block="ingredients" title="Thành phần" hint="5 thành phần">
              <p>Bồ hòn, gừng, sả chanh, muối, nước</p>
            </PdpDetailRow>
          </Variant>
          <Variant label="không có gợi ý">
            <PdpDetailRow block="description" title="Mô tả chi tiết">
              <p>Nước rửa chén sinh học từ bồ hòn.</p>
            </PdpDetailRow>
          </Variant>
        </Group>

        <Group name="points-toggle-row">
          <Variant label="dùng được: công tắc bật">
            <PointsToggleRow text="Dùng 1.200 Điểm Xanh (-1.200đ)" usable checked onToggle={() => undefined} notes={[]} rate="1đ" />
          </Variant>
          <Variant label="chưa có điểm: không có công tắc">
            <PointsToggleRow text="Bạn đang có 0 Điểm Xanh" usable={false} checked={false} onToggle={() => undefined} notes={[]} rate="1đ" />
          </Variant>
        </Group>

        <Group name="order-consent">
          <Variant label="một dòng, chạm mở tấm năm chính sách">
            <OrderConsent />
          </Variant>
        </Group>

        <Group name="storefront-trust-chips">
          <Variant label="đủ bốn chip (đổi trả 7 ngày)">
            <StorefrontTrustChips returnWindowDays={7} />
          </Variant>
          <Variant label="không nhận đổi trả (0 ngày): ba chip">
            <StorefrontTrustChips returnWindowDays={0} />
          </Variant>
        </Group>

        <Group name="order-tracking-pill">
          <Variant label="có hãng">
            <OrderTrackingPill code="GHNAB12CD34" partner="Giao Hàng Nhanh" />
          </Variant>
          <Variant label="không có hãng">
            <OrderTrackingPill code="GHNAB12CD34" />
          </Variant>
        </Group>

        <Group name="freeship-addon-rail">
          <Variant label="3 món gợi ý, dải chỉ vẽ 2 hàng gọn (có giá gạch)">
            <FreeshipAddonRail items={GALLERY_ADDON_ITEMS} onAdd={() => undefined} />
          </Variant>
          <Variant label="đang thêm món đầu">
            <FreeshipAddonRail items={GALLERY_ADDON_ITEMS} busySlug="rau-muong" onAdd={() => undefined} />
          </Variant>
          <Variant label="nguồn gợi ý mới bật: tiêu đề Thêm 1 món nhỏ">
            <FreeshipAddonRail title={fillCopy('freeship.boosterTitle')} items={GALLERY_ADDON_ITEMS} onAdd={() => undefined} />
          </Variant>
        </Group>

        <Group name="cart-voucher-hint-strip">
          <Variant label="có mã dùng được + mã sắp mở khoá: dải chỉ vẽ dòng mở khoá (nút Áp dụng nằm ở hàng Mã giảm giá của chân dính)">
            <CartVoucherHintStrip hint={GALLERY_VOUCHER_HINT} />
          </Variant>
          <Variant label="chỉ nhắc mở khoá">
            <CartVoucherHintStrip hint={{ apply: null, unlock: GALLERY_VOUCHER_HINT.unlock }} />
          </Variant>
          <Variant label="nhắc mở khoá có nút Mua thêm (một chạm về chọn món)">
            <CartVoucherHintStrip hint={{ apply: null, unlock: GALLERY_VOUCHER_HINT.unlock }} onShopMore={() => undefined} />
          </Variant>
        </Group>

        <Group name="review-head">
          <Variant label="đánh giá từ sàn, tên dài">
            <ReviewHead author="Nguyễn Thị Thanh H***" stars={<span>★★★★★</span>} date="01/01/2027" source={{ label: 'TikTok Shop', detail: 'Đánh giá từ TikTok Shop chính hãng · Tubu Tree Official' }} />
          </Variant>
          <Variant label="tóm tắt bằng AI">
            <ReviewAiSummary summary={{ basedOn: 30, praise: ['Mùi thơm dịu', 'Đóng gói kỹ'], complaint: ['Vòi bơm dễ kẹt'] }} />
          </Variant>
        </Group>

        <Group name="quick-reorder-strip">
          <Variant label="4 món: giá gạch, Giờ vàng, đã mua nhiều lần, tên dài">
            <QuickReorderStrip items={GALLERY_QUICK_ITEMS} onAdd={noop} onAddAll={noop} onOpen={noop} />
          </Variant>
          <Variant label="đang thêm món đầu">
            <QuickReorderStrip items={GALLERY_QUICK_ITEMS} busyKey="v1" onAdd={noop} onAddAll={noop} onOpen={noop} />
          </Variant>
          <Variant label="đang thêm lại tất cả">
            <QuickReorderStrip items={GALLERY_QUICK_ITEMS} busyAll onAdd={noop} onAddAll={noop} onOpen={noop} />
          </Variant>
        </Group>

        <Group name="frequently-bought-together">
          <Variant label="có món giảm giá: Mua kèm tiết kiệm">
            <FrequentlyBoughtTogether items={GALLERY_FBT_ITEMS} onAdd={noop} />
          </Variant>
          <Variant label="không món giảm giá: Thường mua kèm">
            <FrequentlyBoughtTogether items={GALLERY_FBT_PLAIN} onAdd={noop} />
          </Variant>
          <Variant label="đang thêm một món">
            <FrequentlyBoughtTogether items={GALLERY_FBT_ITEMS} busySlug="sp-1" onAdd={noop} />
          </Variant>
          <Variant label="đã thêm một món, có câu miễn phí giao">
            <FrequentlyBoughtTogether items={GALLERY_FBT_ITEMS} addedSlugs={new Set(['sp-1'])} note={fillCopy('fbt.freeshipOne')} onAdd={noop} />
          </Variant>
        </Group>

        <Group name="christmas-home-hero">
          {/* Thẻ thật theo phiên đang mở (khách hay đã đăng nhập) và giờ máy; lịch quà bên dưới vẽ ba giai đoạn cố định. */}
          <Variant label="thẻ cây thông theo phiên hiện tại">
            <div data-season="christmas">
              <ChristmasHomeHero snowOn={false} onToggleSnow={() => undefined} />
            </div>
          </Variant>
          {GALLERY_ADVENT.map((a) => (
            <Variant key={a.label} label={`lịch quà: ${a.label}`}>
              <div data-season="christmas" style={{ background: 'var(--xmas-frost)', borderRadius: 'var(--radius-card)', padding: 'var(--space-inline-md)' }}>
                <AdventGreenStrip view={a.view} clock={a.clock} />
              </div>
            </Variant>
          ))}
        </Group>

        <Group name="gift-ai-sheet">
          <Variant label="tấm chọn người nhận và ngân sách (gọi API thật)">
            <GiftAiSheetDemo />
          </Variant>
        </Group>
        <Group name="tet-home-hero">
          {/* Thẻ thật theo phiên đang mở và giờ máy (tubu-w75-03): cây mai hái lộc, hàng đếm ngày tới Tết. */}
          <Variant label="thẻ cây mai theo phiên hiện tại">
            <TetHomeHero />
          </Variant>
        </Group>

        <Group name="cart-ship-to">
          <Variant label="có địa chỉ">
            <CartShipTo view={cartShipToView({ pending: false, area: { ward: 'Phường Bến Nghé', province: 'Thành phố Hồ Chí Minh' } })} href="/tai-khoan/dia-chi" />
          </Variant>
          <Variant label="đang hỏi">
            <CartShipTo view={cartShipToView({ pending: true, area: null })} href="/tai-khoan/dia-chi" />
          </Variant>
          <Variant label="chưa có địa chỉ">
            <CartShipTo view={cartShipToView({ pending: false, area: null })} href="/tai-khoan/dia-chi" />
          </Variant>
        </Group>

        <Group name="parcel-header">
          <Variant label="Tubu Tree trong giỏ có kiện khu">
            <ParcelHeader fulfiller={{ kind: 'TUBU' }} lines={[]} groups={3} cartHasZone />
          </Variant>
          <Variant label="Chợ Deli">
            <ParcelHeader fulfiller={{ kind: 'MERCHANT', name: 'Chợ Deli' }} lines={[{ foodLine: true }]} groups={3} cartHasZone />
          </Variant>
          <Variant label="La Vie Est Belle">
            <ParcelHeader fulfiller={{ kind: 'MERCHANT', name: 'La Vie Est Belle' }} lines={[{ flowerLine: true }]} groups={3} cartHasZone />
          </Variant>
          <Variant label="gian hàng tạm nghỉ">
            <ParcelHeader fulfiller={{ kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Fuwa3e' }} lines={[]} groups={2} cartHasZone={false} />
          </Variant>
        </Group>

        <Group name="product-trust-strip">
          <Variant label="đủ ba trụ cột + xem chính sách đổi trả">
            <ProductTrustStrip view={productTrustStrip({ fulfillerKind: 'TUBU', returnWindowDays: 7 })} />
          </Variant>
          <Variant label="đổi trả tắt: hai trụ cột + xem chính sách vận chuyển">
            <ProductTrustStrip view={productTrustStrip({ fulfillerKind: 'TUBU', returnWindowDays: 0 })} />
          </Variant>
        </Group>

        <Group name="quantity-tier-strip">
          <Variant label="PDP: chưa đạt bậc nào (SL 1)">
            <QuantityTierStrip tiers={[{ minQty: 2, discountPct: 5 }, { minQty: 3, discountPct: 10 }]} currentQty={1} unitPrice={100_000} onSelectQty={noop} />
          </Variant>
          <Variant label="PDP: đang đạt bậc 2 (SL 2)">
            <QuantityTierStrip tiers={[{ minQty: 2, discountPct: 5 }, { minQty: 3, discountPct: 10 }]} currentQty={2} unitPrice={100_000} onSelectQty={noop} />
          </Variant>
          <Variant label="Giỏ hàng gọn (compact): nhắc thêm 1 để giảm 5%">
            <QuantityTierStrip tiers={[{ minQty: 2, discountPct: 5 }, { minQty: 3, discountPct: 10 }]} currentQty={1} unitPrice={100_000} compact onSelectQty={noop} />
          </Variant>
          <Variant label="Giỏ hàng gọn (compact): đã đạt bậc cao nhất">
            <QuantityTierStrip tiers={[{ minQty: 2, discountPct: 5 }, { minQty: 3, discountPct: 10 }]} currentQty={3} unitPrice={100_000} compact />
          </Variant>
        </Group>

        <Group name="tier-medallion">
          {[0, 1, 2, 3].map((rank) => (
            <Variant key={rank} label={`hạng ${rank}, cỡ lg`}>
              <TierMedallion rank={rank} label={`Hạng ${rank}`} />
            </Variant>
          ))}
          <Variant label="bốn cỡ: sm, md, lg, xl (hạng 1, chỉ trang trí)">
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16 }}>
              {(['sm', 'md', 'lg', 'xl'] as const).map((size) => (
                <TierMedallion key={size} rank={1} size={size} />
              ))}
            </div>
          </Variant>
        </Group>

        <Group name="waste-step-strip">
          <Variant label="giao tại điểm + gửi bưu điện">
            <WasteStepStrip flags={{ dropoff: true, mailin: true }} />
          </Variant>
          <Variant label="chỉ giao tại điểm">
            <WasteStepStrip flags={{ dropoff: true, mailin: false }} />
          </Variant>
          <Variant label="chỉ gửi bưu điện">
            <WasteStepStrip flags={{ dropoff: false, mailin: true }} />
          </Variant>
        </Group>

        <Group name="waste-rules-sheet">
          <Variant label="đủ ba mục: các bước, cách giao, điều kiện từng món">
            <RulesSheetDemo full />
          </Variant>
          <Variant label="chỉ điều kiện từng món (mở từ bước chọn món)">
            <RulesSheetDemo full={false} />
          </Variant>
        </Group>

        <Group name="garden-hero">
          <Variant label="cây đang lớn, hôm nay đã chăm">
            <GardenHero eco={GALLERY_ECO} totalSeeds={120} streakDays={5} rhythm={GALLERY_RHYTHM} />
          </Variant>
          <Variant label="đủ tiến độ, sẵn sàng thu hoạch">
            <GardenHero eco={{ ...GALLERY_ECO, progress: 60 }} totalSeeds={120} streakDays={5} rhythm={GALLERY_RHYTHM} harvestReady />
          </Variant>
          <Variant label="cây héo vì quá hạn chưa tưới">
            <GardenHero eco={GALLERY_ECO} totalSeeds={8} streakDays={0} rhythm={{ lastCheckInAt: null, activeToday: false }} wilted />
          </Variant>
          <Variant label="chưa có dữ liệu hồ sơ">
            <GardenHero eco={undefined} totalSeeds={undefined} streakDays={undefined} rhythm={{ lastCheckInAt: undefined, activeToday: false }} />
          </Variant>
        </Group>

        <Group name="sound-toggle">
          <Variant label="bật/tắt âm thanh (nhớ lựa chọn)">
            <SoundToggle />
          </Variant>
        </Group>

        <Group name="burst">
          <Variant label="chùm hạt khi nhận thưởng (bấm Phát lại để xem lần nữa)">
            <BurstDemo />
          </Variant>
        </Group>
      </div>
    </main>
  );
}
