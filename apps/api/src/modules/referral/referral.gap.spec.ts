import type { PrismaClient } from '@prisma/client';
import { FIRST_ORDER_IP_WINDOW_MS, addressKey, firstOrderBlockReason, vnMonthStart, type FirstOrderFraudInput } from './first-order-guard';
import { readViralRules, REFERRAL_FIRST_ORDER_MIN_DEFAULT, REFERRAL_FIRST_ORDER_POINTS_DEFAULT, REFERRAL_MONTHLY_CAP_DEFAULT } from './viral-config';
import { REFERRAL_SHARE_EVENT, referralShareStats } from './share-stats';

/**
 * Khoảng trống test của vòng giới thiệu (điểm thưởng): thứ tự ưu tiên các luật chống tự mời, biên 24 giờ, số điện thoại ngắn, khoá địa chỉ,
 * đọc cấu hình viral với số hỏng, thống kê lượt bấm chia sẻ. Luồng thưởng/thu hồi đã có ở first-order-reward.spec.ts và race-spec.
 */
const at = new Date('2026-11-19T10:00:00.000Z');
const addr = (over: Record<string, unknown> = {}) => ({ phone: '0901111111', street: '12 Lê Lợi', ward: 'Phường Bến Nghé', wardCode: '26734', district: 'Quận 1', province: 'TP.HCM', ...over });

function input(over: { referrer?: Partial<FirstOrderFraudInput['referrer']>; referee?: Partial<FirstOrderFraudInput['referee']>; order?: Partial<FirstOrderFraudInput['order']> } = {}): FirstOrderFraudInput {
  return {
    referrer: { id: 'r1', phone: '0901111111', zaloIds: ['zalo-r'], addresses: [addr()], orders: [{ createdAt: at, shippingAddress: addr(), ipHashes: ['ip-r'] }], ...over.referrer },
    referee: { id: 'f1', phone: '0902222222', zaloIds: ['zalo-f'], guestPhone: null, ...over.referee },
    order: { createdAt: at, shippingAddress: addr({ phone: '0902222222', street: '99 Hai Bà Trưng', wardCode: '26737' }), ipHashes: ['ip-f'], ...over.order },
  };
}

describe('firstOrderBlockReason: thứ tự ưu tiên khi nhiều luật cùng chạm', () => {
  const everything = () =>
    input({
      referrer: { id: 'x', phone: '0902222222', zaloIds: ['zalo-f'], addresses: [addr({ phone: '0902222222' })], orders: [{ createdAt: at, shippingAddress: addr({ phone: '0902222222' }), ipHashes: ['ip-f'] }] },
      referee: { id: 'x', phone: '0902222222', zaloIds: ['zalo-f'] },
      order: { shippingAddress: addr({ phone: '0902222222' }), ipHashes: ['ip-f'] },
    });

  it('SELF thắng PHONE; PHONE thắng ZALO; ZALO thắng ADDRESS; ADDRESS thắng IP', () => {
    const all = everything();
    expect(firstOrderBlockReason(all)).toBe('SELF');
    expect(firstOrderBlockReason({ ...all, referee: { ...all.referee, id: 'y' } })).toBe('PHONE');
    expect(firstOrderBlockReason({ ...all, referee: { ...all.referee, id: 'y', phone: '0907777777' }, order: { ...all.order, shippingAddress: addr({ phone: '0907777777' }) } })).toBe('ZALO');
    expect(
      firstOrderBlockReason({ ...all, referee: { ...all.referee, id: 'y', phone: '0907777777', zaloIds: ['zalo-other'] }, order: { ...all.order, shippingAddress: addr({ phone: '0907777777' }) } }),
    ).toBe('ADDRESS');
    expect(
      firstOrderBlockReason({
        ...all,
        referee: { ...all.referee, id: 'y', phone: '0907777777', zaloIds: ['zalo-other'] },
        order: { ...all.order, shippingAddress: addr({ phone: '0907777777', street: '5 Nguyễn Trãi', wardCode: '9' }) },
      }),
    ).toBe('IP');
  });
});

describe('firstOrderBlockReason: biên và dữ liệu xấu', () => {
  it('IP: đúng 24 giờ vẫn chặn (<=), thêm 1 ms thì không; cả hai phía trước và sau đơn', () => {
    const ref = (ms: number) => ({ orders: [{ createdAt: new Date(at.getTime() + ms), shippingAddress: null, ipHashes: ['ip-f'] }] });
    expect(firstOrderBlockReason(input({ referrer: ref(-FIRST_ORDER_IP_WINDOW_MS) }))).toBe('IP');
    expect(firstOrderBlockReason(input({ referrer: ref(FIRST_ORDER_IP_WINDOW_MS) }))).toBe('IP');
    expect(firstOrderBlockReason(input({ referrer: ref(-FIRST_ORDER_IP_WINDOW_MS - 1) }))).toBeNull();
    expect(firstOrderBlockReason(input({ referrer: ref(FIRST_ORDER_IP_WINDOW_MS + 1) }))).toBeNull();
  });

  it('số điện thoại quá ngắn (dưới 9 số) hoặc không phải chuỗi không bao giờ làm trùng', () => {
    const short = input({ referrer: { phone: '12345678' }, referee: { phone: '12345678' } });
    expect(firstOrderBlockReason({ ...short, referrer: { ...short.referrer, addresses: [] } })).toBeNull();
    const weird = input({ referrer: { phone: 123456789 as never }, referee: { phone: 123456789 as never } });
    expect(firstOrderBlockReason({ ...weird, referrer: { ...weird.referrer, addresses: [] } })).toBeNull();
  });

  it('người mời không có SĐT: không so rỗng với rỗng', () => {
    const i = input({ referrer: { phone: null, addresses: [{ phone: null }] }, referee: { phone: null } });
    expect(firstOrderBlockReason({ ...i, order: { ...i.order, shippingAddress: addr({ phone: undefined, street: '99 Hai Bà Trưng', wardCode: '26737' }) } })).toBeNull();
  });

  it('Zalo: chỉ bỏ đuôi _merged_<số>; zaloId khác nhau thật thì không trùng, rỗng không tính', () => {
    expect(firstOrderBlockReason(input({ referrer: { zaloIds: ['abc_merged_1'] }, referee: { zaloIds: ['abc'] } }))).toBe('ZALO');
    expect(firstOrderBlockReason(input({ referrer: { zaloIds: ['abc_merged_x'] }, referee: { zaloIds: ['abc'] } }))).toBeNull();
    expect(firstOrderBlockReason(input({ referrer: { zaloIds: ['', '  ', null] }, referee: { zaloIds: ['', '  ', undefined] } }))).toBeNull();
  });

  it('địa chỉ: cùng đường nhưng khác phường thì không chặn', () => {
    const order = { shippingAddress: addr({ phone: '0902222222', wardCode: '99999' }) };
    expect(firstOrderBlockReason(input({ order }))).toBeNull();
  });
});

describe('addressKey: khoá địa chỉ', () => {
  it('mã phường được ưu tiên hơn tên; không có mã thì ghép tên phường|quận|tỉnh đã gấp', () => {
    expect(addressKey({ street: '12 Lê Lợi', wardCode: ' 26734 ', ward: 'khác' })).toBe('26734#12leloi');
    expect(addressKey({ street: '12 Lê Lợi', ward: 'Phường Bến Nghé', district: 'Quận 1', province: 'TP.HCM' })).toBe('phuongbennghe|quan1|tphcm#12leloi');
    expect(addressKey({ street: '12 Lê Lợi', ward: 'Phường Bến Nghé' })).toBe('phuongbennghe#12leloi');
  });

  it('đường dưới 3 ký tự sau khi gấp, hoặc không có phường, hoặc không phải object: không có khoá', () => {
    expect(addressKey({ street: 'ab', wardCode: '1' })).toBeNull();
    expect(addressKey({ street: '12 Lê Lợi' })).toBeNull();
    expect(addressKey({ street: '12 Lê Lợi', wardCode: '   ' })).toBeNull();
    expect(addressKey(null)).toBeNull();
    expect(addressKey('12 Lê Lợi')).toBeNull();
  });

  it('chữ đ/Đ được gấp thành d', () => {
    expect(addressKey({ street: 'Đường Điện Biên', wardCode: '1' })).toBe('1#duongdienbien');
  });
});

describe('vnMonthStart: biên tháng theo giờ VN', () => {
  it('17:00 UTC ngày cuối tháng đã là tháng sau theo giờ VN; 16:59:59.999 thì chưa', () => {
    expect(vnMonthStart(new Date('2026-11-30T16:59:59.999Z')).toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(vnMonthStart(new Date('2026-11-30T17:00:00.000Z')).toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(vnMonthStart(new Date('2026-12-31T17:00:00.000Z')).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
});

describe('readViralRules', () => {
  const rules = (v: Record<string, unknown>) =>
    readViralRules({ get: async <T>(k: string, d?: T) => (k in v ? v[k] : d) as T });

  it('không cấu hình gì: tắt, dùng số mặc định', async () => {
    expect(await rules({})).toEqual({ enabled: false, points: REFERRAL_FIRST_ORDER_POINTS_DEFAULT, minOrder: REFERRAL_FIRST_ORDER_MIN_DEFAULT, monthlyCap: REFERRAL_MONTHLY_CAP_DEFAULT, spins: 0, voucherCode: null });
  });

  it('chỉ boolean true thật mới bật ("true", 1 thì không)', async () => {
    expect((await rules({ 'growth.referral_viral_enabled': true })).enabled).toBe(true);
    for (const v of ['true', 1, 'yes']) expect((await rules({ 'growth.referral_viral_enabled': v })).enabled).toBe(false);
  });

  it('số hợp lệ được giữ, kể cả 0 và đúng biên trên', async () => {
    expect(await rules({ 'growth.referral_viral_enabled': true, 'growth.referral_first_order_points': 0, 'growth.referral_first_order_min': 0, 'growth.referral_monthly_cap': 0 })).toEqual({ enabled: true, points: 0, minOrder: 0, monthlyCap: 0, spins: 0, voucherCode: null });
    expect(await rules({ 'growth.referral_first_order_points': 10_000, 'growth.referral_first_order_min': 100_000_000, 'growth.referral_monthly_cap': 1_000 })).toMatchObject({ points: 10_000, minOrder: 100_000_000, monthlyCap: 1_000 });
  });

  it('số hỏng (vượt biên, âm, lẻ, chuỗi, null) rơi về mặc định, không ép số', async () => {
    const bad = [10_001, -1, 1.5, '50', null, NaN];
    for (const v of bad) {
      const r = await rules({ 'growth.referral_first_order_points': v });
      expect(r.points).toBe(REFERRAL_FIRST_ORDER_POINTS_DEFAULT);
    }
    expect((await rules({ 'growth.referral_first_order_min': 100_000_001 })).minOrder).toBe(REFERRAL_FIRST_ORDER_MIN_DEFAULT);
    expect((await rules({ 'growth.referral_monthly_cap': 1_001 })).monthlyCap).toBe(REFERRAL_MONTHLY_CAP_DEFAULT);
  });
});

describe('referralShareStats', () => {
  const since = new Date('2026-11-01T00:00:00Z');
  const until = new Date('2026-11-30T00:00:00Z');
  const db = (rows: unknown[]) => {
    const queryRaw = jest.fn().mockResolvedValue(rows);
    return { db: { $queryRaw: queryRaw } as unknown as Pick<PrismaClient, '$queryRaw'>, queryRaw };
  };

  it('gom lượt share và copy (bigint thành số); cách gửi lạ hoặc rỗng bỏ qua; vắng là 0', async () => {
    expect(await referralShareStats(db([{ method: 'share', n: BigInt(7) }, { method: 'copy', n: 3 }, { method: 'sms', n: 99 }, { method: null, n: 5 }]).db, since, until)).toEqual({ share: 7, copy: 3 });
    expect(await referralShareStats(db([]).db, since, until)).toEqual({ share: 0, copy: 0 });
    expect(await referralShareStats(db([{ method: 'copy', n: 2 }]).db, since, until)).toEqual({ share: 0, copy: 2 });
  });

  it('cộng dồn khi cùng cách gửi xuất hiện hai dòng', async () => {
    expect(await referralShareStats(db([{ method: 'share', n: 2 }, { method: 'share', n: 3 }]).db, since, until)).toEqual({ share: 5, copy: 0 });
  });

  it('truy vấn đúng tên sự kiện và khung giờ nhận của máy chủ', async () => {
    const { db: d, queryRaw } = db([]);
    await referralShareStats(d, since, until);
    const params = queryRaw.mock.calls[0]!.slice(1);
    expect(REFERRAL_SHARE_EVENT).toBe('green_card_shared');
    expect(params).toEqual(['green_card_shared', since.toISOString(), until.toISOString()]);
    const sql = (queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toMatch(/e\."receivedAt" >= \?::timestamp/);
    expect(sql).toMatch(/e\."receivedAt" <= \?::timestamp/);
    expect(sql).not.toContain('occurredAt');
  });
});
