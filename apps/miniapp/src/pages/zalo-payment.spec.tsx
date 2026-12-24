import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  locState: null as unknown,
  fetchOrder: vi.fn(),
  createOrder: vi.fn(),
  checkTransaction: vi.fn(),
  handlers: new Map<string, () => void>(),
  session: vi.fn(),
  sync: vi.fn(),
  bind: vi.fn(),
}));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useParams: () => ({ code: 'TT001' }),
  useLocation: () => ({ pathname: '/zalo-payment/TT001', search: '', state: mocks.locState }),
}));
vi.mock('zmp-sdk/apis', () => ({
  CheckoutSDK: { createOrder: mocks.createOrder, checkTransaction: mocks.checkTransaction },
  EventName: { PaymentDone: 'action.payment.done', OpenApp: 'OpenApp' },
  events: {
    on: (name: string, fn: () => void) => mocks.handlers.set(name, fn),
    off: (name: string) => mocks.handlers.delete(name),
  },
}));
vi.mock('../services/payment-api', () => ({ createZaloCheckoutSession: mocks.session, syncZaloCheckout: mocks.sync, bindZaloCheckout: mocks.bind }));
vi.mock('../services/shop-api', () => ({ fetchOrder: mocks.fetchOrder }));
vi.mock('../components/checkout/order-success', () => ({
  OrderSuccess: ({ order, onTrack }: { order: { code: string }; onTrack: () => void }) => (
    <button data-testid="order-success" onClick={onTrack}>
      {order.code}
    </button>
  ),
}));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { fillCopy } from '@tubutree/app-core/shop-copy';
import { HttpError } from '../services/http';
import { ZALO_OPEN_FAILED } from '../services/zalo-checkout';
import ZaloPaymentPage from './zalo-payment';

const rejection = () => new HttpError('400', undefined, { status: 400, data: { message: 'Đơn không còn chờ xác nhận' } });
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const closeSdk = async () => {
  await act(async () => mocks.handlers.get('action.payment.done')?.());
  await tick();
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await tick();
};

async function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ZaloPaymentPage />
    </QueryClientProvider>,
  );
  await tick();
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.locState = null;
  mocks.handlers.clear();
  mocks.navigate.mockReset();
  mocks.fetchOrder.mockReset();
  mocks.createOrder.mockReset().mockResolvedValue({ orderId: 'ZMP-1' });
  mocks.checkTransaction.mockReset().mockResolvedValue({ resultCode: 1 });
  mocks.session.mockReset().mockResolvedValue({ amount: 120000, desc: 'd', item: [], extradata: '{}', mac: 'm' });
  mocks.sync.mockReset().mockResolvedValue({ status: 'CONFIRMED' });
  mocks.bind.mockReset().mockResolvedValue({ bound: true });
});
afterEach(async () => {
  await act(async () => void (await vi.runAllTimersAsync()));
  vi.useRealTimers();
});

describe('ZaloPaymentPage — xác nhận đơn bằng Checkout SDK', () => {
  it('mở SDK ngay khi vào màn; xác nhận xong hiện câu đã đặt hàng và nút Xem đơn hàng', async () => {
    await mount();
    expect(screen.getByTestId('zalo-pay-opening').textContent).toContain(fillCopy('zaloCod.opening'));
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
    await closeSdk();
    expect(screen.getByTestId('zalo-pay-done').textContent).toContain(fillCopy('zaloCod.done'));
    await press(fillCopy('zaloCod.viewOrder'));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true });
  });

  it('vào từ màn Thanh toán (state.placed): thành công hiện màn đặt hàng thành công của đơn vừa đặt', async () => {
    mocks.locState = { placed: { id: 'o1', code: 'TT001' } };
    await mount();
    await closeSdk();
    expect(screen.getByTestId('order-success').textContent).toBe('TT001');
    fireEvent.click(screen.getByTestId('order-success'));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true });
  });

  it('thất bại: giữ đơn, hiện lời máy chủ, nút Xác nhận đặt hàng mở lại SDK', async () => {
    mocks.sync.mockResolvedValueOnce({ status: 'FAILED', message: 'Zalo từ chối' });
    await mount();
    await closeSdk();
    expect(screen.getByTestId('zalo-pay-failed').textContent).toContain(fillCopy('zaloCod.failed'));
    expect(screen.getByTestId('zalo-pay-message').textContent).toBe('Zalo từ chối');
    await press(fillCopy('order.action.payCod'));
    await closeSdk();
    expect(mocks.createOrder).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
  });

  it('khách thoát SDK (-2): báo chưa xác nhận, mở lại được rồi thành công', async () => {
    mocks.checkTransaction.mockResolvedValueOnce({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    await mount();
    await closeSdk();
    await tick(10_000);
    expect(screen.getByTestId('zalo-pay-exited').textContent).toContain(fillCopy('zaloCod.exited'));
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    await press(fillCopy('order.action.payCod'));
    await closeSdk();
    expect(mocks.createOrder).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
  });

  it('Zalo còn xử lý: Kiểm tra lại hỏi bằng mã đơn Zalo đã có, không mở SDK lần hai', async () => {
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    await mount();
    await closeSdk();
    await tick(10_000);
    expect(screen.getByTestId('zalo-pay-pending').textContent).toContain(fillCopy('zaloCod.pending'));
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    await press(fillCopy('zaloCod.recheck'));
    expect(mocks.sync).toHaveBeenLastCalledWith('TT001', 'ZMP-1');
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
  });

  it('SDK không trả lời createOrder: lời báo nói rõ Zalo chưa mở được màn xác nhận', async () => {
    mocks.createOrder.mockReturnValueOnce(new Promise(() => undefined));
    await mount();
    await tick(60_000);
    expect(screen.getByTestId('zalo-pay-error').textContent).toContain(ZALO_OPEN_FAILED);
  });

  it('SDK không trả lời createOrder: sau 60 giây thôi chờ và cho mở lại', async () => {
    mocks.createOrder.mockReturnValueOnce(new Promise(() => undefined));
    await mount();
    await tick(59_000);
    expect(screen.getByTestId('zalo-pay-opening')).toBeTruthy();
    await tick(1_000);
    expect(screen.getByTestId('zalo-pay-error')).toBeTruthy();
    await press(fillCopy('order.action.payCod'));
    await closeSdk();
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
  });

  it('SDK mở rồi không phát sự kiện nào: sau 2 phút tự hỏi kết quả', async () => {
    await mount();
    await tick(120_000);
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
  });

  it('đã có mã đơn Zalo nhưng mất mạng khi đồng bộ: chờ kiểm tra lại, không báo hỏng', async () => {
    mocks.sync.mockRejectedValue(new Error('net'));
    await mount();
    await closeSdk();
    await tick(10_000);
    expect(screen.getByTestId('zalo-pay-pending')).toBeTruthy();
    expect(screen.queryByTestId('zalo-pay-failed')).toBeNull();
    expect(screen.queryByTestId('zalo-pay-error')).toBeNull();

    await press(fillCopy('zaloCod.recheck'));
    await tick(10_000);
    expect(screen.getByTestId('zalo-pay-pending')).toBeTruthy();
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    await press(fillCopy('zaloCod.recheck'));
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
  });

  it('lỗi mạng trước khi có mã đơn Zalo: màn lỗi có nút mở lại, không hỏi trạng thái đơn', async () => {
    mocks.session.mockRejectedValue(new Error('network'));
    await mount();
    expect(screen.getByTestId('zalo-pay-error')).toBeTruthy();
    expect(screen.getByRole('button', { name: fillCopy('order.action.payCod') })).toBeTruthy();
    expect(mocks.fetchOrder).not.toHaveBeenCalled();
  });

  it('máy chủ từ chối mở phiên vì đơn đã đi tiếp: coi là thành công', async () => {
    mocks.session.mockRejectedValue(rejection());
    mocks.fetchOrder.mockResolvedValue({ code: 'TT001', status: 'CONFIRMED' });
    await mount();
    expect(mocks.fetchOrder).toHaveBeenCalledWith('TT001');
    expect(screen.getByTestId('zalo-pay-done')).toBeTruthy();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each(['PENDING_PAYMENT', 'CANCELLED'])('máy chủ từ chối mở phiên, đơn đang %s: hiện lời máy chủ, không báo đã đặt', async (status) => {
    mocks.session.mockRejectedValue(rejection());
    mocks.fetchOrder.mockResolvedValue({ code: 'TT001', status });
    await mount();
    expect(screen.getByTestId('zalo-pay-error').textContent).toContain('Đơn không còn chờ xác nhận');
    expect(screen.queryByTestId('zalo-pay-done')).toBeNull();
  });
});
