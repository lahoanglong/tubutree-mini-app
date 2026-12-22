import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn(), haptic: vi.fn() }));
vi.mock('zmp-ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useNavigate: () => m.navigate }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: m.get } }));
vi.mock('../../utils/haptic', () => ({ haptic: m.haptic }));
vi.mock('../../store/auth', () => ({ useAuthStore: (pick: (s: object) => unknown) => pick({ status: 'authenticated', user: { id: 'u1' } }) }));

import WheelEntry from './wheel-entry';

const gift = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: '' };
let world: { slug: string | null; gifts: object[] };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (surface: 'account' | 'order', qc = client()) =>
  render(
    <QueryClientProvider client={qc}>
      <WheelEntry surface={surface} />
    </QueryClientProvider>,
  );
/** Đợi đủ số lời gọi rồi thêm một nhịp cho React vẽ lại: khẳng định "không vẽ gì" phải là sau khi có câu trả lời. */
const answered = async (n: number) => {
  await waitFor(() => expect(m.get).toHaveBeenCalledTimes(n));
  await new Promise((r) => setTimeout(r, 20));
};

beforeEach(() => {
  vi.clearAllMocks();
  world = { slug: 'noel', gifts: [] };
  m.get.mockImplementation(async (p: string) => (p === '/event-wheel/active' ? { slug: world.slug } : { gifts: world.gifts }));
});

describe('WheelEntry (Mini App)', () => {
  it('sự kiện đang mở: một dòng, chạm mở trang quay kèm nguồn của màn', async () => {
    show('account');
    fireEvent.click(await screen.findByRole('button', { name: /Vòng quay quà tặng/ }));
    expect(m.navigate).toHaveBeenCalledWith('/quay-qua?src=tai-khoan');
  });

  it('sự kiện đã đóng mà còn quà: vẫn có dòng Quà của tôi', async () => {
    world = { slug: null, gifts: [gift] };
    show('order');
    fireEvent.click(await screen.findByRole('button', { name: /Quà của tôi.*1 quà còn hạn/ }));
    expect(m.navigate).toHaveBeenCalledWith('/quay-qua?src=dat-hang-xong');
  });

  it('không sự kiện, không quà: không vẽ gì, kể cả khung', async () => {
    world = { slug: null, gifts: [] };
    const { container } = show('account');
    await answered(2);
    expect(container.innerHTML).toBe('');
  });

  it('API lỗi: ẩn hẳn', async () => {
    m.get.mockRejectedValue(new Error('500'));
    const { container } = show('account');
    await answered(2);
    expect(container.innerHTML).toBe('');
  });

  it('đã có dòng mà lần đọc lại lỗi: cũng ẩn, không giữ số quà cũ', async () => {
    const qc = client();
    const first = show('account', qc);
    await screen.findByRole('button', { name: /Vòng quay/ });
    first.unmount();
    m.get.mockRejectedValue(new Error('500'));
    const { container } = show('account', qc);
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('màn đặt hàng xong: quà vừa đi theo đơn không hiện lại từ bộ nhớ đệm trong lúc đọc mới', async () => {
    world = { slug: null, gifts: [gift] };
    const qc = client();
    const first = show('account', qc);
    await screen.findByRole('button', { name: /Quà của tôi/ });
    first.unmount();
    world = { slug: null, gifts: [] };
    const { container } = show('order', qc);
    expect(container.innerHTML).toBe('');
    await answered(4);
    expect(container.innerHTML).toBe('');
  });
});
