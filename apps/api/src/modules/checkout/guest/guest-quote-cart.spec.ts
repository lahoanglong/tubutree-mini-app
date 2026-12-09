import { BadRequestException } from '@nestjs/common';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FLASH_IP_KEY_PREFIX } from '../../flash-sale/flash-buyer-keys';
import { GuestPlaceOrderDto, GuestQuoteDto } from './dto/guest-checkout.dto';
import { GuestCheckoutService } from './guest-checkout.service';

/**
 * PO A4 (30/11): giỏ khách /gio-hang hỏi `POST /checkout/guest/quote` không kèm địa chỉ để hiện đúng giảm combo, Hộp Xanh (và phí giao, tổng khi
 * khách đã từng nhập địa chỉ trên thiết bị này) như trang thanh toán. Trang thanh toán vẫn luôn gửi địa chỉ; đặt đơn vẫn bắt buộc địa chỉ.
 */

const LINES = [{ variationId: 'v1', quantity: 2 }];
const ADDRESS = {
  recipient: 'Nguyễn Văn An',
  phone: '0912345678',
  province: 'Hà Nội',
  district: '',
  ward: 'Cầu Giấy',
  street: '12 Trần Duy Hưng',
  provinceCode: '84_VN101',
  districtCode: '',
  wardCode: '00166',
};
const FULL_QUOTE = {
  shipments: [],
  blockedPaymentMethods: {},
  subtotal: 300_000,
  discount: 0,
  comboDiscount: 30_000,
  greenBoxDiscount: 10_000,
  shippingFee: 0,
  total: 270_000,
  items: [],
};

function service(opts: { savedAddressId?: string | null } = {}) {
  const prisma = {
    address: {
      findFirst: jest.fn().mockResolvedValue(opts.savedAddressId ? { id: opts.savedAddressId, ward: 'Phường Cầu Giấy', province: 'Thành phố Hà Nội' } : null),
    },
  };
  const checkout = {
    quote: jest.fn().mockResolvedValue(FULL_QUOTE),
    quoteSilent: jest.fn().mockResolvedValue(FULL_QUOTE),
    goodsQuote: jest.fn().mockResolvedValue({ subtotal: 300_000, comboDiscount: 30_000, greenBoxDiscount: 10_000 }),
  };
  const auth = { ensureGuestUser: jest.fn().mockResolvedValue({ id: 'u-guest', zaloId: 'guest_dev1234567890abcd', phone: null, isBlocked: false }) };
  const config = { get: jest.fn(async (key: string, fallback: unknown) => (key === 'web.guest_checkout_enabled' ? true : fallback)) };
  const env = { get: jest.fn(() => 'test-jwt-access-secret-test-jwt-access-secret') };
  const none = {} as never;
  const svc = new GuestCheckoutService(prisma as never, checkout as never, auth as never, none, config as never, none, env as never, none);
  const internals = svc as unknown as { syncCart: jest.Mock; addressFor: jest.Mock };
  internals.syncCart = jest.fn().mockResolvedValue(undefined);
  internals.addressFor = jest.fn().mockResolvedValue('addr-typed');
  return { svc, prisma, checkout, internals };
}

const META = { deviceId: 'dev1234567890abcd', ip: '203.0.113.7' };

describe('GuestCheckoutService.quote không kèm địa chỉ (giỏ /gio-hang)', () => {
  it('đã từng nhập địa chỉ trên thiết bị này: báo giá đầy đủ theo địa chỉ gần nhất, cùng số với trang thanh toán', async () => {
    const { svc, prisma, checkout, internals } = service({ savedAddressId: 'addr-last' });
    const q = await svc.quote(META, { lines: LINES } as GuestQuoteDto);
    expect(internals.syncCart).toHaveBeenCalledWith('u-guest', LINES);
    expect(prisma.address.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u-guest', isDefault: true },
      orderBy: { id: 'desc' },
      select: { id: true, ward: true, province: true },
    });
    expect(internals.addressFor).not.toHaveBeenCalled();
    // Giỏ tự hỏi: lỗi không ghi vào phễu đặt đơn (`order_place_failed`) như một lần thanh toán hỏng.
    expect(checkout.quoteSilent).toHaveBeenCalledWith('u-guest', { addressId: 'addr-last' }, { ipHash: expect.any(String) });
    expect(checkout.quote).not.toHaveBeenCalled();
    expect(checkout.goodsQuote).not.toHaveBeenCalled();
    expect(q).toMatchObject({ subtotal: 300_000, comboDiscount: 30_000, greenBoxDiscount: 10_000, shippingFee: 0, total: 270_000 });
    // Dòng "Giao tới …" của giỏ (tubu-w75-03): chỉ phường và tỉnh của đúng địa chỉ vừa tính phí, không tên, SĐT hay số nhà.
    expect(q.shipTo).toEqual({ ward: 'Phường Cầu Giấy', province: 'Thành phố Hà Nội' });
    expect(Object.keys(q.shipTo!)).toEqual(['ward', 'province']);
  });

  it('chưa từng nhập địa chỉ: chỉ tiền hàng, combo và Hộp Xanh (cùng khoá Giờ vàng theo IP), phí giao và tổng là null', async () => {
    const { svc, checkout } = service({ savedAddressId: null });
    const q = await svc.quote(META, { lines: LINES } as GuestQuoteDto);
    expect(checkout.quote).not.toHaveBeenCalled();
    expect(checkout.quoteSilent).not.toHaveBeenCalled();
    expect(checkout.goodsQuote).toHaveBeenCalledTimes(1);
    const [userId, keys] = checkout.goodsQuote.mock.calls[0]!;
    expect(userId).toBe('u-guest');
    // Khách vãng lai: khoá Giờ vàng theo IP đã băm (không có SĐT khi chưa có địa chỉ), như lúc đặt đơn.
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith(FLASH_IP_KEY_PREFIX)).toBe(true);
    expect(q).toEqual({ subtotal: 300_000, comboDiscount: 30_000, greenBoxDiscount: 10_000, shippingFee: null, total: null, shipTo: null });
  });

  it('giỏ có Thực phẩm/Hoa mà địa chỉ gần nhất ngoài TP.HCM: không lỗi, trả tiền hàng + shipTo + zoneHint (phí giao, tổng null)', async () => {
    const { svc, checkout } = service({ savedAddressId: 'addr-last' });
    checkout.quoteSilent.mockRejectedValueOnce(
      new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'ZONE_HCM_ONLY', zones: ['food'], message: 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM.' }),
    );
    const q = await svc.quote(META, { lines: LINES } as GuestQuoteDto);
    expect(checkout.goodsQuote).toHaveBeenCalledTimes(1);
    expect(q).toMatchObject({
      subtotal: 300_000, shippingFee: null, total: null,
      shipTo: { ward: 'Phường Cầu Giấy', province: 'Thành phố Hà Nội' },
      zoneHint: { code: 'ZONE_HCM_ONLY', zones: ['food'], message: 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM.' },
    });
  });

  it('lỗi khác của báo giá giỏ vẫn ném lên; trang thanh toán (có địa chỉ) vẫn nhận 400 ZONE_HCM_ONLY như trước', async () => {
    const a = service({ savedAddressId: 'addr-last' });
    a.checkout.quoteSilent.mockRejectedValueOnce(new BadRequestException('Chưa chọn sản phẩm để thanh toán.'));
    await expect(a.svc.quote(META, { lines: LINES } as GuestQuoteDto)).rejects.toBeInstanceOf(BadRequestException);
    const b = service({ savedAddressId: 'addr-last' });
    b.checkout.quote.mockRejectedValueOnce(new BadRequestException({ code: 'ZONE_HCM_ONLY', zones: ['flower'], message: 'x' }));
    await expect(b.svc.quote(META, { lines: LINES, address: ADDRESS } as GuestQuoteDto)).rejects.toBeInstanceOf(BadRequestException);
    expect(b.checkout.goodsQuote).not.toHaveBeenCalled();
  });

  it('có địa chỉ (trang thanh toán): như trước, dùng địa chỉ vừa gửi, không đọc địa chỉ cũ', async () => {
    const { svc, prisma, checkout, internals } = service({ savedAddressId: 'addr-last' });
    await svc.quote(META, { lines: LINES, address: ADDRESS } as GuestQuoteDto);
    expect(internals.addressFor).toHaveBeenCalledWith('u-guest', ADDRESS);
    expect(prisma.address.findFirst).not.toHaveBeenCalled();
    expect(checkout.quote).toHaveBeenCalledWith('u-guest', { addressId: 'addr-typed' }, { ipHash: expect.any(String) });
    expect(checkout.quoteSilent).not.toHaveBeenCalled();
  });

  it('trang thanh toán (có địa chỉ) không nhận thêm `shipTo`: chỉ giỏ cần dòng "Giao tới …"', async () => {
    const { svc } = service({ savedAddressId: 'addr-last' });
    const q = await svc.quote(META, { lines: LINES, address: ADDRESS } as GuestQuoteDto);
    expect(q).not.toHaveProperty('shipTo');
  });
});

describe('addressFor: quay lại địa chỉ đã nhập thì nó thành địa chỉ gần nhất', () => {
  function withTx(existing: { id: string; isDefault: boolean } | null) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      address: {
        findFirst: jest.fn().mockResolvedValue(existing),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ id: 'addr-new' }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const none = {} as never;
    const svc = new GuestCheckoutService(prisma as never, none, none, none, none, none, none, none);
    const addressFor = (svc as unknown as { addressFor: (u: string, a: typeof ADDRESS) => Promise<string> }).addressFor.bind(svc);
    return { tx, addressFor };
  }

  it('A → B → A: dòng A cũ được đặt lại làm mặc định, các dòng khác bỏ mặc định (giỏ tính phí theo A như trang thanh toán)', async () => {
    const { tx, addressFor } = withTx({ id: 'addr-a', isDefault: false });
    expect(await addressFor('u-guest', ADDRESS)).toBe('addr-a');
    expect(tx.address.updateMany).toHaveBeenCalledWith({ where: { userId: 'u-guest', id: { not: 'addr-a' } }, data: { isDefault: false } });
    expect(tx.address.update).toHaveBeenCalledWith({ where: { id: 'addr-a' }, data: { isDefault: true } });
    expect(tx.address.create).not.toHaveBeenCalled();
  });

  it('gửi lại đúng địa chỉ đang là mặc định: không ghi gì thêm', async () => {
    const { tx, addressFor } = withTx({ id: 'addr-a', isDefault: true });
    expect(await addressFor('u-guest', ADDRESS)).toBe('addr-a');
    expect(tx.address.updateMany).not.toHaveBeenCalled();
    expect(tx.address.update).not.toHaveBeenCalled();
  });
});

describe('DTO: địa chỉ tuỳ chọn khi báo giá, bắt buộc khi đặt đơn', () => {
  it('báo giá chỉ có dòng giỏ là hợp lệ; địa chỉ gửi kèm vẫn được kiểm', async () => {
    expect(await validate(plainToInstance(GuestQuoteDto, { lines: LINES }))).toHaveLength(0);
    expect(await validate(plainToInstance(GuestQuoteDto, { lines: LINES, address: ADDRESS }))).toHaveLength(0);
    const bad = await validate(plainToInstance(GuestQuoteDto, { lines: LINES, address: { ...ADDRESS, phone: '123' } }));
    expect(bad.map((e) => e.property)).toEqual(['address']);
    expect((await validate(plainToInstance(GuestQuoteDto, { lines: [] }))).map((e) => e.property)).toEqual(['lines']);
  });

  it('đặt đơn thiếu địa chỉ bị từ chối', async () => {
    const body = { lines: LINES, paymentMethod: 'COD', trackingKey: 'K'.repeat(43), fillMs: 20_000 };
    expect((await validate(plainToInstance(GuestPlaceOrderDto, body))).map((e) => e.property)).toContain('address');
    expect(await validate(plainToInstance(GuestPlaceOrderDto, { ...body, address: ADDRESS }))).toHaveLength(0);
  });
});
