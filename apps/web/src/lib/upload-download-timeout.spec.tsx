// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from '@/test-utils/dom';

vi.mock('@/lib/merchant-client', () => ({
  listFlowerProofs: async () => [],
  signFlowerProof: async () => ({ enabled: true, cloudName: 'demo', apiKey: 'k', timestamp: 1, publicId: 'p', signature: 's', resourceType: 'image', overwrite: 'false', allowedFormats: 'jpg' }),
  addFlowerProof: vi.fn(),
}));
vi.mock('@/lib/image-compress', () => ({ readAndCompressImage: async () => 'data:image/jpeg;base64,AAAA' }));

import { FlowerProofPanel } from '@/app/merchant/flower-proof-panel';
import { saveImage } from './download-image';

/** Máy chủ nhận yêu cầu rồi im: chỉ dừng khi bên gọi huỷ. */
const silent = (_url: string, init?: RequestInit) =>
  new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(silent));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('Lưu ảnh: máy chủ ảnh treo thì hết 20 giây báo "failed", nút không quay mãi', async () => {
  const done = vi.fn();
  void saveImage('https://img.test/a.png', 'qr.png').then(done);
  await vi.advanceTimersByTimeAsync(20_100);
  expect(done).toHaveBeenCalledWith('failed');
});

it('Ảnh bó hoa: nơi lưu ảnh treo thì hết 120 giây huỷ lượt tải, báo lỗi và mở lại nút', async () => {
  const { container, unmount } = render(<FlowerProofPanel orderId="o1" canUpload />);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(container.textContent).toContain('Đang gửi…');
  await act(async () => void (await vi.advanceTimersByTimeAsync(120_100)));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Tải ảnh lên chưa được, bạn thử lại nhé.');
  expect(container.textContent).not.toContain('Đang gửi…');
  unmount();
});
