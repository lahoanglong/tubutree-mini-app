// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ list: vi.fn(), sign: vi.fn(), add: vi.fn(), compress: vi.fn() }));
vi.mock('@/lib/merchant-client', () => ({ listFlowerProofs: mocks.list, signFlowerProof: mocks.sign, addFlowerProof: mocks.add }));
vi.mock('@/lib/image-compress', () => ({ readAndCompressImage: mocks.compress }));

import { FlowerProofPanel } from './flower-proof-panel';

const photo = (over: Record<string, unknown> = {}) => ({ id: 'p1', url: 'https://res.cloudinary.com/x/p1.jpg', note: null, createdAt: '2026-12-18T01:00:00.000Z', decision: null, feedback: null, decidedAt: null, ...over });
const SIG = { enabled: true, cloudName: 'demo', apiKey: 'k', timestamp: 1, publicId: 'flower-proof/t/TT1/abc', signature: 'sig', resourceType: 'image', overwrite: 'false', allowedFormats: 'jpg' };

let view: Rendered | null = null;
async function mount(canUpload = true) {
  view = render(<FlowerProofPanel orderId="o1" canUpload={canUpload} />);
  await flush();
  return view.container;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([]);
  mocks.compress.mockResolvedValue('data:image/jpeg;base64,AAAA');
});
afterEach(() => {
  view?.unmount();
  view = null;
  vi.unstubAllGlobals();
});

describe('FlowerProofPanel (cổng gian hàng Hoa)', () => {
  it('chưa có ảnh: nút "Chụp và gửi ảnh"; đơn không còn nhận ảnh và chưa có ảnh: không vẽ gì', async () => {
    expect((await mount()).textContent).toContain('Chụp và gửi ảnh');
    view?.unmount();
    expect((await mount(false)).querySelector('[data-testid="flower-proof-panel"]')).toBeNull();
  });

  it('hiện quyết định và góp ý của khách trên ảnh mới nhất', async () => {
    mocks.list.mockResolvedValue([photo({ decision: 'CHANGE_REQUEST', feedback: 'thêm hoa hồng' })]);
    const el = await mount();
    expect(el.textContent).toContain('Khách muốn chỉnh');
    expect(el.textContent).toContain('thêm hoa hồng');
    expect(el.textContent).toContain('Gửi ảnh mới');
  });

  it('ảnh chưa được xem: ghi "Chờ khách xem"; đã duyệt: nhãn đã duyệt', async () => {
    mocks.list.mockResolvedValue([photo()]);
    expect((await mount()).textContent).toContain('Chờ khách xem');
    view?.unmount();
    mocks.list.mockResolvedValue([photo({ decision: 'APPROVED' })]);
    expect((await mount()).textContent).toContain('Khách đã duyệt');
  });

  it('chọn ảnh: ký, tải lên Cloudinary rồi báo máy chủ lưu URL kèm ghi chú', async () => {
    mocks.sign.mockResolvedValue(SIG);
    mocks.add.mockResolvedValue([photo({ id: 'p2' })]);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/flower-proof/t/TT1/abc.jpg' }) });
    vi.stubGlobal('fetch', fetchMock);
    const el = await mount();
    const note = el.querySelector<HTMLInputElement>('input[maxlength="200"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(note, '  Hồng kem '); note.dispatchEvent(new Event('input', { bubbles: true })); });
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(10);
    expect(mocks.sign).toHaveBeenCalledWith('o1');
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    expect(mocks.add).toHaveBeenCalledWith('o1', 'https://res.cloudinary.com/demo/image/upload/v1/flower-proof/t/TT1/abc.jpg', 'Hồng kem');
  });

  it('chưa cấu hình lưu ảnh: báo lỗi, không tải, không lưu', async () => {
    mocks.sign.mockResolvedValue({ enabled: false });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const el = await mount();
    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(10);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Chưa cấu hình lưu ảnh');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('Cloudinary từ chối: báo lỗi, không lưu', async () => {
    mocks.sign.mockResolvedValue(SIG);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    const el = await mount();
    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(10);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Tải ảnh lên chưa được');
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
