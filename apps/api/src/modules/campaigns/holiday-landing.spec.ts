import {
  HOLIDAY_DEFAULT_COUNTDOWN_TO,
  HOLIDAY_LANDING_COUNTDOWN_KEY,
  HOLIDAY_LANDING_COUPON_KEY,
  HOLIDAY_LANDING_ENABLED_KEY,
  HOLIDAY_LANDING_RULES,
  HOLIDAY_WHEEL_FLAG_KEY,
  readHolidayLanding,
} from './holiday-landing';

const NOW = new Date('2026-12-18T03:00:00.000Z');

function make(cfg: Record<string, unknown>, coupon: Record<string, unknown> | null = null) {
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
  const prisma = { coupon: { findUnique: jest.fn(async () => coupon) } };
  return { config, prisma };
}

const live = {
  code: 'NOEL2026',
  type: 'AMOUNT',
  value: 30_000,
  maxDiscount: null,
  minOrder: 299_000,
  startAt: new Date('2026-12-15T00:00:00Z'),
  endAt: new Date('2026-12-25T16:59:59Z'),
  usageLimit: 300,
  usedCount: 10,
  isActive: true,
  scope: 'PUBLIC',
  newCustomerOnly: false,
  batch: null,
  applyTo: null,
};

describe('readHolidayLanding', () => {
  it('mặc định tắt: khoá chưa có hoặc không phải boolean true thì không lộ ngày, mã, và không đọc mã giảm giá', async () => {
    for (const cfg of [{}, { [HOLIDAY_LANDING_ENABLED_KEY]: false }, { [HOLIDAY_LANDING_ENABLED_KEY]: 'true' }, { [HOLIDAY_LANDING_ENABLED_KEY]: 1 }]) {
      const { config, prisma } = make({ ...cfg, [HOLIDAY_LANDING_COUPON_KEY]: 'NOEL2026' }, live);
      expect(await readHolidayLanding(config as never, prisma as never, NOW)).toEqual({ enabled: false, countdownTo: null, coupon: null, wheelEnabled: false });
      expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
    }
  });

  it('bật, chưa đặt mốc: dùng mốc Noel 25/12 23:59:59 giờ VN; mốc hỏng cũng vậy', async () => {
    for (const raw of [undefined, '', '   ', 'sắp tới']) {
      const { config, prisma } = make({ [HOLIDAY_LANDING_ENABLED_KEY]: true, ...(raw === undefined ? {} : { [HOLIDAY_LANDING_COUNTDOWN_KEY]: raw }) });
      expect(await readHolidayLanding(config as never, prisma as never, NOW)).toEqual({ enabled: true, countdownTo: HOLIDAY_DEFAULT_COUNTDOWN_TO, coupon: null, wheelEnabled: false });
    }
    expect(HOLIDAY_DEFAULT_COUNTDOWN_TO).toBe('2026-12-25T16:59:59.000Z');
  });

  it('wheelEnabled chỉ true khi event_wheel.enabled là boolean true', async () => {
    for (const [v, want] of [[undefined, false], [false, false], ['true', false], [1, false], [true, true]] as const) {
      const { config, prisma } = make({ [HOLIDAY_LANDING_ENABLED_KEY]: true, ...(v === undefined ? {} : { [HOLIDAY_WHEEL_FLAG_KEY]: v }) });
      expect((await readHolidayLanding(config as never, prisma as never, NOW)).wheelEnabled).toBe(want);
    }
  });

  it('bật, mốc do admin đặt giữ nguyên, mã đủ điều kiện lên banner', async () => {
    const { config, prisma } = make(
      { [HOLIDAY_LANDING_ENABLED_KEY]: true, [HOLIDAY_LANDING_COUNTDOWN_KEY]: '2027-01-05T16:59:59.000Z', [HOLIDAY_LANDING_COUPON_KEY]: 'noel2026' },
      live,
    );
    const out = await readHolidayLanding(config as never, prisma as never, NOW);
    expect(out.countdownTo).toBe('2027-01-05T16:59:59.000Z');
    expect(out.coupon).toEqual({ code: 'NOEL2026', type: 'AMOUNT', value: 30_000, maxDiscount: null, minOrder: 299_000, endAt: '2026-12-25T16:59:59.000Z' });
  });

  it('mã hết hạn thì không banner nhưng trang vẫn bật', async () => {
    const { config, prisma } = make({ [HOLIDAY_LANDING_ENABLED_KEY]: true, [HOLIDAY_LANDING_COUPON_KEY]: 'NOEL2026' }, { ...live, endAt: new Date('2026-12-10T00:00:00Z') });
    expect(await readHolidayLanding(config as never, prisma as never, NOW)).toMatchObject({ enabled: true, coupon: null });
  });
});

describe('HOLIDAY_LANDING_RULES', () => {
  it('cờ chỉ nhận boolean; mốc phải là ngày; mã rỗng hoặc đúng dạng', () => {
    const r = HOLIDAY_LANDING_RULES;
    expect(r[HOLIDAY_LANDING_ENABLED_KEY]!(true)).toBeNull();
    expect(r[HOLIDAY_LANDING_ENABLED_KEY]!('true')).not.toBeNull();
    expect(r[HOLIDAY_LANDING_COUNTDOWN_KEY]!('2026-12-25T16:59:59Z')).toBeNull();
    expect(r[HOLIDAY_LANDING_COUNTDOWN_KEY]!('sắp tới')).not.toBeNull();
    expect(r[HOLIDAY_LANDING_COUPON_KEY]!('')).toBeNull();
    expect(r[HOLIDAY_LANDING_COUPON_KEY]!('NOEL2026')).toBeNull();
    expect(r[HOLIDAY_LANDING_COUPON_KEY]!('a b!')).not.toBeNull();
  });
});
