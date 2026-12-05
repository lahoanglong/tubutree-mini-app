// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { ReviewVideoUpload } from './review-video-upload';

const signMock = vi.hoisted(() => vi.fn());
const publicCfg = vi.hoisted(() => ({ value: {} as { reviewUploadSigned?: boolean } }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => publicCfg.value }));
vi.mock('@/lib/reviews-client', () => ({ requestReviewUploadSignature: (...a: unknown[]) => signMock(...a) }));

const busyLog: boolean[] = [];
function Harness({ initial = null, slug }: { initial?: string | null; slug?: string }) {
  const [video, setVideo] = useState<string | null>(initial);
  return (
    <>
      <ReviewVideoUpload slug={slug} orderId={slug ? 'o1' : undefined} value={video} onChange={setVideo} onBusyChange={(b) => busyLog.push(b)} />
      <output data-testid="value">{video ?? ''}</output>
    </>
  );
}

const env = { cloud: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, preset: process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET };
const configure = () => {
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = 'demo';
  process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET = 'reviews';
};
const restore = (key: 'NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME' | 'NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET', v: string | undefined) => {
  if (v === undefined) delete process.env[key];
  else process.env[key] = v;
};

const videoFile = (size = 1000) => {
  const f = new File(['x'], 'v.mp4', { type: 'video/mp4' });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const pick = (c: HTMLElement, f: File) => {
  const input = c.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [f], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const value = (c: HTMLElement) => c.querySelector('[data-testid="value"]')!.textContent;

let mounted: Rendered[] = [];
const mount = async (initial: string | null = null, slug?: string) => {
  const r = render(<Harness initial={initial} slug={slug} />);
  mounted.push(r);
  await flush(2);
  return r.container;
};

const fetchMock = vi.fn();
beforeEach(() => {
  busyLog.length = 0;
  configure();
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 20 }) });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  restore('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', env.cloud);
  restore('NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET', env.preset);
  vi.unstubAllGlobals();
});

describe('ReviewVideoUpload — tải video đánh giá lên Cloudinary như Mini App', () => {
  it('chọn video: gửi tới /video/upload với preset, rồi báo secure_url cho form', async () => {
    const c = await mount();
    expect(byText(c, 'button', 'Quay/đăng video review (≤ 60s)')).not.toBeNull();
    pick(c, videoFile());
    await flush(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.cloudinary.com/v1_1/demo/video/upload');
    const body = (fetchMock.mock.calls[0]![1] as RequestInit).body as FormData;
    expect(body.get('upload_preset')).toBe('reviews');
    expect(value(c)).toBe('https://res.cloudinary.com/demo/v.mp4');
    expect(c.querySelector('video')?.getAttribute('src')).toBe('https://res.cloudinary.com/demo/v.mp4');
  });

  it('báo form cha đang tải rồi tải xong (kể cả khi lỗi) để form khoá nút Gửi trong lúc chờ', async () => {
    const c = await mount();
    pick(c, videoFile());
    expect(busyLog).toEqual([true]);
    await flush(4);
    expect(busyLog).toEqual([true, false]);
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    pick(c, videoFile());
    await flush(4);
    expect(busyLog).toEqual([true, false, true, false]);
  });

  it('video quá 50MB: báo rõ khách cần làm gì và không tải lên', async () => {
    const c = await mount();
    pick(c, videoFile(51 * 1024 * 1024));
    await flush(2);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Video quá lớn (tối đa 50MB). Hãy quay ngắn hơn nhé.');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(value(c)).toBe('');
  });

  it('Cloudinary báo video dài quá 60 giây: không nhận video, nói cần cắt ngắn', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 95 }) });
    const c = await mount();
    pick(c, videoFile());
    await flush(4);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Video dài quá 60 giây. Hãy cắt ngắn lại rồi chọn lại nhé.');
    expect(value(c)).toBe('');
  });

  it('tải lỗi: báo thử lại và giữ nguyên video cũ', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    const c = await mount('https://res.cloudinary.com/demo/cu.mp4');
    click(byText(c, 'button', 'Đổi video'));
    pick(c, videoFile());
    await flush(4);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Tải video thất bại, thử lại.');
    expect(value(c)).toBe('https://res.cloudinary.com/demo/cu.mp4');
  });

  it('đã có video: xem trước, "Đổi video" và "Xoá video" đủ 44px; xoá thì bỏ video khỏi form', async () => {
    const c = await mount('https://res.cloudinary.com/demo/cu.mp4');
    expect(c.querySelector('video')).not.toBeNull();
    expect(smallTouchTargets(c)).toEqual([]);
    click(byText(c, 'button', 'Xoá video'));
    expect(value(c)).toBe('');
    expect(c.querySelector('video')).toBeNull();
  });

  it('bản build chưa cấu hình Cloudinary: không có nút chọn; video cũ của đánh giá vẫn được giữ nguyên và báo rõ', async () => {
    delete process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    delete process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
    const empty = await mount();
    expect(empty.querySelector('input[type="file"]')).toBeNull();
    expect(empty.textContent).not.toContain('video review');
    const kept = await mount('https://res.cloudinary.com/demo/cu.mp4');
    expect(kept.textContent).toContain('Video đã gửi kèm đánh giá này được giữ nguyên.');
    expect(kept.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('ReviewVideoUpload — hạn chót 300 giây', () => {
  it('Cloudinary im quá hạn: huỷ yêu cầu, báo "Tải video thất bại", nhả cờ bận và chọn lại được; trước hạn vẫn đang tải', async () => {
    const c = await mount();
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))),
      );
      pick(c, videoFile());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(299_999);
      });
      const signal = (fetchMock.mock.calls[0] as [string, RequestInit])[1].signal!;
      expect(signal.aborted).toBe(false);
      expect(busyLog).toEqual([true]);
      expect(c.querySelector('[role="alert"]')).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(signal.aborted).toBe(true);
      expect(busyLog).toEqual([true, false]);
      expect(c.querySelector('[role="alert"]')?.textContent).toBe('Tải video thất bại, thử lại.');
      expect(byText(c, 'button', 'Quay/đăng video review (≤ 60s)')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ReviewVideoUpload — chữ ký tải riêng của khách (W198)', () => {
  const SIGNED = { enabled: true, cloudName: 'demo', apiKey: '123', timestamp: 1700000000, publicId: 'reviews-video/tag/o1/abc', signature: 'deadbeef', resourceType: 'video', overwrite: 'false', allowedFormats: 'mp4,mov,webm' };
  beforeEach(() => {
    signMock.mockReset();
    publicCfg.value = {};
  });

  it('cấu hình công khai báo reviewUploadSigned=false: KHÔNG gọi API xin chữ ký, tải bằng preset, không lỗi dù API ký đang 429/5xx', async () => {
    publicCfg.value = { reviewUploadSigned: false };
    signMock.mockRejectedValue({ status: 429 });
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(signMock).not.toHaveBeenCalled();
    expect(((fetchMock.mock.calls[0]![1] as RequestInit).body as FormData).get('upload_preset')).toBe('reviews');
    expect(value(c)).toBe('https://res.cloudinary.com/demo/v.mp4');
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('reviewUploadSigned=true: xin chữ ký như trước', async () => {
    publicCfg.value = { reviewUploadSigned: true };
    signMock.mockResolvedValue(SIGNED);
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(signMock).toHaveBeenCalledTimes(1);
  });

  it('có slug và API cấp chữ ký: gửi api_key/public_id/signature thay preset, xin chữ ký đúng sản phẩm và đơn', async () => {
    signMock.mockResolvedValue(SIGNED);
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(signMock).toHaveBeenCalledWith('tinh-dau', 'o1', 'video');
    const body = (fetchMock.mock.calls[0]![1] as RequestInit).body as FormData;
    expect(body.get('upload_preset')).toBeNull();
    expect(body.get('public_id')).toBe('reviews-video/tag/o1/abc');
    expect(body.get('signature')).toBe('deadbeef');
    expect(value(c)).toBe('https://res.cloudinary.com/demo/v.mp4');
  });

  it.each([
    ['API tắt chữ ký ({ enabled:false })', () => Promise.resolve({ enabled: false })],
    ['API trả sai hình dạng (loại tài nguyên khác)', () => Promise.resolve({ enabled: true, resourceType: 'image' })],
  ])('%s: tải bằng preset như cũ, khách không thấy lỗi', async (_name, impl) => {
    signMock.mockImplementation(impl);
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(((fetchMock.mock.calls[0]![1] as RequestInit).body as FormData).get('upload_preset')).toBe('reviews');
    expect(value(c)).toBe('https://res.cloudinary.com/demo/v.mp4');
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['mạng lỗi', () => Promise.reject(new Error('net'))],
    ['400', () => Promise.reject({ status: 400 })],
    ['429', () => Promise.reject({ status: 429 })],
  ])('xin chữ ký lỗi (%s): KHÔNG tải preset không ký, khách thấy lời báo thử lại, video chưa gắn', async (_name, impl) => {
    signMock.mockImplementation(impl);
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(c.querySelector('[role="alert"]')?.textContent).toMatch(/thử lại sau/i);
    expect(value(c)).toBe('');
  });

  it('API cũ chưa có đường dẫn (404): tải bằng preset như cũ', async () => {
    signMock.mockRejectedValue({ status: 404 });
    const c = await mount(null, 'tinh-dau');
    pick(c, videoFile());
    await flush(4);
    expect(((fetchMock.mock.calls[0]![1] as RequestInit).body as FormData).get('upload_preset')).toBe('reviews');
  });

  it('không có slug (nơi khác dùng lại): không gọi API xin chữ ký', async () => {
    const c = await mount();
    pick(c, videoFile());
    await flush(4);
    expect(signMock).not.toHaveBeenCalled();
  });
});
