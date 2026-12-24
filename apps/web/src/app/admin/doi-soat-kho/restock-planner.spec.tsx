// @vitest-environment jsdom
import { act, useInsertionEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/query-client';
import { byText, click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import StockReconcilePage from './page';
import type { RestockPlanReport, RestockPlanRow } from './restock-plan-api';
import type { ReconcileReport } from './reconcile-api';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
  window.history.replaceState(null, '', '/');
});

const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

const row = (sku: string, over: Partial<RestockPlanRow>): RestockPlanRow => ({
  variationId: `var-${sku}`,
  productId: `prod-${sku}`,
  productName: `Nước giặt ${sku}`,
  variationName: '1L',
  sku,
  supplier: 'Tubu Tree',
  stock: 0,
  sold: 0,
  waiting: 0,
  backordered: 0,
  perDay: 0,
  coverDays: 0,
  urgency: 'OUT',
  suggestedQty: 1,
  ...over,
});

const PLAN: RestockPlanReport = {
  generatedAt: '2026-11-24T05:00:00.000Z',
  windowDays: 14,
  targetDays: 30,
  q: '',
  supplier: null,
  counts: { scanned: 40, needReorder: 3, outOfStock: 1, waiting: 5, units: 61 },
  suppliers: [
    { name: 'Kokomi', rows: 1, units: 32 },
    { name: 'Tubu Tree', rows: 2, units: 29 },
  ],
  rows: [
    row('OUT', { waiting: 5, sold: 0, suggestedQty: 5, productName: 'Nước rửa chén' }),
    row('LOW', { stock: 10, sold: 28, perDay: 2, coverDays: 5, urgency: 'LOW', suggestedQty: 50, backordered: 2, supplier: 'Kokomi' }),
    row('SLOW', { stock: 1, sold: 0, coverDays: null, urgency: 'OK', suggestedQty: 6 }),
  ],
  truncated: false,
};

const RECONCILE: ReconcileReport = {
  generatedAt: '2026-11-21T05:00:00.000Z',
  minDrift: 3,
  lastSyncedAt: null,
  counts: { scanned: 0, linked: 0, withIssues: 0, NEGATIVE_LOCAL: 0, ZERO_LOCAL_PANCAKE_POSITIVE: 0, DRIFT: 0, UNLINKED: 0, NEVER_SYNCED: 0 },
  rows: [],
  truncated: false,
};

type Route = { status?: number; body: unknown };
type Extra = Record<string, Route | ((init?: RequestInit) => Route)>;
async function mount(opts: { url?: string; plan?: RestockPlanReport; access?: string[]; exportRes?: Route; extra?: Extra; client?: QueryClient } = {}) {
  const m = mockFetch({
    ...opts.extra,
    '/admin/restock-planner/guest-ready': { body: { rows: [] } },
    '/admin/restock-planner/export': opts.exportRes ?? { body: 'Nhà cung cấp' },
    '/admin/restock-planner': { body: opts.plan ?? PLAN },
    '/admin/pancake-reconcile': { body: RECONCILE },
    '/admin/ops/access': { body: { role: 'STAFF', staffPermissions: opts.access ?? [] } },
  });
  vi.stubGlobal('fetch', m.fn);
  window.history.replaceState(null, '', opts.url ?? '/admin/doi-soat-kho?tab=nhap-hang');
  const r = render(<StockReconcilePage />, opts.client);
  mounted.push(r);
  await flush(8);
  return { c: r.container, calls: m.calls };
}

/**
 * Bấm Link trong menu: Next dựng trang mới khi URL còn là trang cũ, rồi mới `pushState` ở `useInsertionEffect` của HistoryUpdater (pha commit).
 * Thành phần này đứng cạnh trang để lặp lại đúng thứ tự đó trong jsdom.
 */
function NextHistoryUpdater({ url }: { url: string }) {
  useInsertionEffect(() => {
    window.history.pushState(null, '', url);
  }, [url]);
  return null;
}

async function navigateFromMenu(from: string, to: string) {
  const m = mockFetch({
    '/admin/restock-planner/guest-ready': { body: { rows: [] } },
    '/admin/restock-planner': { body: PLAN },
    '/admin/pancake-reconcile': { body: RECONCILE },
  });
  vi.stubGlobal('fetch', m.fn);
  window.history.replaceState(null, '', from);
  const r = render(
    <>
      <NextHistoryUpdater url={to} />
      <StockReconcilePage />
    </>,
  );
  mounted.push(r);
  await flush(8);
  return { c: r.container, calls: m.calls };
}

const planCalls = (calls: { url: string }[]) => calls.filter((x) => x.url.includes('/admin/restock-planner?')).map((x) => x.url.split('?')[1]);

describe('/admin/doi-soat-kho?tab=nhap-hang: Kế hoạch nhập hàng', () => {
  it('mở thẳng tab qua URL: tiêu đề, tóm tắt, dòng gấp trước với số đề xuất, nhãn đủ bán, khách chờ, đại lý chờ; không gọi API đối soát', async () => {
    const { c, calls } = await mount();
    expect(c.querySelector('h1')!.textContent).toBe('Kế hoạch nhập hàng');
    expect(byText(c, 'button', 'Kế hoạch nhập hàng')!.getAttribute('aria-pressed')).toBe('true');
    expect(planCalls(calls)).toEqual(['days=30']);
    expect(calls.some((x) => x.url.includes('/admin/pancake-reconcile'))).toBe(false);
    expect(c.querySelector('[data-restock-summary]')!.textContent).toBe('3 biến thể cần nhập, tổng 61 đơn vị (1 đang hết hàng). 5 khách đang chờ báo hàng về.');
    expect(c.querySelector('[data-restock-plan]')!.className).toContain('tabular-nums');
    expect([...c.querySelectorAll('[data-restock-rows] li')].map((li) => li.getAttribute('data-sku'))).toEqual(['OUT', 'LOW', 'SLOW']);
    const out = c.querySelector('[data-sku="OUT"]')!;
    expect(out.textContent).toContain('Nước rửa chén · 1L');
    expect(out.textContent).toContain('Hết hàng');
    expect(out.querySelector('[data-restock-qty]')!.textContent).toBe('Nhập 5');
    expect(out.querySelector('[data-restock-waiting]')!.textContent).toBe('5 khách chờ');
    const low = c.querySelector('[data-sku="LOW"]')!;
    expect(low.textContent).toContain('SKU LOW · Kokomi');
    expect(low.textContent).toContain('Đủ bán 5 ngày');
    expect(low.textContent).toContain('Bán 14 ngày 28');
    expect(low.textContent).toContain('Đại lý chờ 2');
    expect(low.querySelector('[data-restock-waiting]')).toBeNull();
    expect(c.querySelector('[data-sku="SLOW"]')!.textContent).toContain('Chưa bán trong 14 ngày');
    expect(c.querySelector('[data-restock-formula]')!.textContent).toContain('(trừ đơn đại lý)');
    expect(c.querySelector('[data-restock-formula]')!.textContent).toContain('khách chờ báo hàng về + đại lý đặt trước chưa có hàng −');
  });

  it('bấm "Kế hoạch nhập hàng" trong menu (Next đổi URL ở pha commit): mở đúng tab nhập hàng, URL giữ ?tab=nhap-hang', async () => {
    const { c, calls } = await navigateFromMenu('/admin?tab=orders', '/admin/doi-soat-kho?tab=nhap-hang');
    expect(c.querySelector('h1')!.textContent).toBe('Kế hoạch nhập hàng');
    expect(window.location.search).toBe('?tab=nhap-hang');
    expect(planCalls(calls)).toEqual(['days=30']);
    expect(calls.some((x) => x.url.includes('/admin/pancake-reconcile'))).toBe(false);
  });

  it('link Giờ G "?flag=UNLINKED" bấm từ trang khác: bàn đối soát bật đúng chip, URL không bị xoá bộ lọc', async () => {
    const { c } = await navigateFromMenu('/admin/gio-g', '/admin/doi-soat-kho?flag=UNLINKED');
    expect(c.querySelector('h1')!.textContent).toBe('Đối soát tồn Pancake');
    expect(byText(c, 'button', 'Chưa gắn Pancake')!.getAttribute('aria-pressed')).toBe('true');
    expect(window.location.search).toBe('?flag=UNLINKED');
  });

  it('đổi tab: URL chỉ còn tab đang xem, mỗi bảng gọi đúng API của nó; quay lại đối soát thì bộ lọc cũ còn nguyên', async () => {
    const { c, calls } = await mount({ url: '/admin/doi-soat-kho?flag=DRIFT' });
    expect(c.querySelector('h1')!.textContent).toBe('Đối soát tồn Pancake');
    expect(planCalls(calls)).toEqual([]);
    click(byText(c, 'button', 'Kế hoạch nhập hàng'));
    await flush(8);
    expect(window.location.search).toBe('?tab=nhap-hang');
    expect(c.querySelector('h1')!.textContent).toBe('Kế hoạch nhập hàng');
    expect(planCalls(calls)).toEqual(['days=30']);
    click(byText(c, 'button', 'Đối soát tồn'));
    await flush(8);
    expect(window.location.search).toBe('?flag=DRIFT');
    expect(byText(c, 'button', 'Lệch tồn')!.getAttribute('aria-pressed')).toBe('true');
    expect(c.querySelector('h1')!.textContent).toBe('Đối soát tồn Pancake');
    expect(c.querySelector('[data-restock-plan]')).toBeNull();
  });

  it('số ngày, nhà cung cấp và ô tìm (chờ gõ xong) chuyển xuống API; danh sách nhà cung cấp kèm số dòng', async () => {
    const { c, calls } = await mount();
    const sup = c.querySelector<HTMLSelectElement>('[data-restock-supplier]')!;
    expect([...sup.options].map((o) => o.textContent)).toEqual(['Tất cả', 'Kokomi (1)', 'Tubu Tree (2)']);
    selectValue(c.querySelector('[data-restock-days]'), '45');
    await flush(8);
    selectValue(sup, 'Kokomi');
    await flush(8);
    typeInto(c.querySelector('[data-restock-search]'), ' nuoc ');
    await wait(350);
    await flush(8);
    expect(planCalls(calls)).toEqual(['days=30', 'days=45', 'days=45&brand=Kokomi', 'days=45&q=nuoc&brand=Kokomi']);
    expect(c.querySelector<HTMLInputElement>('[data-restock-search]')!.maxLength).toBe(100);
  });

  it('nhà cung cấp đang chọn không còn trong danh sách (đổi ô tìm) thì ô chọn vẫn giữ giá trị', async () => {
    const narrowed: RestockPlanReport = {
      ...PLAN,
      supplier: 'Kokomi',
      counts: { scanned: 1, needReorder: 0, outOfStock: 0, waiting: 0, units: 0 },
      suppliers: [{ name: 'Tubu Tree', rows: 2, units: 29 }],
      rows: [],
    };
    const { c } = await mount({ extra: { 'brand=Kokomi': { body: narrowed } } });
    const sup = c.querySelector<HTMLSelectElement>('[data-restock-supplier]')!;
    selectValue(sup, 'Kokomi');
    await flush(8);
    expect(sup.value).toBe('Kokomi');
    expect([...sup.options].map((o) => o.textContent)).toEqual(['Tất cả', 'Tubu Tree (2)', 'Kokomi (0)']);
    expect(c.querySelector('[data-restock-empty]')!.textContent).toContain('Chưa có biến thể nào cần nhập của Kokomi');
  });

  it('"Tải file đặt hàng": một nút, đủ 44px, gọi file xuất với đúng bộ lọc; lỗi thì báo tiếng Việt, bảng vẫn còn', async () => {
    const savedCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:csv');
    // Không trả lại: apiDownload gọi nó sau 1 giây, khi ca này đã xong.
    URL.revokeObjectURL = vi.fn();
    try {
      const { c, calls } = await mount();
      selectValue(c.querySelector('[data-restock-supplier]'), 'Tubu Tree');
      await flush(8);
      const btn = c.querySelector<HTMLButtonElement>('[data-restock-csv]')!;
      expect(btn.className).toContain('min-h-[44px]');
      expect(btn.textContent).toBe('Tải file đặt hàng');
      click(btn);
      await flush(8);
      expect(calls.find((x) => x.url.includes('/export'))!.url).toMatch(/\/admin\/restock-planner\/export\?days=30&brand=Tubu\+Tree$/);
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = savedCreate;
    }
    mounted.forEach((m) => m.unmount());
    mounted = [];
    const bad = await mount({ exportRes: { status: 429, body: { statusCode: 429, message: 'ThrottlerException: Too Many Requests' } } });
    click(bad.c.querySelector('[data-restock-csv]'));
    await flush(8);
    const alert = bad.c.querySelector('[role="alert"]')!.textContent ?? '';
    expect(alert).toContain('Không tải được file đặt hàng');
    expect(alert).not.toContain('Throttler');
    expect(bad.c.querySelector('[data-sku="OUT"]')).not.toBeNull();
  });

  it('không có gì cần nhập: câu rõ ràng, nút tải file tắt; tìm không ra thì nói không khớp', async () => {
    const none: RestockPlanReport = { ...PLAN, counts: { scanned: 40, needReorder: 0, outOfStock: 0, waiting: 0, units: 0 }, suppliers: [], rows: [] };
    let r = await mount({ plan: none });
    expect(r.c.querySelector('[data-restock-empty]')!.textContent).toBe(
      'Chưa có biến thể nào cần nhập: tồn hiện có đủ bán 30 ngày và không có khách chờ hàng về.',
    );
    expect(r.c.querySelector<HTMLButtonElement>('[data-restock-csv]')!.disabled).toBe(true);
    expect(r.c.querySelector('[data-restock-summary]')!.textContent).not.toContain('khách đang chờ');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    r = await mount({ plan: { ...none, q: 'zzz', counts: { ...none.counts, scanned: 0 } } });
    expect(r.c.querySelector('[data-restock-empty]')!.textContent).toBe('Không có SKU, sản phẩm hay nhà cung cấp nào khớp «zzz».');
  });

  it('khách chưa đăng nhập để lại số: bấm mới tải danh sách số đã che, tải tiếp trang sau; dòng không có thì không có nút', async () => {
    const plan = { ...PLAN, rows: [row('OUT', { waiting: 5, guestWaiting: 3 }), row('LOW', { waiting: 2, guestWaiting: 0 }), row('SLOW', {})] };
    const waiter = (phoneMasked: string) => ({ id: `w-${phoneMasked}`, phoneMasked, createdAt: '2026-12-20T03:00:00.000Z' });
    const { c, calls } = await mount({
      plan,
      extra: {
        'cursor=k2': { body: { variationId: 'var-OUT', total: 3, items: [waiter('097****333')], nextCursor: null } },
        'guest-waiters?variationId=var-OUT': { body: { variationId: 'var-OUT', total: 3, items: [waiter('091****111'), waiter('093****222')], nextCursor: 'k2' } },
      },
    });
    const guestCalls = () => calls.filter((x) => x.url.includes('/guest-waiters'));
    expect(c.querySelectorAll('[data-guest-waiters]')).toHaveLength(1);
    expect(guestCalls()).toHaveLength(0);
    const toggle = c.querySelector<HTMLButtonElement>('[data-sku="OUT"] [data-guest-waiters] button')!;
    expect(toggle.textContent).toContain('3 khách để lại số');
    expect(toggle.className).toContain('min-h-[44px]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    click(toggle);
    await flush(8);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(c.querySelector('[data-guest-waiters] ul')!.textContent).toContain('091****111');
    click(byText(c, '[data-guest-waiters] button', 'Xem thêm'));
    await flush(8);
    expect(c.querySelectorAll('[data-guest-waiters] li')).toHaveLength(3);
    expect(byText(c, '[data-guest-waiters] button', 'Xem thêm')).toBeNull();
    expect(guestCalls()).toHaveLength(2);
  });

  describe('hàng đã về, kho gọi khách', () => {
    const PHONE = '0912345111';
    const READY = { rows: [{ variationId: 'var-VE', productName: 'Nước giặt sả', variationName: '2L', sku: 'VE', count: 2 }] };
    const LIST = {
      variationId: 'var-VE',
      total: 2,
      items: [
        { id: 'w1', phoneMasked: '091****111', createdAt: '2026-12-20T03:00:00.000Z' },
        { id: 'w2', phoneMasked: '093****222', createdAt: '2026-12-21T03:00:00.000Z' },
      ],
      nextCursor: null,
    };
    /** QueryClient thật của web và máy chủ giả có trạng thái: dòng đã báo không còn trong lần tải sau, như máy chủ thật. */
    async function openReady(extra: Extra = {}, client = createQueryClient()) {
      const gone = new Set<string>();
      const mark = (id: string, by = 'me') => (init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          gone.delete(id);
          return { body: { ok: true } };
        }
        gone.add(id);
        return { body: { contactedBy: by } };
      };
      const left = () => LIST.items.filter((i) => !gone.has(i.id));
      const { c, calls } = await mount({
        client,
        extra: {
          '/guest-waiters/w1/phone': { body: { phone: PHONE } },
          '/guest-waiters/w2/phone': { body: { phone: '0934567222' } },
          '/guest-waiters/w1/contacted': mark('w1'),
          '/guest-waiters/w2/contacted': mark('w2', 'other'),
          'guest-waiters?variationId=var-VE': () => ({ body: { ...LIST, total: left().length, items: left() } }),
          'restock-planner/guest-ready': () => ({ body: { rows: left().length ? [{ ...READY.rows[0], count: left().length }] : [] } }),
          ...extra,
        },
      });
      const box = c.querySelector('[data-guest-ready]')!;
      click(box.querySelector('[data-guest-waiters] button'));
      await flush(8);
      const li = box.querySelectorAll('[data-guest-waiters] li')[0]!;
      const sent = () => calls.filter((x) => x.url.includes('/guest-waiters/')).map((x) => `${x.init?.method} ${x.url.split('/guest-waiters/')[1]}`);
      return { c, box, li, sent };
    }

    it('không có khách nào cần báo: không hiện khối; món đang có hàng không lặp danh sách ở dòng kế hoạch', async () => {
      const none = await mount();
      expect(none.c.querySelector('[data-guest-ready]')).toBeNull();
      const { c } = await mount({ plan: { ...PLAN, rows: [row('LOW', { stock: 3, waiting: 1, guestWaiting: 1 })] } });
      expect(c.querySelector('[data-sku="LOW"] [data-guest-waiters]')).toBeNull();
    });

    it('bấm Xem số mới gọi máy chủ, đúng một dòng hiện số; dòng khác vẫn che', async () => {
      const { box, li, sent } = await openReady();
      expect(box.textContent).toContain('Nước giặt sả');
      expect(box.textContent).not.toContain(PHONE);
      expect(sent()).toEqual([]);
      click(byText(li, 'button', 'Xem số'));
      await flush(8);
      expect(sent()).toEqual(['POST w1/phone']);
      expect(li.querySelector('a')!.getAttribute('href')).toBe(`tel:${PHONE}`);
      expect(li.textContent).toContain(PHONE);
      expect(byText(li, 'button', 'Xem số')).toBeNull();
      expect(box.querySelectorAll('li li')[1]!.textContent).toContain('093****222');
    });

    it('Đã báo khách: dòng đổi sang đã báo, hoàn tác thì trở lại', async () => {
      const { li, sent } = await openReady();
      click(byText(li, 'button', 'Đã báo khách'));
      await flush(8);
      expect(byText(li, 'button', 'Đã báo khách')).toBeNull();
      expect(byText(li, 'button', 'Xem số')).toBeNull();
      expect(li.querySelector('[role="status"]')!.textContent).toBe('Đã báo');
      await wait(650);
      click(byText(li, 'button', 'Hoàn tác'));
      await flush(8);
      expect(sent()).toEqual(['POST w1/contacted', 'DELETE w1/contacted']);
      expect(byText(li, 'button', 'Đã báo khách')).not.toBeNull();
      expect(byText(li, 'button', 'Xem số')).not.toBeNull();
    });

    it('nút Hoàn tác còn nguyên khi thao tác tiếp ở dòng khác, tải file đặt hàng, đóng rồi mở lại danh sách', async () => {
      // Tải lỗi thay vì thành công: QueryClient làm cũ khoá admin ở cả hai trường hợp, mà jsdom không có URL.createObjectURL.
      const { c, box, sent } = await openReady({ '/restock-planner/export': { status: 403, body: { message: 'Không có quyền.' } } });
      const at = (i: number) => box.querySelectorAll('[data-guest-waiters] li')[i]!;
      click(byText(at(0), 'button', 'Đã báo khách'));
      await flush(8);
      click(byText(at(1), 'button', 'Xem số'));
      await flush(8);
      click(byText(at(1), 'button', 'Đã báo khách'));
      await flush(8);
      click(c.querySelector('[data-restock-csv]'));
      await flush(8);
      expect(c.textContent).toContain('Không tải được file đặt hàng');
      const toggle = box.querySelector('[data-guest-waiters] button');
      click(toggle);
      expect(box.querySelector<HTMLElement>('[data-guest-waiters] > div')!.hidden).toBe(true);
      click(toggle);
      await flush(8);
      expect(box.isConnected).toBe(true);
      expect(byText(at(0), 'button', 'Hoàn tác')).not.toBeNull();
      expect(at(1).textContent).toContain('Đồng nghiệp đã báo');
      expect(sent()).toEqual(['POST w1/contacted', 'POST w2/phone', 'POST w2/contacted']);
    });

    it('rớt mạng rồi có lại khi danh sách đã cũ: nút Hoàn tác vẫn còn', async () => {
      const client = createQueryClient();
      const { box, li } = await openReady({}, client);
      click(byText(li, 'button', 'Đã báo khách'));
      await flush(8);
      await client.invalidateQueries({ refetchType: 'none' });
      act(() => onlineManager.setOnline(false));
      act(() => onlineManager.setOnline(true));
      await flush(8);
      expect(byText(box, 'button', 'Hoàn tác')).not.toBeNull();
    });

    it('bấm đúp Đã báo khách: cú thứ hai không thành hoàn tác', async () => {
      const { li, sent } = await openReady();
      click(byText(li, 'button', 'Đã báo khách'));
      await flush(8);
      click(byText(li, 'button', 'Hoàn tác'));
      await flush(8);
      expect(sent()).toEqual(['POST w1/contacted']);
      expect(byText(li, 'button', 'Hoàn tác')).not.toBeNull();
    });

    it('món còn hết hàng: xem được số nhưng chưa có nút Đã báo khách', async () => {
      const { c } = await mount({
        plan: { ...PLAN, rows: [row('OUT', { waiting: 2, guestWaiting: 2 })] },
        extra: { 'guest-waiters?variationId=var-OUT': { body: LIST } },
      });
      click(c.querySelector('[data-sku="OUT"] [data-guest-waiters] button'));
      await flush(8);
      const li = c.querySelector('[data-sku="OUT"] [data-guest-waiters] li')!;
      expect(byText(li, 'button', 'Xem số')).not.toBeNull();
      expect(byText(li, 'button', 'Đã báo khách')).toBeNull();
    });

    it('xem số lỗi rồi báo khách thành công: lời lỗi cũ mất', async () => {
      const { li } = await openReady({ '/guest-waiters/w1/phone': { status: 409, body: { message: 'Khách này đã được báo rồi.' } } });
      click(byText(li, 'button', 'Xem số'));
      await flush(8);
      expect(li.querySelector('[role="alert"]')).not.toBeNull();
      click(byText(li, 'button', 'Đã báo khách'));
      await flush(8);
      expect(li.querySelector('[role="alert"]')).toBeNull();
    });

    it('đồng nghiệp báo trước: nói rõ, không có nút hoàn tác', async () => {
      const { li } = await openReady({ '/guest-waiters/w1/contacted': { body: { contactedBy: 'other' } } });
      click(byText(li, 'button', 'Đã báo khách'));
      await flush(8);
      expect(li.textContent).toContain('Đồng nghiệp đã báo');
      expect(li.querySelector('button')).toBeNull();
    });

    it('máy chủ từ chối: hiện lời của máy chủ ở đúng dòng, nút còn bấm lại được', async () => {
      const { li } = await openReady({ '/guest-waiters/w1/phone': { status: 409, body: { message: 'Khách này đã được báo rồi.' } } });
      click(byText(li, 'button', 'Xem số'));
      await flush(8);
      expect(li.querySelector('[role="alert"]')!.textContent).toContain('Khách này đã được báo rồi.');
      expect(byText(li, 'button', 'Xem số')).not.toBeNull();
    });
  });

  it('bảng bị cắt ở trần dòng: chỉ người dùng tới file đặt hàng', async () => {
    const { c } = await mount({ plan: { ...PLAN, counts: { ...PLAN.counts, needReorder: 305 }, truncated: true } });
    expect(c.textContent).toContain('Còn 302 dòng chưa hiện');
    expect(c.textContent).toContain('Tải file đặt hàng để có đủ mọi dòng');
  });

  it('nhân viên KHO xem được; nhân viên nhóm khác bị chặn, không gọi API kế hoạch', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    let r = await mount({ access: ['KHO'] });
    expect(r.c.querySelector('[data-sku="OUT"]')).not.toBeNull();
    mounted.forEach((m) => m.unmount());
    mounted = [];
    r = await mount({ access: ['CSKH', 'MARKETING'] });
    expect(r.c.textContent).toContain('Chỉ quản trị viên và nhân viên kho');
    expect(planCalls(r.calls)).toEqual([]);
  });

  it('trang không in mã Pancake, khoá hay bí mật nào', async () => {
    const { c } = await mount();
    expect(c.innerHTML).not.toMatch(/pancakeId|token|secret|api[_-]?key/i);
  });
});
