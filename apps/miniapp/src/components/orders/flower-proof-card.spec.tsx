import { act, fireEvent, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOWER_PROOF_COPY, type OrderFlowerProof } from '@tubutree/app-core/flower-proof';

// Thẻ "Ảnh bó hoa của bạn" ở Chi tiết đơn: cùng luật, chữ và props với web FlowerProofCard.

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import { FlowerProofCard } from './flower-proof-card';

const photo = (over: Partial<OrderFlowerProof['proofs'][number]> = {}) => ({ id: 'p1', url: 'https://res.cloudinary.com/x/p1.jpg', note: 'Hồng kem', createdAt: '2026-12-18T01:00:00.000Z', decision: null, feedback: null, decidedAt: null, ...over });
const data = (over: Partial<OrderFlowerProof> = {}): OrderFlowerProof => ({ proofs: [photo()], canDecide: true, ...over });
const order = { code: 'TB-1', status: 'CONFIRMED', fulfilment: { kind: 'MERCHANT' } };

let view: ReturnType<typeof render> | null = null;
const flush = async (times = 5) => {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const click = (el: Element | null) => act(() => { fireEvent.click(el!); });
const typeInto = (el: Element | null, value: string) => act(() => { fireEvent.change(el!, { target: { value } }); });
async function mount(o = order) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  view = render(<QueryClientProvider client={qc}><FlowerProofCard order={o} /></QueryClientProvider>);
  await flush();
  return view.container;
}
const btn = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(data());
  mocks.post.mockResolvedValue(data({ proofs: [photo({ decision: 'APPROVED' })], canDecide: true }));
});
afterEach(() => {
  view?.unmount();
  view = null;
});

describe('FlowerProofCard (Mini App)', () => {
  it('có ảnh: hiện ảnh mới nhất, ghi chú, hai nút', async () => {
    const el = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/orders/TB-1/flower-proof');
    expect(el.querySelector('img')?.getAttribute('src')).toBe('https://res.cloudinary.com/x/p1.jpg');
    expect(el.textContent).toContain('Hồng kem');
    expect(btn(el, FLOWER_PROOF_COPY.approve)).not.toBeNull();
    expect(btn(el, FLOWER_PROOF_COPY.change)).not.toBeNull();
  });

  it.each([
    ['đơn kho Tubu giao', { ...order, fulfilment: { kind: 'TUBU' } }],
    ['đơn đã huỷ', { ...order, status: 'CANCELLED' }],
  ])('%s → không gọi API, không vẽ gì', async (_n, o) => {
    const el = await mount(o);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="flower-proof"]')).toBeNull();
  });

  it('gian hàng chưa gửi ảnh → không vẽ gì', async () => {
    mocks.get.mockResolvedValue({ proofs: [], canDecide: false });
    expect((await mount()).querySelector('[data-testid="flower-proof"]')).toBeNull();
  });

  it('404 (đơn của người khác) → không vẽ gì', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('404'), { status: 404 }));
    expect((await mount()).querySelector('[data-testid="flower-proof"]')).toBeNull();
  });

  it('mất mạng → nói chưa kiểm tra được ảnh, "Thử lại" tải lại', async () => {
    mocks.get.mockRejectedValueOnce(new Error('offline'));
    const el = await mount();
    expect(el.textContent).toContain('Chưa kiểm tra được ảnh chờ bạn duyệt.');
    click(btn(el, 'Thử lại'));
    await flush();
    expect(el.querySelector('img')).not.toBeNull();
  });

  it('"Duyệt hoa": gửi APPROVED không kèm chữ, hiện câu đã duyệt, bỏ hai nút', async () => {
    const el = await mount();
    click(btn(el, FLOWER_PROOF_COPY.approve));
    await flush();
    expect(mocks.post).toHaveBeenCalledWith('/orders/TB-1/flower-proof/feedback', { proofId: 'p1', decision: 'APPROVED' });
    expect(el.querySelector('[role="status"]')?.textContent).toContain(FLOWER_PROOF_COPY.approved);
    expect(btn(el, FLOWER_PROOF_COPY.approve)).toBeNull();
  });

  it('"Muốn chỉnh": nút gửi khoá tới khi đủ 3 ký tự, rồi gửi CHANGE_REQUEST kèm chữ', async () => {
    mocks.post.mockResolvedValue(data({ proofs: [photo({ decision: 'CHANGE_REQUEST', feedback: 'thêm hoa hồng' })] }));
    const el = await mount();
    click(btn(el, FLOWER_PROOF_COPY.change));
    await flush();
    const send = () => btn(el, FLOWER_PROOF_COPY.send)!;
    expect(send().disabled).toBe(true);
    typeInto(el.querySelector('textarea'), 'ab');
    await flush();
    expect(send().disabled).toBe(true);
    typeInto(el.querySelector('textarea'), ' thêm hoa hồng ');
    await flush();
    click(send());
    await flush();
    expect(mocks.post).toHaveBeenCalledWith('/orders/TB-1/flower-proof/feedback', { proofId: 'p1', decision: 'CHANGE_REQUEST', feedback: 'thêm hoa hồng' });
    expect(el.textContent).toContain(FLOWER_PROOF_COPY.changeSent);
    expect(el.textContent).toContain('thêm hoa hồng');
  });

  it('hoa đã đi giao: không còn nút, có câu giải thích', async () => {
    mocks.get.mockResolvedValue(data({ canDecide: false }));
    const el = await mount({ ...order, status: 'SHIPPING' });
    expect(btn(el, FLOWER_PROOF_COPY.approve)).toBeNull();
    expect(el.querySelector('[role="status"]')?.textContent).toContain(FLOWER_PROOF_COPY.closed);
  });

  it('gửi lỗi: báo lỗi, vẫn còn nút để thử lại', async () => {
    mocks.post.mockRejectedValue(new Error('500'));
    const el = await mount();
    click(btn(el, FLOWER_PROOF_COPY.approve));
    await flush();
    expect(el.textContent).toContain(FLOWER_PROOF_COPY.error);
    expect(btn(el, FLOWER_PROOF_COPY.approve)).not.toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it('có ảnh cũ: gập trong "Ảnh trước đó", ảnh chính là ảnh mới nhất', async () => {
    mocks.get.mockResolvedValue(data({ proofs: [photo({ id: 'new', url: 'https://x/new.jpg' }), photo({ id: 'old', url: 'https://x/old.jpg' })] }));
    const el = await mount();
    expect(el.querySelector('img')?.getAttribute('src')).toBe('https://x/new.jpg');
    expect(el.querySelector('summary')?.textContent).toContain('(1)');
  });
});
