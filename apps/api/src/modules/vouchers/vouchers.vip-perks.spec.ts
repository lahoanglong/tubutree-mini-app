import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { VouchersService } from './vouchers.service';

type Coupon = { code: string; type: string; value: number; minOrder: number | null; endAt: Date; usedCount: number; isActive: boolean; scopeMeta: { userId: string; reason: string } };

function setup(opts: { config?: Record<string, unknown>; rows?: { id: string; tierId: string | null; m?: number; d?: number }[]; user?: Record<string, unknown> | null } = {}) {
  const store = new Map<string, Coupon>();
  const create = jest.fn(async ({ data }: { data: Omit<Coupon, 'usedCount' | 'isActive'> }) => {
    if (store.has(data.code)) throw Object.assign(new Error('dup'), { code: 'P2002' });
    store.set(data.code, { ...data, usedCount: 0, isActive: true });
    return {};
  });
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValueOnce(opts.rows ?? []).mockResolvedValue([]),
    coupon: { findUnique: jest.fn(async ({ where }: { where: { code: string } }) => store.get(where.code) ?? null), create },
    membershipTier: { findMany: jest.fn().mockResolvedValue([{ id: 'CO_THU', birthdayVoucherAmount: 300000 }, { id: 'LOC_BIEC', birthdayVoucherAmount: 50000 }]) },
    user: {
      findUnique: jest.fn().mockResolvedValue(
        opts.user === undefined ? { role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: '0901234567', zaloId: 'z1', phoneVerifiedAt: new Date() } : opts.user,
      ),
    },
  } as unknown as PrismaService;
  const values: Record<string, unknown> = {
    'shipping.free_threshold': 300000,
    'shipping.tier_freeship_overrides': { LOC_BIEC: 99000, DAI_THU: 0, CO_THU: 0 },
    ...opts.config,
  };
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k in values ? values[k] : fb)) } as unknown as SystemConfigService;
  const notifySafe = jest.fn().mockResolvedValue(undefined);
  const svc = new VouchersService(prisma, config, { notifySafe } as unknown as NotificationsService);
  return { svc, store, create, notifySafe };
}

const ON = { 'loyalty.vip_perks_enabled': true };

describe('birthdayVouchers + mã freeship đặc quyền', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-11-14T18:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('cờ tắt: chỉ mã sinh nhật như cũ, mẫu BIRTHDAY_VOUCHER', async () => {
    const { svc, store, notifySafe } = setup({ rows: [{ id: 'u1', tierId: 'LOC_BIEC', m: 11, d: 15 }] });
    await svc.birthdayVouchers();
    expect([...store.keys()]).toEqual(['BIRTHDAY-2026-11-U1']);
    expect(notifySafe).toHaveBeenCalledWith('u1', 'BIRTHDAY_VOUCHER', expect.not.objectContaining({ companion_code: expect.anything() }));
  });

  it('cờ bật, hạng còn ngưỡng freeship: thêm mã FREESHIP, MỘT tin mang cả hai mã', async () => {
    const { svc, store, notifySafe } = setup({ config: ON, rows: [{ id: 'u1', tierId: 'LOC_BIEC', m: 11, d: 15 }] });
    await svc.birthdayVouchers();
    expect(store.get('BDAYSHIP-2026-11-U1')).toMatchObject({ type: 'FREESHIP', value: 0 });
    expect(store.get('BIRTHDAY-2026-11-U1')).toMatchObject({ type: 'AMOUNT', value: 50000 });
    expect(notifySafe).toHaveBeenCalledTimes(1);
    expect(notifySafe).toHaveBeenCalledWith('u1', 'BIRTHDAY_VOUCHER_FREESHIP', expect.objectContaining({ code: 'BIRTHDAY-2026-11-U1', companion_code: 'BDAYSHIP-2026-11-U1' }));
  });

  it('cờ bật, hạng đã freeship mọi đơn (Cổ Thụ): không thêm mã freeship thừa', async () => {
    const { svc, store } = setup({ config: ON, rows: [{ id: 'u1', tierId: 'CO_THU', m: 11, d: 15 }] });
    await svc.birthdayVouchers();
    expect([...store.keys()]).toEqual(['BIRTHDAY-2026-11-U1']);
  });

  it('quét bù: sinh nhật 13/11 lỡ lượt hôm đó vẫn được cấp đúng kỳ tháng 11', async () => {
    const { svc, store } = setup({ rows: [{ id: 'u2', tierId: null, m: 11, d: 13 }] });
    await svc.birthdayVouchers();
    expect(store.has('BIRTHDAY-2026-11-U2')).toBe(true);
  });

  it('chạy lại khi mã freeship đã có từ lượt lỗi trước: dùng lại, không lỗi, vẫn một tin', async () => {
    const { svc, store, notifySafe } = setup({ config: ON, rows: [{ id: 'u1', tierId: null, m: 11, d: 15 }] });
    store.set('BDAYSHIP-2026-11-U1', { code: 'BDAYSHIP-2026-11-U1', type: 'FREESHIP', value: 0, minOrder: null, endAt: new Date('2027-01-01'), usedCount: 0, isActive: true, scopeMeta: { userId: 'u1', reason: 'x' } });
    await svc.birthdayVouchers();
    expect(store.has('BIRTHDAY-2026-11-U1')).toBe(true);
    expect(notifySafe).toHaveBeenCalledTimes(1);
  });
});

describe('grantTierUpgradeGift', () => {
  it('đang tạm ngưng: tin quà bị chặn nên trả false, nơi gọi còn gửi tin chúc mừng lên hạng', async () => {
    const { svc } = setup({ config: { 'loyalty.vip_perks_enabled': true, 'checkout.ordering_paused': true } });
    expect(await svc.grantTierUpgradeGift('u1', { id: 'LOC_BIEC', name: 'Lộc Biếc' })).toBe(false);
  });

  it('cờ tắt: không cấp', async () => {
    const { svc, create } = setup();
    expect(await svc.grantTierUpgradeGift('u1', { id: 'DAI_THU', name: 'Đại Thụ' })).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('cờ bật: cấp mã theo cấu hình, một lần mỗi hạng trong đời tài khoản', async () => {
    const { svc, store, notifySafe } = setup({ config: ON });
    expect(await svc.grantTierUpgradeGift('u1', { id: 'DAI_THU', name: 'Đại Thụ' })).toBe(true);
    expect(store.get('TIERUP-DAI_THU-U1')).toMatchObject({ type: 'AMOUNT', value: 50000, minOrder: 300000 });
    expect(notifySafe).toHaveBeenCalledWith('u1', 'TIER_UPGRADE_GIFT', expect.objectContaining({ tier: 'Đại Thụ', gift: 'mã giảm 50.000đ cho đơn từ 300.000đ' }));
    expect(await svc.grantTierUpgradeGift('u1', { id: 'DAI_THU', name: 'Đại Thụ' })).toBe(false);
    expect(store.size).toBe(1);
  });

  it('tin quà gửi lỗi: mã vẫn cấp nhưng trả false để nơi gọi gửi tin chúc mừng thay thế', async () => {
    const { svc, store, notifySafe } = setup({ config: ON });
    notifySafe.mockResolvedValueOnce(false);
    expect(await svc.grantTierUpgradeGift('u1', { id: 'LOC_BIEC', name: 'Lộc Biếc' })).toBe(false);
    expect(store.has('TIERUP-LOC_BIEC-U1')).toBe(true);
  });

  it('hạng không có quà trong cấu hình hay cấu hình hỏng: không cấp', async () => {
    const { svc } = setup({ config: { ...ON, 'loyalty.tier_upgrade_gifts': { DAI_THU: { type: 'PERCENT', value: 10, validDays: 30 } } } });
    expect(await svc.grantTierUpgradeGift('u1', { id: 'DAI_THU', name: 'Đại Thụ' })).toBe(false);
    expect(await svc.grantTierUpgradeGift('u1', { id: 'MAM_XANH', name: 'Mầm Xanh' })).toBe(false);
  });

  it.each([
    ['nhân viên', { role: 'STAFF', isBlocked: false, mergedIntoId: null, phone: '0901234567', zaloId: 'z', phoneVerifiedAt: null }],
    ['tài khoản bị khoá', { role: 'CUSTOMER', isBlocked: true, mergedIntoId: null, phone: '0901234567', zaloId: 'z', phoneVerifiedAt: null }],
    ['tài khoản đã gộp', { role: 'CUSTOMER', isBlocked: false, mergedIntoId: 'u9', phone: '0901234567', zaloId: 'z', phoneVerifiedAt: null }],
    ['khách vãng lai', { role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: null, zaloId: 'guest_dev', phoneVerifiedAt: null }],
  ])('%s: không cấp', async (_label, user) => {
    const { svc, create } = setup({ config: ON, user });
    expect(await svc.grantTierUpgradeGift('u1', { id: 'LOC_BIEC', name: 'Lộc Biếc' })).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('birthdayGiftStatus', () => {
  const now = new Date('2026-12-21T03:00:00Z');
  const REAL = { role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: '0901234567', zaloId: 'z1', phoneVerifiedAt: null };

  it('sinh nhật vừa qua trong cửa sổ quét bù, chưa có mã: vẫn là quà năm nay (lượt 01:00 kế tiếp cấp)', async () => {
    const { svc } = setup({ config: ON });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-12-19'), tierId: null }, null, now)).toMatchObject({ status: 'UPCOMING', year: 2026, month: 12, day: 19 });
  });

  it('mã năm nay đã dùng ngay trong ngày sinh nhật: sang năm sau, không hứa lại quà đã nhận', async () => {
    const { svc, store } = setup({ config: ON });
    store.set('BIRTHDAY-2026-12-U1', { code: 'BIRTHDAY-2026-12-U1', type: 'AMOUNT', value: 1, minOrder: null, endAt: new Date('2027-01-20'), usedCount: 1, isActive: true, scopeMeta: { userId: 'u1', reason: 'x' } });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-12-21'), tierId: null }, null, now)).toMatchObject({ status: 'UPCOMING', year: 2027, month: 12, day: 21 });
  });

  it('cờ tắt: null', async () => {
    const { svc } = setup();
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: null, tierId: null }, null, now)).toBeNull();
  });

  it.each([
    ['Email chưa xác minh SĐT', { zaloId: 'email_x', phone: null, phoneVerifiedAt: null }],
    ['khách vãng lai', { zaloId: 'guest_dev', phone: null, phoneVerifiedAt: null }],
    ['nhân viên', { role: 'STAFF' }],
    ['tài khoản bị khoá', { isBlocked: true }],
    ['tài khoản đã gộp', { mergedIntoId: 'u9' }],
  ])('%s: không hiện dòng (lượt quét không bao giờ cấp cho tài khoản này)', async (_label, over) => {
    const { svc } = setup({ config: ON });
    const user = { id: 'u1', dob: null, tierId: null, role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: '0901234567', zaloId: 'z1', phoneVerifiedAt: null, ...over };
    expect(await svc.birthdayGiftStatus(user, null, now)).toBeNull();
  });

  it('chưa có ngày sinh: NEED_DOB', async () => {
    const { svc } = setup({ config: ON });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: null, tierId: null }, null, now)).toEqual({ status: 'NEED_DOB' });
  });

  it('sinh nhật đã qua năm nay: UPCOMING năm sau, kèm mức quà và freeship theo hạng', async () => {
    const { svc } = setup({ config: ON });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-03-05'), tierId: 'CO_THU' }, 300000, now)).toEqual({
      status: 'UPCOMING', year: 2027, month: 3, day: 5, amount: 300000, freeship: false,
    });
  });

  it('sinh nhật sắp tới trong năm, chưa hạng: mức mặc định, có freeship', async () => {
    const { svc } = setup({ config: ON });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-12-30'), tierId: null }, null, now)).toEqual({
      status: 'UPCOMING', year: 2026, month: 12, day: 30, amount: 50000, freeship: true,
    });
  });

  it('đã có mã năm nay còn hạn chưa dùng: READY kèm mã freeship', async () => {
    const { svc, store } = setup({ config: ON });
    const base = { type: 'AMOUNT', value: 50000, minOrder: null, endAt: new Date('2027-01-10T16:59:59Z'), usedCount: 0, isActive: true, scopeMeta: { userId: 'u1', reason: 'x' } };
    store.set('BIRTHDAY-2026-12-U1', { ...base, code: 'BIRTHDAY-2026-12-U1' });
    store.set('BDAYSHIP-2026-12-U1', { ...base, code: 'BDAYSHIP-2026-12-U1', type: 'FREESHIP' });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-12-12'), tierId: null }, null, now)).toEqual({
      status: 'READY', code: 'BIRTHDAY-2026-12-U1', expiresAt: '2027-01-10T16:59:59.000Z', shipCode: 'BDAYSHIP-2026-12-U1',
    });
  });

  it('mã năm nay đã dùng: quay về UPCOMING năm sau', async () => {
    const { svc, store } = setup({ config: ON });
    store.set('BIRTHDAY-2026-12-U1', { code: 'BIRTHDAY-2026-12-U1', type: 'AMOUNT', value: 1, minOrder: null, endAt: new Date('2027-01-10'), usedCount: 1, isActive: true, scopeMeta: { userId: 'u1', reason: 'x' } });
    expect(await svc.birthdayGiftStatus({ ...REAL, id: 'u1', dob: new Date('1990-12-12'), tierId: null }, null, now)).toMatchObject({ status: 'UPCOMING', year: 2027, month: 12, day: 12 });
  });
});
