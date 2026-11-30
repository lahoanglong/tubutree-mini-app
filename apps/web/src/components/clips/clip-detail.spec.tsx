// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/content-tracker', () => ({ trackContent: mocks.track }));
vi.mock('@/components/mini', () => ({
  ProductGrid: ({ items, onOpen }: { items: { id: string; name: string }[]; onOpen?: (p: { id: string; name: string }, i: number) => void }) => (
    <ul>
      {items.map((p, i) => (
        <li key={p.id}>
          <button type="button" onClick={() => onOpen?.(p, i)}>
            {p.name}
          </button>
        </li>
      ))}
    </ul>
  ),
}));

import { ClipProducts, ClipVideo } from './clip-detail';

const CLIP = { id: 'clip-1', mp4Url: 'https://video.test/clip-1.mp4', posterUrl: 'https://video.test/clip-1.jpg' };
let mounted: Rendered[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

function at(video: HTMLVideoElement, t: number) {
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: t });
  act(() => {
    video.dispatchEvent(new Event('timeupdate'));
  });
}

describe('ClipVideo (web)', () => {
  it('bấm phát chưa ghi gì; qua 3 giây ghi VIDEO_VIEW_3S đúng một lần; hết video ghi VIDEO_COMPLETE', () => {
    const r = render(<ClipVideo clip={CLIP} label="Phát video" />);
    mounted.push(r);
    const video = r.container.querySelector('video')!;
    act(() => {
      (r.container.querySelector('button[aria-label="Phát video"]') as HTMLButtonElement).click();
    });
    expect(mocks.track).not.toHaveBeenCalled();
    at(video, 2.5);
    expect(mocks.track).not.toHaveBeenCalled();
    at(video, 3.2);
    at(video, 4);
    expect(mocks.track.mock.calls).toEqual([[{ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'clip-1' }]]);
    act(() => {
      video.dispatchEvent(new Event('ended'));
    });
    expect(mocks.track).toHaveBeenLastCalledWith({ kind: 'VIDEO_COMPLETE', contentType: 'VIDEO', contentId: 'clip-1' });
  });
});

describe('ClipProducts (web)', () => {
  it('mở một sản phẩm ghi PRODUCT_TAP của video với mã sản phẩm đó', () => {
    const items = [
      { id: 'p1', name: 'Nước rửa rau' },
      { id: 'p2', name: 'Rổ ngâm' },
    ] as never;
    const r = render(<ClipProducts clipId="clip-1" items={items} />);
    mounted.push(r);
    act(() => {
      (Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === 'Rổ ngâm') as HTMLButtonElement).click();
    });
    expect(mocks.track).toHaveBeenCalledWith({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'clip-1', productId: 'p2' });
  });
});
