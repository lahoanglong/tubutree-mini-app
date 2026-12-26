// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrizeRates, sumBasis, type Overview } from './prize-rates';
import { click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const DATA: Overview = {
  rates: [
    { id: 'a', label: '50 Điểm Xanh', ratePct: 60, setPct: 54, inPool: true, editable: true, soldOut: false, spins: 12 },
    { id: 'b', label: '100 Điểm Xanh', ratePct: 40, setPct: 36, inPool: true, editable: true, soldOut: false, spins: 8 },
    // Đã đặt 0% lần trước: vẫn phải hiện và gửi lại, máy chủ đòi đủ mọi giải đang bật.
    { id: 'c', label: 'Túi vải', ratePct: 0, setPct: 0, inPool: false, editable: true, soldOut: false, spins: 0 },
    // Hết suất: không trúng được nữa (ratePct 0) nhưng giữ phần đã đặt, Lưu lại không xoá về 0.
    { id: 'd', label: 'Bình nước', ratePct: 0, setPct: 10, inPool: false, editable: true, soldOut: true, spins: 3 },
    { id: 'off', label: 'Giải đã tắt', ratePct: 0, setPct: 0, inPool: false, editable: false, soldOut: false, spins: 0 },
  ],
  missions: [],
  ratesByTier: false,
};

const mount = (extra: { campaign?: { status?: number; body: unknown }; rates?: { status?: number; body: unknown } } = {}) => {
  const m = mockFetch({ '/events/e1/campaign': extra.campaign ?? { body: DATA }, '/events/e1/rates': extra.rates ?? { body: DATA } });
  vi.stubGlobal('fetch', m.fn);
  const onSaved = vi.fn();
  const onOpenGifts = vi.fn();
  const r = render(<PrizeRates eventId="e1" onSaved={onSaved} onOpenGifts={onOpenGifts} />);
  mounted.push(r);
  return { r, m, onSaved, onOpenGifts };
};
const btn = (r: Rendered, text: string) => Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;

describe('sumBasis', () => {
  it('cộng theo 0,01% nên 33,33+33,33+33,34 = 10.000, ô trống tính 0', () => {
    expect(sumBasis({ a: '33.33', b: '33.33', c: '33.34' })).toBe(10_000);
    expect(sumBasis({ a: '', b: 'x', c: '50' })).toBe(5_000);
  });
});

describe('PrizeRates', () => {
  it('lưu tỉ lệ bị khoá khi tổng khác 100, mở khi đủ 100, gửi đúng body và báo các tab khác', async () => {
    const { r, m, onSaved } = mount();
    await flush();
    expect(btn(r, 'Lưu tỉ lệ').disabled).toBe(false);
    typeInto(r.container.querySelector('#rate-a'), '50');
    await flush();
    expect(btn(r, 'Lưu tỉ lệ').disabled).toBe(true);
    expect(r.container.textContent).toContain('Tổng: 96% (cần 100%)');
    typeInto(r.container.querySelector('#rate-a'), '55.5');
    typeInto(r.container.querySelector('#rate-b'), '34.5');
    await flush();
    click(btn(r, 'Lưu tỉ lệ'));
    await flush();
    const put = m.calls.find((c) => c.url.includes('/rates') && c.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      rates: [{ id: 'a', ratePct: 55.5 }, { id: 'b', ratePct: 34.5 }, { id: 'c', ratePct: 0 }, { id: 'd', ratePct: 10 }],
    });
    expect(r.container.textContent).toContain('Đã lưu tỉ lệ trúng.');
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('sự kiện chia tỉ lệ theo hạng khách: không có ô nhập % hay nút Lưu tỉ lệ, chỉ dẫn sang tab Quà', async () => {
    const { r, onOpenGifts } = mount({ campaign: { body: { ...DATA, ratesByTier: true } } });
    await flush();
    expect(r.container.querySelector('[id^="rate-"]')).toBeNull();
    expect(btn(r, 'Lưu tỉ lệ')).toBeUndefined();
    expect(r.container.textContent).toContain('theo hạng khách');
    click(btn(r, 'Sửa trọng số từng quà'));
    expect(onOpenGifts).toHaveBeenCalledOnce();
  });

  it('giải 0% và giải hết suất vẫn có ô nhập (lưu lại không bị 400); giải đã tắt thì không; hết suất có nhãn', async () => {
    const { r } = mount();
    await flush();
    expect(r.container.querySelector('#rate-c')).not.toBeNull();
    expect(r.container.querySelector('#rate-d')).not.toBeNull();
    expect(r.container.querySelector('#rate-off')).toBeNull();
    expect(r.container.querySelector('label[for="rate-d"]')?.textContent).toContain('Hết suất');
  });

  it('lỗi từ máy chủ hiện ra, không báo đã lưu', async () => {
    const { r, onSaved } = mount({ rates: { status: 400, body: { message: 'Tổng tỉ lệ phải đúng 100%' } } });
    await flush();
    click(btn(r, 'Lưu tỉ lệ'));
    await flush();
    expect(r.container.textContent).not.toContain('Đã lưu tỉ lệ trúng.');
    expect(r.container.querySelector('[role="status"]')?.textContent).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
