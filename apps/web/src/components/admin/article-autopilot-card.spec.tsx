// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), suggest: vi.fn(), save: vi.fn(), open: vi.fn() }));
vi.mock('./article-autopilot-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./article-autopilot-api')>()),
  fetchAutopilot: mocks.fetch,
  suggestTitles: mocks.suggest,
  saveTitle: mocks.save,
}));
vi.mock('./articles-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./articles-api')>()), publishArticle: mocks.publish, unpublishArticle: mocks.unpublish }));

import type { AutopilotItem, AutopilotView } from './article-autopilot-api';
import { ArticleAutopilotCard } from './article-autopilot-card';
import { ArticleTitleHelp } from './article-title-help';

const item = (over: Partial<AutopilotItem> = {}): AutopilotItem => ({
  id: 'b1',
  title: 'Lau bếp dầu mỡ',
  description: 'Lau từng bước.',
  coverImage: 'https://cdn.example/a.jpg',
  updatedAt: '2026-12-29T00:00:00.000Z',
  products: ['Nước lau'],
  blocks: [],
  warnings: ['Có chữ "an toàn".'],
  warnAck: ['an toàn'],
  slot: '2027-01-01T01:00:00.000Z',
  ...over,
});
const view = (over: Partial<AutopilotView> = {}): AutopilotView => ({ enabled: true, budgetUsd: 5, spentUsd: 0.12, perWeek: 2, notice: null, items: [item()], ...over });

let mounted: Rendered | null = null;
const mount = async (v: AutopilotView, role: 'ADMIN' | 'STAFF' = 'ADMIN') => {
  mocks.fetch.mockResolvedValue(v);
  mounted = render(<ArticleAutopilotCard role={role} onOpen={mocks.open} />, newTestClient());
  await flush();
  return mounted.container;
};
beforeEach(() => Object.values(mocks).forEach((m) => m.mockReset().mockResolvedValue({})));
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ArticleAutopilotCard (bài máy soạn chờ duyệt)', () => {
  it('Duyệt: hỏi lại kèm giờ lên và điều cần xem; đồng ý mới gửi đúng bản, đúng giờ', async () => {
    const c = await mount(view());
    expect(c.textContent).toContain('2 bài mỗi tuần · AI tháng này 0,12/5 USD');
    expect(c.textContent).toContain('Lên web 08:00 T6 01/01');
    expect(unnamedControls(c)).toEqual([]);
    click(byText(c, 'button', 'Duyệt'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('08:00 T6 01/01');
    expect(confirmDialog()!.textContent).toContain('Có chữ "an toàn".');
    answerConfirm(false);
    await flush();
    expect(mocks.publish).not.toHaveBeenCalled();
    click(byText(c, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(mocks.publish).toHaveBeenCalledWith('b1', ['an toàn'], '2026-12-29T00:00:00.000Z', '2027-01-01T01:00:00.000Z');
  });

  it('bài còn lỗi chặn thì không duyệt được; bỏ bài thì về nháp; đọc thì mở đúng bài', async () => {
    const c = await mount(view({ items: [item({ blocks: ['Bài chưa có ảnh bìa.'] })] }));
    expect((byText(c, 'button', 'Duyệt') as HTMLButtonElement).disabled).toBe(true);
    expect(c.textContent).toContain('Bài chưa có ảnh bìa.');
    expect(c.textContent).not.toContain('Lên web');
    click(byText(c, 'button', 'Đọc và sửa'));
    expect(mocks.open).toHaveBeenCalledWith('b1');
    click(byText(c, 'button', 'Bỏ'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(mocks.unpublish).toHaveBeenCalledWith('b1');
  });

  it('duyệt hỏng thì báo lỗi và tải lại', async () => {
    mocks.publish.mockRejectedValue(new Error('hỏng'));
    const c = await mount(view());
    click(byText(c, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('nhân viên chỉ đọc và sửa; cờ tắt mà hết bài thì không vẽ gì, còn bài thì vẫn duyệt được', async () => {
    const staff = await mount(view(), 'STAFF');
    expect(byText(staff, 'button', 'Duyệt')).toBeNull();
    expect(byText(staff, 'button', 'Đọc và sửa')).not.toBeNull();
    mounted!.unmount();
    expect((await mount(view({ enabled: false, items: [] }))).textContent).toBe('');
    mounted!.unmount();
    const off = await mount(view({ enabled: false }));
    expect(off.textContent).toContain('Đang tắt soạn bài mới');
    expect(byText(off, 'button', 'Duyệt')).not.toBeNull();
  });
});

describe('ArticleTitleHelp', () => {
  it('bấm mới hỏi AI; chọn một câu mới đổi tiêu đề, kèm mốc sửa để không đè bản người khác', async () => {
    mocks.suggest.mockResolvedValue({ titles: ['Tiêu đề A', 'Tiêu đề B'], updatedAt: 'moc' });
    mounted = render(<ArticleTitleHelp articleId="b1" title="Bài cũ" />, newTestClient());
    const c = mounted.container;
    expect(mocks.suggest).not.toHaveBeenCalled();
    click(byText(c, 'button', 'Gợi ý tiêu đề'));
    await flush();
    expect(mocks.save).not.toHaveBeenCalled();
    click(c.querySelector('[aria-label="Dùng tiêu đề Tiêu đề B"]'));
    await flush();
    expect(mocks.save).toHaveBeenCalledWith('b1', 'Tiêu đề B', 'moc');
  });

  it('lưu hỏng thì báo lỗi và hỏi lại được, không kẹt với mốc cũ', async () => {
    mocks.suggest.mockResolvedValue({ titles: ['Tiêu đề A'], updatedAt: 'moc' });
    mocks.save.mockRejectedValue(new Error('hỏng'));
    mounted = render(<ArticleTitleHelp articleId="b1" title="Bài cũ" />, newTestClient());
    const c = mounted.container;
    click(byText(c, 'button', 'Gợi ý tiêu đề'));
    await flush();
    click(byText(c, 'button', 'Dùng'));
    await flush();
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    click(byText(c, 'button', 'Gợi ý tiêu đề'));
    await flush();
    expect(mocks.suggest).toHaveBeenCalledTimes(2);
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });
});
