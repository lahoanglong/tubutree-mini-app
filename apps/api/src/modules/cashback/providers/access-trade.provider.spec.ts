import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessTradeProvider } from './access-trade.provider';

const makeProvider = (over: Record<string, string> = {}) => {
  const values: Record<string, string> = {
    ACCESSTRADE_BASE_URL: 'https://api.accesstrade.vn/v1',
    ACCESSTRADE_TOKEN: '',
    ACCESSTRADE_WEBHOOK_SECRET: '',
    ...over,
  };
  const config = { get: (k: string) => values[k] } as unknown as ConfigService<never, true>;
  return new AccessTradeProvider(config);
};

const post = (over: Record<string, unknown> = {}) => ({
  utm_content: 'click-1',
  order_id: 'AT-ORDER-1',
  amount: 500000,
  commission: 50000,
  status: 'approved',
  ...over,
});

describe('AccessTradeProvider.parseWebhook', () => {
  it('approved → CONFIRMED, map đủ field', () => {
    const e = makeProvider().parseWebhook(post())!;
    expect(e).toMatchObject({
      clickRef: 'click-1',
      merchantOrderId: 'AT-ORDER-1',
      orderAmount: 500000,
      commission: 50000,
      status: 'CONFIRMED',
    });
  });

  it.each([['Approved', 'CONFIRMED'], [' REJECTED ', 'REJECTED'], ['Pending', 'PENDING']])('trạng thái %p viết hoa/thừa khoảng trắng vẫn map đúng → %s, không đánh dấu lạ', (status, expected) => {
    const e = makeProvider().parseWebhook(post({ status: status as never }))!;
    expect(e.status).toBe(expected);
    expect(e.unknownStatus).toBeUndefined();
  });

  it.each(['hold', 'paid', '', 'constructor', undefined, 7])('trạng thái lạ %p → vẫn trả sự kiện PENDING kèm unknownStatus, không mất postback', (status) => {
    const e = makeProvider().parseWebhook(post({ status: status as never }))!;
    expect(e.status).toBe('PENDING');
    expect(e.unknownStatus).toBe(String(status));
  });

  it('pending → PENDING; rejected → REJECTED', () => {
    expect(makeProvider().parseWebhook(post({ status: 'pending' }))!.status).toBe('PENDING');
    expect(makeProvider().parseWebhook(post({ status: 'rejected' }))!.status).toBe('REJECTED');
  });

  it('commission âm → null (chống cộng số dư âm)', () => {
    expect(makeProvider().parseWebhook(post({ commission: -1 }))).toBeNull();
  });

  it('thiếu field / sai kiểu → null', () => {
    expect(makeProvider().parseWebhook(post({ order_id: undefined }))).toBeNull();
    expect(makeProvider().parseWebhook(post({ amount: {} }))).toBeNull();
    expect(makeProvider().parseWebhook(null)).toBeNull();
  });

  /**
   * Hoa hồng lẻ (15.750,5đ) là chuyện bình thường của sàn, và có sàn gửi số dưới dạng chuỗi.
   * Loại bỏ những payload đó = controller trả 2xx im lặng → sàn coi như đã giao, không gửi lại,
   * và khoản hoàn tiền của khách biến mất không dấu vết. Nay LÀM TRÒN thay vì vứt.
   */
  it('số thập phân → làm tròn, KHÔNG vứt bỏ', () => {
    expect(makeProvider().parseWebhook(post({ commission: 15750.5 }))?.commission).toBe(15751);
    expect(makeProvider().parseWebhook(post({ amount: 99.4 }))?.orderAmount).toBe(99);
  });

  it('số gửi dưới dạng chuỗi → vẫn nhận', () => {
    expect(makeProvider().parseWebhook(post({ amount: '500000' }))?.orderAmount).toBe(500000);
  });

  it('chuỗi không phải số → null (vẫn chặn rác)', () => {
    expect(makeProvider().parseWebhook(post({ amount: 'x' }))).toBeNull();
    expect(makeProvider().parseWebhook(post({ amount: '' }))).toBeNull();
  });
});

describe('AccessTradeProvider.verifyWebhook', () => {
  it('secret cấu hình + token đúng → true', () => {
    const p = makeProvider({ ACCESSTRADE_WEBHOOK_SECRET: 'secret-abc' });
    expect(p.verifyWebhook({ 'x-accesstrade-token': 'secret-abc' }, {})).toBe(true);
  });

  it('secret cấu hình + token sai/thiếu → false', () => {
    const p = makeProvider({ ACCESSTRADE_WEBHOOK_SECRET: 'secret-abc' });
    expect(p.verifyWebhook({ 'x-accesstrade-token': 'sai' }, {})).toBe(false);
    expect(p.verifyWebhook({}, {})).toBe(false);
  });

  it.each(['test', 'development', 'staging', undefined])('chưa cấu hình secret + NODE_ENV=%s → false (từ chối mọi môi trường, kể cả header trống)', (env) => {
    const prev = process.env.NODE_ENV;
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
    try {
      const p = makeProvider();
      expect(p.verifyWebhook({}, {})).toBe(false);
      expect(p.verifyWebhook({ 'x-accesstrade-token': '' }, {})).toBe(false);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('chưa cấu hình secret + production → false (fail-closed)', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    expect(makeProvider().verifyWebhook({}, {})).toBe(false);
    process.env.NODE_ENV = prev;
  });
});

describe('AccessTradeProvider.buildDeeplink / isReconcileEnabled', () => {
  it('buildDeeplink thay {{clickId}} + append productUrl đã encode', () => {
    const url = makeProvider().buildDeeplink('https://x.vn/dl?utm_content={{clickId}}', 'abc', 'https://shopee.vn/p?id=1');
    expect(url).toBe('https://x.vn/dl?utm_content=abc&url=https%3A%2F%2Fshopee.vn%2Fp%3Fid%3D1');
  });

  it('isReconcileEnabled theo ACCESSTRADE_TOKEN', () => {
    expect(makeProvider().isReconcileEnabled()).toBe(false);
    expect(makeProvider({ ACCESSTRADE_TOKEN: 'tok' }).isReconcileEnabled()).toBe(true);
  });

  it('fetchTransactions khi chưa có token → [] (không gọi API)', async () => {
    expect(await makeProvider().fetchTransactions(new Date(0))).toEqual([]);
  });
});

describe('AccessTradeProvider.parseWebhook — log postback thiếu trường không lộ SĐT/email (P-T-288 B3)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('postback thiếu order_id kèm SĐT, email thô: dòng log che cả hai, vẫn giữ các khoá để gỡ lỗi', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const out = makeProvider().parseWebhook({
      utm_content: 'click-1',
      customer_phone: '0912345678',
      customer_email: 'khach.gia@example.com',
      note: 'goi 0987 654 321',
    });
    expect(out).toBeNull();
    const line = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(line).not.toContain('0912345678');
    expect(line).not.toContain('0987 654 321');
    expect(line).not.toContain('khach.gia');
    expect(line).toContain('customer_phone');
    expect(line).toContain('click-1');
  });
});
