// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const api = vi.hoisted(() => ({ list: vi.fn(), set: vi.fn() }));
vi.mock('@/lib/admin-b2b-inquiries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listB2bInquiries: api.list,
  setB2bInquiryStatus: api.set,
}));

import { B2bInquiriesTab } from './b2b-inquiries-tab';

const row = (i: number) => ({ id: `q${i}`, companyName: `Công ty ${i}`, phone: '0901234567', quantity: 50, kind: null, discountPct: 8, status: 'NEW', source: 'web', handledAt: null, createdAt: '2026-12-23T03:00:00.000Z' });

let mounted: Rendered | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.clearAllMocks();
});

describe('B2bInquiriesTab', () => {
  it('ghi người gọi lại cho nhân viên', async () => {
    api.list.mockResolvedValue({ data: [], meta: { page: 1, limit: 30, total: 0 } });
    const r = (mounted = render(<B2bInquiriesTab />));
    await flush();
    expect(r.container.textContent).toContain('Người gọi lại khách: Thư');
  });

  it('xử lý xong dòng cuối của trang cuối: lùi về trang còn dòng, không báo "Chưa có yêu cầu nào"', async () => {
    let rows = Array.from({ length: 31 }, (_, i) => row(i));
    api.list.mockImplementation((_status: unknown, page: number) => Promise.resolve({ data: rows.slice((page - 1) * 30, page * 30), meta: { page, limit: 30, total: rows.length } }));
    api.set.mockImplementation((id: string, status: string) => {
      const hit = rows.find((r) => r.id === id)!;
      rows = rows.filter((r) => r.id !== id);
      return Promise.resolve({ ...hit, status });
    });
    const r = (mounted = render(<B2bInquiriesTab />));
    await flush();
    const next = [...r.container.querySelectorAll('button')].find((b) => b.textContent === 'Trang sau')!;
    act(() => next.click());
    await flush();
    expect(r.container.textContent).toContain('Công ty 30');

    const select = r.container.querySelector('select')!;
    act(() => {
      select.value = 'CONTACTED';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush(10);
    expect(r.container.textContent).not.toContain('Chưa có yêu cầu nào');
    expect(r.container.querySelectorAll('li')).toHaveLength(30);
  });
});
