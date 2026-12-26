/**
 * Công tắc tắt khẩn đêm 12.12 (sổ trực W257 mục 5): tắt cờ ở trang Cấu hình thì tính năng tắt thật, KHÔNG deploy, KHÔNG khởi động lại API.
 * Mỗi ca dùng SystemConfigService thật (ghi qua set(), có cache 60 giây) trên kho giả trong bộ nhớ và đúng một thể hiện dịch vụ
 * trước/sau khi đổi cờ: BẬT thì chạm DB (đi qua cổng), TẮT thì trả hành vi cũ và không chạm DB.
 * Lớp khách (web/Mini ẩn ô/thẻ) đọc đúng các trường này từ /config/public hoặc phản hồi API; phần ẩn của từng màn nằm ở spec của màn đó.
 */
import { NotFoundException } from '@nestjs/common';
import { GIFT_WRAP_ENABLED_KEY } from '@tubutree/shared-types';
import { SystemConfigService } from './system-config.service';
import { buildPublicConfig } from './public-config';
import { readTetLanding, TET_LANDING_ENABLED_KEY } from '../campaigns/tet-landing';
import { readSale1212, SALE_1212_ENABLED_KEY } from '../campaigns/sale-1212';
import { ReviewHelpfulService } from '../reviews/review-helpful.service';
import { ReviewShopReplyService } from '../reviews/review-shop-reply.service';
import { ReviewReminderService } from '../reviews/review-reminder.service';
import { REVIEW_HELPFUL_ENABLED_KEY, REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY } from '../reviews/review-feedback';
import { SearchMatchService } from '../catalog/search-match.service';
import { SEARCH_FUZZY_FLAG } from '../catalog/search-fuzzy';
import { CART_ABANDON_ENABLED_KEY, RemarketingService } from '../lifecycle/remarketing.service';
import { AdminReportsController } from '../admin/admin-reports.controller';
import { REVIEW_FUNNEL_ENABLED_KEY } from '../admin/review-funnel';
import type { PrismaService } from '../../prisma/prisma.service';

const REVIEW_REMINDER_KEY = 'reviews.reminder_card_enabled';

/** Kho system_configs giả đủ cho get()/set() của dịch vụ thật (set dùng giao dịch, khoá dòng, lịch sử, upsert). */
function configStore(seed: Record<string, unknown> = {}) {
  const rows = new Map<string, unknown>(Object.entries(seed));
  const tx = {
    systemConfig: {
      createMany: async ({ data }: { data: { key: string; value: unknown }[] }) => {
        let count = 0;
        for (const d of data) {
          if (rows.has(d.key)) continue;
          rows.set(d.key, d.value);
          count++;
        }
        return { count };
      },
      upsert: async ({ where, update }: { where: { key: string }; update: { value: unknown } }) => void rows.set(where.key, update.value),
    },
    systemConfigHistory: { create: async () => ({}) },
    $queryRaw: async (_s: TemplateStringsArray, key: string) => (rows.has(key) ? [{ value: rows.get(key) }] : []),
  };
  const prisma = {
    systemConfig: { findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null) },
    $transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
  } as unknown as PrismaService;
  return { prisma, rows };
}

/** DB "chạm là biết": mọi truy cập bảng/giao dịch ném REACHED_DB, nên đi qua cổng cờ = reject REACHED_DB. */
function touchyPrisma(): PrismaService {
  return new Proxy({}, { get: () => { throw new Error('REACHED_DB'); } }) as unknown as PrismaService;
}

function setup(seed: Record<string, unknown> = {}) {
  const { prisma, rows } = configStore(seed);
  const config = new SystemConfigService(prisma);
  const flip = (key: string, on: boolean) => config.set(key, on, 'oncall-test');
  return { config, flip, rows, prisma };
}

describe('tắt cờ = tắt thật, không cần deploy (W269)', () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-12-11T05:00:00.000Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] });
  });
  afterAll(() => jest.useRealTimers());

  it('/tet: tắt → enabled false, không đếm ngược, không tra mã', async () => {
    const { config, flip } = setup({ [TET_LANDING_ENABLED_KEY]: true });
    const coupon = { findUnique: jest.fn().mockResolvedValue(null) };
    const prisma = { coupon } as unknown as Pick<PrismaService, 'coupon'>;
    expect((await readTetLanding(config, prisma)).enabled).toBe(true);
    await flip(TET_LANDING_ENABLED_KEY, false);
    coupon.findUnique.mockClear();
    expect(await readTetLanding(config, prisma)).toEqual({ enabled: false, countdownTo: null, coupon: null, orderBy: null });
    expect(coupon.findUnique).not.toHaveBeenCalled();
  });

  it('khối 12.12 Trang chủ: tắt → enabled false, không tra mã', async () => {
    const { config, flip } = setup({ [SALE_1212_ENABLED_KEY]: true });
    const coupon = { findUnique: jest.fn().mockResolvedValue(null) };
    const prisma = { coupon } as unknown as Pick<PrismaService, 'coupon'>;
    expect((await readSale1212(config, prisma)).enabled).toBe(true);
    await flip(SALE_1212_ENABLED_KEY, false);
    coupon.findUnique.mockClear();
    expect((await readSale1212(config, prisma)).enabled).toBe(false);
    expect(coupon.findUnique).not.toHaveBeenCalled();
  });

  it('/config/public: gói quà và khối 12.12 đổi theo cờ ngay trong cùng tiến trình (Mini/web ẩn ô theo hai trường này)', async () => {
    const { config, flip } = setup({ [GIFT_WRAP_ENABLED_KEY]: true, [SALE_1212_ENABLED_KEY]: true });
    const on = await buildPublicConfig(config);
    expect(on.giftWrapEnabled).toBe(true);
    expect(on.sale1212Enabled).toBe(true);
    await flip(GIFT_WRAP_ENABLED_KEY, false);
    await flip(SALE_1212_ENABLED_KEY, false);
    const off = await buildPublicConfig(config);
    expect(off.giftWrapEnabled).toBe(false);
    expect(off.sale1212Enabled).toBe(false);
  });

  it('Hữu ích: tắt → 404 trước khi chạm DB', async () => {
    const { config, flip } = setup({ [REVIEW_HELPFUL_ENABLED_KEY]: true });
    const svc = new ReviewHelpfulService(touchyPrisma(), config);
    await expect(svc.set('u1', 'r1', true)).rejects.toThrow('REACHED_DB');
    await flip(REVIEW_HELPFUL_ENABLED_KEY, false);
    await expect(svc.set('u1', 'r1', true)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Trả lời của shop (lẻ): tắt → 404 trước khi chạm DB', async () => {
    const { config, flip } = setup({ [REVIEW_SHOP_REPLY_ENABLED_KEY]: true });
    const svc = new ReviewShopReplyService(touchyPrisma(), config, {} as never);
    await expect(svc.put('a1', 'r1', 'cảm ơn bạn')).rejects.toThrow('REACHED_DB');
    await flip(REVIEW_SHOP_REPLY_ENABLED_KEY, false);
    await expect(svc.put('a1', 'r1', 'cảm ơn bạn')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Trả lời hàng loạt: tắt riêng cờ bulk (cờ lẻ vẫn bật) → 404; tắt cờ lẻ cũng kéo theo hàng loạt', async () => {
    const { config, flip } = setup({ [REVIEW_SHOP_REPLY_ENABLED_KEY]: true, [REVIEW_SHOP_REPLY_BULK_ENABLED_KEY]: true });
    const svc = new ReviewShopReplyService(touchyPrisma(), config, {} as never);
    // Cờ bật: qua cổng, dòng lỗi (DB giả ném) được báo là skipped chứ không phải 404.
    await expect(svc.putBulk('a1', ['r1'], 'cảm ơn')).resolves.toEqual({ replied: [], skipped: [{ id: 'r1', reason: 'error' }] });
    await flip(REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, false);
    await expect(svc.putBulk('a1', ['r1'], 'cảm ơn')).rejects.toBeInstanceOf(NotFoundException);
    await flip(REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, true);
    await flip(REVIEW_SHOP_REPLY_ENABLED_KEY, false);
    await expect(svc.putBulk('a1', ['r1'], 'cảm ơn')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Thẻ nhắc đánh giá: tắt → { card: null } không chạm DB', async () => {
    const { config, flip } = setup({ [REVIEW_REMINDER_KEY]: true });
    const svc = new ReviewReminderService(touchyPrisma(), config);
    await expect(svc.forUser('u1')).rejects.toThrow('REACHED_DB');
    await flip(REVIEW_REMINDER_KEY, false);
    await expect(svc.forUser('u1')).resolves.toEqual({ card: null });
  });

  it('Tìm gần đúng: tắt → giữ nguyên kết quả chính xác, không chạy bước sửa chữ', async () => {
    const { config, flip } = setup({ [SEARCH_FUZZY_FLAG]: true });
    const svc = new SearchMatchService(touchyPrisma(), config);
    expect(await svc.enabled()).toBe(true);
    await flip(SEARCH_FUZZY_FLAG, false);
    expect(await svc.enabled()).toBe(false);
    const exact = jest.fn().mockResolvedValue(['x']);
    const out = await svc.refine('nuoc rua chen', ['p1', 'p2'], exact);
    expect(JSON.stringify(out)).toContain('p1');
    expect(exact).not.toHaveBeenCalled();
  });

  it('Nhắc giỏ bỏ quên: tắt → lần cron kế không quét giỏ', async () => {
    const { config, flip } = setup({ [CART_ABANDON_ENABLED_KEY]: true });
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { cart: { findMany, updateMany: jest.fn(), fields: { updatedAt: 'updatedAt' } } } as unknown as PrismaService;
    const svc = new RemarketingService(prisma, config, {} as never);
    await svc.sendCartAbandonReminders();
    expect(findMany).toHaveBeenCalledTimes(1);
    await flip(CART_ABANDON_ENABLED_KEY, false);
    await svc.sendCartAbandonReminders();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('Phễu đánh giá admin: tắt → { enabled: false }, không chạy truy vấn báo cáo', async () => {
    const { config, flip } = setup({ [REVIEW_FUNNEL_ENABLED_KEY]: true });
    const reports = { reviewFunnel: jest.fn().mockResolvedValue({ enabled: true }) };
    const ctrl = new AdminReportsController({} as never, {} as never, reports as never, config);
    await ctrl.reviewFunnel({} as never);
    expect(reports.reviewFunnel).toHaveBeenCalledTimes(1);
    await flip(REVIEW_FUNNEL_ENABLED_KEY, false);
    await expect(ctrl.reviewFunnel({} as never)).resolves.toEqual({ enabled: false });
    expect(reports.reviewFunnel).toHaveBeenCalledTimes(1);
  });
});

describe('giới hạn thời gian có hiệu lực (người trực cần biết)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('cùng tiến trình: tắt có hiệu lực ngay (set() xoá cache); tiến trình API khác cùng DB tối đa 60 giây', async () => {
    const { prisma } = configStore({ [SEARCH_FUZZY_FLAG]: true });
    const a = new SystemConfigService(prisma);
    const b = new SystemConfigService(prisma);
    expect(await b.get(SEARCH_FUZZY_FLAG, false)).toBe(true);
    await a.set(SEARCH_FUZZY_FLAG, false, 'oncall-test');
    expect(await a.get(SEARCH_FUZZY_FLAG, true)).toBe(false);
    expect(await b.get(SEARCH_FUZZY_FLAG, true)).toBe(true);
    jest.advanceTimersByTime(60_001);
    expect(await b.get(SEARCH_FUZZY_FLAG, true)).toBe(false);
  });
});
