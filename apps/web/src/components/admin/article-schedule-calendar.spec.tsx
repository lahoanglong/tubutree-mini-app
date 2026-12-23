// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { unlabeledFields } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ publish: vi.fn(), unpublish: vi.fn() }));
vi.mock('./articles-api', async (orig) => ({ ...(await orig<typeof import('./articles-api')>()), publishArticle: mocks.publish, unpublishArticle: mocks.unpublish }));

import { ArticleScheduleCalendar, isoToLocal, localToIso } from './article-schedule-calendar';
import type { AdminArticleRow } from './articles-api';

// 23:30 UTC thứ Ba 05/01 = 06:30 thứ Tư 06/01/2027 giờ VN: lịch phải tính theo ngày VN.
const NOW = new Date('2027-01-05T23:30:00.000Z');
const row = (id: string, over: Partial<AdminArticleRow> = {}): AdminArticleRow => ({
  id, slug: `bai-${id}`, title: `Bài ${id}`, status: 'PUBLISHED', topicId: 't1', scheduledAt: null, publishedAt: '2027-01-04T01:00:00.000Z',
  contentUpdatedAt: '2027-01-04T01:00:00.000Z', updatedAt: '2027-01-04T01:00:00.000Z', coverImage: null, ...over,
});
const scheduled = (id: string, iso: string) => row(id, { scheduledAt: iso, publishedAt: iso });
const ROWS = [row('dang'), scheduled('hen', '2027-01-08T00:00:00.000Z'), row('nhap', { status: 'DRAFT', publishedAt: '2027-01-09T00:00:00.000Z' })];

let mounted: Rendered | null = null;
const onOpen = vi.fn();
const mount = async (rows = ROWS, role: 'ADMIN' | 'STAFF' = 'ADMIN') => {
  mounted = render(<ArticleScheduleCalendar rows={rows} role={role} onOpen={onOpen} />);
  await flush(3);
  return mounted.container;
};
const days = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-day]'));
const day = (c: HTMLElement, key: string) => c.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  mocks.publish.mockReset().mockResolvedValue({});
  mocks.unpublish.mockReset().mockResolvedValue({});
  onOpen.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('đổi giờ VN', () => {
  it('07:00 giờ VN là 00:00 UTC, đi và về khớp nhau', () => {
    expect(localToIso('2027-01-08T07:00')).toBe('2027-01-08T00:00:00.000Z');
    expect(isoToLocal('2027-01-08T00:00:00.000Z')).toBe('2027-01-08T07:00');
    expect(isoToLocal('2027-01-08T17:15:00.000Z')).toBe('2027-01-09T00:15');
  });
});

describe('Lịch đăng 4 tuần', () => {
  it('28 ngày từ Thứ 2 của tuần này; ngày trống từ hôm nay được đánh dấu và đếm, ngày đã qua thì không', async () => {
    const c = await mount();
    const keys = days(c).map((d) => d.dataset.day);
    expect(keys).toHaveLength(28);
    expect([keys[0], keys[27]]).toEqual(['2027-01-04', '2027-01-31']);
    expect(day(c, '2027-01-08').getAttribute('aria-label')).toContain('1 bài');
    expect(day(c, '2027-01-07').textContent).toContain('Trống');
    // Bài nháp không chiếm ngày, dù còn giữ ngày đăng cũ.
    expect(day(c, '2027-01-09').textContent).toContain('Trống');
    expect(day(c, '2027-01-05').textContent).not.toContain('Trống');
    // 06/01 tới 31/01 là 26 ngày, trừ một ngày đã có bài hẹn.
    expect(c.textContent).toContain('Còn 25 ngày trống');
  });

  it('chọn ngày có bài hẹn: hiện giờ VN, đổi giờ gửi đúng mốc và phiên bản đang xem', async () => {
    const c = await mount();
    click(day(c, '2027-01-08'));
    await flush(2);
    expect(c.textContent).toContain('07:00');
    expect(c.textContent).toContain('Bài hen');
    click(byText(c, 'button', 'Đổi giờ'));
    await flush(2);
    expect(unlabeledFields(c)).toEqual([]);
    selectValue(c.querySelector('[aria-label="Giờ đăng mới: giờ"]'), '19');
    await flush(2);
    click(byText(c, 'button', 'Lưu giờ'));
    await flush(4);
    expect(mocks.publish).toHaveBeenCalledWith('hen', [], '2027-01-04T01:00:00.000Z', '2027-01-08T12:00:00.000Z');
  });

  it('ngày đang gõ dở hoặc giờ đã qua thì khoá "Lưu giờ"', async () => {
    const c = await mount();
    click(day(c, '2027-01-08'));
    await flush(2);
    click(byText(c, 'button', 'Đổi giờ'));
    await flush(2);
    const input = c.querySelector('[aria-label="Giờ đăng mới: ngày"]');
    typeInto(input, '10/01');
    await flush(2);
    expect((byText(c, 'button', 'Lưu giờ') as HTMLButtonElement).disabled).toBe(true);
    typeInto(input, '05/01/2027');
    await flush(2);
    expect((byText(c, 'button', 'Lưu giờ') as HTMLButtonElement).disabled).toBe(true);
  });

  it('huỷ hẹn phải xác nhận; từ chối thì không gọi', async () => {
    const c = await mount();
    click(day(c, '2027-01-08'));
    await flush(2);
    click(byText(c, 'button', 'Huỷ hẹn'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Huỷ hẹn');
    answerConfirm(false);
    await flush(2);
    expect(mocks.unpublish).not.toHaveBeenCalled();
    click(byText(c, 'button', 'Huỷ hẹn'));
    await flush(2);
    answerConfirm(true);
    await flush(4);
    expect(mocks.unpublish).toHaveBeenCalledWith('hen');
  });

  it('lịch mở lâu, bài đã tới giờ rồi mới bấm Huỷ hẹn: không gỡ bài đang hiện', async () => {
    const c = await mount();
    click(day(c, '2027-01-08'));
    await flush(2);
    vi.setSystemTime(new Date('2027-01-08T00:10:00.000Z'));
    click(byText(c, 'button', 'Huỷ hẹn'));
    await flush(2);
    answerConfirm(true);
    await flush(4);
    expect(mocks.unpublish).not.toHaveBeenCalled();
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Bài đã tới giờ và đang hiện');
  });

  it('máy chủ từ chối: hiện lời của máy chủ', async () => {
    mocks.publish.mockRejectedValue(new Error('Bài vừa được người khác sửa.'));
    const c = await mount();
    click(day(c, '2027-01-08'));
    await flush(2);
    click(byText(c, 'button', 'Đổi giờ'));
    await flush(2);
    click(byText(c, 'button', 'Lưu giờ'));
    await flush(4);
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('bài đang hiện chỉ để xem; nhân viên không có nút đổi giờ, huỷ hẹn', async () => {
    let c = await mount();
    click(day(c, '2027-01-04'));
    await flush(2);
    expect(c.textContent).toContain('Bài dang');
    expect(byText(c, 'button', 'Đổi giờ')).toBeNull();
    mounted!.unmount();
    c = await mount(ROWS, 'STAFF');
    click(day(c, '2027-01-08'));
    await flush(2);
    expect(c.textContent).toContain('Bài hen');
    expect(byText(c, 'button', 'Đổi giờ')).toBeNull();
    expect(byText(c, 'button', 'Huỷ hẹn')).toBeNull();
  });
});
