// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, flush, render, selectValue, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), send: vi.fn(), remove: vi.fn(), download: vi.fn() }));
vi.mock('./search-stats-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./search-stats-api')>()),
  fetchSearchStats: mocks.fetch,
  importSearchStats: mocks.send,
  deleteSearchStats: mocks.remove,
  downloadSearchStats: mocks.download,
}));

import { readSearchFile, searchRangeFor, type SearchStatsOverview, type SearchStatTable } from './search-stats-api';
import { SearchStatsCard } from './search-stats-card';

const DEC = { from: '2026-11-23', to: '2026-12-20' };
const NOV = { from: '2026-10-26', to: '2026-11-22' };
const EMPTY: SearchStatsOverview = { periods: [], period: null, lowCtrPct: 1, pages: null, queries: null };
const table = (over: Partial<SearchStatTable> = {}): SearchStatTable => ({
  importedAt: '2026-12-23T03:00:00Z',
  truncated: false,
  totals: { impressions: 12_000, clicks: 240, ctr: 0.02 },
  previous: { ...NOV, totals: { impressions: 10_000, clicks: 250, ctr: 0.025 } },
  items: [
    { label: '/cam-nang/rua-tay', impressions: 1_500, clicks: 12, ctr: 0.008, position: 8.42, previous: { impressions: 1_000, clicks: 15, ctr: 0.015, position: 10 } },
    { label: '/moi', impressions: 900, clicks: 9, ctr: 0.01, position: 3, previous: null },
  ],
  ...over,
});
const FULL: SearchStatsOverview = { periods: [DEC, NOV], period: DEC, lowCtrPct: 1, pages: table(), queries: null };

let mounted: Rendered | null = null;
const mount = async (data: SearchStatsOverview) => {
  mocks.fetch.mockResolvedValue(data);
  mounted = render(<SearchStatsCard />, newTestClient());
  await flush();
  return mounted.container;
};
const file = (name: string, text = 'x') => new File([text], name, { type: 'text/csv' });
const choose = (c: HTMLElement, files: File[]) => {
  const input = c.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
};

beforeEach(() => Object.values(mocks).forEach((m) => m.mockReset()));
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('SearchStatsCard (admin Google Tìm kiếm)', () => {
  it('chưa có số liệu: form nhập mở sẵn, chưa chọn tệp thì chưa bấm được', async () => {
    const c = await mount(EMPTY);
    expect(c.querySelector('details')!.open).toBe(true);
    expect((byText(c, 'button', 'Nhập') as HTMLButtonElement).disabled).toBe(true);
    expect(unnamedControls(c)).toEqual([]);
  });

  it('gửi đúng ngày và nội dung hai tệp, xong thì mở kỳ vừa nhập', async () => {
    const c = await mount(EMPTY);
    mocks.send.mockResolvedValue({ imported: [{ kind: 'PAGE', rows: 214, truncated: false }, { kind: 'QUERY', rows: 1_000, truncated: true }] });
    click(byText(c, 'button', '90 ngày'));
    choose(c, [file('Trang.csv', 'trang ữ'), file('Truy vấn.csv', 'truy vấn')]);
    click(byText(c, 'button', 'Nhập'));
    await flush();
    const range = searchRangeFor(90);
    expect(mocks.send).toHaveBeenCalledWith(range, [{ name: 'Trang.csv', text: 'trang ữ' }, { name: 'Truy vấn.csv', text: 'truy vấn' }]);
    const done = c.querySelector('[role="status"]')!;
    expect(done.textContent).toBe('Đã nhập 214 trang, 1.000 truy vấn.');
    // Có số liệu rồi thì khung nhập tự gập: câu báo phải nằm ngoài khung mới còn thấy.
    expect(done.closest('details')).toBeNull();
    expect(mocks.fetch).toHaveBeenLastCalledWith(range);
  });

  it('chọn quá hai tệp thì báo ngay, không gửi', async () => {
    const c = await mount(EMPTY);
    choose(c, [file('a.csv'), file('b.csv'), file('c.csv')]);
    click(byText(c, 'button', 'Nhập'));
    await flush();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(c.querySelector('[role="alert"]')!.textContent).toBe('Chỉ chọn tệp Trang và tệp Truy vấn.');
  });

  it('mỗi trang có đủ bốn số và mức thay đổi so với kỳ trước; trang mới không có mức thay đổi', async () => {
    const c = await mount(FULL);
    const [first, second] = [...c.querySelectorAll('[data-testid="search-page"] li')].map((li) => [...li.querySelectorAll('dd')].map((d) => d.textContent));
    expect(first).toEqual(['1.500+500', '12−3', '0,8%−0,7', '8,4−1,6']);
    expect(second).toEqual(['900', '9', '1%', '3']);
    expect(c.textContent).toContain('Cả kỳ: hiện 12.000, bấm 240. So với 26/10/2026 đến 22/11/2026: hiện +2.000, bấm −10.');
    expect(c.querySelector('details')!.open).toBe(false);
  });

  it('tỉ lệ bấm 0,97% không hiện thành 1% ngay dưới tiêu đề "dưới 1%"', async () => {
    const c = await mount({ ...FULL, queries: table({ items: [{ label: 'x', impressions: 1_000, clicks: 9, ctr: 0.0097, position: 3, previous: null }] }) });
    expect(c.querySelector('[data-testid="search-query"] li')!.textContent).toContain('0,9%');
  });

  it('nói rõ khi thiếu bảng, thiếu kỳ trước, và khi Google cắt tệp', async () => {
    const c = await mount({ ...FULL, pages: table({ previous: null, truncated: true }) });
    expect(c.textContent).toContain('Kỳ này chưa nhập tệp Truy vấn.');
    expect(c.textContent).toContain('Chưa có kỳ trước cùng độ dài để so.');
    expect(c.textContent).toContain('Google chỉ xuất 1.000 dòng đầu');
  });

  it('đổi kỳ thì tải kỳ đó; tải CSV đúng bảng', async () => {
    const c = await mount(FULL);
    mocks.download.mockResolvedValue({});
    click(c.querySelector('[aria-label="Tải CSV: Trang hiện nhiều nhất"]'));
    await flush();
    expect(mocks.download).toHaveBeenCalledWith(DEC, 'PAGE');
    selectValue(c.querySelector('select'), '2026-10-26_2026-11-22');
    await flush();
    expect(mocks.fetch).toHaveBeenLastCalledWith(NOV);
    expect(unnamedControls(c)).toEqual([]);
  });

  it('xoá kỳ phải xác nhận', async () => {
    const c = await mount(FULL);
    mocks.remove.mockResolvedValue({ removed: 1 });
    click(byText(c, 'button', 'Xoá kỳ này'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(mocks.remove).not.toHaveBeenCalled();
    click(byText(c, 'button', 'Xoá kỳ này'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(mocks.remove).toHaveBeenCalledWith(DEC);
  });
});

describe('đọc tệp ở trình duyệt', () => {
  it('tệp không phải UTF-8 hoặc quá lớn bị từ chối', async () => {
    await expect(readSearchFile(new File([new Uint8Array([0x54, 0xe0, 0x20])], 'hong.csv'))).rejects.toThrow('hong.csv: không đọc được.');
    await expect(readSearchFile(file('to.csv', 'a'.repeat(2_000_001)))).rejects.toThrow('to.csv: tệp lớn hơn 2 MB.');
  });

  it('khoảng ngày theo giờ Việt Nam, kết thúc 3 ngày trước', () => {
    expect(searchRangeFor(28, new Date('2026-12-22T18:00:00Z'))).toEqual(DEC);
  });
});
