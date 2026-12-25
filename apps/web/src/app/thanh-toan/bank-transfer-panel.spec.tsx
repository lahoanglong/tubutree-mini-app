// @vitest-environment jsdom
import { act } from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { BANK_CHECK_NETWORK, BANK_NOT_RECEIVED } from '@tubutree/app-core/client-copy';
import { BANK_QR_LOAD_FAILED } from '@tubutree/app-core/bank-payment-copy';
import { BankTransferPanel } from './bank-transfer-panel';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { OrderDTO } from '@/lib/shop-client';
import { ApiError } from '@/lib/client-api';
import { markTransferOrderPlaced } from '@tubutree/app-core/commerce/checkout-display';

// A2-02 = A6-01 (docs/audit-2026-09): web /thanh-toan cho chọn "Chuyển khoản ngân hàng" nhưng
// trước đây sau khi đặt đơn KHÔNG BAO GIỜ hiện QR/STK/nội dung CK ở đâu cả — khách không có cách
// nào trả tiền cho đơn đã đặt. BankTransferPanel là khối hiện đầy đủ thông tin đó ngay trên màn
// thành công, mirror apps/miniapp/src/pages/bank-payment.tsx (cùng contract GET /payments/bank-qr/:code).

const events = vi.hoisted(() => [] as [string, unknown][]);
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  trackWebEvent: (name: string, props: unknown) => events.push([name, props]),
}));

// "Lưu mã QR" nạp mô-đun này bằng import() động; lần nạp đầu phải biên dịch, trên máy CI chậm lâu hơn vài nhịp flush().
beforeAll(async () => {
  await import('@/lib/download-image');
});

let mounted: Rendered[] = [];
const mount =(ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const order = (over: Partial<OrderDTO> = {}): OrderDTO => ({
  code: 'TB-777',
  status: 'PENDING_PAYMENT',
  subtotal: 250000,
  discount: 0,
  shippingFee: 0,
  total: 250000,
  paymentMethod: 'BANK_TRANSFER',
  paymentStatus: 'UNPAID',
  createdAt: '2026-09-27T00:00:00.000Z',
  items: [],
  ...over,
});

const QR_BODY = {
  orderCode: 'TB-777',
  amount: 250000,
  paymentStatus: 'UNPAID',
  bank: { bin: '970407', name: 'Techcombank', accountNo: '9984606774', accountName: 'CONG TY TUBU TREE' },
  memo: 'TB-777',
  qrString: 'xxx-vietqr-string',
  qrImageUrl: 'https://img.vietqr.io/image/970407-9984606774-compact2.png?amount=250000',
};

describe('BankTransferPanel — thanh toán chuyển khoản sau khi đặt đơn (A2-02=A6-01)', () => {
  it('BUYERMINI-8 (web): hiện hạn chuyển khoản giờ VN để khách biết đơn tự huỷ khi nào', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-13T00:00:00Z'), toFake: ['Date'] });
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, paymentDeadline: '2026-10-14T03:00:00.000Z' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    vi.useRealTimers();
    expect(container.querySelector('[role="note"]')?.textContent).toBe('Chuyển khoản trước 10:00 14/10/2026 — quá hạn đơn sẽ tự huỷ.');
  });

  it('đơn BANK_TRANSFER → gọi GET /payments/bank-qr/:code và hiện QR, ngân hàng, STK, chủ TK, số tiền, nội dung CK', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();

    expect(api.calls.some((c) => c.url.includes('/payments/bank-qr/TB-777'))).toBe(true);
    expect(container.textContent).toContain('Techcombank');
    expect(container.textContent).toContain('9984606774');
    expect(container.textContent).toContain('CONG TY TUBU TREE');
    expect(container.textContent).toContain('250.000đ');
    expect(container.textContent).toContain('TB-777');
    const img = container.querySelector('img[alt="VietQR"]') as HTMLImageElement | null;
    expect(img?.src).toBe(QR_BODY.qrImageUrl);
  });

  it.each(['COD', 'WALLET', 'XU', 'ZALOPAY'])(
    'đơn thanh toán %s → không render gì và KHÔNG gọi API bank-qr',
    async (method) => {
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order({ paymentMethod: method })} />);
      await flush();
      expect(container.textContent).toBe('');
      expect(api.calls).toHaveLength(0);
    },
  );

  it('ảnh QR không tải được: thay bằng lời dặn chép số tài khoản, ẩn nút Lưu mã QR, không để icon ảnh gãy', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const img = container.querySelector('img[alt="VietQR"]') as HTMLImageElement;
    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('[data-testid="bank-qr-failed"]')?.textContent).toBe(BANK_QR_LOAD_FAILED);
    expect(container.querySelector('img[alt="VietQR"]')).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent?.includes('Lưu mã QR'))).toBe(false);
    expect(container.textContent).toContain('9984606774');
  });

  it('có nút "Tôi đã chuyển khoản — Kiểm tra ngay" — bấm thì gọi lại API kiểm tra trạng thái', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const before = api.calls.length;
    const btn = byText(container, 'button', 'Tôi đã chuyển khoản');
    expect(btn).not.toBeNull();
    click(btn);
    await flush();
    expect(api.calls.length).toBeGreaterThan(before);
  });

  it('paymentStatus=PAID → hiện xác nhận đã nhận thanh toán, không hiện QR nữa', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, paymentStatus: 'PAID' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    expect(container.textContent).toContain('Đã nhận thanh toán');
    expect(container.querySelector('img[alt="VietQR"]')).toBeNull();
  });

  // PC-7: khung xác nhận tiền là kết quả khách đã thấy; một lần dò lại lỗi (mất mạng, đơn sau đó bị hủy nên API từ chối QR)
  // không được thay nó bằng "Không tải được thông tin thanh toán".
  it('đã PAID rồi dò lại bị lỗi (quay lại tab): vẫn giữ khung "Đã nhận thanh toán", không đổi sang báo lỗi', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ ...QR_BODY, paymentStatus: 'PAID' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ message: 'Đơn đã huỷ/trả, không thể thanh toán.' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    expect(container.textContent).toContain('Đã nhận thanh toán');

    window.dispatchEvent(new Event('visibilitychange'));
    await flush(8);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain('Đã nhận thanh toán');
    expect(container.textContent).not.toMatch(/không tải được/i);
  });

  // D5-03: thăm dò nền mỗi 4s bật isFetching; trước đây nút "Tôi đã chuyển" khoá/nhấp nháy theo nhịp đó đúng lúc khách bấm.
  it('thăm dò nền đang chạy: nút "Tôi đã chuyển" vẫn bấm được, trạng thái kiểm tra hiện ở dòng riêng', async () => {
    let release: () => void = () => {};
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls >= 2) await new Promise<void>((r) => (release = r));
        return new Response(JSON.stringify(QR_BODY), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const btn = () => byText(container, 'button', 'Tôi đã chuyển khoản') as HTMLButtonElement;
    expect(btn().disabled).toBe(false);

    window.dispatchEvent(new Event('visibilitychange'));
    await flush(2);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(btn().disabled).toBe(false);
    expect(btn().textContent).toBe('Tôi đã chuyển khoản — Kiểm tra ngay');
    expect(container.querySelector('[data-testid="bank-poll-status"]')?.textContent).toContain('Đang kiểm tra');

    release();
    await flush();
    expect(container.querySelector('[data-testid="bank-poll-status"]')?.textContent).toContain('Đang chờ thanh toán');
  });

  it('bấm kiểm tra tay: nút khoá + "Đang kiểm tra…" trong lúc chờ, xong báo "chưa thấy tiền về" và mở lại nút', async () => {
    let release: () => void = () => {};
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls >= 2) await new Promise<void>((r) => (release = r));
        return new Response(JSON.stringify(QR_BODY), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const btn = () => byText(container, 'button', /Tôi đã chuyển khoản|Đang kiểm tra/) as HTMLButtonElement;
    click(btn());
    await flush(2);
    expect(btn().getAttribute('aria-disabled')).toBe('true');
    expect(btn().getAttribute('aria-busy')).toBe('true');
    expect(btn().disabled).toBe(false);
    expect(btn().textContent).toBe('Đang kiểm tra…');

    release();
    await flush();
    expect(btn().hasAttribute('aria-disabled')).toBe(false);
    expect(btn().hasAttribute('aria-busy')).toBe(false);
    expect(container.querySelector('[data-testid="bank-check-result"]')?.textContent).toBe(BANK_NOT_RECEIVED);
  });

  it('kiểm tra tay gặp lỗi mạng: giữ nguyên khung QR, báo lỗi ngay dưới nút và cho bấm lại', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls >= 2) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify(QR_BODY), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    click(byText(container, 'button', 'Tôi đã chuyển khoản'));
    await flush(6);
    expect(container.querySelector('img[alt="VietQR"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bank-check-result"]')?.textContent).toBe(BANK_CHECK_NETWORK);
    expect((byText(container, 'button', 'Tôi đã chuyển khoản') as HTMLButtonElement).disabled).toBe(false);
  });

  it('có nút "Lưu mã QR": tải ảnh về tên theo mã đơn', async () => {
    const created = vi.fn(() => 'blob:qr');
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href });
    });
    const fetchFn = vi.fn(async (url: string) => {
      if (url === QR_BODY.qrImageUrl) return { ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) } as unknown as Response;
      return new Response(JSON.stringify(QR_BODY), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchFn);
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    click(byText(container, 'button', 'Lưu mã QR'));
    await flush();
    expect(clicked).toEqual([{ download: 'tubu-qr-TB-777.png', href: 'blob:qr' }]);
    expect(container.querySelector('[data-testid="bank-qr-saved"]')?.textContent).toContain('Đã lưu');
  });

  it('"Lưu mã QR" không tải được (chặn CORS): không mở tab, báo chưa lưu và dặn nhấn giữ ảnh hoặc chụp màn hình', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchFn = vi.fn(async (url: string) => {
      if (url === QR_BODY.qrImageUrl) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(QR_BODY), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchFn);
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    click(byText(container, 'button', 'Lưu mã QR'));
    await flush();
    expect(open).not.toHaveBeenCalled();
    const msg = container.querySelector('[data-testid="bank-qr-saved"]')?.textContent ?? '';
    expect(msg).toContain('Chưa lưu được');
    expect(msg).toMatch(/nhấn giữ/i);
    expect(msg).not.toContain('tab mới');
  });

  it('lỗi tải API → hiện thông báo lỗi + nút Thử lại (không crash)', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { status: 500, body: { message: 'lỗi' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    expect(container.textContent).toContain('Chưa tải được thông tin thanh toán');
    expect(byText(container, 'button', 'Thử lại')).not.toBeNull();
  });
  it('đã nhận một phần: nói rõ đã nhận bao nhiêu, còn thiếu bao nhiêu, QR đã trừ phần đó', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, amount: 150000, paidSoFar: 100000 } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const note = container.querySelector('[data-testid="paid-so-far"]');
    expect(note?.textContent).toBe('Đã nhận 100.000đ, còn thiếu 150.000đ. Mã QR đã trừ phần này.');
  });

  it('chưa nhận đồng nào hoặc API bản cũ không trả paidSoFar: không hiện dòng "đã nhận"', async () => {
    for (const body of [{ ...QR_BODY, paidSoFar: 0 }, QR_BODY]) {
      const api = mockFetch({ '/payments/bank-qr/': { body } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      expect(container.textContent).toContain('Techcombank');
      expect(container.querySelector('[data-testid="paid-so-far"]')).toBeNull();
    }
  });

  it('503 ngay lần tải đầu (chưa cấu hình tài khoản nhận tiền): hiện lý do của máy chủ + Thử lại, và tự có QR khi cấu hình xong', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      let n = 0;
      const api = mockFetch({
        '/payments/bank-qr/': () => (n++ < 2 ? { status: 503, body: { message: 'Chưa cấu hình tài khoản nhận tiền.' } } : { body: QR_BODY }),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(container.textContent).toContain('Chưa cấu hình tài khoản nhận tiền.');
      expect(container.textContent).not.toContain('Đơn không còn chờ chuyển khoản');
      expect(byText(container, 'button', 'Thử lại')).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(api.calls.length).toBeGreaterThanOrEqual(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(container.textContent).toContain('Techcombank');
    } finally {
      vi.useRealTimers();
    }
  });

  it('409 khi dò nền (tạm dừng nhận chuyển khoản lúc màn đang mở): gỡ QR và số tài khoản, hiện lời máy chủ', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      const PAUSED = 'Tubu đang tạm dừng nhận chuyển khoản. Bạn đừng chuyển tiền cho đơn này, nhắn Tubu để được hỗ trợ nhé.';
      let n = 0;
      const api = mockFetch({ '/payments/bank-qr/': () => (n++ === 0 ? { body: QR_BODY } : { status: 409, body: { message: PAUSED } }) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(container.textContent).toContain('Techcombank');
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(container.textContent).toContain(PAUSED);
      expect(container.textContent).not.toContain('Techcombank');
      expect(container.querySelector('button[aria-label^="Sao chép"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('503 khi dò nền: vẫn giữ QR và tiếp tục dò', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      let n = 0;
      const api = mockFetch({ '/payments/bank-qr/': () => (n++ === 0 ? { body: QR_BODY } : { status: 503, body: { message: 'Chưa cấu hình tài khoản nhận tiền.' } }) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      expect(api.calls.length).toBeGreaterThanOrEqual(3);
      expect(container.textContent).toContain('Techcombank');
      expect(container.textContent).not.toContain('Đơn không còn chờ chuyển khoản');
    } finally {
      vi.useRealTimers();
    }
  });

  it('mỗi dòng cần chép có nút riêng: số tài khoản, số tiền (chữ số thuần), nội dung chuyển khoản', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const labels = Array.from(container.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(expect.arrayContaining(['Sao chép: 9984606774', 'Sao chép: 250000', 'Sao chép: TB-777']));
    click(container.querySelector('button[aria-label="Sao chép: 250000"]'));
    await flush();
    expect(writeText).toHaveBeenCalledWith('250000');
  });

  it('điện thoại: chép xong nút đổi dấu tích trên nền xanh 2 giây (tính từ lần chép cuối), không đổi nhãn đọc; chép lỗi thì không đổi', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let ok = true;
      const writeText = vi.fn(async () => {
        if (!ok) throw new Error('denied');
      });
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      const btn = () => container.querySelector<HTMLButtonElement>('button[aria-label="Sao chép số tài khoản"]')!;
      expect(btn().hasAttribute('data-copied')).toBe(false);
      click(btn());
      await flush(2);
      expect(btn().getAttribute('data-copied')).toBe('true');
      expect(btn().className).toMatch(/\bbg-success-bg\b/);
      expect(btn().className).toMatch(/\btext-success-fg\b/);
      expect(btn().getAttribute('aria-label')).toBe('Sao chép số tài khoản');
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      click(btn());
      await flush(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(btn().getAttribute('data-copied')).toBe('true');
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(btn().hasAttribute('data-copied')).toBe(false);
      expect(btn().className).not.toMatch(/\bbg-success-bg\b/);
      ok = false;
      click(btn());
      await flush(2);
      expect(btn().hasAttribute('data-copied')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('hộp nổi "Đã sao chép …" (tubu-w26-01)', () => {
    const toast = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="bank-copy-toast"]')!;

    it('vùng báo luôn có mặt (role=status) và rỗng khi chưa chép; chép ở điện thoại thì hiện đúng tên dòng, 2 giây sau tự tắt', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => undefined) } });
        const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
        vi.stubGlobal('fetch', vi.fn(api.fn));
        const { container } = mount(<BankTransferPanel order={order()} />);
        await flush();
        expect(toast(container).getAttribute('role')).toBe('status');
        expect(toast(container).textContent).toBe('');
        click(container.querySelector('button[aria-label="Sao chép nội dung chuyển khoản"]'));
        await flush(2);
        expect(toast(container).textContent).toBe('Đã sao chép nội dung chuyển khoản');
        expect(toast(container).className).not.toContain('sr-only');
        // Một vùng đọc duy nhất cho lời "Đã sao chép": dòng không tự gắn thêm vùng status cùng câu (đọc hai lần).
        const said = Array.from(container.querySelectorAll('[role="status"]')).filter((el) => el.textContent?.includes('Đã sao chép'));
        expect(said).toHaveLength(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
        expect(toast(container).textContent).toBe('');
      } finally {
        vi.useRealTimers();
      }
    });

    it('chép lại đúng dòng vừa chép: phần con của vùng báo được gắn lại (trình đọc màn hình đọc lại cùng câu)', async () => {
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => undefined) } });
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      const btn = container.querySelector('button[aria-label="Sao chép số tài khoản"]');
      click(btn);
      await flush(2);
      const first = toast(container).firstElementChild;
      click(btn);
      await flush(2);
      expect(toast(container).textContent).toBe('Đã sao chép số tài khoản');
      expect(toast(container).firstElementChild).not.toBe(first);
    });

    it('nút chữ từ md (CopyButton) cũng báo hộp nổi; chép không được thì báo chép tay, không hiện "Đã sao chép"', async () => {
      let ok = true;
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { if (!ok) throw new Error('denied'); }) } });
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      click(container.querySelector('button[aria-label="Sao chép: 9984606774"]'));
      await flush(2);
      expect(toast(container).textContent).toBe('Đã sao chép số tài khoản');
      ok = false;
      click(container.querySelector('button[aria-label="Sao chép: TB-777"]'));
      await flush(2);
      expect(container.querySelector('[role="alert"]')!.textContent).toBe('Không thể sao chép nội dung chuyển khoản. Bạn chép thủ công nhé.');
      expect(container.querySelector('[role="alert"]')!.className).not.toContain('md:hidden');
    });
  });

  describe('khoá đồng bộ chạm đúp (W78B)', () => {
    const twice = (...els: (Element | null)[]) =>
      act(() => {
        for (const el of els) (el as HTMLElement).click();
        for (const el of els) (el as HTMLElement).click();
      });
    const gate = () => {
      let release: () => void = () => {};
      const held = new Promise<void>((r) => (release = r));
      return { held, release: () => release() };
    };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    it('"Tôi đã chuyển khoản" bấm đúp cùng khung hình: chỉ dò một lần, xong mới bấm lại được', async () => {
      const g = gate();
      let calls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls += 1;
          if (calls === 2) await g.held;
          return json(QR_BODY);
        }),
      );
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      expect(calls).toBe(1);
      twice(byText(container, 'button', 'Tôi đã chuyển khoản'));
      await flush(2);
      expect(calls).toBe(2);
      g.release();
      await flush(4);
      expect(calls).toBe(2);
      click(byText(container, 'button', 'Tôi đã chuyển khoản'));
      await flush(4);
      expect(calls).toBe(3);
    });

    it('nút trong dòng chảy và nút dính đáy chung một khoá: bấm cả hai cùng khung hình vẫn chỉ dò một lần', async () => {
      const g = gate();
      let calls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls += 1;
          if (calls === 2) await g.held;
          return json(QR_BODY);
        }),
      );
      const { container } = mount(<BankTransferPanel order={order()} stickyCheck />);
      await flush();
      const both = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Tôi đã chuyển khoản — Kiểm tra ngay');
      expect(both).toHaveLength(2);
      act(() => {
        both[0]!.click();
        both[1]!.click();
      });
      await flush(2);
      expect(calls).toBe(2);
      const busy = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Đang kiểm tra…');
      expect(busy).toHaveLength(2);
      for (const b of busy) {
        expect(b.getAttribute('aria-busy')).toBe('true');
        expect(b.getAttribute('aria-disabled')).toBe('true');
        expect(b.disabled).toBe(false);
      }
      g.release();
      await flush(4);
      expect(calls).toBe(2);
    });

    it('kiểm tra tay lỗi mạng: nhả khoá để bấm lại được', async () => {
      let calls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls += 1;
          if (calls === 2) throw new TypeError('Failed to fetch');
          return json(QR_BODY);
        }),
      );
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      click(byText(container, 'button', 'Tôi đã chuyển khoản'));
      await flush(6);
      expect(container.querySelector('[data-testid="bank-check-result"]')?.textContent).toBe(BANK_CHECK_NETWORK);
      click(byText(container, 'button', 'Tôi đã chuyển khoản'));
      await flush(6);
      expect(calls).toBe(3);
      expect(container.querySelector('[data-testid="bank-check-result"]')?.textContent).toBe(BANK_NOT_RECEIVED);
    });

    it('lỗi tải lần đầu: "Thử lại" bấm đúp cùng khung hình chỉ tải lại một lần, nút bận có aria-busy giữ focus', async () => {
      const g = gate();
      let calls = 0;
      let failing = true;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls += 1;
          if (failing) return json({ message: 'lỗi' }, 500);
          await g.held;
          return json(QR_BODY);
        }),
      );
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush(6);
      const retry = byText(container, 'button', 'Thử lại') as HTMLButtonElement;
      expect(retry).not.toBeNull();
      failing = false;
      const before = calls;
      twice(retry);
      await flush(2);
      expect(calls).toBe(before + 1);
      expect(retry.disabled).toBe(false);
      g.release();
      await flush(6);
      expect(calls).toBe(before + 1);
      expect(container.textContent).toContain('Techcombank');
    });

    it('sao chép: hai cú chạm cùng khung hình vào một dòng chỉ ghi clipboard một lần, dòng khác vẫn chép được', async () => {
      const g = gate();
      const writeText = vi.fn(async () => {
        await g.held;
      });
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      // Nút điện thoại (CopyControls) có nhãn `Sao chép <tên dòng>`; nút có dấu hai chấm là CopyButton dùng chung cho màn rộng.
      const memo = container.querySelector('button[aria-label="Sao chép nội dung chuyển khoản"]');
      const account = container.querySelector('button[aria-label="Sao chép số tài khoản"]');
      twice(memo);
      await flush(2);
      expect(writeText).toHaveBeenCalledTimes(1);
      click(account);
      await flush(2);
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(writeText).toHaveBeenLastCalledWith('9984606774');
      expect(writeText).toHaveBeenNthCalledWith(1, 'TB-777');
      g.release();
      await flush(4);
      click(memo);
      await flush(4);
      expect(writeText).toHaveBeenCalledTimes(3);
    });

    it('"Lưu mã QR" bận: aria-busy + aria-disabled, không `disabled`, bấm đúp chỉ tải ảnh một lần', async () => {
      const g = gate();
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:qr'), revokeObjectURL: vi.fn() });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      let imageCalls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url === QR_BODY.qrImageUrl) {
            imageCalls += 1;
            await g.held;
            return { ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) } as unknown as Response;
          }
          return json(QR_BODY);
        }),
      );
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      const save = byText(container, 'button', 'Lưu mã QR') as HTMLButtonElement;
      twice(save);
      await flush(3);
      expect(imageCalls).toBe(1);
      expect(save.getAttribute('aria-busy')).toBe('true');
      expect(save.getAttribute('aria-disabled')).toBe('true');
      expect(save.disabled).toBe(false);
      g.release();
      await flush(6);
      expect(imageCalls).toBe(1);
      expect(save.hasAttribute('aria-busy')).toBe(false);
    });
  });

  describe('đếm ngược hạn chuyển khoản (D5-02)', () => {
    beforeEach(() => vi.useFakeTimers({ now: new Date('2026-10-17T10:00:00Z'), toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    const withDeadline = async (paymentDeadline?: string) => {
      const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, ...(paymentDeadline ? { paymentDeadline } : {}) } } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<BankTransferPanel order={order()} />);
      await flush();
      return container;
    };

    it('còn hạn: thêm dòng "Còn 2 giờ 30 phút để chuyển khoản", không nằm trong vùng đọc tự động', async () => {
      const c = await withDeadline('2026-10-17T12:30:00Z');
      const el = c.querySelector('[data-testid="payment-countdown"]');
      expect(el?.textContent).toBe('Còn 2 giờ 30 phút để chuyển khoản');
      expect(el?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    });

    it('quá hạn: khối "Đơn không còn chờ chuyển khoản", không còn QR hay đồng hồ', async () => {
      const c = await withDeadline('2026-10-17T09:00:00Z');
      expect(c.textContent).toContain('Đơn không còn chờ chuyển khoản');
      expect(c.querySelector('[data-testid="payment-countdown"]')).toBeNull();
    });

    it('API không trả hạn: không có đồng hồ', async () => {
      const c = await withDeadline();
      expect(c.querySelector('[data-testid="payment-countdown"]')).toBeNull();
    });
  });

  it('dò nền dừng hẳn sau khi thấy PAID: 4 giây sau không gọi thêm', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, paymentStatus: 'PAID' } } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      mount(<BankTransferPanel order={order()} />);
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const before = api.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
      expect(api.calls.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('chưa PAID: cứ 4 giây dò một lần', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      mount(<BankTransferPanel order={order()} />);
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const before = api.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
      expect(api.calls.length).toBeGreaterThan(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('kiểm tra tay thấy FAILED/REFUNDED: báo giao dịch không thành công, dặn liên hệ hỗ trợ', async () => {
    let status = 'UNPAID';
    const api = mockFetch({ '/payments/bank-qr/': () => ({ body: { ...QR_BODY, paymentStatus: status } }) });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    status = 'REFUNDED';
    click(byText(container, 'button', 'Tôi đã chuyển khoản'));
    await flush();
    expect(container.querySelector('[data-testid="bank-check-result"]')?.textContent).toBe(
      'Giao dịch không thành công hoặc đã hoàn lại. Bạn liên hệ Tubu nhé.',
    );
  });

  it('PAID có thể kèm lối đi tiếp (paidFooter) do trang chứa cung cấp', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, paymentStatus: 'PAID' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order()} paidFooter={<a href="/x">Xem đơn hàng</a>} />);
    await flush();
    expect(container.querySelector('a[href="/x"]')?.textContent).toBe('Xem đơn hàng');
  });
});

describe('BankTransferPanel — sự kiện transfer_qr_shown (w2-06)', () => {
  beforeEach(() => {
    events.length = 0;
  });

  it('đơn vừa đặt ở trang thanh toán: ảnh QR tải xong thì ghi thời gian từ lúc có đơn, làm tròn 100 ms, chỉ một lần', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    markTransferOrderPlaced('TB-777', Date.now() - 640);
    const { container } = mount(<BankTransferPanel order={order()} />);
    await flush();
    const img = container.querySelector('img[alt="VietQR"]') as HTMLImageElement;
    await act(async () => {
      img.dispatchEvent(new Event('load'));
      img.dispatchEvent(new Event('load'));
    });
    const shown = events.filter(([n]) => n === 'transfer_qr_shown');
    expect(shown).toHaveLength(1);
    const ms = (shown[0]![1] as { msSinceOrder: number }).msSinceOrder;
    expect(ms % 100).toBe(0);
    expect(ms).toBeGreaterThanOrEqual(600);
    expect(Object.keys(shown[0]![1] as object)).toEqual(['msSinceOrder']);
  });

  it('mở lại từ chi tiết đơn (không có mốc đặt đơn): không ghi', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, orderCode: 'TB-778', memo: 'TB-778' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<BankTransferPanel order={order({ code: 'TB-778' })} />);
    await flush();
    await act(async () => {
      (container.querySelector('img[alt="VietQR"]') as HTMLImageElement).dispatchEvent(new Event('load'));
    });
    expect(events.filter(([n]) => n === 'transfer_qr_shown')).toEqual([]);
  });
});

describe('BankTransferPanel — đổi sang COD (w23-02)', () => {
  const sheetButton = (label: string) => byText(document.body, 'button', label);

  it('máy chủ cho đổi và trang chứa truyền codSwitch: nút phụ ≥44px, xác nhận thì gọi run rồi onSettled("switched")', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, codSwitchable: true } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const run = vi.fn().mockResolvedValue({ code: 'TB-777' });
    const onSettled = vi.fn();
    const { container } = mount(<BankTransferPanel order={order()} codSwitch={{ run, onSettled }} />);
    await flush();
    const cta = container.querySelector<HTMLButtonElement>('[data-testid="cod-switch"] button')!;
    expect(cta.textContent).toBe('Đổi sang trả tiền khi nhận (COD)');
    expect(cta.className).toMatch(/\bmin-h-11\b/);
    click(cta);
    expect(document.body.textContent).toContain('Trả 250.000đ khi nhận hàng');
    await act(async () => sheetButton('Đổi sang COD')!.click());
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith('switched');
  });

  it('máy chủ từ chối 409: hiện câu của máy chủ dưới nút và onSettled("stale")', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, codSwitchable: true } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const run = vi.fn().mockRejectedValue(new ApiError('Đơn đã được thanh toán, không cần đổi sang COD.', 409, 'COD_SWITCH_REFUSED'));
    const onSettled = vi.fn();
    const { container } = mount(<BankTransferPanel order={order()} codSwitch={{ run, onSettled }} />);
    await flush();
    click(container.querySelector('[data-testid="cod-switch"] button'));
    await act(async () => sheetButton('Đổi sang COD')!.click());
    await flush();
    expect(container.querySelector('[data-testid="cod-switch-error"]')?.textContent).toBe('Đơn đã được thanh toán, không cần đổi sang COD.');
    expect(onSettled).toHaveBeenCalledWith('stale');
  });

  it('"Giữ chuyển khoản": không gọi run', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, codSwitchable: true } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const run = vi.fn();
    const { container } = mount(<BankTransferPanel order={order()} codSwitch={{ run, onSettled: vi.fn() }} />);
    await flush();
    click(container.querySelector('[data-testid="cod-switch"] button'));
    await act(async () => sheetButton('Giữ chuyển khoản')!.click());
    await flush();
    expect(run).not.toHaveBeenCalled();
  });

  it('không có nút khi máy chủ không cho đổi, hay khi trang chứa không truyền codSwitch (khung QR nhúng ở chi tiết đơn)', async () => {
    const api = mockFetch({ '/payments/bank-qr/': { body: QR_BODY } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const a = mount(<BankTransferPanel order={order()} codSwitch={{ run: vi.fn(), onSettled: vi.fn() }} />);
    await flush();
    expect(a.container.querySelector('[data-testid="cod-switch"]')).toBeNull();
    const api2 = mockFetch({ '/payments/bank-qr/': { body: { ...QR_BODY, codSwitchable: true } } });
    vi.stubGlobal('fetch', vi.fn(api2.fn));
    const b = mount(<BankTransferPanel order={order()} />);
    await flush();
    expect(b.container.querySelector('[data-testid="cod-switch"]')).toBeNull();
  });
});
