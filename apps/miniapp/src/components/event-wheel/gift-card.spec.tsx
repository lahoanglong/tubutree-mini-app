import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), navigate: vi.fn(), add: vi.fn() }));
vi.mock('zmp-ui', () => ({ useNavigate: () => m.navigate }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../../services/api', () => ({ getErrorMessage: (e: Error) => e.message }));
vi.mock('../../services/shop-api', () => ({ addToCart: m.add }));
vi.mock('../../hooks/use-notify', () => ({ useNotify: () => ({ notify: vi.fn() }) }));
vi.mock('../ui/button', () => ({
  Button: ({ children, onPress }: { children: ReactNode; onPress?: () => void }) => <button onClick={onPress}>{children}</button>,
}));

import EventGiftCard from './gift-card';

const gift = { claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2026-12-30T00:00:00Z', freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao' };
const suggestions = [1, 2, 3].map((n) => ({ variationId: `v${n}`, name: `Món nhỏ ${n}`, price: 30_000, imageUrl: null }));
const show = (props: { subtotal: number; free?: boolean; cart?: boolean; empty?: boolean }) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EventGiftCard {...props} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue({ gift, suggestions });
  m.post.mockResolvedValue({ ok: true });
  m.add.mockResolvedValue({});
});

describe('Quà 0đ ở giỏ và thanh toán (Mini App)', () => {
  it('thẻ quà cùng kiểu thẻ "Quà tặng": có ảnh, nhãn Quà vòng quay, giá gốc gạch, 0đ, x1; Bỏ quà gỡ ngay, không mở tấm chọn', async () => {
    m.get.mockResolvedValue({ gift: { ...gift, imageUrl: 'https://cdn.example.vn/ly-tre.jpg', listPrice: 45_000 }, suggestions: [] });
    show({ cart: true, subtotal: 150_000 });
    const card = await screen.findByTestId('event-gift-row');
    expect(card).toHaveClass('tubu-gift-card');
    for (const text of ['Quà vòng quay', 'Ly tre Pineboo', '45.000', '0đ', 'x1']) expect(card).toHaveTextContent(text);
    expect(card.querySelector('img')).toHaveAttribute('src', expect.stringContaining('ly-tre.jpg'));
    expect(screen.getByRole('button', { name: 'Bỏ quà' })).not.toHaveAttribute('aria-haspopup');
  });

  it('chạm "Bỏ quà" hai lần khi máy chủ chưa trả lời: chỉ gửi một lệnh', async () => {
    m.post.mockReturnValue(new Promise(() => undefined));
    show({ cart: true, subtotal: 150_000 });
    const drop = await screen.findByRole('button', { name: 'Bỏ quà' });
    await act(async () => fireEvent.click(drop));
    await act(async () => fireEvent.click(drop));
    expect(m.post).toHaveBeenCalledTimes(1);
  });

  it('giỏ dưới 199k: thẻ quà, câu mua thêm, ba gợi ý một chạm', async () => {
    show({ cart: true, subtotal: 150_000 });
    expect(await screen.findByText('Quà vòng quay')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Mua thêm 49\.000.* để được miễn phí giao/);
    const add = screen.getAllByRole('button', { name: 'Thêm' });
    expect(add).toHaveLength(3);
    await act(async () => fireEvent.click(add[0]!));
    expect(m.add).toHaveBeenCalledWith('v1', 1);
  });

  it('giỏ từ 199k: báo đã miễn phí giao, không còn gợi ý', async () => {
    show({ cart: true, subtotal: 199_000 });
    expect(await screen.findByText('Đơn đã được miễn phí giao')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thêm' })).toBeNull();
  });

  it('phí giao đã 0đ (hạng có mức thấp hơn, mã freeship): không mời mua thêm dù tiền hàng dưới mức của sự kiện', async () => {
    show({ cart: true, subtotal: 150_000, free: true });
    expect(await screen.findByRole('status')).toHaveTextContent(gift.freeLine);
    expect(screen.queryByText(/Mua thêm/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Thêm' })).toBeNull();
  });

  it('giỏ trống có quà: có nút đặt đơn nhận quà', async () => {
    show({ cart: true, empty: true, subtotal: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'Đặt đơn nhận quà' }));
    expect(m.navigate).toHaveBeenCalledWith('/checkout');
  });

  it('đơn chỉ có quà: nói phí giao và mức được miễn phí', async () => {
    show({ cart: true, empty: true, subtotal: 0 });
    expect((await screen.findByRole('status')).textContent?.replace(/\s/g, ' ')).toBe('Đơn chỉ có quà tính phí giao 19.000đ. Mua thêm đủ 199.000đ để được miễn phí giao.');
  });

  it('bỏ quà khỏi giỏ', async () => {
    show({ cart: true, subtotal: 0 });
    const remove = await screen.findByRole('button', { name: 'Bỏ quà' });
    await act(async () => void fireEvent.click(remove));
    expect(m.post).toHaveBeenCalledWith('/event-wheel/gifts/c1/cart', { on: false });
  });

  it('thanh toán: không gợi ý mua thêm, vẫn có nút Bỏ quà để gỡ khi số nhận hàng đã nhận quà', async () => {
    show({ subtotal: 0 });
    expect(await screen.findByText('Ly tre Pineboo')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bỏ quà']);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Bỏ quà' })));
    expect(m.post).toHaveBeenCalledWith('/event-wheel/gifts/c1/cart', { on: false });
  });

  it('không có quà thì không vẽ gì', async () => {
    m.get.mockResolvedValue({ gift: null, suggestions: [] });
    const { container } = show({ cart: true, subtotal: 0 });
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
  });
});
