import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClipCard } from '@tubutree/app-core/api/clips';
import { ClipPlayer } from './clip-player';

const clip: ClipCard = {
  id: 'c1',
  mp4Url: 'https://video.test/c1.mp4',
  posterUrl: 'https://video.test/c1.jpg',
  durationSec: 20,
  title: 'Rửa rau đúng cách',
  caption: '',
  indexable: false,
  publishedAt: '2026-12-01T00:00:00Z',
  products: [],
};

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('ClipPlayer', () => {
  // Spy dựng một lần cho cả file: RTL gỡ cây (và `pause()` ở cleanup) SAU afterEach của file, nên không restore giữa các ca để khỏi gọi bản "chưa cài" của jsdom.
  let play: ReturnType<typeof vi.spyOn>;
  let pause: ReturnType<typeof vi.spyOn>;
  beforeAll(() => {
    play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    pause = vi.spyOn(HTMLMediaElement.prototype, 'pause');
  });
  afterAll(() => vi.restoreAllMocks());
  beforeEach(() => {
    play.mockReset().mockResolvedValue(undefined);
    pause.mockReset().mockImplementation(() => undefined);
  });
  afterEach(() => setVisibility('visible'));

  const view = (over: Partial<React.ComponentProps<typeof ClipPlayer>> = {}) =>
    render(<ClipPlayer clip={clip} active mounted preload="auto" muted {...over} />);

  it('ô đang xem tự phát, có ảnh bìa, tắt tiếng và chạy trong trang', () => {
    view();
    const v = screen.getByTestId('clip-video') as HTMLVideoElement;
    expect(play).toHaveBeenCalled();
    expect(v.getAttribute('poster')).toBe(clip.posterUrl);
    expect(v.getAttribute('src')).toBe(clip.mp4Url);
    expect(v.muted).toBe(true);
    expect(v.loop).toBe(true);
    expect(v.hasAttribute('playsinline')).toBe(true);
  });

  it('ô không đang xem thì không phát', () => {
    view({ active: false });
    expect(play).not.toHaveBeenCalled();
  });

  it('ô xa chỉ vẽ ảnh bìa, không có thẻ video', () => {
    view({ mounted: false });
    expect(screen.queryByTestId('clip-video')).toBeNull();
    expect(document.querySelector('img')?.getAttribute('src')).toBe(clip.posterUrl);
  });

  it('ẩn app thì dừng video đang phát, hiện lại thì phát tiếp', () => {
    view();
    play.mockClear();
    pause.mockClear();
    act(() => setVisibility('hidden'));
    expect(pause).toHaveBeenCalled();
    act(() => setVisibility('visible'));
    expect(play).toHaveBeenCalled();
  });

  it('khách bấm dừng rồi ẩn/hiện app thì không tự phát lại', () => {
    view();
    fireEvent.click(screen.getByTestId('clip-tap'));
    play.mockClear();
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    expect(play).not.toHaveBeenCalled();
  });

  it('rời màn (gỡ ô) thì dừng video, không để tiếng chạy nền', () => {
    const { unmount } = view();
    pause.mockClear();
    unmount();
    expect(pause).toHaveBeenCalled();
  });

  it('chuyển sang ô khác thì dừng; bật tiếng áp lên thẻ video', () => {
    const { rerender } = view();
    pause.mockClear();
    rerender(<ClipPlayer clip={clip} active={false} mounted preload="metadata" muted={false} />);
    expect(pause).toHaveBeenCalled();
    expect((screen.getByTestId('clip-video') as HTMLVideoElement).muted).toBe(false);
  });

  it('định dạng không hỗ trợ thì báo hỏng bằng lời, không để màn đen', async () => {
    play.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotSupportedError' }));
    view();
    expect(await screen.findByTestId('clip-failed')).toHaveTextContent('Video này chưa phát được');
  });

  it('bị trình duyệt chặn tự phát (NotAllowedError) thì vẫn giữ video, không báo hỏng', async () => {
    play.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    view();
    await Promise.resolve();
    expect(screen.queryByTestId('clip-failed')).toBeNull();
    expect(screen.getByTestId('clip-video')).toBeInTheDocument();
  });

  it('đủ 3 giây thì báo một lượt xem; gần hết video thì báo xem hết, mỗi loại một lần', () => {
    const onViewed = vi.fn();
    const onCompleted = vi.fn();
    view({ onViewed, onCompleted });
    const v = screen.getByTestId('clip-video') as HTMLVideoElement;
    const at = (t: number) => {
      Object.defineProperty(v, 'currentTime', { configurable: true, writable: true, value: t });
      Object.defineProperty(v, 'duration', { configurable: true, value: 20 });
      fireEvent.timeUpdate(v);
    };
    at(2.9);
    expect(onViewed).not.toHaveBeenCalled();
    at(3.1);
    at(5);
    expect(onViewed).toHaveBeenCalledTimes(1);
    expect(onCompleted).not.toHaveBeenCalled();
    at(19.8);
    at(19.9);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });
});
