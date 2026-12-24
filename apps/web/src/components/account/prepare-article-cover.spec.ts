// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArticleCoverError, prepareArticleCover } from './prepare-for-cloudinary';

function stub(size: { width: number; height: number } | null) {
  const canvas = { width: 0, height: 0, getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }), toDataURL: () => 'data:image/jpeg;base64,QUJD' };
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? canvas : real(tag))) as typeof document.createElement);
  class FakeImage {
    width = size?.width ?? 0;
    height = size?.height ?? 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) {
      queueMicrotask(() => (size ? this.onload?.() : this.onerror?.()));
    }
  }
  vi.stubGlobal('Image', FakeImage);
  return canvas;
}
const file = (type: string, bytes = 1) => {
  const f = new File(['x'], 'anh', { type });
  Object.defineProperty(f, 'size', { value: bytes });
  return f;
};
const reason = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof ArticleCoverError ? e.reason : 'khac'),
  );

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('prepareArticleCover', () => {
  it('ảnh PNG lớn: thu về cạnh dài 1600 và gửi JPEG, khách không phải tải bản gốc', async () => {
    const canvas = stub({ width: 4000, height: 3000 });
    const blob = await prepareArticleCover(file('image/png', 9_000_000));
    expect(blob.type).toBe('image/jpeg');
    expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
  });

  it('ảnh dọc: thu theo chiều rộng, không để bản gửi đi hẹp hơn mức tối thiểu', async () => {
    const tall = stub({ width: 1080, height: 2400 });
    await prepareArticleCover(file('image/jpeg', 3_000_000));
    expect([tall.width, tall.height]).toEqual([1080, 2400]);
    vi.restoreAllMocks();
    const big = stub({ width: 3024, height: 4032 });
    await prepareArticleCover(file('image/jpeg', 3_000_000));
    expect([big.width, big.height]).toEqual([1600, 2133]);
  });

  it('chỉ nhận JPEG, PNG, WebP; quá 20MB, hẹp hơn 800px hoặc tệp hỏng thì nói đúng lý do', async () => {
    stub({ width: 800, height: 450 });
    for (const t of ['image/svg+xml', 'image/gif', 'image/heic', 'application/pdf', '']) expect(await reason(prepareArticleCover(file(t))), t).toBe('type');
    expect(await reason(prepareArticleCover(file('image/webp')))).toBe('ok');
    expect(await reason(prepareArticleCover(file('image/jpeg', 20 * 1024 * 1024 + 1)))).toBe('size');
    vi.restoreAllMocks();
    stub({ width: 799, height: 600 });
    expect(await reason(prepareArticleCover(file('image/jpeg')))).toBe('small');
    vi.restoreAllMocks();
    stub(null);
    expect(await reason(prepareArticleCover(file('image/jpeg')))).toBe('broken');
  });
});
