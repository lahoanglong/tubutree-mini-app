// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayrollAdminTab } from './payroll-admin-tab';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { menuItem } from '@/test-utils/row-action';
import { currentVnYearMonth } from '@/lib/week';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const { year, month } = currentVnYearMonth();
const mon = (status: string) => ({ year, month, totalMinutes: 125, gross: 500_000, totalFines: 0, net: 500_000, status, paidAt: null, proofImageUrl: null, note: null });
const row = (id: string, status: string) => ({
  staff: { id, fullName: `NV${id}`, phone: null },
  month: mon(status),
  profile: { hourlyRate: 40_000, bankBin: null, bankAccountNo: '1', bankAccountName: 'L', qrImageUrl: null, active: true },
  qrImageUrl: null,
});

function stub(caps: { restricted: boolean; isSuperAdmin: boolean }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/admin/payroll/capabilities')) return json(caps);
      return json([row('1', 'OPEN'), row('2', 'FINALIZED')]);
    }),
  );
}

const MONEY_LABELS = ['Đơn giá', 'Thưởng/phạt', 'Chốt', 'Ghi đã trả lương', 'Mở lại'];
/** Mọi nút của một việc: trên thẻ lẫn trong menu "⋯" của từng người. */
function buttons(container: HTMLElement, label: string) {
  const onCards = [...container.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.getAttribute('aria-label')?.startsWith(`${label} ·`));
  const inMenus = [...container.querySelectorAll('[aria-label^="Việc khác"]')].map((t) => menuItem(t, label)).filter((b) => b !== null);
  return [...onCards, ...inMenus];
}

describe('PayrollAdminTab: nút tiền lương theo quyền super admin', () => {
  it('bị giới hạn và không phải super admin: 5 loại nút bị làm mờ (disabled), nút Xem giờ vẫn bấm được', async () => {
    stub({ restricted: true, isSuperAdmin: false });
    const r = render(<PayrollAdminTab />);
    mounted.push(r);
    await flush();
    await flush();
    for (const l of MONEY_LABELS) {
      const bs = buttons(r.container, l);
      expect(bs.length, l).toBeGreaterThan(0);
      for (const b of bs) expect(b.disabled, l).toBe(true);
    }
    for (const b of buttons(r.container, 'Xem giờ')) expect(b.disabled).toBe(false);
  });

  it.each([
    ['super admin', { restricted: true, isSuperAdmin: true }],
    ['không giới hạn (env rỗng)', { restricted: false, isSuperAdmin: true }],
  ])('%s: các nút không bị làm mờ', async (_n, caps) => {
    stub(caps);
    const r = render(<PayrollAdminTab />);
    mounted.push(r);
    await flush();
    await flush();
    for (const l of MONEY_LABELS) for (const b of buttons(r.container, l)) expect(b.disabled, l).toBe(false);
  });
});
