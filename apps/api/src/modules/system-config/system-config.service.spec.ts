import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SystemConfigService } from './system-config.service';
import type { PrismaService } from '../../prisma/prisma.service';

function makePrisma(opts: {
  existing?: { value: unknown } | null;
  findUnique?: jest.Mock;
  upsert?: jest.Mock;
  historyCreate?: jest.Mock;
  /** Gian hàng khu theo slug cho cổng bật khu; null = chưa có gian hàng; slug không khai = gian hàng sẵn sàng (có chủ Đại lý, không tạm nghỉ). */
  storefronts?: Record<string, { ordersPausedAt?: Date | null; owner?: { role: string; isBlocked: boolean } | null } | null>;
}) {
  const findUnique = opts.findUnique ?? jest.fn().mockResolvedValue(opts.existing ?? null);
  const upsert = opts.upsert ?? jest.fn().mockResolvedValue({});
  const historyCreate = opts.historyCreate ?? jest.fn().mockResolvedValue({});
  const base: Record<string, unknown> = {
    // set(): createMany (dòng đã có → 0) rồi SELECT … FOR UPDATE trả đúng bản findUnique đang giả lập.
    systemConfig: { findUnique, upsert, createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    systemConfigHistory: { create: historyCreate },
    $queryRaw: jest.fn(async (_sql: TemplateStringsArray, key: string) => {
      const row = await findUnique({ where: { key } });
      return row ? [row] : [];
    }),
    $executeRaw: jest.fn().mockResolvedValue(0),
    storefront: {
      findFirst: jest.fn(async ({ where }: { where: { slug: string } }) => {
        const own = opts.storefronts?.[where.slug];
        if (own === null) return null;
        return { ordersPausedAt: null, owner: { role: 'DEALER', isBlocked: false }, ...(own ?? {}) };
      }),
    },
  };
  base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(base));
  return { prisma: base as unknown as PrismaService, findUnique, upsert, historyCreate, storefrontFind: (base.storefront as { findFirst: jest.Mock }).findFirst, queryRaw: base.$queryRaw as jest.Mock, executeRaw: base.$executeRaw as jest.Mock };
}

/**
 * set() tạo dòng nếu chưa có (createMany, dòng đã có → 0) rồi đọc bản đang lưu bằng SELECT … FOR UPDATE: mock tx của các ca chỉ khai
 * findUnique nên lần đọc khoá trả đúng bản findUnique đang giả lập.
 */
function lockable<T extends { systemConfig: object }>(tx: T): T {
  const sc = tx.systemConfig as { findUnique: jest.Mock; createMany?: jest.Mock };
  sc.createMany ??= jest.fn().mockResolvedValue({ count: 0 });
  const t = tx as T & { $queryRaw?: jest.Mock };
  t.$queryRaw ??= jest.fn(async (_sql: TemplateStringsArray, key: string) => {
    const row = await sc.findUnique({ where: { key } });
    return row ? [row] : [];
  });
  return t;
}

describe('SystemConfigService.get', () => {
  it('trả giá trị từ DB khi có row, và cache lại cho lần gọi sau', async () => {
    const { prisma, findUnique } = makePrisma({
      findUnique: jest.fn().mockResolvedValue({ value: 200000 }),
    });
    const service = new SystemConfigService(prisma);
    expect(await service.get<number>('shipping.free_threshold')).toBe(200000);
    expect(await service.get<number>('shipping.free_threshold')).toBe(200000);
    expect(findUnique).toHaveBeenCalledTimes(1); // lần 2 lấy từ cache, không query lại
  });

  it('không có row + không fallback → NotFoundException', async () => {
    const { prisma } = makePrisma({ existing: null });
    const service = new SystemConfigService(prisma);
    await expect(service.get('missing.key')).rejects.toThrow(NotFoundException);
  });

  it('không có row + có fallback → trả fallback VÀ cache lại (không query DB lần sau)', async () => {
    const { prisma, findUnique } = makePrisma({ existing: null });
    const service = new SystemConfigService(prisma);
    expect(await service.get('shipping.free_threshold', 200000)).toBe(200000);
    expect(await service.get('shipping.free_threshold', 200000)).toBe(200000);
    // Trước fix: mỗi lần get() key vắng mặt đều query DB (route @Public /config/public bị ảnh hưởng).
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('SystemConfigService.set', () => {
  it('chặn ghi value null/undefined để tránh crash nơi khác đọc get<T>() không validate runtime', async () => {
    const { prisma } = makePrisma({ existing: null });
    const service = new SystemConfigService(prisma);
    await expect(service.set('wallet.withdraw_min', null as unknown as number, 'admin1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('chặn đổi kiểu dữ liệu so với giá trị hiện tại (number → string)', async () => {
    const { prisma, upsert } = makePrisma({ existing: { value: 100000 } });
    const service = new SystemConfigService(prisma);
    await expect(service.set('wallet.withdraw_min', 'khong-phai-so' as unknown as number, 'admin1')).rejects.toThrow(
      BadRequestException,
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('cho phép ghi cùng kiểu dữ liệu, ghi history đúng oldValue/newValue', async () => {
    const { prisma, upsert, historyCreate } = makePrisma({ existing: { value: 100000 } });
    const service = new SystemConfigService(prisma);
    await service.set('wallet.withdraw_min', 150000, 'admin1');
    expect(historyCreate).toHaveBeenCalledWith({
      data: { key: 'wallet.withdraw_min', oldValue: 100000, newValue: 150000, changedBy: 'admin1' },
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: 'wallet.withdraw_min' },
        update: { value: 150000, updatedBy: 'admin1' },
      }),
    );
  });

  it('đọc bản đang lưu bằng SELECT … FOR UPDATE trong transaction ghi (như update()), không đọc thường: hai lần ghi cùng khoá nối tiếp nhau', async () => {
    const { prisma, queryRaw, historyCreate } = makePrisma({ existing: { value: 100000 } });
    await new SystemConfigService(prisma).set('wallet.withdraw_min', 150000, 'admin1');
    const sql = (queryRaw.mock.calls[0]![0] as TemplateStringsArray).join('?');
    expect(sql).toMatch(/FROM system_configs WHERE "key" = \? FOR UPDATE/);
    expect(historyCreate).toHaveBeenCalledWith({ data: { key: 'wallet.withdraw_min', oldValue: 100000, newValue: 150000, changedBy: 'admin1' } });
  });

  it('dòng do chính lần ghi tạo (createMany đếm 1): không ghi lịch sử, kể cả khi đọc khoá thấy dòng vừa tạo', async () => {
    const { prisma, historyCreate, upsert } = makePrisma({ existing: { value: 5 } });
    const tx = prisma as unknown as { systemConfig: { createMany: jest.Mock } };
    tx.systemConfig.createMany.mockResolvedValueOnce({ count: 1 });
    await new SystemConfigService(prisma).set('wallet.withdraw_min', 150000, 'admin1');
    expect(tx.systemConfig.createMany).toHaveBeenCalledWith({
      data: [{ key: 'wallet.withdraw_min', value: 150000, category: 'wallet', updatedBy: 'admin1' }],
      skipDuplicates: true,
    });
    expect(historyCreate).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalled();
  });

  it('key chưa tồn tại + không có dấu chấm → category = misc (không phải chính key đó)', async () => {
    const { prisma, upsert } = makePrisma({ existing: null });
    const service = new SystemConfigService(prisma);
    await service.set('maintenanceMode', true, 'admin1');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { key: 'maintenanceMode', value: true, category: 'misc', updatedBy: 'admin1' },
      }),
    );
  });

  it('key có dấu chấm → category = phần trước dấu chấm đầu tiên', async () => {
    const { prisma, upsert } = makePrisma({ existing: null });
    const service = new SystemConfigService(prisma);
    await service.set('shipping.free_threshold', 200000, 'admin1');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { key: 'shipping.free_threshold', value: 200000, category: 'shipping', updatedBy: 'admin1' },
      }),
    );
  });

  it('set() xoá cache của key để lần get() tiếp theo đọc giá trị mới', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({ value: 100000 }) // get() ban đầu
      .mockResolvedValueOnce({ value: 100000 }) // set() đọc existing trong transaction
      .mockResolvedValueOnce({ value: 150000 }); // get() sau khi set() xoá cache
    const { prisma } = makePrisma({ findUnique });
    const service = new SystemConfigService(prisma);
    expect(await service.get<number>('wallet.withdraw_min')).toBe(100000);
    await service.set('wallet.withdraw_min', 150000, 'admin1');
    expect(await service.get<number>('wallet.withdraw_min')).toBe(150000);
  });
});

/**
 * Kiểm tra kiểu không cứu được lỗi ĐƠN VỊ. Mô tả trong seed ghi "User nhận 70%" nhưng giá trị
 * thật là 0.7 — admin nâng lên 80% rất dễ gõ "80": hoa hồng 50.000đ thành 4.000.000đ cộng thẳng
 * vào ví rút được, và sau khi đã trả thì không đòi lại được.
 */
describe('SystemConfigService.set — biên đơn vị cho khoá nhạy cảm', () => {
  function mk() {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: 0.7 }), upsert: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([{ value: 0.7 }]),
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))),
    } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it('tỉ lệ chia hoa hồng gõ 80 thay vì 0.8 → từ chối, không ghi gì', async () => {
    const { svc, tx } = mk();
    await expect(svc.set('cashback.merchant_user_share', 80, 'admin1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('tỉ lệ âm → từ chối (trước đây trừ ngược vào ví user)', async () => {
    const { svc } = mk();
    await expect(svc.set('cashback.merchant_user_share', -0.5, 'admin1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('0.8 hợp lệ → ghi bình thường', async () => {
    const { svc, tx } = mk();
    await svc.set('cashback.merchant_user_share', 0.8, 'admin1');
    expect(tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('cùng hậu tố _pct nhưng khác đơn vị: groupbuy nhận 15 (phần trăm nguyên), subscribe từ chối 15', async () => {
    const a = mk();
    await a.svc.set('groupbuy.discount_pct', 15, 'admin1');
    expect(a.tx.systemConfig.upsert).toHaveBeenCalled();

    const b = mk();
    await expect(b.svc.set('subscribe.discount_pct', 15, 'admin1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('khoá không nằm trong bảng → không bị ràng buộc thêm', async () => {
    const { svc, tx } = mk();
    await svc.set('shipping.free_threshold', 500000, 'admin1');
    expect(tx.systemConfig.upsert).toHaveBeenCalled();
  });
});

describe('SystemConfigService.set — khoá seed null = "chưa đặt" (ETA giao hàng, C-054)', () => {
  function mk(existing: { value: unknown } | null) {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue(existing), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))),
    } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it('dòng đang null → đặt được số (null không bị coi là kiểu "object" chặn đổi kiểu), history ghi oldValue là JSON null', async () => {
    const { svc, tx } = mk({ value: null });
    await svc.set('shipping.eta_min_days', 2, 'admin1');
    expect(tx.systemConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: 2, updatedBy: 'admin1' } }));
    expect(tx.systemConfigHistory.create).toHaveBeenCalledWith({
      data: { key: 'shipping.eta_min_days', oldValue: Prisma.JsonNull, newValue: 2, changedBy: 'admin1' },
    });
  });

  it('dòng đã có số → vẫn chặn đổi sang chuỗi (luật đổi kiểu không đổi)', async () => {
    const { svc } = mk({ value: 2 });
    await expect(svc.set('shipping.eta_min_days', 'hai' as unknown as number, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('SystemConfigService.set — biên cho khoá hạn ngày (đúng tên khoá code đọc)', () => {
  function mk() {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: 7 }), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))),
    } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it("returns.window_days (khoá orders/affiliate đọc) bị giới hạn 0–365", async () => {
    await expect(mk().svc.set('returns.window_days', 400, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    const ok = mk();
    await ok.svc.set('returns.window_days', 10, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it.each(['shipping.eta_min_days', 'shipping.eta_max_days'])('%s (ETA đặt hàng thành công) bị giới hạn 0–60', async (key) => {
    await expect(mk().svc.set(key, -1, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(mk().svc.set(key, 61, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(mk().svc.set(key, '3', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    for (const v of [0, 3, 60]) {
      const ok = mk();
      await ok.svc.set(key, v, 'admin1');
      expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    }
  });

  it('dealer.reward_claim_grace_days bị giới hạn 0–366', async () => {
    await expect(mk().svc.set('dealer.reward_claim_grace_days', -1, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(mk().svc.set('dealer.reward_claim_grace_days', 367, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    const ok = mk();
    await ok.svc.set('dealer.reward_claim_grace_days', 30, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('dealer.bonus_topup_window_days là số ngày nguyên 0–120 (0 = tắt trả bù thưởng quý)', async () => {
    for (const bad of [-1, 121, 30.5]) {
      await expect(mk().svc.set('dealer.bonus_topup_window_days', bad, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    }
    for (const v of [0, 60, 120]) {
      const ok = mk();
      await ok.svc.set('dealer.bonus_topup_window_days', v, 'admin1');
      expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    }
  });

  // Cron cấp mã giảm giá đọc thẳng các khoá voucher.* — gõ nhầm đơn vị/số âm sẽ cấp mã hàng loạt sai giá trị.
  it.each([
    ['voucher.welcome_amount', 30_000, [0, -1, 999, 1_000_001]],
    ['voucher.birthday_amount', 50_000, [0, -5000, 1_000_001]],
    ['voucher.winback_amount', 50_000, [0, -5000, 1_000_001]],
    ['voucher.welcome_min_order', 199_000, [-1, 50_000_001]],
    ['voucher.winback_days', 60, [0, -1, 366]],
  ] as const)('%s: nhận giá trị hợp lý, từ chối %j ngoài biên', async (key, fine, badValues) => {
    const ok = mk();
    await ok.svc.set(key, fine, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    for (const v of badValues) {
      await expect(mk().svc.set(key, v, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(mk().svc.set(key, '30000' as unknown as number, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('SystemConfigService.set — biên cho khoá tiền/điểm/thanh toán (ADMINOPS-3)', () => {
  function mk(existing: unknown = null) {
    const tx = {
      systemConfig: {
        findUnique: jest.fn().mockResolvedValue(existing === null ? null : { value: existing }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))),
    } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it.each([
    ['shipping.flat_fee_below_threshold', 19_000, [-19_000, 1_000_001, 1.5]],
    ['shipping.free_threshold', 200_000, [-1, 50_000_001]],
    ['loyalty.earn_pct', 2, [0, 0.05, 20.5, 100, -1]],
    ['referral.min_order_amount', 200_000, [-5]],
    ['groupbuy.max_open_per_user', 3, [-3, 0, 101]],
    ['game.max_plots', 5, [0, 100_000]],
    ['game.spin_voucher_min_order_multiplier', 6, [0, 0.5, 51]],
  ] as const)('%s: nhận %d, từ chối %j', async (key, fine, badValues) => {
    const ok = mk(fine);
    await ok.svc.set(key, fine, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    for (const v of badValues) {
      const bad = mk(fine);
      await expect(bad.svc.set(key, v, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(bad.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['payment.bank_account_no', '9984606774', ['abc 12', '', '12345', '1'.repeat(21), 9984606774]],
    ['payment.bank_bin', '970407', ['', '97040', '9704071', 'abcdef']],
    // R4-ADMIN-8: trang chuyển khoản của khách in hai dòng này — để trống là khách thấy "Ngân hàng: " trống trơn.
    ['payment.bank_name', 'Techcombank', ['', '   ', 970407, 'x'.repeat(101)]],
    ['payment.bank_account_name', 'CONG TY TUBU TREE', ['', ' \t ', 1, 'X'.repeat(101)]],
    ['shipping.tier_freeship_overrides', { LOC_BIEC: 99_000, DAI_THU: 0 }, [{ CO_THU: -50_000 }, { CO_THU: 1.5 }, [1], 'x']],
    [
      'subscribe.discount_tiers',
      [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }],
      [[{ minActive: 1, pct: 1.5 }], [{ minActive: 0, pct: 0.1 }], [{ minActive: 1, pct: -0.1 }], { pct: 0.1 }],
    ],
    [
      'community.banned_keywords',
      ['cá độ', 'vay nong'],
      ['casino', [''], ['   '], [1], [{ w: 'x' }], ['x'.repeat(61)], Array.from({ length: 301 }, (_, i) => `t${i}`)],
    ],
    // Vai trò hưởng hoa hồng CTV: rỗng là không ai hưởng, sai tên vai trò là âm thầm về mặc định — chặn ngay lúc ghi.
    ['affiliate.commission_eligible_roles', ['AFFILIATE', 'DEALER'], [[], 'AFFILIATE', ['CTV'], ['AFFILIATE', 1], { AFFILIATE: true }]],
    // Bậc thưởng doanh số quý đại lý (DealerService.bonusTiers): ngưỡng tăng dần không trùng, % trong (0, 10], không giảm, tối đa 1 chữ số lẻ, không rỗng.
    [
      'dealer.quarterly_bonus_tiers',
      [{ min: 50_000_000, pct: 3 }, { min: 100_000_000, pct: 4.5 }],
      [
        [{ min: 50_000_000, pct: 4 }, { min: 100_000_000, pct: 3 }],
        [{ min: 50_000_000, pct: 2.5 }, { min: 100_000_000, pct: 3 }, { min: 200_000_000, pct: 2.9 }],
        [{ min: 50_000_000, pct: 2.55 }],
        [{ min: 50_000_000, pct: 3.333 }],
        [{ min: 50_000_000, pct: 0.05 }],
        [],
        'x',
        { min: 50_000_000, pct: 3 },
        [{ min: 50_000_000, pct: 3 }, { min: 50_000_000, pct: 4 }],
        [{ min: 100_000_000, pct: 3 }, { min: 50_000_000, pct: 4 }],
        [{ min: 0, pct: 3 }],
        [{ min: -1, pct: 3 }],
        [{ min: 50_000_000.5, pct: 3 }],
        [{ min: '50000000', pct: 3 }],
        [{ min: 50_000_000, pct: 0 }],
        [{ min: 50_000_000, pct: -2 }],
        [{ min: 50_000_000, pct: 10.5 }],
        [{ min: 50_000_000, pct: 300 }],
        [{ min: 50_000_000, pct: '3' }],
        [{ min: 50_000_000, pct: null }],
        [{ min: 50_000_000 }],
        [{ pct: 3 }],
        [{ min: 50_000_000, percent: 3 }],
        [{ min: 50_000_000, pct: 3, note: 'x' }],
        [null],
        [[50_000_000, 3]],
        Array.from({ length: 11 }, (_, i) => ({ min: (i + 1) * 10_000_000, pct: 1 })),
        [{ min: 100_000_000_001, pct: 3 }],
      ],
    ],
    // Cờ gian hàng: chuỗi "false" hay số 0 mà lọt vào thì đọc ra tắt âm thầm, nên chỉ nhận boolean ngay lúc ghi.
    ['affiliate.auto_wallet_transfer_enabled', true, ['true', 'false', 1, 0, null, {}]],
    ['storefront.require_approval', true, ['true', 'false', 1, 0, null, {}]],
    ['storefront.subdomain_enabled', false, ['true', 'false', 1, 0, null, []]],
    ['reviews.ai_image_suggest_enabled', false, ['true', 'false', 1, 0, null, []]],
    // Mốc ngày mở bán cho nhãn "Mới": chỉ ngày có thật dạng YYYY-MM-DD hoặc rỗng.
    ['catalog.launch_date', '2026-11-01', ['2026-02-30', '2026-13-01', '01/11/2026', '2026-11-01T00:00:00Z', 'mai', 20261101, true]],
    ['catalog.launch_date', '', ['2026-11-1']],
    ['catalog.launch_date', null, ['2026-11-1']],
    // Mốc mở lại webhook Pancake: thiếu múi giờ là lệch 7 tiếng, ngày không có thật bị JS tự đẩy sang tháng sau.
    ['pancake.webhook_reopened_at', '2026-12-25T16:30:00+07:00', ['2026-12-25', '2026-12-25T16:30:00', '2026-02-30T10:00:00Z', '25/12/2026 16:30', 'mai', 1798191000000, true, {}]],
    ['pancake.webhook_reopened_at', '', [null]],
    // Ngưỡng nhãn "Được yêu thích": số âm, số quá trần hay số lẻ ở khoá đếm làm nhãn hiện cho mọi thẻ hoặc không thẻ nào.
    ['catalog.loved_min_rating', 4.8, [-0.1, 5.1, 99, '4.8']],
    ['catalog.loved_min_reviews', 20, [-1, 1.5, 100_001, '20']],
    ['catalog.loved_min_sold', 50, [-1, 1.5, 10_000_001, '50']],
    // Khung giờ mặc định Giờ vàng: mốc sai giờ, trùng, ngược hay quá 6 mốc làm nút sinh khung tạo đợt lệch.
    ['flashsale.slots', ['12:00', '20:00'], [[], ['25:00'], ['9:00'], ['20:00', '12:00'], ['12:00', '12:00'], ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00'], '12:00', null, [12]]],
  ] as const)('%s: nhận giá trị hợp lệ, từ chối giá trị sai', async (key, fine, badValues) => {
    const ok = mk(fine);
    await ok.svc.set(key, fine as never, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    for (const v of badValues) {
      const bad = mk(null);
      await expect(bad.svc.set(key, v as never, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('dealer.quarterly_bonus_tiers: % bằng nhau giữa các bậc và 1 chữ số lẻ được nhận', async () => {
    for (const v of [
      [{ min: 50_000_000, pct: 3 }, { min: 100_000_000, pct: 3 }],
      [{ min: 50_000_000, pct: 2.5 }, { min: 100_000_000, pct: 2.6 }, { min: 200_000_000, pct: 10 }],
      [{ min: 50_000_000, pct: 0.7 }, { min: 100_000_000, pct: 1.1 }, { min: 200_000_000, pct: 2.3 }],
    ]) {
      const ok = mk(v);
      await ok.svc.set('dealer.quarterly_bonus_tiers', v as never, 'admin1');
      expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    }
  });

  it('dealer.quarterly_bonus_tiers: lỗi trả tiếng Việt nêu đúng chỗ sai', async () => {
    const msg = async (v: unknown) =>
      mk(null).svc.set('dealer.quarterly_bonus_tiers', v as never, 'admin1').then(
        () => '',
        (e: Error) => e.message,
      );
    expect(await msg([])).toMatch(/ít nhất một bậc/);
    expect(await msg([{ min: 50_000_000, pct: 3 }, { min: 50_000_000, pct: 4 }])).toMatch(/tăng dần, không trùng/);
    expect(await msg([{ min: 50_000_000, pct: 30 }])).toMatch(/lớn hơn 0 và không quá 10/);
    expect(await msg([{ min: 50_000_000, pct: 4 }, { min: 100_000_000, pct: 3 }])).toMatch(/bậc thứ 2.*không được thấp hơn bậc thứ 1/);
    expect(await msg([{ min: 50_000_000, pct: 2.55 }])).toMatch(/bậc thứ 1.*tối đa 1 chữ số/);
    expect(await msg([{ min: 50_000_000, pct: 3, note: 'x' }])).toMatch(/chỉ gồm "min"/);
  });

  it.each([
    ['attendance.late_fine', 10_000, [-1, 1.5, 500_001]],
    ['game.streak_repair_cost', 150, [-1, 0]],
    ['game.streak_freeze_cost', 80, [-1, 0]],
    ['game.dew_seeds', 15, [-1, 10_001]],
    ['game.daily_login_seeds', 10, [-5]],
    ['game.harvest_coupon_min_order', 199_000, [-1, 50_000_001]],
    ['groupbuy.target_size', 3, [-1, 0, 1, 51]],
    ['referral.window_days', 30, [-1, 0, 366]],
    ['affiliate.attribution_days', 7, [-1, 0, 366]],
    ['flashsale.default_per_user_limit', 5, [-1, 0]],
  ] as const)('round 2 (ADMINOPS-3) %s: nhận %d, từ chối %j', async (key, fine, badValues) => {
    const ok = mk(fine);
    await ok.svc.set(key, fine, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    for (const v of badValues) {
      const bad = mk(fine);
      await expect(bad.svc.set(key, v, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('ETA giao hàng đặt lại null (ẩn dòng "Giao dự kiến") được; khoá khác vẫn chặn null', async () => {
    const eta = mk(3);
    await eta.svc.set('shipping.eta_min_days', null as never, 'admin1');
    expect(eta.tx.systemConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: Prisma.JsonNull, updatedBy: 'admin1' } }));
    await expect(mk(3).svc.set('game.dew_seeds', null as never, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hasWriteRule: khoá có luật ghi là khoá hệ thống biết, khoá gõ sai thì không', () => {
    expect(SystemConfigService.hasWriteRule('shipping.free_threshold')).toBe(true);
    expect(SystemConfigService.hasWriteRule('payment.bank_bin')).toBe(true);
    expect(SystemConfigService.hasWriteRule('shipping.freeship_threshold_typo')).toBe(false);
  });
});

describe('SystemConfigService.set — phí sàn mặc định của gian hàng đối tác (Q8 review S1)', () => {
  function makeTx(existing: { value: unknown } | null, stores: { id: string; consignmentFeePct: number; consignmentFeeFixed: number }[], withHistory: string[]) {
    const { prisma } = makePrisma({ existing });
    const tx = prisma as unknown as Record<string, unknown>;
    tx.$executeRaw = jest.fn().mockResolvedValue(0);
    // Câu đọc khoá dòng của set() trả bản đang lưu; câu còn lại là danh sách gian hàng của freezeDefaultCommissionChange.
    tx.$queryRaw = jest.fn(async (sql: TemplateStringsArray) => (sql.join('?').includes('FROM system_configs') ? (existing ? [existing] : []) : stores));
    const createMany = jest.fn().mockResolvedValue({ count: 0 });
    tx.storefrontTermsHistory = {
      groupBy: jest.fn().mockResolvedValue(withHistory.map((storefrontId) => ({ storefrontId }))),
      createMany,
    };
    return { prisma, tx, createMany };
  }

  it('đổi mặc định 15% → 20%: gian hàng đang theo mặc định được thêm dòng lịch sử 20% từ bây giờ; chưa có lịch sử thì ghi mốc gốc 15% trước', async () => {
    const { prisma, tx, createMany } = makeTx({ value: 0.15 }, [
      { id: 'sf-new', consignmentFeePct: 0.02, consignmentFeeFixed: 3_400 },
      { id: 'sf-old', consignmentFeePct: 0, consignmentFeeFixed: 0 },
    ], ['sf-old']);
    await new SystemConfigService(prisma).set('merchant.commission_pct', 0.2, 'admin-1');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    const rows = createMany.mock.calls.flatMap((c) => c[0].data);
    expect(rows).toEqual([
      { storefrontId: 'sf-new', commissionPct: 0.15, consignmentFeePct: 0.02, consignmentFeeFixed: 3_400, effectiveFrom: new Date(0) },
      expect.objectContaining({ storefrontId: 'sf-new', commissionPct: 0.2, consignmentFeePct: 0.02, consignmentFeeFixed: 3_400, changedById: 'admin-1' }),
      expect.objectContaining({ storefrontId: 'sf-old', commissionPct: 0.2, changedById: 'admin-1' }),
    ]);
  });

  it('chưa từng đặt khoá: mức cũ là mặc định trong mã (15%); ghi lại đúng số cũ thì không thêm dòng', async () => {
    const first = makeTx(null, [{ id: 'sf-a', consignmentFeePct: 0, consignmentFeeFixed: 0 }], []);
    await new SystemConfigService(first.prisma).set('merchant.commission_pct', 0.1, 'admin-1');
    expect(first.createMany.mock.calls.flatMap((c) => c[0].data).map((r: { commissionPct: number }) => r.commissionPct)).toEqual([0.15, 0.1]);

    const same = makeTx({ value: 0.1 }, [{ id: 'sf-a', consignmentFeePct: 0, consignmentFeeFixed: 0 }], ['sf-a']);
    await new SystemConfigService(same.prisma).set('merchant.commission_pct', 0.1, 'admin-1');
    expect(same.createMany).not.toHaveBeenCalled();
  });
});

describe('SystemConfigService.set — mốc bắt đầu đối soát giao hộ (Q8 review S6)', () => {
  it('chặn thời điểm không có thật hoặc sai dạng; nhận ISO 8601 hợp lệ', async () => {
    const { prisma, upsert } = makePrisma({ existing: { value: '2026-10-14T00:00:00Z' } });
    const service = new SystemConfigService(prisma);
    for (const bad of ['2026-13-01', '2026-02-30T00:00:00Z', 'mai']) {
      await expect(service.set('merchant.consignment_settle_from', bad, 'admin1')).rejects.toThrow(BadRequestException);
    }
    expect(upsert).not.toHaveBeenCalled();
    await service.set('merchant.consignment_settle_from', '2026-11-01T00:00:00+07:00', 'admin1');
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe('SystemConfigService.set — nội dung điều khoản/chính sách (D5-01)', () => {
  const keys = ['legal.dieu-khoan', 'legal.bao-mat', 'legal.doi-tra', 'legal.van-chuyen', 'legal.thanh-toan', 'legal.gia', 'legal.khieu-nai', 'legal.dieu-kien-cung-cap'];

  it('hệ thống biết tám khoá này dù DB chưa có dòng (admin ghi được lần đầu)', () => {
    for (const key of keys) expect(SystemConfigService.hasWriteRule(key)).toBe(true);
  });

  it('chỉ nhận chuỗi: object/số/null bị từ chối, không ghi gì', async () => {
    const { prisma, upsert } = makePrisma({ existing: { value: '' } });
    const service = new SystemConfigService(prisma);
    for (const bad of [{ a: 1 }, 5, ['x'], true]) {
      await expect(service.set('legal.doi-tra', bad, 'admin1')).rejects.toThrow(BadRequestException);
    }
    expect(upsert).not.toHaveBeenCalled();
  });

  it('chặn nội dung quá dài (50.000 ký tự) để một lần dán nhầm không làm nặng mọi trang chính sách', async () => {
    const { prisma, upsert } = makePrisma({ existing: { value: '' } });
    const service = new SystemConfigService(prisma);
    await expect(service.set('legal.bao-mat', 'a'.repeat(50_001), 'admin1')).rejects.toThrow(BadRequestException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('nhận markdown tiếng Việt và chuỗi rỗng (rỗng = dùng lại bản nháp mặc định)', async () => {
    const { prisma, upsert } = makePrisma({ existing: { value: '' } });
    const service = new SystemConfigService(prisma);
    await service.set('legal.dieu-khoan', '# Điều khoản\n\n- Mục 1', 'admin1');
    await service.set('legal.dieu-khoan', '', 'admin1');
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});

describe('SystemConfigService.set — điểm uy tín cộng đồng và thưởng chuỗi 7 ngày (seed-reference nạp các khoá này)', () => {
  function mk() {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))) } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it.each([
    ['community.rep_post', 5, [-1, 101, 2.5]],
    ['community.rep_answer', 2, [-2, 101, 0.5]],
    ['community.rep_best', 10, [-10, 101, 1.5]],
    ['community.daily_rep_cap', 30, [-1, 1001, 30.5]],
  ] as const)('%s: nhận %d và 0, từ chối %j', async (key, fine, badValues) => {
    for (const ok of [fine, 0]) {
      const good = mk();
      await good.svc.set(key, ok, 'admin1');
      expect(good.tx.systemConfig.upsert).toHaveBeenCalled();
    }
    for (const v of badValues) {
      const bad = mk();
      await expect(bad.svc.set(key, v, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(bad.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });

  it('community.rep_thresholds: nhận 4 mốc tăng dần bắt đầu từ 0; từ chối sai số mốc, mốc đầu khác 0, không tăng dần, số lẻ/âm/chuỗi', async () => {
    const good = mk();
    await good.svc.set('community.rep_thresholds', [0, 50, 200, 500], 'admin1');
    expect(good.tx.systemConfig.upsert).toHaveBeenCalled();
    const bads: unknown[] = [[0, 50, 200], [0, 50, 200, 500, 900], [10, 50, 200, 500], [0, 200, 50, 500], [0, 50, 50, 500], [0, 50, 200.5, 500], [0, -5, 200, 500], [0, '50', 200, 500], [0, 50, 200, 2_000_000], { 0: 0 }];
    for (const bad of bads) {
      const m = mk();
      await expect(m.svc.set('community.rep_thresholds', bad as number[], 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });

  it('game.streak_7_bonus: nhận { seeds } và bản seed { seeds, free_spins }; từ chối seeds âm/lẻ/quá lớn/thiếu và free_spins sai', async () => {
    for (const ok of [{ seeds: 20 }, { seeds: 10, free_spins: 1 }, { seeds: 0 }]) {
      const good = mk();
      await good.svc.set('game.streak_7_bonus', ok, 'admin1');
      expect(good.tx.systemConfig.upsert).toHaveBeenCalled();
    }
    const bads: object[] = [{ seeds: -1 }, { seeds: 10.5 }, { seeds: 10_001 }, {}, { seeds: '20' }, { seeds: 10, free_spins: -1 }, { seeds: 10, free_spins: 1.5 }, { seeds: 10, free_spins: 101 }, []];
    for (const bad of bads) {
      const m = mk();
      await expect(m.svc.set('game.streak_7_bonus', bad, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('SystemConfigService.set — freeship đơn đầu và link Mini App cho thẻ hộp hàng (D2-08, D2-03)', () => {
  function mk() {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))) } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it.each([
    ['shipping.first_order_free_enabled', [true, false], ['true', 'false', 1, 0, null]],
    ['pancake.total_mismatch_check', [true, false], ['true', 'false', 1, 0, null]],
    ['product_story.v2_enabled', [true, false], ['true', 'false', 1, 0, null]],
    ['shipping.first_order_free_min_subtotal', [0, 99000], [-1, 99000.5, 50_000_001, '99000']],
    ['community.public_preview', [true, false], ['true', 'false', 1, 0, null]],
    ['community.zalo_group_url', ['', 'https://zalo.me/g/abcxyz', 'https://www.zalo.me/g/abc'], ['http://zalo.me/g/a', 'https://evil.com/zalo.me', 'https://zalo.me.evil.com/g', 'https://facebook.com@evil.com/x', 'zalo.me/g/a', ' https://zalo.me/g/a', 5, null]],
    ['community.facebook_url', ['', 'https://www.facebook.com/tubutree', 'https://fb.com/tubutree', 'https://m.facebook.com/tubutree'], ['https://notfacebook.com/x', 'javascript:alert(1)', 'https://facebook.com:8080/x']],
    ['community.tiktok_url', ['', 'https://www.tiktok.com/@tubutree', 'https://vt.tiktok.com/abc'], ['https://tiktok.com.cn/x', 'ftp://tiktok.com/x']],
    ['dealer.review_hours', [1, 24, 720], [0, -1, 1.5, 721, '24', null]],
    ['app.miniapp_base_url', ['', 'https://zalo.me/s/1234567890', 'https://zalo.me/s/1234567890/'], ['zalo.me/s/123', 'http://zalo.me/s/123', 'https://zalo.me/s/1 23', 'https://zalo.me/s/123?x=1', 5]],
  ] as const)('%s: nhận %j, từ chối %j', async (key, goods, bads) => {
    for (const ok of goods) {
      const good = mk();
      await good.svc.set(key, ok, 'admin1');
      expect(good.tx.systemConfig.upsert).toHaveBeenCalled();
    }
    for (const bad of bads) {
      const m = mk();
      await expect(m.svc.set(key, bad as never, 'admin1')).rejects.toThrow(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('SystemConfigService.set — mặc định hoa hồng không vượt trần', () => {
  const svc = (values: Record<string, unknown>) => {
    const { prisma } = makePrisma({ findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (where.key in values ? { value: values[where.key] } : null)) });
    return new SystemConfigService(prisma);
  };

  it('affiliate.default_rate_pct lớn hơn max_rate_pct hiện hành → 400', async () => {
    await expect(svc({ 'affiliate.max_rate_pct': 10 }).set('affiliate.default_rate_pct', 12, 'a')).rejects.toThrow('vượt trần 10%');
    await expect(svc({ 'affiliate.max_rate_pct': 10 }).set('affiliate.default_rate_pct', 10, 'a')).resolves.toBeUndefined();
  });

  it('hạ max_rate_pct xuống dưới mức mặc định đang áp → 400', async () => {
    await expect(svc({ 'affiliate.default_rate_pct': 8 }).set('affiliate.max_rate_pct', 5, 'a')).rejects.toThrow('thấp hơn mức mặc định 8%');
    await expect(svc({}).set('affiliate.max_rate_pct', 8, 'a')).resolves.toBeUndefined();
  });
});

describe('SystemConfigService.set — khoá chat CSKH (chat.*)', () => {
  function mk(existing: unknown) {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: existing }), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))),
    } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }
  const hours = { start: '08:00', end: '21:00' };

  it('chat.hours nhận {start, end} hợp lệ', async () => {
    const { svc, tx } = mk(hours);
    await svc.set('chat.hours', { start: '07:30', end: '22:00' }, 'admin1');
    expect(tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it.each([
    ['giờ sai dạng', { start: '8h', end: '21:00' }],
    ['start >= end', { start: '21:00', end: '08:00' }],
    ['start == end', { start: '08:00', end: '08:00' }],
    ['thiếu end', { start: '08:00' }],
    ['giờ 24:00', { start: '08:00', end: '24:00' }],
  ])('chat.hours từ chối: %s', async (_name, value) => {
    const { svc, tx } = mk(hours);
    await expect(svc.set('chat.hours', value, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('chat.enabled chỉ nhận boolean', async () => {
    const ok = mk(false);
    await ok.svc.set('chat.enabled', true, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    const bad = mk(false);
    await expect(bad.svc.set('chat.enabled', 'true', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(bad.tx.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('chat.off_hours_text: chuỗi không rỗng sau trim, tối đa 1000 ký tự', async () => {
    const ok = mk('x');
    await ok.svc.set('chat.off_hours_text', 'Mai trả lời nhé', 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    const blank = mk('x');
    await expect(blank.svc.set('chat.off_hours_text', '   ', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(blank.tx.systemConfig.upsert).not.toHaveBeenCalled();
    const long = mk('x');
    await expect(long.svc.set('chat.off_hours_text', 'a'.repeat(1001), 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(long.tx.systemConfig.upsert).not.toHaveBeenCalled();
    const edge = mk('x');
    await edge.svc.set('chat.off_hours_text', 'a'.repeat(1000), 'admin1');
    expect(edge.tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('chat.zalo_group_id: chuỗi rỗng được nhận (bỏ chọn nhóm) và được ghi', async () => {
    const m = mk('g-old');
    await m.svc.set('chat.zalo_group_id', '', 'admin1');
    expect(m.tx.systemConfig.upsert).toHaveBeenCalledTimes(1);
    expect(m.tx.systemConfig.upsert.mock.calls[0]![0]).toMatchObject({ update: { value: '' } });
  });

  it.each([
    ['toàn khoảng trắng', '   '],
    ['có khoảng trắng giữa', '123 456'],
    ['dài hơn 64 ký tự', '1'.repeat(65)],
    ['không phải chuỗi', 123],
  ])('chat.zalo_group_id từ chối: %s, không ghi', async (_name, value) => {
    const m = mk('g-old');
    await expect(m.svc.set('chat.zalo_group_id', value, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('chat.zalo_group_id: đúng 64 ký tự được nhận', async () => {
    const m = mk('x');
    await m.svc.set('chat.zalo_group_id', '1'.repeat(64), 'admin1');
    expect(m.tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('retention.support_chat_days: số nguyên 90–3650', async () => {
    const ok = mk(365);
    await ok.svc.set('retention.support_chat_days', 90, 'admin1');
    expect(ok.tx.systemConfig.upsert).toHaveBeenCalled();
    for (const bad of [89, 3651, 100.5]) {
      const m = mk(365);
      await expect(m.svc.set('retention.support_chat_days', bad, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('SystemConfigService.set — khoá nhịp chơi người mới của Vườn Xanh', () => {
  function mk() {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(lockable(tx))) } as unknown as PrismaService;
    return { svc: new SystemConfigService(prisma), tx };
  }

  it.each([
    ['game.first_harvest_points', [2000, 0, 10_000], [-1, 10_001, 2.5, 2_000_000]],
    ['game.first_checkin_bonus', [50, 0, 10_000], [-1, 10_001, 0.5]],
    ['game.comeback_gap_days', [7, 3, 365], [0, 1, 2, 366, 7.5]],
    ['game.comeback_seeds', [60, 0], [-1, 10_001, 1.5]],
    ['game.harvest_coupon_monthly_cap', [4, 0, 100], [-1, 101, 4.5]],
    ['game.quiz_wrong_seeds', [2, 0, 1000], [-1, 1001, 0.5]],
  ] as const)('%s: nhận %j, từ chối %j', async (key, goods, bads) => {
    for (const ok of goods) {
      const m = mk();
      await m.svc.set(key, ok, 'admin1');
      expect(m.tx.systemConfig.upsert).toHaveBeenCalled();
    }
    for (const bad of bads) {
      const m = mk();
      await expect(m.svc.set(key, bad, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });

  it('game.tree_target_ladder: nhận mảng số nguyên dương tăng dần (1 đến 10 phần tử)', async () => {
    for (const ok of [[60, 300, 600], [600], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]) {
      const m = mk();
      await m.svc.set('game.tree_target_ladder', ok, 'admin1');
      expect(m.tx.systemConfig.upsert).toHaveBeenCalled();
    }
  });

  it('game.tree_target_ladder: từ chối rỗng, quá 10 phần tử, 0/âm/lẻ/chuỗi/quá lớn, không tăng dần hoặc trùng, không phải mảng', async () => {
    const bads: unknown[] = [
      [],
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      [0, 300],
      [-60, 300],
      [60.5, 300],
      ['60', 300],
      [60, 100_001],
      [300, 60, 600],
      [60, 60, 600],
      600,
      { 0: 60 },
      null,
    ];
    for (const bad of bads) {
      const m = mk();
      await expect(m.svc.set('game.tree_target_ladder', bad as number[], 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.systemConfig.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('SystemConfigService.set waste.enabled', () => {
  const rulesFindUnique = (rules: unknown) =>
    jest.fn().mockImplementation(async ({ where }: { where: { key: string } }) => {
      if (where.key === 'waste.rules_text') return rules === undefined ? null : { value: rules };
      return { value: false };
    });

  it('không cho bật khi thể lệ rỗng, trống chữ hoặc chưa có dòng', async () => {
    for (const rules of ['', '   \n', undefined]) {
      const { prisma, upsert } = makePrisma({ findUnique: rulesFindUnique(rules) });
      const service = new SystemConfigService(prisma);
      await expect(service.set('waste.enabled', true, 'admin1')).rejects.toThrow(/thể lệ/);
      expect(upsert).not.toHaveBeenCalled();
    }
  });

  it('bật được khi đã có thể lệ; tắt luôn được dù thể lệ rỗng', async () => {
    const ok = makePrisma({ findUnique: rulesFindUnique('Thể lệ chương trình') });
    await new SystemConfigService(ok.prisma).set('waste.enabled', true, 'admin1');
    expect(ok.upsert).toHaveBeenCalledTimes(1);
    const off = makePrisma({ findUnique: rulesFindUnique('') });
    await new SystemConfigService(off.prisma).set('waste.enabled', false, 'admin1');
    expect(off.upsert).toHaveBeenCalledTimes(1);
  });

  it('không cho xoá trắng thể lệ khi Đổi rác đang bật; tắt rồi hoặc sửa thành chữ khác thì được', async () => {
    const on = (rules: string) =>
      jest.fn().mockImplementation(async ({ where }: { where: { key: string } }) => ({ value: where.key === 'waste.enabled' ? true : rules }));
    const blocked = makePrisma({ findUnique: on('Thể lệ cũ') });
    await expect(new SystemConfigService(blocked.prisma).set('waste.rules_text', '  ', 'admin1')).rejects.toThrow(/thể lệ/);
    expect(blocked.upsert).not.toHaveBeenCalled();
    const edit = makePrisma({ findUnique: on('Thể lệ cũ') });
    await new SystemConfigService(edit.prisma).set('waste.rules_text', 'Thể lệ mới', 'admin1');
    expect(edit.upsert).toHaveBeenCalledTimes(1);
    const off = makePrisma({ findUnique: rulesFindUnique('Thể lệ cũ') });
    await new SystemConfigService(off.prisma).set('waste.rules_text', '', 'admin1');
    expect(off.upsert).toHaveBeenCalledTimes(1);
  });
});

describe('SystemConfigService.set: đánh dấu danh sách ảnh /img cũ', () => {
  const mkStale = () => ({ markStale: jest.fn() });

  it.each([
    ['affiliate.commission_eligible_roles', ['DEALER']],
    ['storefront.require_approval', false],
  ])('khoá hiển thị gian hàng "%s" → đánh dấu đúng một lần, SAU giao dịch, cache khoá đó đã xoá', async (key, value) => {
    const stale = mkStale();
    const { prisma, upsert } = makePrisma({ existing: { value: Array.isArray(value) ? ['DEALER', 'STAFF'] : true } });
    const service = new SystemConfigService(prisma, stale as never);
    await service.get(key, undefined as never);
    const cache = (service as unknown as { cache: Map<string, unknown> }).cache;
    expect(cache.has(key)).toBe(true);
    let insideCalls = -1;
    let cachedInside = false;
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: (tx: unknown) => unknown) => {
      const out = await cb(prisma);
      insideCalls = stale.markStale.mock.calls.length;
      cachedInside = cache.has(key);
      return out;
    });
    await service.set(key, value as object | boolean, 'admin1');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(insideCalls).toBe(0);
    expect(cachedInside).toBe(true);
    expect(cache.has(key)).toBe(false);
    expect(stale.markStale).toHaveBeenCalledTimes(1);
  });

  it('khoá không liên quan hiển thị gian hàng → KHÔNG đánh dấu', async () => {
    const stale = mkStale();
    const { prisma } = makePrisma({ existing: { value: 100000 } });
    await new SystemConfigService(prisma, stale as never).set('wallet.withdraw_min', 150000, 'admin1');
    expect(stale.markStale).not.toHaveBeenCalled();
  });

  it('giao dịch ném lỗi trên khoá hiển thị → KHÔNG đánh dấu', async () => {
    const stale = mkStale();
    const { prisma } = makePrisma({ existing: { value: true }, upsert: jest.fn().mockRejectedValue(new Error('db down')) });
    await expect(new SystemConfigService(prisma, stale as never).set('storefront.require_approval', false, 'admin1')).rejects.toThrow('db down');
    expect(stale.markStale).not.toHaveBeenCalled();
  });

  it('bị chặn đổi kiểu trên khoá hiển thị → KHÔNG đánh dấu', async () => {
    const stale = mkStale();
    const { prisma } = makePrisma({ existing: { value: true } });
    await expect(new SystemConfigService(prisma, stale as never).set('storefront.require_approval', 'x' as never, 'admin1')).rejects.toThrow(BadRequestException);
    expect(stale.markStale).not.toHaveBeenCalled();
  });

  it('không tiêm ImageRegistryStale (@Optional) → set khoá hiển thị vẫn chạy, không ném', async () => {
    const { prisma } = makePrisma({ existing: { value: true } });
    await expect(new SystemConfigService(prisma).set('storefront.require_approval', false, 'admin1')).resolves.toBeUndefined();
  });
});

describe('SystemConfigService.get: không ghi giá trị cũ vào cache khi set() xen giữa', () => {
  const deferred = <T>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  it('get đang chờ DB, set() commit xong, get nhận dòng CŨ → không cache; lần get sau đọc lại DB', async () => {
    const pending = deferred<{ value: unknown } | null>();
    const findUnique = jest
      .fn()
      .mockReturnValueOnce(pending.promise) // get lần 1 (chờ)
      .mockResolvedValueOnce({ value: 'v1' }) // đọc trong tx của set()
      .mockResolvedValue({ value: 'v2' }); // get lần 2
    const { prisma } = makePrisma({ findUnique });
    const service = new SystemConfigService(prisma);
    const first = service.get<string>('misc.key');
    await service.set('misc.key', 'v2', 'admin1');
    pending.resolve({ value: 'v1' });
    expect(await first).toBe('v1');
    const callsBefore = findUnique.mock.calls.length;
    expect(await service.get<string>('misc.key')).toBe('v2');
    expect(findUnique.mock.calls.length).toBe(callsBefore + 1);
  });

  it('nhánh fallback: dòng null về sau set() → không cache fallback; lần get sau đọc lại DB', async () => {
    const pending = deferred<{ value: unknown } | null>();
    const findUnique = jest
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(null) // đọc trong tx của set()
      .mockResolvedValue({ value: 'v2' });
    const { prisma } = makePrisma({ findUnique });
    const service = new SystemConfigService(prisma);
    const first = service.get<string>('misc.key', 'fb');
    await service.set('misc.key', 'v2', 'admin1');
    pending.resolve(null);
    expect(await first).toBe('fb');
    const callsBefore = findUnique.mock.calls.length;
    expect(await service.get<string>('misc.key', 'fb')).toBe('v2');
    expect(findUnique.mock.calls.length).toBe(callsBefore + 1);
  });

  it('không có set() xen giữa → vẫn cache: lần get thứ hai không đọc DB', async () => {
    const findUnique = jest.fn().mockResolvedValue({ value: 'v1' });
    const { prisma } = makePrisma({ findUnique });
    const service = new SystemConfigService(prisma);
    await service.get('misc.key');
    await service.get('misc.key');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('set() trên khoá khác cũng chặn cache của get đang chờ (đếm theo lần ghi, chỉ làm mất một lần cache)', async () => {
    const pending = deferred<{ value: unknown } | null>();
    const findUnique = jest.fn().mockReturnValueOnce(pending.promise).mockResolvedValue({ value: 'x' });
    const { prisma } = makePrisma({ findUnique });
    const service = new SystemConfigService(prisma);
    const first = service.get<string>('misc.a');
    await service.set('misc.b', 'x', 'admin1');
    pending.resolve({ value: 'a' });
    await first;
    await service.get<string>('misc.a');
    expect(findUnique.mock.calls.filter((c) => c[0].where.key === 'misc.a').length).toBe(2);
  });
});

describe('SystemConfigService.update: giá trị không đổi thì không ghi (tubu-w11-01)', () => {
  function makeTx(stored: unknown) {
    const upsert = jest.fn().mockResolvedValue({});
    const historyCreate = jest.fn().mockResolvedValue({});
    const tx = {
      systemConfig: { createMany: jest.fn().mockResolvedValue({ count: 0 }), upsert, findUnique: jest.fn() },
      systemConfigHistory: { create: historyCreate },
      $queryRaw: jest.fn().mockResolvedValue([{ value: stored }]),
    };
    const prisma = { $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)) } as unknown as PrismaService;
    return { prisma, tx, upsert, historyCreate };
  }
  const KEY = 'catalog.refill_pairs_override';
  const STORED = [{ bottleSlug: 'a', refillSlug: 'r' }];

  it('bản mới bằng bản đang lưu (kể cả khác thứ tự khoá trong object): không upsert, không thêm dòng lịch sử, vẫn trả giá trị', async () => {
    const { prisma, upsert, historyCreate } = makeTx(STORED);
    const out = await new SystemConfigService(prisma).update(KEY, [], () => [{ refillSlug: 'r', bottleSlug: 'a' }], 'po');
    expect(out).toEqual(STORED);
    expect(upsert).not.toHaveBeenCalled();
    expect(historyCreate).not.toHaveBeenCalled();
  });

  it('`read` đọc khoá khác bằng chính transaction đang giữ khoá dòng, không qua cache của get', async () => {
    const { prisma, tx } = makeTx(STORED);
    tx.systemConfig.findUnique.mockResolvedValueOnce({ value: ['chai-moi-chan'] }).mockResolvedValueOnce(null);
    const service = new SystemConfigService(prisma);
    const seen: unknown[] = [];
    await service.update(KEY, [], async (cur, read) => {
      seen.push(await read('catalog.refill_pairs_block'), await read('misc.none'));
      return cur as object[];
    }, 'po');
    expect(seen).toEqual([['chai-moi-chan'], undefined]);
    expect(tx.systemConfig.findUnique).toHaveBeenCalledWith({ where: { key: 'catalog.refill_pairs_block' } });
  });

  it('bản mới khác: ghi như cũ, kèm một dòng lịch sử', async () => {
    const { prisma, upsert, historyCreate } = makeTx(STORED);
    await new SystemConfigService(prisma).update(KEY, [], (cur) => [...(cur as object[]), { bottleSlug: 'b', refillSlug: 'r' }], 'po');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(historyCreate).toHaveBeenCalledTimes(1);
  });
});

describe('SystemConfigService.set: bật khu Thực phẩm/Hoa chỉ khi hàng rào TP.HCM đủ (R22)', () => {
  const store = (cfg: Record<string, unknown>) =>
    jest.fn().mockImplementation(async ({ where }: { where: { key: string } }) => (where.key in cfg ? { value: cfg[where.key] } : null));
  const WARDS = ['84_VN7926740'];

  it.each(['zones.food_enabled', 'zones.flower_enabled'])('%s: KHÔNG bật được khi danh sách phường loại rỗng/thiếu/chỉ chữ trắng', async (key) => {
    for (const wards of [undefined, [], ['  '], 'x']) {
      const { prisma, upsert } = makePrisma({ findUnique: store(wards === undefined ? {} : { 'zones.hcm_excluded_wards': wards }) });
      await expect(new SystemConfigService(prisma).set(key, true, 'admin1')).rejects.toThrow(/danh sách phường loại/);
      expect(upsert).not.toHaveBeenCalled();
    }
  });
  it('bật được khi có danh sách; tắt khu luôn được (kể cả danh sách rỗng)', async () => {
    const on = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': WARDS }) });
    await new SystemConfigService(on.prisma).set('zones.food_enabled', true, 'admin1');
    expect(on.upsert).toHaveBeenCalledTimes(1);
    const off = makePrisma({ findUnique: store({}) });
    await new SystemConfigService(off.prisma).set('zones.flower_enabled', false, 'admin1');
    expect(off.upsert).toHaveBeenCalledTimes(1);
  });
  it('công tắc zones.hcm_only_enabled đang TẮT: không bật được khu', async () => {
    const { prisma, upsert } = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': WARDS, 'zones.hcm_only_enabled': false }) });
    await expect(new SystemConfigService(prisma).set('zones.food_enabled', true, 'admin1')).rejects.toThrow(/hcm_only_enabled/);
    expect(upsert).not.toHaveBeenCalled();
  });
  it('khu đang bật: không xoá danh sách phường loại, không tắt công tắc hcm_only; khu tắt thì sửa tự do', async () => {
    const live = { 'zones.food_enabled': true, 'zones.hcm_excluded_wards': WARDS, 'zones.hcm_only_enabled': true };
    const a = makePrisma({ findUnique: store(live) });
    await expect(new SystemConfigService(a.prisma).set('zones.hcm_excluded_wards', [], 'admin1')).rejects.toThrow(/Tắt khu trước/);
    const b = makePrisma({ findUnique: store(live) });
    await expect(new SystemConfigService(b.prisma).set('zones.hcm_only_enabled', false, 'admin1')).rejects.toThrow(/Tắt khu trước/);
    expect(a.upsert).not.toHaveBeenCalled();
    expect(b.upsert).not.toHaveBeenCalled();
    const c = makePrisma({ findUnique: store(live) });
    await new SystemConfigService(c.prisma).set('zones.hcm_excluded_wards', [...WARDS, '84_VN7926741'], 'admin1');
    expect(c.upsert).toHaveBeenCalledTimes(1);
    const off = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': WARDS }) });
    await new SystemConfigService(off.prisma).set('zones.hcm_only_enabled', false, 'admin1');
    expect(off.upsert).toHaveBeenCalledTimes(1);
  });
});

describe('SystemConfigService.set: cổng hàng rào TP.HCM, vòng Opus R22', () => {
  const store = (cfg: Record<string, unknown>) =>
    jest.fn().mockImplementation(async ({ where }: { where: { key: string } }) => (where.key in cfg ? { value: cfg[where.key] } : null));
  const WARDS = ['84_VN7926740'];

  it('CAO: zones.enabled = true cũng bị chặn khi danh sách phường loại chưa đủ (hàng CDL- bán được chỉ cần zones.enabled + zone_storefronts)', async () => {
    const { prisma, upsert } = makePrisma({ findUnique: store({}) });
    await expect(new SystemConfigService(prisma).set('zones.enabled', true, 'admin1')).rejects.toThrow(/danh sách phường loại/);
    expect(upsert).not.toHaveBeenCalled();
    const ok = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': WARDS }) });
    await new SystemConfigService(ok.prisma).set('zones.enabled', true, 'admin1');
    expect(ok.upsert).toHaveBeenCalledTimes(1);
    const off = makePrisma({ findUnique: store({}) });
    await new SystemConfigService(off.prisma).set('zones.enabled', false, 'admin1');
    expect(off.upsert).toHaveBeenCalledTimes(1);
  });

  it('TB: chuỗi rác, tên phường trơn, mã tỉnh trơn hay mã ngoài tỉnh 79 KHÔNG tính là danh sách đủ; chỉ cần MỘT mã 84_VN79… hợp lệ (viết hoa/thường, có/không gạch dưới)', async () => {
    for (const wards of [['abc'], ['Thủ Dầu Một'], ['84_VN79'], ['84_VN0112345'], [5, null], ['  ']]) {
      const { prisma, upsert } = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': wards }) });
      await expect(new SystemConfigService(prisma).set('zones.food_enabled', true, 'admin1')).rejects.toThrow(/mã phường hợp lệ/);
      expect(upsert).not.toHaveBeenCalled();
    }
    for (const wards of [['84_vn79_26740'], ['Thủ Dầu Một', '84VN7926740']]) {
      const { prisma, upsert } = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': wards }) });
      await new SystemConfigService(prisma).set('zones.flower_enabled', true, 'admin1');
      expect(upsert).toHaveBeenCalledTimes(1);
    }
  });

  it('TB: đọc DB TRONG giao dịch dưới khoá advisory chung (không qua cache), và khoá khu đang bật chặn sửa danh sách thành danh sách không còn mã hợp lệ', async () => {
    const live = { 'zones.enabled': true, 'zones.hcm_excluded_wards': WARDS };
    const a = makePrisma({ findUnique: store(live) });
    await expect(new SystemConfigService(a.prisma).set('zones.hcm_excluded_wards', ['Thủ Dầu Một'], 'admin1')).rejects.toThrow(/không còn mã phường hợp lệ/);
    // Khoá advisory đi qua $executeRaw (pg_advisory_xact_lock trả void: $queryRaw làm Prisma ném 'Failed to deserialize column of type void', mọi lần ghi zones.* trả 500).
    const lockSql = a.executeRaw.mock.calls.map((c) => (c[0] as TemplateStringsArray).join(' ')).join('|');
    expect(lockSql).toContain('pg_advisory_xact_lock');
    expect(a.queryRaw.mock.calls.map((c) => (c[0] as TemplateStringsArray).join(' ')).join('|')).not.toContain('pg_advisory_xact_lock');
    expect(a.upsert).not.toHaveBeenCalled();
    // khoá không dính hàng rào không đi qua cổng (không khoá advisory)
    const other = makePrisma({ findUnique: store({}) });
    await new SystemConfigService(other.prisma).set('waste.rules_text', 'x', 'admin1').catch(() => undefined);
    expect(other.executeRaw).not.toHaveBeenCalled();
  });

  it('update() (đọc-gộp-ghi) cũng qua cổng', async () => {
    const { prisma, upsert } = makePrisma({ findUnique: store({}) });
    await expect(new SystemConfigService(prisma).update('zones.food_enabled', false, () => true, 'admin1')).rejects.toThrow(/mã phường hợp lệ/);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('TẮT khu luôn chạy được và đi qua cổng khoá (không 500): tắt zones.enabled/food_enabled/flower_enabled lấy khoá advisory bằng $executeRaw rồi ghi', async () => {
    for (const key of ['zones.enabled', 'zones.food_enabled', 'zones.flower_enabled']) {
      const { prisma, upsert, executeRaw, queryRaw } = makePrisma({ findUnique: store({ [key]: true }) });
      await new SystemConfigService(prisma).set(key, false, 'admin1');
      expect(upsert).toHaveBeenCalledTimes(1);
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(queryRaw.mock.calls.every((c) => !(c[0] as TemplateStringsArray).join(' ').includes('advisory'))).toBe(true);
    }
  });
  it('update(): khoá advisory được lấy TRƯỚC khoá dòng (cùng thứ tự với set(), tránh deadlock)', async () => {
    const order: string[] = [];
    const { prisma, executeRaw, queryRaw } = makePrisma({ findUnique: store({ 'zones.hcm_excluded_wards': ['84_VN7926740'] }) });
    executeRaw.mockImplementation(async () => {
      order.push('advisory');
      return 0;
    });
    const orig = queryRaw.getMockImplementation()!;
    queryRaw.mockImplementation(async (sql: TemplateStringsArray, ...a: unknown[]) => {
      order.push('row-lock');
      return orig(sql, ...(a as [string]));
    });
    await new SystemConfigService(prisma).update('zones.food_enabled', false, () => false, 'admin1');
    expect(order.indexOf('advisory')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('advisory')).toBeLessThan(order.indexOf('row-lock'));
  });
});

describe('SystemConfigService: bật khu Thực phẩm/Hoa chỉ khi gian hàng của khu có chủ còn vào được Cổng người bán', () => {
  const WARDS = ['84_VN7926740'];
  const ready = { 'zones.hcm_excluded_wards': WARDS };
  const store = (cfg: Record<string, unknown>) =>
    jest.fn().mockImplementation(async ({ where }: { where: { key: string } }) => (where.key in cfg ? { value: cfg[where.key] } : null));
  const ZONES = [
    ['zones.food_enabled', 'cho-deli', 'la-vie-est-belle'],
    ['zones.flower_enabled', 'la-vie-est-belle', 'cho-deli'],
  ] as const;

  it.each(ZONES)('%s: gian hàng của khu chưa có chủ → từ chối, câu báo nêu gian hàng và việc phải làm, không ghi gì', async (key, slug) => {
    const { prisma, upsert } = makePrisma({ findUnique: store(ready), storefronts: { [slug]: { owner: null } } });
    await expect(new SystemConfigService(prisma).set(key, true, 'admin1')).rejects.toThrow(new RegExp(`${slug}.*chưa có chủ.*Gán`, 's'));
    expect(upsert).not.toHaveBeenCalled();
  });
  it.each(ZONES)('%s: chủ bị khoá, chủ sai vai, gian hàng tạm nghỉ, gian hàng chưa có → từ chối', async (key, slug) => {
    const cases: [Record<string, unknown> | null, RegExp][] = [
      [{ owner: { role: 'DEALER', isBlocked: true } }, /bị khoá/],
      [{ owner: { role: 'CUSTOMER', isBlocked: false } }, /Đại lý, Cộng tác viên hoặc Quản trị/],
      [{ ordersPausedAt: new Date() }, /Tạm nghỉ/],
      [null, /chưa có gian hàng/],
    ];
    for (const [store1, text] of cases) {
      const { prisma, upsert } = makePrisma({ findUnique: store(ready), storefronts: { [slug]: store1 as never } });
      await expect(new SystemConfigService(prisma).set(key, true, 'admin1')).rejects.toThrow(text);
      expect(upsert).not.toHaveBeenCalled();
    }
  });
  it.each(ZONES)('%s: chủ Đại lý, Cộng tác viên hoặc Quản trị còn vào được → bật được', async (key, slug) => {
    for (const role of ['DEALER', 'AFFILIATE', 'ADMIN']) {
      const { prisma, upsert } = makePrisma({ findUnique: store(ready), storefronts: { [slug]: { owner: { role, isBlocked: false } } } });
      await new SystemConfigService(prisma).set(key, true, 'admin1');
      expect(upsert).toHaveBeenCalledTimes(1);
    }
  });
  it.each(ZONES)('%s: chỉ kiểm gian hàng của CHÍNH khu đó (khu kia chưa có chủ không chặn)', async (key, _slug, other) => {
    const { prisma, upsert, storefrontFind } = makePrisma({ findUnique: store(ready), storefronts: { [other]: { owner: null } } });
    await new SystemConfigService(prisma).set(key, true, 'admin1');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(storefrontFind).toHaveBeenCalledTimes(1);
  });
  it.each(ZONES)('%s: tắt khu luôn được, kể cả khi gian hàng chưa có chủ (đường lui không bị chặn)', async (key, slug) => {
    const { prisma, upsert, storefrontFind } = makePrisma({ findUnique: store(ready), storefronts: { [slug]: { owner: null } } });
    await new SystemConfigService(prisma).set(key, false, 'admin1');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(storefrontFind).not.toHaveBeenCalled();
  });
  it('thứ tự câu báo: hàng rào TP.HCM (phường loại) báo trước, rồi mới tới chủ gian hàng', async () => {
    const { prisma } = makePrisma({ findUnique: store({}), storefronts: { 'cho-deli': { owner: null } } });
    await expect(new SystemConfigService(prisma).set('zones.food_enabled', true, 'admin1')).rejects.toThrow(/danh sách phường loại/);
  });
  it('đường update() (đọc-gộp-ghi) cũng bị chặn như set()', async () => {
    const { prisma } = makePrisma({ findUnique: store(ready), storefronts: { 'cho-deli': { owner: null } } });
    await expect(new SystemConfigService(prisma).update('zones.food_enabled', false, () => true, 'admin1')).rejects.toThrow(/chưa có chủ/);
  });
  it('zones.enabled = true: cờ khu nào đang bật mà gian hàng chưa sẵn sàng thì chặn (cờ khu bật sẵn từ trước, công tắc chung mới mở)', async () => {
    const { prisma, upsert } = makePrisma({ findUnique: store({ ...ready, 'zones.flower_enabled': true }), storefronts: { 'la-vie-est-belle': { owner: null } } });
    await expect(new SystemConfigService(prisma).set('zones.enabled', true, 'admin1')).rejects.toThrow(/la-vie-est-belle.*chưa có chủ/s);
    expect(upsert).not.toHaveBeenCalled();
    const ok = makePrisma({ findUnique: store({ ...ready, 'zones.flower_enabled': true }), storefronts: { 'cho-deli': { owner: null } } });
    await new SystemConfigService(ok.prisma).set('zones.enabled', true, 'admin1');
    expect(ok.upsert).toHaveBeenCalledTimes(1);
  });
  it('khoá khác (zones.cutoff_time) không đọc gian hàng', async () => {
    const { prisma, storefrontFind } = makePrisma({ findUnique: store(ready), storefronts: { 'cho-deli': { owner: null } } });
    await new SystemConfigService(prisma).set('zones.cutoff_time', '21:00', 'admin1');
    expect(storefrontFind).not.toHaveBeenCalled();
  });
});
