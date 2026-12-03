import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { MARKETING_TEMPLATE_CODES, NotificationTemplatesAdminService } from './notification-templates-admin.service';

const TPL = [
  { id: 'nt-confirmed', code: 'ORDER_CONFIRMED', channel: 'ZNS', zaloTemplateId: null, bodyTemplate: 'Đơn {{order_code}} đã xác nhận.' },
  { id: 'nt-shipping', code: 'ORDER_SHIPPING', channel: 'ZNS', zaloTemplateId: '231570', bodyTemplate: 'Đơn {{order_code}} đang giao.' },
  { id: 'nt-streak', code: 'GAME_STREAK', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Giữ lửa chuỗi nhé' },
];

function setup() {
  const update = jest.fn(async ({ where, data }: { where: { code: string }; data: object }) => ({
    ...TPL.find((t) => t.code === where.code)!,
    ...data,
  }));
  const prisma = {
    notificationTemplate: {
      findMany: jest.fn().mockResolvedValue(TPL),
      findUnique: jest.fn(async ({ where }: { where: { code: string } }) => TPL.find((t) => t.code === where.code) ?? null),
      update,
    },
    notificationLog: {
      groupBy: jest.fn().mockResolvedValue([
        { templateCode: 'ORDER_CONFIRMED', channel: 'INAPP', status: 'SENT', _count: { _all: 40 } },
        { templateCode: 'ORDER_SHIPPING', channel: 'ZNS', status: 'SENT', _count: { _all: 12 } },
        { templateCode: 'ORDER_SHIPPING', channel: 'ZNS', status: 'FAILED', _count: { _all: 3 } },
        { templateCode: 'ORDER_SHIPPING', channel: 'ZNS', status: 'RETRYING', _count: { _all: 1 } },
      ]),
    },
    $queryRaw: jest.fn().mockResolvedValue([
      { templateCode: 'ORDER_SHIPPING', error: 'ZNS lỗi -118: user not exist', sentAt: new Date('2026-10-01T00:00:00Z') },
    ]),
  } as unknown as PrismaService;
  return { svc: new NotificationTemplatesAdminService(prisma), update, prisma };
}

describe('NotificationTemplatesAdminService', () => {
  it('liệt kê template kèm trạng thái gửi thật: ZNS thiếu mã mẫu bị đánh dấu, số lượt gửi 30 ngày', async () => {
    const { svc } = setup();
    const rows = await svc.list();
    const byCode = Object.fromEntries(rows.map((r) => [r.code, r]));
    expect(byCode.ORDER_CONFIRMED).toMatchObject({ delivery: 'ZNS_MISSING_TEMPLATE_ID', sent30d: { INAPP: 40, ZNS: 0 } });
    expect(byCode.ORDER_SHIPPING).toMatchObject({ delivery: 'ZNS', sent30d: { INAPP: 0, ZNS: 12 } });
    expect(byCode.GAME_STREAK).toMatchObject({ delivery: 'INAPP' });
    expect(rows[0]!.code).toBe('ORDER_CONFIRMED');
  });

  it('L3-16: lỗi ZNS gần nhất mỗi mẫu lấy bằng DISTINCT ON trong SQL (literal ZNS/FAILED cho partial index), không kéo mọi dòng lỗi về Node', async () => {
    const { svc, prisma } = setup();
    await svc.list(new Date('2026-10-31T00:00:00Z'));
    const call = (prisma.$queryRaw as jest.Mock).mock.calls[0]!;
    const sql = (call[0] as string[]).join('?');
    expect(sql).toContain('DISTINCT ON ("templateCode")');
    expect(sql).toContain(`channel = 'ZNS' AND status = 'FAILED'`);
    expect(sql).toContain('ORDER BY "templateCode", "sentAt" DESC, id DESC');
    expect(call[1]).toEqual(new Date('2026-10-01T00:00:00Z'));
    expect((prisma.notificationLog as unknown as { findMany?: unknown }).findMany).toBeUndefined();
  });

  it('R2-ENGAGE-1: lượt ZNS lỗi không tính vào "đã gửi", admin thấy số lỗi và lý do gần nhất', async () => {
    const { svc } = setup();
    const byCode = Object.fromEntries((await svc.list()).map((r) => [r.code, r]));
    expect(byCode.ORDER_SHIPPING).toMatchObject({
      sent30d: { ZNS: 12 },
      znsFailed30d: 3,
      znsLastError: { text: 'ZNS lỗi -118: user not exist' },
    });
    expect(byCode.GAME_STREAK).toMatchObject({ znsFailed30d: 0, znsLastError: null });
  });

  it('điền mã mẫu ZNS (Zalo đã duyệt) → lưu, chuẩn hoá khoảng trắng', async () => {
    const { svc, update } = setup();
    await svc.update('ORDER_CONFIRMED', { zaloTemplateId: ' 231571 ' });
    expect(update).toHaveBeenCalledWith({ where: { code: 'ORDER_CONFIRMED' }, data: { zaloTemplateId: '231571' } });
  });

  it('chuyển INAPP → ZNS mà chưa có mã mẫu → 400 (ZNS không gửi được, admin tưởng đã bật)', async () => {
    const { svc, update } = setup();
    await expect(svc.update('GAME_STREAK', { channel: 'ZNS' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('chuyển INAPP → ZNS kèm mã mẫu → lưu cả hai', async () => {
    const { svc, update } = setup();
    await svc.update('GAME_STREAK', { channel: 'ZNS', zaloTemplateId: '555001' });
    expect(update).toHaveBeenCalledWith({ where: { code: 'GAME_STREAK' }, data: { channel: 'ZNS', zaloTemplateId: '555001' } });
  });

  it('xoá mã mẫu của template đang ZNS → 400; chuyển về INAPP thì xoá được', async () => {
    const { svc, update } = setup();
    await expect(svc.update('ORDER_SHIPPING', { zaloTemplateId: '' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.update('ORDER_SHIPPING', { channel: 'INAPP', zaloTemplateId: '' });
    expect(update).toHaveBeenCalledWith({ where: { code: 'ORDER_SHIPPING' }, data: { channel: 'INAPP', zaloTemplateId: null } });
  });

  it('mã mẫu không phải dãy số → 400', async () => {
    const { svc } = setup();
    await expect(svc.update('ORDER_CONFIRMED', { zaloTemplateId: 'abc-1' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('nội dung gõ dấu dạng tổ hợp (NFD, vd bàn phím macOS) → lưu dạng NFC như seed và migration', async () => {
    const { svc, update } = setup();
    const nfd = 'Hoá đơn {{order_code}} đã xong.'.normalize('NFD');
    expect(nfd).not.toBe(nfd.normalize('NFC'));
    await svc.update('ORDER_CONFIRMED', { bodyTemplate: ` ${nfd} ` });
    expect(update).toHaveBeenCalledWith({ where: { code: 'ORDER_CONFIRMED' }, data: { bodyTemplate: 'Hoá đơn {{order_code}} đã xong.' } });
  });

  it('biến không thuộc mẫu → 400 nêu biến sai và biến dùng được; không ghi gì', async () => {
    const { svc, update } = setup();
    await expect(svc.update('ORDER_CONFIRMED', { bodyTemplate: 'Tặng mã {{code}}' })).rejects.toThrow('{{order_code}}');
    await expect(svc.update('ORDER_CONFIRMED', { bodyTemplate: 'Đơn {{ order_code }} xong' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update('ORDER_CONFIRMED', { bodyTemplate: 'Đơn {order_code} xong' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('biến đúng của mẫu → lưu; mẫu ngoài bảng biến (GAME_STREAK) không bị kiểm biến', async () => {
    const { svc, update } = setup();
    await svc.update('ORDER_CONFIRMED', { bodyTemplate: 'Đơn {{order_code}} đã nhận, cảm ơn bạn.' });
    await svc.update('GAME_STREAK', { bodyTemplate: 'Chuỗi {{bat_ky}} ngày' });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('danh sách trả biến dùng được kèm tên gọi dễ hiểu', async () => {
    const { svc } = setup();
    const rows = await svc.list();
    const order = rows.find((r) => r.code === 'ORDER_CONFIRMED')!;
    expect(order.variables).toEqual([
      { key: 'order_code', label: 'mã đơn hàng' },
      { key: 'payment_note', label: 'câu báo đã nhận đủ thanh toán (rỗng với đơn COD)' },
    ]);
    expect(rows.find((r) => r.code === 'GAME_STREAK')!.variables).toBeNull();
  });

  it('nội dung trống → 400; template không tồn tại → 404', async () => {
    const { svc } = setup();
    await expect(svc.update('ORDER_CONFIRMED', { bodyTemplate: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update('NOPE', { bodyTemplate: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('NotificationTemplatesAdminService — nhân viên Marketing (D1-05)', () => {
  const rows = [
    { id: 'nt-flash', code: 'FLASH_STARTING', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Flash sale sắp mở' },
    { id: 'nt-paid', code: 'MERCHANT_PAYOUT_CREATED_TO_TUBU', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Chuyển {{amount}}' },
    { id: 'nt-cart', code: 'CART_ABANDONED', channel: 'ZNS', zaloTemplateId: null, bodyTemplate: 'Giỏ hàng còn chờ bạn' },
  ];
  function staffSetup(env: { oaId?: string; miniapp?: string } = {}) {
    const update = jest.fn(async ({ where, data }: { where: { code: string }; data: object }) => ({
      ...rows.find((t) => t.code === where.code)!,
      ...data,
    }));
    const prisma = {
      notificationTemplate: {
        findMany: jest.fn().mockResolvedValue(rows),
        findUnique: jest.fn(async ({ where }: { where: { code: string } }) => rows.find((t) => t.code === where.code) ?? null),
        update,
      },
      notificationLog: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const config = { get: jest.fn((k: string) => (k === 'ZALO_OA_ID' ? env.oaId : undefined)) };
    const sys = { get: jest.fn(async (k: string, fb: unknown) => (k === 'app.miniapp_base_url' ? (env.miniapp ?? fb) : fb)) };
    return { svc: new NotificationTemplatesAdminService(prisma, config as never, sys as never), update };
  }
  const staff = { id: 's1', staff: true };

  it.each([
    'Chuyển khoản vào 0123456789 để nhận quà',
    'STK 1903 1234 5678 Techcombank',
    'Gọi 0912.345.678 nhận quà',
    'STK 0912-345-678',
    '0912,345,678',
    'Gọi ０９１２３４５６７８',
    'Số 09_12/34 5.678',
    'Xem https://tubutree.com/?stk=0123456789',
  ])('nhân viên ghi dãy từ 8 chữ số (STK, SĐT) → 400 nói rõ: %s', async (body) => {
    const { svc, update } = staffSetup();
    await expect(svc.update('FLASH_STARTING', { bodyTemplate: body }, staff)).rejects.toThrow('8 chữ số');
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    'Xem tại http://tubu-sale.xyz/qua',
    'Vào www.tubu-sale.xyz nhận quà',
    'Nhắn zalo.me/0912345678 để nhận',
    'Theo dõi https://zalo.me/9999 nha',
    'Ưu đãi https://tubutree.com.khuyenmai.xyz/km',
    'Thanh toán https://evil.io\\.tubutree.com/pay',
    'Nhận quà bit.ly/abc',
    'Vào evil.io/pay',
    'Vào evil.io nhận quà',
    'Xem tubu-sale.shop.',
    'Vào https://tubutree.com@evil.io/pay',
    'Xem ｂｉｔ．ｌｙ/abc',
  ])('nhân viên chèn link ngoài tubutree / OA của shop → 400: %s', async (body) => {
    const { svc, update } = staffSetup({ oaId: '1234567890123', miniapp: 'https://zalo.me/s/555' });
    await expect(svc.update('FLASH_STARTING', { bodyTemplate: body }, staff)).rejects.toThrow('link');
    expect(update).not.toHaveBeenCalled();
  });

  it('biến không thuộc mẫu bị chặn cả với nhân viên: mẫu flash sale không có {{order_code}}', async () => {
    const { svc, update } = staffSetup();
    await expect(svc.update('FLASH_STARTING', { bodyTemplate: 'Flash {{order_code}}' }, staff)).rejects.toThrow('{{product}}');
    expect(update).not.toHaveBeenCalled();
  });

  it('link tubutree, OA và Mini App của shop, số tiền thường, biến {{...}} → được', async () => {
    const { svc, update } = staffSetup({ oaId: '1234567890123', miniapp: 'https://zalo.me/s/555' });
    const body =
      'Flash sale giảm 1.500.000đ cho {{product}} tại https://tubutree.com/flash, www.tubutree.vn, zalo.me/1234567890123 hoặc https://zalo.me/s/555/?p=1';
    await svc.update('FLASH_STARTING', { bodyTemplate: body }, staff);
    expect(update).toHaveBeenCalled();
  });

  it.each([
    'Giảm 50% cho đơn từ 199.000đ, tối đa 30k',
    'Giờ vàng 12h-14h, còn 3 suất. Mua tại tubutree.com/flash nhé',
    'Giảm {{product}} hết hạn hôm nay',
    'Giao nhanh nội thành Tp.HCM và Hà Nội, v.v.',
    'Ghé shop.tubutree.com/an hoặc https://app.tubutree.vn/s/an?ref=abc',
  ])('nội dung hợp lệ không bị chặn nhầm: %s', async (body) => {
    const { svc, update } = staffSetup({ oaId: '1234567890123', miniapp: 'https://zalo.me/s/555' });
    await svc.update('FLASH_STARTING', { bodyTemplate: body }, staff);
    expect(update).toHaveBeenCalled();
  });

  it('quản trị viên không bị lọc nội dung', async () => {
    const { svc, update } = staffSetup();
    await svc.update('MERCHANT_PAYOUT_CREATED_TO_TUBU', { bodyTemplate: 'Chuyển {{amount}} vào STK 0071000123456 Vietcombank' }, { id: 'a1', staff: false });
    expect(update).toHaveBeenCalled();
  });

  it('mẫu ZNS chưa có mã mẫu: nhân viên chỉ sửa nội dung → lưu được (không bắt nhập mã mẫu họ không được đổi)', async () => {
    const { svc, update } = staffSetup();
    await svc.update('CART_ABANDONED', { channel: 'ZNS', zaloTemplateId: null, bodyTemplate: 'Giỏ hàng còn 2 món đang chờ' }, staff);
    expect(update).toHaveBeenCalledWith({ where: { code: 'CART_ABANDONED' }, data: expect.objectContaining({ bodyTemplate: 'Giỏ hàng còn 2 món đang chờ' }) });
  });

  it('danh sách đánh dấu mẫu nhân viên sửa được: chỉ mẫu khuyến mãi / tương tác', async () => {
    const { svc } = staffSetup();
    const list = await svc.list();
    expect(Object.fromEntries(list.map((t) => [t.code, t.staffEditable]))).toEqual({
      FLASH_STARTING: true,
      MERCHANT_PAYOUT_CREATED_TO_TUBU: false,
      CART_ABANDONED: true,
    });
  });

  it('nhân viên sửa nội dung mẫu khuyến mãi được', async () => {
    const { svc, update } = staffSetup();
    await svc.update('FLASH_STARTING', { channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Flash sale 20h' }, staff);
    expect(update).toHaveBeenCalledWith({ where: { code: 'FLASH_STARTING' }, data: expect.objectContaining({ bodyTemplate: 'Flash sale 20h' }) });
  });

  it('nhân viên không sửa được mẫu giao dịch/tiền (giả lời Tubu đòi chuyển khoản)', async () => {
    const { svc, update } = staffSetup();
    await expect(svc.update('MERCHANT_PAYOUT_CREATED_TO_TUBU', { bodyTemplate: 'Chuyển vào STK 123' }, staff)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('nhân viên không đổi kênh gửi / mã mẫu ZNS (tốn phí mỗi tin)', async () => {
    const { svc, update } = staffSetup();
    await expect(svc.update('FLASH_STARTING', { channel: 'ZNS', zaloTemplateId: '555001' }, staff)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.update('FLASH_STARTING', { zaloTemplateId: '555001' }, staff)).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('quản trị viên vẫn sửa được mọi mẫu', async () => {
    const { svc, update } = staffSetup();
    await svc.update('MERCHANT_PAYOUT_CREATED_TO_TUBU', { bodyTemplate: 'Chuyển {{amount}} cho Tubu' }, { id: 'a1', staff: false });
    expect(update).toHaveBeenCalled();
  });

  it('danh sách mẫu nhân viên sửa được không chứa mẫu đơn hàng / tiền / đối tác / vận hành', () => {
    const transactional = /^(ORDER_|INVOICE_|OPS_|RETURN_|REFUND_|CASHBACK_|SUBSCRIPTION_|REFERRAL_|DEALER_|COMMISSION_|MERCHANT_|REFILL_|XU_|ACCOUNT_)/;
    expect([...MARKETING_TEMPLATE_CODES].filter((c) => transactional.test(c))).toEqual([]);
  });
});

describe('NotificationTemplatesAdminService.list — nhắc hạ hạng gửi ZNS bằng khoá cấu hình riêng (NTF-01)', () => {
  const tier = { id: 'nt-tier', code: 'TIER_DROP_NOTICE', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Hạng {{tier}} sắp hết hạn' };
  const build = (znsKey: unknown, row: object = tier) => {
    const prisma = {
      notificationTemplate: { findMany: jest.fn().mockResolvedValue([row]) },
      notificationLog: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const sys = { get: jest.fn(async (k: string, fb: unknown) => (k === 'loyalty.tier_drop_zns_template_id' ? znsKey : fb)) };
    return new NotificationTemplatesAdminService(prisma, undefined, sys as never);
  };

  it('đã điền mã ZNS ở khoá loyalty.* → hiện "ZNS" dù mẫu ở kênh Trong app', async () => {
    expect((await build('123456').list())[0]!.delivery).toBe('ZNS');
  });

  it('nói rõ mã ZNS lấy từ khoá cấu hình nào; mẫu khác và khoá trống thì không', async () => {
    expect((await build('123456').list())[0]!.znsConfigKey).toBe('loyalty.tier_drop_zns_template_id');
    expect((await build('').list())[0]!.znsConfigKey).toBeNull();
  });

  it('mẫu ZNS đã có mã riêng: tin thật gửi bằng mã của mẫu, nên không chỉ sang khoá cấu hình', async () => {
    const own = { ...tier, channel: 'ZNS', zaloTemplateId: '999' };
    const row = (await build('123456', own).list())[0]!;
    expect(row.znsConfigKey).toBeNull();
    expect(row.delivery).toBe('ZNS');
  });

  it.each([[''], ['abc'], [undefined]])('khoá trống/sai (%p) → vẫn "Chỉ trong app"', async (key) => {
    expect((await build(key).list())[0]!.delivery).toBe('INAPP');
  });
});

describe('NotificationTemplatesAdminService.previewAll (W133: xem trước mọi tin gửi khách, chỉ đọc)', () => {
  const mk = (rows: { id: string; code: string; channel: string; zaloTemplateId: string | null; bodyTemplate: string }[]) => {
    const findMany = jest.fn().mockResolvedValue(rows);
    const prisma = { notificationTemplate: { findMany } } as unknown as PrismaService;
    return { svc: new NotificationTemplatesAdminService(prisma), findMany };
  };

  it('dựng chữ bằng giá trị giả cho từng mẫu trong bảng, kèm thư xác nhận đơn (2 bản) và thư mã đăng nhập', async () => {
    const { svc } = mk([
      { id: 'a', code: 'ORDER_CONFIRMED', channel: 'ZNS', zaloTemplateId: null, bodyTemplate: 'Đơn {{order_code}} đã được xác nhận.{{payment_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿' },
    ]);
    const r = await svc.previewAll();
    const tpl = r.items.find((i) => i.kind === 'template')!;
    expect(tpl.text).toContain('Đơn TB20261204001 đã được xác nhận. Tubu Tree đã nhận đủ thanh toán.');
    expect(tpl.problems).toEqual([]);
    const emails = r.items.filter((i) => i.kind === 'email');
    expect(emails.map((e) => e.code)).toEqual(['ORDER_CONFIRM_EMAIL (đơn COD vừa đặt)', 'ORDER_CONFIRM_EMAIL (đã nhận đủ tiền)', 'EMAIL_OTP (mã đăng nhập)']);
    expect(emails[0]!.subject).toBe('Tubu Tree xác nhận đơn TB20261204001');
    expect(emails[2]!.subject).toContain('123456');
    expect(r.summary).toEqual({ total: 4, withProblems: r.items.filter((i) => i.problems.length > 0).length });
  });

  it('mẫu admin gõ sai (biến không điền được, ngoặc đơn) được gắn vấn đề và đếm vào tổng', async () => {
    const { svc } = mk([
      { id: 'b', code: 'ORDER_SHIPPING', channel: 'ZNS', zaloTemplateId: '1', bodyTemplate: 'Đơn {{order_code}} đang giao, mã {{code}} và {amount}' },
      { id: 'c', code: 'ORDER_DELIVERED', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Đơn {{order_code}} đã giao.' },
    ]);
    const r = await svc.previewAll();
    const bad = r.items.find((i) => i.code === 'ORDER_SHIPPING')!;
    expect(bad.problems.length).toBeGreaterThan(0);
    expect(r.items.find((i) => i.code === 'ORDER_DELIVERED')!.problems).toEqual([]);
    expect(r.summary.withProblems).toBeGreaterThanOrEqual(1);
  });

  it('chỉ đọc: Prisma giả chỉ có notificationTemplate.findMany (mọi lệnh ghi hay đọc bảng khác sẽ ném lỗi), gọi đúng một lần', async () => {
    const { svc, findMany } = mk([]);
    await expect(svc.previewAll()).resolves.toBeDefined();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({ orderBy: { code: 'asc' } });
  });

  it('thư dựng bằng mã không có dữ liệu khách thật: SĐT Zalo mẫu và mã đơn mẫu', async () => {
    const { svc } = mk([]);
    const r = await svc.previewAll();
    const mail = r.items.find((i) => i.code.startsWith('ORDER_CONFIRM_EMAIL'))!;
    expect(mail.text).toContain('TB20261204001');
    expect(mail.text).not.toMatch(/@/);
  });
});
