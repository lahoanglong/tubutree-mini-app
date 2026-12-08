import { grantReferralVoucher } from './referral-voucher';
import { readViralRules, REFERRAL_VOUCHER_CODE_KEY, REFERRAL_VOUCHER_CODE_RE } from './viral-config';

const NOW = new Date('2026-12-08T05:00:00.000Z');
const DAY = 86_400_000;
const coupon = (over: Record<string, unknown> = {}) => ({
  id: 'cp1', scope: 'CLAIM', isActive: true, startAt: new Date(NOW.getTime() - DAY), endAt: new Date(NOW.getTime() + 30 * DAY), usageLimit: null, ...over,
});

function db(found: Record<string, unknown> | null) {
  const claims: { couponId: string; userId: string }[] = [];
  return {
    claims,
    prisma: {
      coupon: { findUnique: jest.fn(async () => found) },
      couponClaim: {
        createMany: jest.fn(async ({ data }: { data: { couponId: string; userId: string }[] }) => {
          let count = 0;
          for (const d of data) {
            if (claims.some((c) => c.couponId === d.couponId && c.userId === d.userId)) continue;
            claims.push(d);
            count += 1;
          }
          return { count };
        }),
      },
    } as never,
  };
}

/** Voucher giới thiệu: mã CLAIM vào ví cả người mời và bạn được mời, mỗi người một dòng, không bao giờ ném vì cấu hình sai. */
describe('grantReferralVoucher', () => {
  it('mã CLAIM còn hạn, không tổng lượt: cả hai nhận một dòng', async () => {
    const d = db(coupon());
    await expect(grantReferralVoucher(d.prisma, 'BANBE', NOW, ['r1', 'f1'])).resolves.toEqual({ status: 'GRANTED', code: 'BANBE', claimed: 2 });
    expect(d.claims).toEqual([{ couponId: 'cp1', userId: 'r1' }, { couponId: 'cp1', userId: 'f1' }]);
  });

  it('chạy lại (đơn lật trạng thái, cron) không nhận hai lần', async () => {
    const d = db(coupon());
    await grantReferralVoucher(d.prisma, 'BANBE', NOW, ['r1', 'f1']);
    await expect(grantReferralVoucher(d.prisma, 'BANBE', NOW, ['r1', 'f1'])).resolves.toMatchObject({ status: 'GRANTED', claimed: 0 });
    expect(d.claims).toHaveLength(2);
  });

  it('người mời và bạn trùng id (dữ liệu hỏng) chỉ một dòng', async () => {
    const d = db(coupon());
    await expect(grantReferralVoucher(d.prisma, 'BANBE', NOW, ['r1', 'r1'])).resolves.toMatchObject({ claimed: 1 });
  });

  it('mã không tồn tại: bỏ qua, không ghi gì', async () => {
    const d = db(null);
    await expect(grantReferralVoucher(d.prisma, 'KHONGCO', NOW, ['r1', 'f1'])).resolves.toEqual({ status: 'SKIPPED', reason: 'NOT_FOUND' });
    expect(d.claims).toHaveLength(0);
  });

  it.each([
    ['mã không phải CLAIM (PUBLIC, TIER…)', { scope: 'PUBLIC' }, 'NOT_CLAIMABLE'],
    ['mã đã tắt', { isActive: false }, 'NOT_CLAIMABLE'],
    ['mã chưa tới ngày', { startAt: new Date(NOW.getTime() + DAY) }, 'EXPIRED'],
    ['mã đã hết hạn (đúng mốc endAt cũng hết)', { endAt: NOW }, 'EXPIRED'],
    ['mã có tổng lượt (cần khoá đếm riêng, không cấp vượt trần)', { usageLimit: 100 }, 'LIMITED'],
  ])('%s: bỏ qua, không ghi gì', async (_n, over, reason) => {
    const d = db(coupon(over));
    await expect(grantReferralVoucher(d.prisma, 'BANBE', NOW, ['r1', 'f1'])).resolves.toEqual({ status: 'SKIPPED', reason });
    expect(d.claims).toHaveLength(0);
  });
});

describe('readViralRules: voucherCode', () => {
  const rules = (v: unknown) => readViralRules({ get: async <T,>(k: string, fb?: T) => (k === REFERRAL_VOUCHER_CODE_KEY ? (v as T) : (fb as T)) });

  it('mặc định tắt (null): rỗng, thiếu, không phải chuỗi', async () => {
    for (const v of ['', '  ', undefined, null, 5, true, {}]) expect((await rules(v)).voucherCode).toBeNull();
  });

  it('mã hợp lệ được cắt khoảng trắng và đổi chữ hoa', async () => {
    expect((await rules(' banbe-12 ')).voucherCode).toBe('BANBE-12');
  });

  it('mã sai khuôn (ngắn, dài, ký tự lạ, có dấu cách giữa) thì tắt chứ không ném', async () => {
    for (const v of ['ab', 'x'.repeat(41), 'BAN BE', 'MÃ-BẠN', 'a/b']) expect((await rules(v)).voucherCode).toBeNull();
  });

  it('khuôn mã khớp luật lưu của quản trị: 3–40 ký tự chữ, số, _ và -', () => {
    expect(REFERRAL_VOUCHER_CODE_RE.test('abc')).toBe(true);
    expect(REFERRAL_VOUCHER_CODE_RE.test('a'.repeat(40))).toBe(true);
    expect(REFERRAL_VOUCHER_CODE_RE.test('a'.repeat(41))).toBe(false);
  });
});
