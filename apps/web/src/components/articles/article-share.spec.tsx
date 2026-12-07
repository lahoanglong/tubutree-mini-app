// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { READER_COPY as C } from '@/lib/article-reader-copy';
import { ArticleShare } from './article-share';

let r: Rendered;
const setNav = (v: Record<string, unknown>) => {
  for (const k of ['share', 'clipboard']) Object.defineProperty(navigator, k, { configurable: true, value: v[k] });
};
beforeEach(() => setNav({}));
afterEach(() => {
  r?.unmount();
  vi.useRealTimers();
});
const btn = () => r.container.querySelector('button[data-testid="article-share"]') as HTMLButtonElement;
const status = () => r.container.querySelector('[role="status"]')?.textContent ?? '';

describe('ArticleShare', () => {
  it('nút có tên "Chia sẻ", cao tối thiểu 44px (min-h-11)', () => {
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    expect(btn().textContent).toContain(C.share);
    expect(btn().className).toContain('min-h-11');
  });

  it('máy có navigator.share: gọi với tiêu đề và link tuyệt đối của bài; không sao chép', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ share, clipboard: { writeText } });
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await flush();
    expect(share).toHaveBeenCalledWith({ title: 'Bài A', url: `${window.location.origin}/cam-nang/bai-a` });
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('khách đóng bảng chia sẻ (AbortError): im lặng, không báo lỗi, không sao chép', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' }));
    const writeText = vi.fn();
    setNav({ share, clipboard: { writeText } });
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await flush();
    expect(status()).toBe('');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('share lỗi khác (không phải huỷ): dự phòng sao chép link', async () => {
    const share = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ share, clipboard: { writeText } });
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await flush();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/cam-nang/bai-a`);
    expect(status()).toBe(C.shareDone);
  });

  it('không có navigator.share: sao chép link và báo "Đã sao chép liên kết"; báo tự tắt sau vài giây', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/cam-nang/bai-a`);
    expect(status()).toBe(C.shareDone);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(status()).toBe('');
  });

  it('sao chép bị từ chối hoặc không có clipboard: báo "Chưa sao chép được liên kết"', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await flush();
    expect(status()).toBe(C.shareFail);
    r.unmount();
    setNav({});
    r = render(<ArticleShare title="Bài A" path="/cam-nang/bai-a" />);
    click(btn());
    await flush();
    expect(status()).toBe(C.shareFail);
  });
});
