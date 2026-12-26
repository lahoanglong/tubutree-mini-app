// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { ExternalClaimsTab } from './external-claims-tab';
import { ExternalOrdersTab } from './external-orders-tab';
import { PosCreditsTab } from './pos-credits-tab';
import { click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { EXTERNAL_FUNNEL, EXTERNAL_FUNNEL_PATH, EXTERNAL_PHOTO_CLAIMS_PATH, EXTERNAL_READINESS, EXTERNAL_READINESS_PATH } from '@/test-utils/fixtures/external-funnel';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});
const mount = async (ui: ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  await flush();
  return r.container;
};
/** `a` đứng trước `b` trong trang. */
const before = (a: Element | null, b: Element | null) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const list = (data: unknown[]) => ({ body: { data, meta: { page: 1, limit: 20, total: data.length } } });

describe('Tích điểm đơn sàn: việc chờ duyệt lên đầu', () => {
  const NOW = '2026-12-26T03:00:00.000Z';
  const claim = {
    id: 'c1', externalOrderId: 'e1', pancakeOrderId: '910001', channel: 'Shopee', source: 'MARKETPLACE', maskedCode: 'SPX***789', userId: 'u1', userName: 'Lan', userPhoneMasked: '090****001',
    orderPhoneMasked: '090****001', goodsValue: 320000, points: 3200, state: 'REVIEW', orderStatus: 'DELIVERED', reviewReason: null, voidReason: null, decidedById: null, deliveredAt: NOW, creditedAt: null, createdAt: NOW,
  };
  const photo = { id: 'p1', channel: 'tiktok', code: '577000000001', phone: '0900000001', member: true, own: false, autoClaimed: false, photoCount: 1, lookupUrl: null, createdAt: NOW };
  const READY = { ...EXTERNAL_READINESS, checks: EXTERNAL_READINESS.checks.map((c) => ({ ...c, ok: c.key !== 'review_backlog' })) };
  function stub(readiness: { status?: number; body: unknown } = { body: READY }) {
    const m = mockFetch({
      [EXTERNAL_FUNNEL_PATH]: { body: EXTERNAL_FUNNEL },
      [EXTERNAL_READINESS_PATH]: readiness,
      [EXTERNAL_PHOTO_CLAIMS_PATH]: { body: { data: [photo], reviewCount: 1, earnPct: 5, highPoints: 5000, hardCapPoints: 100000, meta: { page: 1, limit: 20, total: 1 } } },
      '/admin/ops/inbox': { body: { generatedAt: NOW, items: [{ key: 'externalPoints', count: 9, parts: { review: 3, photos: 1, partial: 2, closed: 0, stale: 0, attempts: 3 } }] } },
      '/admin/config': { body: { 'loyalty.marketplace_claim_enabled': true } },
      '/admin/external-claims/attempts?': list([]),
      '/admin/external-claims?': list([claim]),
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    return m;
  }
  const filter = (c: ParentNode) => c.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu"]')!;

  it('ảnh đơn, rồi mã chờ duyệt, rồi mới tới bảng kiểm, số liệu và cài đặt; số liệu chỉ tải khi mở', async () => {
    const m = stub();
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const order = ['select[aria-label="Lọc yêu cầu"]', '[data-photo-claim]', '[data-external-claim]', '[data-external-readiness]', '[data-external-stats]', '[data-external-setup]'];
    for (let i = 1; i < order.length; i++) expect(before(c.querySelector(order[i - 1]!), c.querySelector(order[i]!)), `${order[i - 1]} trước ${order[i]}`).toBe(true);
    const stats = c.querySelector<HTMLDetailsElement>('[data-external-stats]')!;
    expect(stats.open).toBe(false);
    expect(m.calls.some((x) => x.url.includes('/funnel'))).toBe(false);
    stats.open = true;
    stats.dispatchEvent(new Event('toggle'));
    await flush();
    expect(stats.querySelector('[data-external-funnel]')!.textContent).toContain('Lượt gửi mã: 1.250');
    expect(stats.querySelector('[data-external-daily-funnel]')).not.toBeNull();
  });

  it('bảng sẵn sàng: đủ điều kiện (chỉ còn yêu cầu chờ duyệt) thì nằm cuối; có mục chưa đạt thì lên trên danh sách và nêu tên mục', async () => {
    stub();
    const ok = await mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="k1" />);
    expect(before(ok.querySelector('[data-external-claim]'), ok.querySelector('[data-external-readiness]'))).toBe(true);

    stub({ body: { ...READY, staffMapCount: 0, ready: false, checks: READY.checks.map((x) => (x.key === 'staff_map' ? { ...x, ok: false } : x)) } });
    const bad = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const cards = bad.querySelectorAll('[data-external-readiness]');
    expect(cards).toHaveLength(1);
    expect(before(cards[0]!, bad.querySelector('[data-photo-claim]'))).toBe(true);
    expect(cards[0]!.querySelector('summary')!.textContent).toContain('Nhân viên Pancake');
  });

  it('không đọc được trạng thái sẵn sàng thì báo ở đầu, không im', async () => {
    stub({ status: 500, body: { message: 'x' } });
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const err = [...c.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.includes('Không tải được trạng thái sẵn sàng.'));
    expect(before(err ?? null, c.querySelector('[data-photo-claim]'))).toBe(true);
  });

  it('một ô lọc gồm việc cần xử lý (có số, không hiện số 0) và trạng thái', async () => {
    const m = stub();
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const group = (label: string) => [...c.querySelectorAll(`select[aria-label="Lọc yêu cầu"] optgroup[label="${label}"] option`)].map((o) => o.textContent);
    expect(group('Cần xử lý')).toEqual(['Chờ duyệt (4)', 'Hoàn một phần (2)', 'Đơn đã đóng', 'Kẹt chờ lâu', 'Xác nhận yếu']);
    expect(group('Trạng thái')).toHaveLength(7);
    selectValue(filter(c), 's:CREDITED');
    await flush();
    const last = m.calls.filter((x) => x.url.includes('/admin/external-claims?')).at(-1)!.url;
    expect(last).toContain('state=CREDITED');
    expect(last).not.toContain('attention=');
  });

  it('việc tồn ngoài hàng chờ duyệt vẫn thấy số mà không cần mở ô lọc; bấm thì lọc đúng việc đó', async () => {
    const m = stub();
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const chips = () => [...c.querySelectorAll<HTMLButtonElement>('[data-attention-part]')];
    expect(chips().map((b) => b.textContent)).toEqual(['Hoàn một phần (2)', 'Mã chưa ghép (3)']);
    expect(chips()[0]!.getAttribute('aria-pressed')).toBe('false');
    click(chips()[0]!);
    await flush();
    expect(m.calls.filter((x) => x.url.includes('/admin/external-claims?')).at(-1)!.url).toContain('attention=partial_refund');
    expect(chips()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(filter(c).value).toBe('a:partial_refund');
  });

  it('"Duyệt nhanh" mở ra hai nút duyệt hàng loạt, bấm lại thì cất đi', async () => {
    stub();
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const toggle = [...c.querySelectorAll('button')].find((b) => b.textContent === 'Duyệt nhanh')!;
    const box = c.querySelector('[data-batch-actions]')!;
    expect([toggle.getAttribute('aria-expanded'), box.classList.contains('hidden')]).toEqual(['false', true]);
    click(toggle);
    expect([toggle.getAttribute('aria-expanded'), box.classList.contains('hidden')]).toEqual(['true', false]);
    expect(box.querySelectorAll('button')).toHaveLength(2);
    click(toggle);
    expect(box.classList.contains('hidden')).toBe(true);
  });

  it('chọn "Chờ duyệt" giữ chữ đang tìm và nói rõ còn ảnh đơn đang ẩn; bấm thì bỏ tìm, ảnh hiện lại', async () => {
    stub();
    const c = await mount(<ExternalClaimsTab isAdmin canAct meId="a1" />);
    const search = c.querySelector<HTMLInputElement>('input[aria-label="Tìm yêu cầu tích điểm"]')!;
    selectValue(filter(c), 's:');
    typeInto(search, '0900000001');
    selectValue(filter(c), 's:REVIEW');
    await new Promise((r) => setTimeout(r, 320));
    await flush();
    expect(search.value).toBe('0900000001');
    expect(c.querySelector('[data-photo-claim]')).toBeNull();
    const hidden = c.querySelector<HTMLButtonElement>('[data-photos-hidden]')!;
    expect(hidden.textContent).toBe('Ảnh đơn (1)');
    click(hidden);
    await new Promise((r) => setTimeout(r, 320));
    await flush();
    expect(search.value).toBe('');
    expect(c.querySelector('[data-photo-claim]')).not.toBeNull();
  });

  it('tính năng đang tắt với khách: CSKH và Kế toán cũng thấy ở đầu, không bị chỉ tới chỗ bật mà họ không có quyền', async () => {
    for (const canAct of [true, false]) {
      stub({ body: { ...READY, claimEnabled: false } });
      const c = await mount(<ExternalClaimsTab isAdmin={false} canAct={canAct} meId="k1" />);
      const banner = [...c.querySelectorAll('[role="note"], div')].find((e) => e.textContent === 'Tính năng đang tắt với khách.');
      expect(before(banner ?? null, c.querySelector('[data-external-claim]'))).toBe(true);
      expect(c.textContent).not.toContain('Tính năng đang tắt với khách. Bật ở');
    }
  });

  it('luật tích điểm nằm sau nút "?", người chỉ xem vẫn thấy câu chỉ có quyền xem', async () => {
    stub();
    const c = await mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="k1" />);
    expect(c.textContent).toContain('Bạn chỉ có quyền xem.');
    expect(c.textContent).not.toContain('Không ai xử lý được yêu cầu của chính mình');
    const help = c.querySelector<HTMLButtonElement>('[data-help]')!;
    expect(help.getAttribute('aria-expanded')).toBe('false');
    click(help);
    expect(help.getAttribute('aria-expanded')).toBe('true');
    expect(c.textContent).toContain('Không ai xử lý được yêu cầu của chính mình');
    expect(c.textContent).toContain('Sao chép mã, tra trên trang quản lý sàn');
  });
});

describe('Đơn ngoài app: đơn trước, bảng nguồn cuối trang', () => {
  const ORDER = { id: 'x1', pancakeOrderId: '910001', source: 'MARKETPLACE', channel: 'shopee', sourceKey: '-3|a|-3', trackingCode: 'SPXVN0123456789', trackingCodes: [], marketplaceOrderSn: null, phone: null, goodsValue: 1000, pancakeStatus: 3, status: 'OPEN', pancakeUpdatedAt: null, deliveredAt: null, firstSeenAt: '2026-10-13T08:31:00.000Z' };
  const stub = (stalls: { status?: number; body: unknown }) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(
        mockFetch({
          '/admin/external-orders/sources': { body: { sources: [{ sourceKey: '-3|a|-3', total: 5, currentKind: 'MARKETPLACE', currentChannel: 'shopee', lastSeenAt: null }], truncated: false } },
          '/admin/external-orders/stalls': stalls,
          '/admin/external-orders?': list([ORDER]),
        }).fn,
      ),
    );

  it('gian cần xem trên danh sách, bảng nguồn dưới danh sách; lời giải thích sau nút "?"', async () => {
    stub({ body: { openDays: 3, returningDays: 10, open: 5, returning: 0, shops: [{ sourceKey: '-5|1001|-5', label: 'Lazada 1001', lastOrderAt: null, silentDays: null, open: 5, returning: 0 }] } });
    const c = await mount(<ExternalOrdersTab isAdmin />);
    expect(before(c.querySelector('[data-stalls]'), c.querySelector('[data-external-order]'))).toBe(true);
    expect(before(c.querySelector('[data-external-order]'), c.querySelector('[data-source-key]'))).toBe(true);
    expect(c.textContent).not.toContain('chưa cộng điểm cho khách');
    click(c.querySelector('[data-help]'));
    expect(c.textContent).toContain('chưa cộng điểm cho khách');
  });

  it('không kiểm được gian thì báo trên danh sách', async () => {
    stub({ status: 500, body: { message: 'x' } });
    const c = await mount(<ExternalOrdersTab isAdmin />);
    const err = [...c.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.includes('Không kiểm được gian im'));
    expect(before(err ?? null, c.querySelector('[data-external-order]'))).toBe(true);
  });
});

describe('Sổ quầy: ba ô lọc một hàng', () => {
  it('ba ô cùng một hàng, chưa gõ thì không có dòng nhắc; kết quả tìm đóng khi bấm Esc, mở lại khi quay vào', async () => {
    const m = mockFetch({
      '/admin/users': { body: { data: [{ id: 's9', fullName: 'Lê Bình', phone: '0900000009', role: 'STAFF', pointsBalance: 0, createdAt: '2026-01-01T00:00:00.000Z' }], meta: { page: 1, limit: 8, total: 1 } } },
      '/admin/loyalty/pos-credits': { body: [] },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const c = await mount(<PosCreditsTab />);
    const row = c.querySelector('[data-pos-filters]')!;
    expect(row.querySelectorAll('input[aria-label="Ngày (giờ VN)"], input[aria-label="Lọc theo nhân viên"], input[aria-label="Lọc theo thành viên"]')).toHaveLength(3);
    expect(c.textContent).not.toContain('Gõ ít nhất');
    const staff = row.querySelector<HTMLInputElement>('input[aria-label="Lọc theo nhân viên"]')!;
    staff.focus();
    typeInto(staff, 'Bình');
    await new Promise((r) => setTimeout(r, 320));
    await flush();
    expect(c.querySelector('[role="option"]')).not.toBeNull();
    const option = c.querySelector<HTMLButtonElement>('[role="option"]')!;
    option.focus();
    option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(c.querySelector('[role="option"]')).toBeNull();
    expect(document.activeElement).toBe(staff);
    staff.blur();
    staff.focus();
    await flush();
    click(c.querySelector('[role="option"]'));
    await flush();
    expect(m.calls.at(-1)!.url).toContain('staffUserId=s9');
    expect(c.querySelector('button[aria-label="Đổi lựa chọn: Lọc theo nhân viên"]')).not.toBeNull();
  });
});
