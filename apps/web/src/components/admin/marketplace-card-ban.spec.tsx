// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, selectValue, type Rendered } from '@/test-utils/dom';
import { SellerLinkDesk } from '@/app/admin/link-ban-hang/seller-link-desk';
import { ClaimCampaignPanel } from './claim-campaign-panel';
import { ExternalInsertQrCard } from './external-insert-qr-card';

/** Shopee và TikTok Shop cấm thẻ dẫn khách ra ngoài sàn: màn nào in hay xuất thẻ cũng phải nói điều đó ngay cạnh nút, và không mời chọn sàn. */

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

async function open(node: Parameters<typeof render>[0], routes: Parameters<typeof mockFetch>[0] = {}) {
  vi.stubGlobal('fetch', mockFetch({ '/config/public': { body: { freeshipThreshold: 199_000 } }, '/admin/config': { body: [] }, ...routes }).fn);
  const r = render(node);
  mounted.push(r);
  await flush();
  return r.container;
}
const panelRoutes = { '/admin/coupon-batches/claim-url-base': { body: { claimUrlBase: 'https://tubutree.com', miniappLive: false } }, '/admin/coupon-batches': { body: [] } };
const warnings = (c: ParentNode) => [...c.querySelectorAll('[data-marketplace-card-ban]')];

/** Cảnh báo cùng khối với nút và đứng trước nút. */
function expectWarningBeside(button: Element | null) {
  expect(button).not.toBeNull();
  const warning = button!.closest('[data-card-print]')?.querySelector('[data-marketplace-card-ban]');
  expect(warning, `thiếu cảnh báo cạnh nút "${button!.textContent}"`).toBeTruthy();
  expect(warning!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const text = warning!.textContent!;
  for (const word of ['Không bỏ thẻ này vào gói hàng', 'Shopee', 'TikTok Shop', 'Lazada', 'cấm', 'khoá', 'đơn web', 'bán tại quầy', 'hội chợ']) expect(text).toContain(word);
}

describe('Thẻ in không được bỏ vào gói hàng sàn', () => {
  it('Tích điểm đơn sàn: không còn chọn sàn, chọn đơn web, quầy, hội chợ; cảnh báo cạnh nút in lẻ và nút in hàng loạt', async () => {
    const c = await open(<ExternalInsertQrCard />);
    for (const label of ['Shopee', 'TikTok Shop', 'Lazada']) expect(byText(c, 'button', label), label).toBeNull();
    for (const label of ['Đơn web', 'Bán tại quầy', 'Hội chợ']) expect(byText(c, 'button', label), label).not.toBeNull();
    const buttons = [...c.querySelectorAll('button')];
    expectWarningBeside(buttons.find((b) => b.textContent!.startsWith('Tải PNG thẻ A6')) ?? null);
    expectWarningBeside(buttons.find((b) => b.textContent!.startsWith('In / Lưu PDF thẻ A6')) ?? null);
    expectWarningBeside(buttons.find((b) => b.textContent!.startsWith('In hàng loạt')) ?? null);
    expect(c.textContent).not.toContain('bỏ hộp');
  });

  it('Tích điểm đơn sàn: mặt thẻ không gắn sàn, không mời quét đơn sàn; mã mở trang chủ web', async () => {
    const c = await open(<ExternalInsertQrCard />);
    const card = decodeURIComponent(c.querySelector('img')!.getAttribute('src')!);
    expect(card).not.toMatch(/Mua trên|Quét đơn|Điểm Xanh/);
    expect(new URL(c.querySelector('code')!.textContent!).pathname).toBe('/');
  });

  it('Voucher: không còn chọn nguồn sàn hay mở trang tích điểm đơn sàn; cảnh báo cạnh nút tạo lô và nút tạo mã chung', async () => {
    const c = await open(<ClaimCampaignPanel />, panelRoutes);
    const options = [...c.querySelector('[aria-label="Nguồn trên link"]')!.querySelectorAll('option')].map((o) => o.value);
    expect(options).toEqual(['', 'the-don-web', 'the-quay', 'the-hoi-cho']);
    expect(c.querySelector('[data-testid="link-preview"]')!.textContent).toContain('https://tubutree.com/?claim=');
    expect(c.textContent).not.toMatch(/SHOPEE|hộp hàng sàn/);
    expectWarningBeside(byText(c, 'button', 'Tạo lô và tải CSV'));
    click(byText(c, 'button', 'Một mã chung cho cả đợt'));
    expect(c.textContent).not.toMatch(/SHOPEE/);
    expectWarningBeside(byText(c, 'button', 'Tạo mã chung'));
  });

  it('Voucher: lô cũ ghi nguồn sàn vẫn tải lại được CSV nhưng có cảnh báo ở đúng lô đó', async () => {
    const lot = (batch: string, link: { page: string; src?: string } | null) => ({
      batch,
      total: 1,
      claimed: 0,
      used: 0,
      active: 1,
      type: 'AMOUNT',
      value: 30000,
      minOrder: null,
      maxDiscount: null,
      newCustomerOnly: true,
      mine: true,
      startAt: '2026-11-01T00:00:00.000Z',
      endAt: '2026-12-31T16:59:59.000Z',
      link,
    });
    const lots = [lot('CU', { page: 'scan', src: 'shopee' }), lot('MACDINH', { page: 'scan' }), lot('KHONGLINK', null), lot('MOI', { page: 'home', src: 'the-quay' })];
    const c = await open(<ClaimCampaignPanel />, { ...panelRoutes, '/admin/coupon-batches': { body: lots } });
    for (const batch of ['CU', 'MACDINH', 'KHONGLINK']) {
      const old = c.querySelector(`[data-testid="claim-batch-${batch}"]`)!;
      expect(warnings(old)).toHaveLength(1);
      expect(byText(old, 'button', 'Tải lại CSV')).not.toBeNull();
    }
    expect(warnings(c.querySelector('[data-testid="claim-batch-MOI"]')!)).toHaveLength(0);
  });

  it('Link bán hàng: gửi khách cũ trên sàn thì không có kênh thẻ in; tình huống khác có thẻ thì cảnh báo cạnh nút in', async () => {
    const c = await open(<SellerLinkDesk />);
    const cardChip = () => [...c.querySelectorAll('[aria-labelledby="seller-channel"] button')].find((b) => b.textContent!.startsWith('Thẻ')) ?? null;
    expect(cardChip()).toBeNull();
    expect(warnings(c)).toHaveLength(0);
    selectValue(c.querySelector('select[name="situation"]') as HTMLSelectElement, 'refill');
    expect(cardChip()!.textContent).toBe('Thẻ in (đơn web, quầy, hội chợ)');
    click(cardChip());
    expectWarningBeside(byText(c, 'button', 'In thẻ A6'));
  });
});
