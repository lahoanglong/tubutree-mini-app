// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  pay: vi.fn(),
  recheck: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('zmp-ui', () => ({
  Page: ({ children }: { children: unknown }) => children,
  useNavigate: () => mocks.navigate,
  useParams: () => ({ code: 'TUBU1' }),
}));
vi.mock('../services/zalo-checkout', () => ({ payWithZaloCheckout: mocks.pay, syncUntilSettled: mocks.recheck }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => createElement('h1', null, title) }));
vi.mock('../components/ui/sticky-action-bar', () => ({ StickyActionBar: ({ primary }: { primary: unknown }) => primary }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/ui/button', () => ({
  Button: ({ children, onPress }: { children: unknown; onPress?: () => void }) => createElement('button', { onClick: onPress }, children as never),
}));

import ZaloPaymentPage from './zalo-payment';

let root: Root | null = null;
let host: HTMLElement;

const mount = async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ZaloPaymentPage)));
  });
  await act(async () => {});
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const press = async (label: string) => {
  const b = [...host.querySelectorAll('button')].find((x) => x.textContent?.includes(label));
  expect(b).toBeTruthy();
  await act(async () => {
    b!.click();
  });
  await act(async () => {});
};

beforeEach(() => {
  mocks.pay.mockReset();
  mocks.recheck.mockReset();
  mocks.navigate.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe('ZaloPaymentPage', () => {
  it('mở SDK ngay khi vào màn; thành công hiện câu xác nhận và nút Xem đơn hàng', async () => {
    mocks.pay.mockResolvedValue({ status: 'PAID' });
    await mount();
    expect(mocks.pay).toHaveBeenCalledTimes(1);
    expect(mocks.pay.mock.calls[0]![0]).toBe('TUBU1');
    expect(q('zalo-pay-paid')?.textContent).toContain('Thanh toán thành công');
    await press('Xem đơn hàng');
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TUBU1', { replace: true });
  });

  it('thất bại: không khẳng định chưa bị trừ tiền, giữ đơn, có nút Thanh toán lại chạy lại SDK', async () => {
    mocks.pay.mockResolvedValueOnce({ status: 'FAILED', message: 'Số dư không đủ' }).mockResolvedValueOnce({ status: 'PAID' });
    await mount();
    expect(q('zalo-pay-failed')?.textContent).toContain('Zalo chưa xác nhận thanh toán');
    expect(q('zalo-pay-failed')?.textContent).not.toContain('chưa bị trừ tiền');
    expect(q('zalo-pay-message')?.textContent).toBe('Số dư không đủ');
    await press('Thanh toán lại');
    expect(mocks.pay).toHaveBeenCalledTimes(2);
    expect(q('zalo-pay-paid')).not.toBeNull();
  });

  it('Zalo còn xử lý: dặn đừng trả lần nữa, Kiểm tra lại dùng mã đơn Zalo đã có (không mở SDK lần hai)', async () => {
    mocks.pay.mockImplementation(async (_code: string, onId: (id: string) => void) => {
      onId('ZMP-1');
      return { status: 'PENDING' };
    });
    mocks.recheck.mockResolvedValue({ status: 'PAID' });
    await mount();
    expect(q('zalo-pay-pending')?.textContent).toContain('đừng thanh toán lần nữa');
    await press('Kiểm tra lại');
    expect(mocks.recheck).toHaveBeenCalledWith('TUBU1', 'ZMP-1');
    expect(mocks.pay).toHaveBeenCalledTimes(1);
    expect(q('zalo-pay-paid')).not.toBeNull();
  });

  it('lỗi trước khi có mã đơn Zalo (mạng/503): màn lỗi có Thanh toán lại, không treo ở "Đang mở"', async () => {
    mocks.pay.mockRejectedValue(new Error('network'));
    await mount();
    expect(q('zalo-pay-error')).not.toBeNull();
    expect(q('zalo-pay-paying')).toBeNull();
  });

  it('SDK mở rồi lỗi sau khi đã có mã đơn Zalo: chuyển sang chờ kiểm tra, không báo thất bại', async () => {
    mocks.pay.mockImplementation(async (_c: string, onId: (id: string) => void) => {
      onId('ZMP-9');
      throw new Error('bridge');
    });
    await mount();
    expect(q('zalo-pay-pending')).not.toBeNull();
    expect(q('zalo-pay-failed')).toBeNull();
  });
});

describe('ZaloPaymentPage — máy chủ từ chối vì lần trước đang xử lý', () => {
  it('hiện "đang xử lý", không có nút Thanh toán lại hay câu "chưa mở được"', async () => {
    const message = 'Lần thanh toán trước của đơn đang được xử lý, bạn chờ vài phút rồi xem lại đơn nhé.';
    mocks.pay.mockRejectedValue(Object.assign(new Error('400'), { isHttpError: true, response: { status: 400, data: { message } } }));
    await mount();
    expect(q('zalo-pay-pending')).toBeTruthy();
    expect(q('zalo-pay-error')).toBeNull();
    expect(host.textContent).not.toContain('Thanh toán lại');
  });

  it('"Kiểm tra lại" sau lỗi đang xử lý chỉ tải lại đơn, không mở SDK lần nữa', async () => {
    mocks.pay.mockRejectedValue(Object.assign(new Error('400'), { isHttpError: true, response: { status: 400, data: { message: 'Lần thanh toán trước của đơn đang được xử lý, chờ nhé.' } } }));
    await mount();
    await press('Kiểm tra lại');
    expect(mocks.pay).toHaveBeenCalledTimes(1);
    expect(mocks.recheck).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TUBU1', { replace: true });
  });
});
