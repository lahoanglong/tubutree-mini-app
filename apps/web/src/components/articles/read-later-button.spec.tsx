// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetReadLaterMemoryForTest, readLaterList } from '@tubutree/app-core/guide/read-later';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { ArticleShare } from './article-share';
import { ReadLaterButton } from './read-later-button';

let r: Rendered;
beforeEach(() => {
  window.localStorage.clear();
  resetReadLaterMemoryForTest();
});
afterEach(() => r?.unmount());

describe('ReadLaterButton', () => {
  it('bấm lưu rồi bấm lại để bỏ; ghi vào localStorage của máy', async () => {
    r = render(<ReadLaterButton slug="bai-1" title="Bài 1" />);
    await flush();
    const btn = () => r.container.querySelector('button')!;
    expect(btn().getAttribute('aria-pressed')).toBe('false');
    expect(btn().textContent).toContain('Lưu đọc sau');
    click(btn());
    await flush();
    expect(btn().getAttribute('aria-pressed')).toBe('true');
    expect(btn().textContent).toContain('Đã lưu');
    expect(readLaterList(window.localStorage).map((e) => e.slug)).toEqual(['bai-1']);
    click(btn());
    await flush();
    expect(btn().getAttribute('aria-pressed')).toBe('false');
    expect(readLaterList(window.localStorage)).toEqual([]);
  });
  it('cùng một kiểu nút với "Chia sẻ" đứng cạnh', async () => {
    r = render(
      <>
        <ArticleShare title="Bài 1" path="/cam-nang/bai-1" />
        <ReadLaterButton slug="bai-1" title="Bài 1" />
      </>,
    );
    await flush();
    const [share, save] = [...r.container.querySelectorAll('button')];
    expect(save!.className).toBe(share!.className);
  });
  it('bài đã lưu từ trước: mở ra đã ở trạng thái lưu', async () => {
    window.localStorage.setItem('tubu.guide.read-later', JSON.stringify([{ slug: 'bai-1', title: 'Bài 1', savedAt: 5 }]));
    r = render(<ReadLaterButton slug="bai-1" title="Bài 1" />);
    await flush();
    expect(r.container.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
  });
});
