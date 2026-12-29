// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import StockReconcilePage from './page';
import type { CatalogDiffReport } from './catalog-diff-api';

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

const REPORT: CatalogDiffReport = {
  generatedAt: '2026-12-04T05:00:00.000Z',
  minDrift: 2,
  pancakeVariations: 120,
  webLinked: 118,
  counts: { withIssues: 2, REMOVED_ON_PANCAKE: 0, MISSING_ON_PANCAKE: 0, PRICE_DIFF: 1, OFF_ON_WEB: 0, MISSING_ON_WEB: 1, STOCK_DIFF: 0, HIDDEN_ON_PANCAKE: 0 },
  rows: [
    { flags: ['PRICE_DIFF'], sku: 'P1', productName: 'Nước rửa chén', variationName: '500ml', pancakeId: 'p1', webActive: true, webHold: null, webRetail: 100_000, webSale: null, pancakeRetail: 120_000, pancakeSale: 99_000, webStock: 5, pancakeStock: 5, expectedStock: 5, drift: 0 },
    { flags: ['MISSING_ON_WEB'], sku: 'N9', productName: 'Món mới', variationName: '', pancakeId: 'p9', webActive: null, webHold: null, webRetail: null, webSale: null, pancakeRetail: 50_000, pancakeSale: null, webStock: null, pancakeStock: 3, expectedStock: null, drift: null },
  ],
  truncated: false,
};

async function mountAt(search: string, report = REPORT) {
  const m = mockFetch({
    '/admin/pancake-reconcile/catalog-diff/export': { body: 'SKU' },
    '/admin/pancake-reconcile/catalog-diff': { body: report },
    '/admin/pancake-reconcile': { body: { generatedAt: '', minDrift: 3, lastSyncedAt: null, counts: { scanned: 0, linked: 0, withIssues: 0, NEGATIVE_LOCAL: 0, ZERO_LOCAL_PANCAKE_POSITIVE: 0, DRIFT: 0, UNLINKED: 0, NEVER_SYNCED: 0 }, rows: [], truncated: false } },
  });
  vi.stubGlobal('fetch', m.fn);
  window.history.replaceState(null, '', `/admin/doi-soat-kho${search}`);
  const r = render(<StockReconcilePage />);
  mounted.push(r);
  await flush(8);
  return { r, m };
}

describe('/admin/doi-soat-kho?tab=pancake-web (tubu-w129)', () => {
  it('ADMIN: tóm tắt, chip theo cờ, dòng lệch giá hiện giá web/Pancake, món thiếu trên web', async () => {
    const { r } = await mountAt('?tab=pancake-web');
    expect(r.container.querySelector('h1')!.textContent).toBe('Đối soát Pancake và web');
    expect(r.container.querySelector('[data-catalog-summary]')!.textContent).toContain('Pancake có 120 biến thể, web đã gắn 118');
    const p1 = r.container.querySelector('[data-sku="P1"]')!.textContent!;
    expect(p1).toContain('Lệch giá');
    expect(p1).toContain('Giá web100.000');
    expect(p1).toContain('KM 99.000');
    expect(r.container.querySelector('[data-sku="N9"]')!.textContent).toContain('Có trên Pancake, chưa có trên web');
    const chips = [...r.container.querySelectorAll('[aria-label="Lọc theo loại lệch"] button')].map((b) => b.textContent);
    expect(chips).toEqual(['Tất cả (2)', 'Lệch giá (1)', 'Có trên Pancake, chưa có trên web (1)']);
  });

  it('chip lọc gọi lại API với flag; Tải CSV đi đúng đường xuất kèm flag đang chọn', async () => {
    const savedCreate = URL.createObjectURL;
    const savedRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:csv');
    URL.revokeObjectURL = vi.fn();
    try {
      const { r, m } = await mountAt('?tab=pancake-web');
      click([...r.container.querySelectorAll('[aria-label="Lọc theo loại lệch"] button')].find((b) => b.textContent?.startsWith('Lệch giá'))!);
      await flush(8);
      expect(m.calls.some((c) => c.url.endsWith('/catalog-diff?flag=PRICE_DIFF'))).toBe(true);
      click([...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('Tải tệp'))!);
      await flush(8);
      expect(m.calls.some((c) => c.url.endsWith('/catalog-diff/export?flag=PRICE_DIFF'))).toBe(true);
    } finally {
      URL.createObjectURL = savedCreate;
      URL.revokeObjectURL = savedRevoke;
    }
  });

  it('nhân viên KHO không thấy tab, vào thẳng link thì rơi về đối soát tồn và không gọi đối soát Pancake ↔ web', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const m = mockFetch({
      '/admin/ops/access': { body: { role: 'STAFF', staffPermissions: ['KHO'] } },
      '/admin/pancake-reconcile': { body: { generatedAt: '', minDrift: 3, lastSyncedAt: null, counts: { scanned: 0, linked: 0, withIssues: 0, NEGATIVE_LOCAL: 0, ZERO_LOCAL_PANCAKE_POSITIVE: 0, DRIFT: 0, UNLINKED: 0, NEVER_SYNCED: 0 }, rows: [], truncated: false } },
    });
    vi.stubGlobal('fetch', m.fn);
    window.history.replaceState(null, '', '/admin/doi-soat-kho?tab=pancake-web');
    const r = render(<StockReconcilePage />);
    mounted.push(r);
    await flush(8);
    expect(r.container.querySelector('h1')!.textContent).toBe('Đối soát tồn Pancake');
    expect(r.container.querySelector('[data-stock-tabs]')!.textContent).not.toContain('So với web');
    expect(r.container.querySelector('[role="status"]')?.textContent).toBe('Bạn chưa có quyền mở So với web. Chỉ quản trị viên mở được.');
    expect(m.calls.some((c) => c.url.includes('catalog-diff'))).toBe(false);
  });

  it('lỗi đọc Pancake: báo tiếng Việt kèm nút thử lại, không vẽ bảng', async () => {
    const m = mockFetch({ '/admin/pancake-reconcile/catalog-diff': { status: 503, body: { message: 'Pancake báo 5 sản phẩm nhưng chỉ đọc được 3: thử lại sau.' } } });
    vi.stubGlobal('fetch', m.fn);
    window.history.replaceState(null, '', '/admin/doi-soat-kho?tab=pancake-web');
    const r = render(<StockReconcilePage />);
    mounted.push(r);
    await flush(8);
    expect(r.container.textContent).toContain('chỉ đọc được 3');
    expect(r.container.querySelector('[data-catalog-rows]')).toBeNull();
  });
});
