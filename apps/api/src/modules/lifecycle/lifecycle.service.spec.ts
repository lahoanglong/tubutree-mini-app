import { Logger } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

const config = {
  get: async <T>(_k: string, fb?: T): Promise<T> => fb as T,
} as unknown as SystemConfigService;

function setup(rows: unknown[], existing: unknown = null, claimedCount = 1) {
  const queryRaw = jest.fn().mockResolvedValue(rows);
  const findUnique = jest.fn().mockResolvedValue(existing);
  const create = jest.fn().mockResolvedValue({});
  const updateMany = jest.fn().mockResolvedValue({ count: claimedCount });
  const prisma = {
    $queryRaw: queryRaw,
    reorderReminder: { findUnique, create, updateMany },
  } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
  return { svc: new LifecycleService(prisma, config, notifications), create, updateMany, notify, findUnique, queryRaw };
}

const row = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  variationId: 'v1',
  productName: 'Dầu gội Visante 500ml',
  productSlug: 'dau-goi-visante-500ml',
  lastOrderAt: new Date('2026-04-01'),
  ...over,
});

describe('LifecycleService.sendReorderReminders (§6.14.7)', () => {
  it('sản phẩm tới hạn, chưa từng nhắc → notify kèm slug + variationId (CTA "Mua lại ngay" cần để dựng link /product/:slug — A1-01=A2-06=A3-02)', async () => {
    const { svc, create, notify } = setup([row()], null);
    await svc.sendReorderReminders();
    expect(notify).toHaveBeenCalledWith('u1', 'REORDER_REMINDER', {
      product: 'Dầu gội Visante 500ml',
      product_slug: 'dau-goi-visante-500ml',
      variation_id: 'v1',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.remindedAt).toBeInstanceOf(Date);
  });

  it('đơn cũ không có productSlug (nullable, trước khi OrderItem có cột này) → payload BỎ QUA field product_slug thay vì gửi chuỗi rỗng', async () => {
    const { svc, notify } = setup([row({ productSlug: null })], null);
    await svc.sendReorderReminders();
    expect(notify).toHaveBeenCalledWith('u1', 'REORDER_REMINDER', { product: 'Dầu gội Visante 500ml', variation_id: 'v1' });
    const data = notify.mock.calls[0][2] as Record<string, string>;
    expect(data).not.toHaveProperty('product_slug');
  });

  it('mặc định (SystemConfig chưa cấu hình reorder.*) → ngưỡng nhắc nằm TRONG cửa sổ 30 ngày, không trễ hơn (A1-01=A2-06=A3-02: mặc định cũ 60×0,85≈51 ngày đã trễ hơn cửa sổ)', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    // threshold là tham số Date đầu tiên nội suy vào $queryRaw (đoạn Prisma.sql lồng trong câu đứng trước nó) — xem HAVING MAX(...) <= ${threshold}.
    const threshold = (queryRaw.mock.calls[0] as unknown[]).slice(1).find((v): v is Date => v instanceof Date)!;
    const daysAgo = (Date.now() - threshold.getTime()) / 864e5;
    expect(daysAgo).toBeLessThanOrEqual(30); // KHÔNG được trễ hơn cửa sổ 30 ngày
    expect(daysAgo).toBeGreaterThanOrEqual(20); // vẫn đủ gần cửa sổ 30 ngày (không quá sớm/vô nghĩa)
  });

  it('SYNC-8: truy vấn chỉ lấy đơn bán lẻ khách tự mua (loại đơn CTV lên hộ và đơn đại lý)', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    const sql = (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    expect(sql).toContain(`o.type::text = 'RETAIL'`);
    expect(sql).toContain('o."placedForCustomer" = false');
  });

  it('chỉ nhắc khách thật: tài khoản guest_ (Mini chưa có SĐT, đơn web chưa gộp về Zalo) không vào tập nhắc', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    const sql = (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    expect(sql).toContain('AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND');
  });

  it('chỉ nhắc mua lại hàng còn bán: biến thể và sản phẩm đang bán, sản phẩm đã duyệt', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    const sql = (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    expect(sql).toContain('JOIN products p ON p.id = v."productId"');
    expect(sql).toContain('v."isActive" = true');
    expect(sql).toContain('p."isActive" = true');
    expect(sql).toContain(`p."approvalStatus"::text = 'APPROVED'`);
  });

  it('khách đã đặt lại món (đơn mới hơn còn đang xử lý/giao) → truy vấn loại món đó khỏi tập nhắc', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    const sql = (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    expect(sql).toContain('AND NOT EXISTS (');
    expect(sql).toContain('o2."createdAt" > o."createdAt"');
    expect(sql).toContain(`o2.status::text IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING')`);
    // Quà tặng, đơn đại lý và đơn CTV lên hộ không phải khách tự mua lại: không được che nhắc.
    expect(sql).toContain('oi2."isGift" = false');
    expect(sql).toContain(`o2.type::text = 'RETAIL'`);
    expect(sql).toContain('o2."placedForCustomer" = false');
  });

  it('đã nhắc sau đơn cuối (remindedAt >= lastOrderAt) → KHÔNG nhắc lại (chống spam)', async () => {
    const { svc, notify, create, updateMany } = setup([row({ lastOrderAt: new Date('2026-04-01') })], {
      remindedAt: new Date('2026-04-20'), // đã nhắc sau đơn cuối
    });
    await svc.sendReorderReminders();
    expect(notify).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('có đơn MỚI hơn lần nhắc trước (remindedAt < lastOrderAt) → nhắc lại (claim qua updateMany)', async () => {
    const { svc, notify, updateMany } = setup([row({ lastOrderAt: new Date('2026-06-01') })], {
      remindedAt: new Date('2026-04-20'), // nhắc cũ, đã có đơn mới 06-01
    });
    await svc.sendReorderReminders();
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('không có sản phẩm tới hạn → không làm gì', async () => {
    const { svc, notify, create } = setup([]);
    await svc.sendReorderReminders();
    expect(notify).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('2 cron instance chạy chồng, đã có bản ghi: claim updateMany count=0 → bỏ qua, không notify (chống double-send)', async () => {
    const { svc, notify, updateMany } = setup(
      [row({ lastOrderAt: new Date('2026-06-01') })],
      { remindedAt: new Date('2026-04-20') },
      0,
    );
    await svc.sendReorderReminders();
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('2 cron instance chạy chồng, lần đầu nhắc: create race → P2002 → bỏ qua, không notify (chống double-send)', async () => {
    const { svc, notify, create } = setup([row()], null);
    create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    await svc.sendReorderReminders();
    expect(notify).not.toHaveBeenCalled();
  });

  it('claim rồi gửi lỗi thật (lần đầu nhắc, đường create) → xoá remindedAt để lượt sau thử lại', async () => {
    // Trước sửa: .catch(() => undefined) nuốt lỗi mà KHÔNG trả remindedAt lại — sản phẩm này
    // vĩnh viễn không được nhắc mua lại nữa (guard đầu hàm coi remindedAt đã set là "đã nhắc").
    const { svc, updateMany, notify } = setup([row()], null);
    notify.mockRejectedValue(new Error('DB timeout khi ghi notificationLog'));
    await svc.sendReorderReminders();
    expect(updateMany).toHaveBeenCalledTimes(1); // revert (create không đi qua updateMany)
    expect(updateMany.mock.calls[0]![0].data.remindedAt).toBeNull();
  });

  it('claim rồi gửi lỗi thật (đã có bản ghi, đường update) → xoá remindedAt để lượt sau thử lại', async () => {
    const { svc, updateMany, notify } = setup(
      [row({ lastOrderAt: new Date('2026-06-01') })],
      { remindedAt: new Date('2026-04-20') },
    );
    notify.mockRejectedValue(new Error('DB timeout khi ghi notificationLog'));
    await svc.sendReorderReminders();
    expect(updateMany).toHaveBeenCalledTimes(2); // claim rồi revert
    expect(updateMany.mock.calls[1]![0].data.remindedAt).toBeNull();
  });
});

describe('LifecycleService.sendReorderReminders — FIX 2 (A2-07=A3-03=A6-31): cron không còn tự dừng vĩnh viễn khi backlog > 500', () => {
  const bigBatch = (n: number, offset = 0) =>
    Array.from({ length: n }, (_, i) =>
      row({ userId: `u${offset + i}`, variationId: `v${offset + i}`, productSlug: `slug-${offset + i}` }),
    );

  it('câu SQL ORDER BY theo mức quá hạn + loại cặp ĐÃ NHẮC (reorder_reminders.remindedAt) ngay trong truy vấn — trước đây không ORDER BY và chỉ lọc ở JS sau khi fetch, nên LIMIT có thể toàn cặp cũ', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.sendReorderReminders();
    const sqlText = (queryRaw.mock.calls[0]![0] as unknown as string[]).join('?');
    expect(sqlText).toMatch(/ORDER BY/);
    expect(sqlText).toMatch(/reorder_reminders/);
    expect(sqlText).toMatch(/remindedAt/);
  });

  it('backlog 600 cặp quá hạn (> BATCH_SIZE=500) → 1 lượt chỉ THỰC SỰ xử lý 500 (không kéo dài job vô hạn)', async () => {
    const { svc, notify } = setup(bigBatch(600), null);
    await svc.sendReorderReminders();
    expect(notify).toHaveBeenCalledTimes(500);
  });

  it('lượt cron kế tiếp (SQL thật đã loại 500 cặp vừa ghi remindedAt) → tiếp tục xử lý phần CÒN LẠI ngoài 500 dòng đầu, khách mới không bị bỏ quên vĩnh viễn (đây chính là bug A2-07=A3-03=A6-31)', async () => {
    const batch1 = bigBatch(500, 0); // lượt 1: 500 cặp quá hạn nhất hiện có
    const batch2 = bigBatch(100, 500); // lượt 2 (cron ngày mai): remindedAt vừa ghi ở lượt 1 đã loại 500 cặp đó khỏi HAVING → SQL trả tiếp 100 cặp còn lại
    const { svc, notify, queryRaw } = setup([]);
    queryRaw.mockReset();
    queryRaw.mockResolvedValueOnce(batch1).mockResolvedValueOnce(batch2);

    await svc.sendReorderReminders(); // lượt 1
    expect(notify).toHaveBeenCalledTimes(500);
    const remindedInRun1 = new Set(notify.mock.calls.map((c) => c[0] as string));

    await svc.sendReorderReminders(); // lượt 2 — TRƯỚC KHI SỬA: sẽ nhận lại cùng LIMIT 500 tuỳ ý, không bao giờ tới 100 cặp mới này
    expect(notify).toHaveBeenCalledTimes(600); // 500 (lượt 1) + 100 (lượt 2) — tiến triển thật, không dừng ở 500
    const newlyReminded = notify.mock.calls.slice(500).map((c) => c[0] as string);
    expect(newlyReminded).toHaveLength(100);
    // Không cặp nào ở lượt 2 trùng với cặp đã xử lý ở lượt 1 (chống nhắc lại cặp đã nhắc).
    for (const userId of newlyReminded) expect(remindedInRun1.has(userId)).toBe(false);
  });
});

describe('LifecycleService.notifyWishlistPriceDrop (§6.14.10)', () => {
  const COOLDOWN_7D_MS = 7 * 864e5;
  // Khoá theo sản phẩm, không mang userId: notify so log theo cả họ tài khoản đã gộp của người nhận.
  const dedupe = (productId: string, _userId?: string, withinMs = COOLDOWN_7D_MS) => ({
    dedupeKey: `price-drop:${productId}`,
    dedupeWithinMs: withinMs,
  });

  function setupWishlist(
    users: string[],
    slug: string | null = 'tinh-dau-tram',
    opts: {
      merged?: { id: string; mergedIntoId: string }[];
      /** Khách đã tắt khuyến mãi / bị khoá. */
      promoOff?: string[];
      blocked?: string[];
      recentlyAlerted?: string[];
      cfg?: Record<string, unknown>;
      product?: { isActive: boolean; approvalStatus: string };
      notify?: jest.Mock;
    } = {},
  ) {
    const findMany = jest.fn().mockResolvedValue(users.map((userId, i) => ({ id: `w${String(i + 1).padStart(5, '0')}`, userId })));
    const state = opts.product ?? { isActive: true, approvalStatus: 'APPROVED' };
    const product = { findUnique: jest.fn().mockResolvedValue(slug === null ? null : { slug, ...state }) };
    const logFindMany = jest.fn().mockResolvedValue((opts.recentlyAlerted ?? []).map((userId) => ({ userId })));
    const userFindMany = jest.fn(async ({ where }: { where: { id?: { in: string[] }; mergedIntoId?: { in: string[] } } }) => {
      const merged = opts.merged ?? [];
      if (where.id)
        return where.id.in.map((id) => ({
          id,
          mergedIntoId: merged.find((m) => m.id === id)?.mergedIntoId ?? null,
          notifyPromo: !(opts.promoOff ?? []).includes(id),
          isBlocked: (opts.blocked ?? []).includes(id),
        }));
      return merged.filter((m) => where.mergedIntoId!.in.includes(m.mergedIntoId));
    });
    const prisma = {
      user: { findMany: userFindMany },
      wishlist: { findMany },
      product,
      notificationLog: { findMany: logFindMany },
    } as unknown as PrismaService;
    const notify = opts.notify ?? jest.fn().mockResolvedValue(undefined);
    const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> => (k in (opts.cfg ?? {}) ? (opts.cfg![k] as T) : (fb as T)),
    } as unknown as SystemConfigService;
    return { svc: new LifecycleService(prisma, cfg, notifications), notify, findMany, logFindMany };
  }

  it('báo cho tất cả user đã wishlist sản phẩm', async () => {
    const { svc, notify } = setupWishlist(['u1', 'u2']);
    await svc.notifyWishlistPriceDrop('p1', 'Tinh dầu tràm');
    expect(notify).toHaveBeenCalledTimes(2);
    // C-085: kèm product_slug để nút trong thông báo mở đúng sản phẩm.
    const data = { product: 'Tinh dầu tràm', product_slug: 'tinh-dau-tram', product_id: 'p1', price_note: '' };
    expect(notify).toHaveBeenCalledWith('u1', 'PRICE_DROP_ALERT', data, dedupe('p1', 'u1'));
    expect(notify).toHaveBeenCalledWith('u2', 'PRICE_DROP_ALERT', data, dedupe('p1', 'u2'));
  });

  it('tra sản phẩm lỗi → KHÔNG báo (không biết hàng còn bán không), 1 dòng log cảnh báo có productId', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { svc, notify, findMany } = setupWishlist(['u1']);
    (svc as unknown as { prisma: { product: { findUnique: jest.Mock } } }).prisma.product.findUnique.mockRejectedValue(new Error('db down'));
    await svc.notifyWishlistPriceDrop('p1', 'Tinh dầu tràm');
    expect(notify).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('product=p1');
    warn.mockRestore();
  });

  it('không tìm thấy slug → vẫn báo, chỉ thiếu product_slug', async () => {
    const { svc, notify } = setupWishlist(['u1'], null);
    await svc.notifyWishlistPriceDrop('p1', 'Tinh dầu tràm');
    expect(notify).toHaveBeenCalledWith('u1', 'PRICE_DROP_ALERT', { product: 'Tinh dầu tràm', product_id: 'p1', price_note: '' }, dedupe('p1', 'u1'));
  });

  it('không ai wishlist → không báo', async () => {
    const { svc, notify } = setupWishlist([]);
    await svc.notifyWishlistPriceDrop('p1', 'X');
    expect(notify).not.toHaveBeenCalled();
  });

  // ENGAGE-18: thông báo chỉ nói "đang giảm giá", giảm 1đ cũng gửi, giá dao động thì nhắc lặp.
  it('sản phẩm đã tắt hoặc chưa duyệt (đồng bộ vẫn đổi giá): không báo, không đọc wishlist', async () => {
    for (const state of [{ isActive: false, approvalStatus: 'APPROVED' }, { isActive: true, approvalStatus: 'PENDING_REVIEW' }]) {
      const { svc, notify, findMany } = setupWishlist(['u1'], 'tinh-dau-tram', { product: state });
      await svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 50_000 });
      expect(notify).not.toHaveBeenCalled();
      expect(findMany).not.toHaveBeenCalled();
    }
  });

  // P-T2-514: cooldown phải lọc TRƯỚC khi cắt trần người nhận, nếu không 2000 người đầu (đang cooldown) chặn mãi người thứ 2001 trở đi.
  it('2500 người yêu thích, 2000 người đầu đang trong cooldown: người 2001..2500 vẫn được báo (đọc tiếp trang sau, không dừng ở 2000 dòng đầu)', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: `w${String(i + 1).padStart(5, '0')}`, userId: `u${i + 1}` }));
    const alerted = new Set(all.slice(0, 2000).map((r) => r.userId));
    const findMany = jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
      const after = args.where.id?.gt;
      return all.filter((r) => (after === undefined ? true : r.id > after)).slice(0, args.take);
    });
    const logFindMany = jest.fn(async (args: { where: { userId: { in: string[] } } }) => args.where.userId.in.filter((u) => alerted.has(u)).map((userId) => ({ userId })));
    const prisma = {
      user: { findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in ?? []).map((id) => ({ id, mergedIntoId: null, notifyPromo: true, isBlocked: false }))) },
      wishlist: { findMany },
      product: { findUnique: jest.fn().mockResolvedValue({ slug: 'tinh-dau-tram', isActive: true, approvalStatus: 'APPROVED' }) },
      notificationLog: { findMany: logFindMany },
    } as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const cfg = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
    const svc = new LifecycleService(prisma, cfg, { notify, notifySafe: notify } as unknown as NotificationsService);
    await svc.notifyWishlistPriceDrop('p1', 'Tinh dầu tràm');
    expect(notify).toHaveBeenCalledTimes(500);
    expect(notify.mock.calls.map((c) => c[0] as string).sort()).toEqual(all.slice(2000).map((r) => r.userId).sort());
  });

  it('nhiều hơn trần người chưa được báo: chỉ gửi tối đa PRICE_DROP_MAX_RECIPIENTS (2000) mỗi lần, không dựa vào việc cắt trước', async () => {
    const all = Array.from({ length: 2600 }, (_, i) => ({ id: `w${String(i + 1).padStart(5, '0')}`, userId: `u${i + 1}` }));
    const findMany = jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
      const after = args.where.id?.gt;
      return all.filter((r) => (after === undefined ? true : r.id > after)).slice(0, args.take);
    });
    const prisma = {
      user: { findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in ?? []).map((id) => ({ id, mergedIntoId: null, notifyPromo: true, isBlocked: false }))) },
      wishlist: { findMany },
      product: { findUnique: jest.fn().mockResolvedValue({ slug: 's', isActive: true, approvalStatus: 'APPROVED' }) },
      notificationLog: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const cfg = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
    await new LifecycleService(prisma, cfg, { notify, notifySafe: notify } as unknown as NotificationsService).notifyWishlistPriceDrop('p1', 'X');
    expect(notify).toHaveBeenCalledTimes(2000);
  });

  describe('giá cũ/mới, ngưỡng giảm tối thiểu và cooldown (ENGAGE-18)', () => {
    it('có giá → nội dung ghi giá cũ và giá mới', async () => {
      const { svc, notify } = setupWishlist(['u1']);
      await svc.notifyWishlistPriceDrop('p1', 'Tinh dầu tràm', { oldPrice: 120_000, newPrice: 99_000 });
      expect(notify).toHaveBeenCalledWith(
        'u1',
        'PRICE_DROP_ALERT',
        expect.objectContaining({ price_note: ' từ 120.000đ xuống 99.000đ' }),
        dedupe('p1', 'u1'),
      );
    });

    it('giảm dưới ngưỡng (mặc định 5%) → không báo và không đọc wishlist', async () => {
      const { svc, notify, findMany } = setupWishlist(['u1']);
      await svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 99_000 });
      expect(notify).not.toHaveBeenCalled();
      expect(findMany).not.toHaveBeenCalled();
    });

    it('giảm đúng ngưỡng 5% → báo', async () => {
      const { svc, notify } = setupWishlist(['u1']);
      await svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 95_000 });
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('ngưỡng đổi bằng wishlist.price_drop_min_pct', async () => {
      const { svc, notify } = setupWishlist(['u1'], 'x', { cfg: { 'wishlist.price_drop_min_pct': 0.2 } });
      await svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 90_000 });
      expect(notify).not.toHaveBeenCalled();
    });

    it('giá mới không thấp hơn giá cũ → không báo', async () => {
      const { svc, notify } = setupWishlist(['u1']);
      await svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 90_000, newPrice: 100_000 });
      expect(notify).not.toHaveBeenCalled();
    });

    it('đã báo ở tài khoản NGUỒN đã gộp → khách đích vẫn trong cooldown, không báo lại', async () => {
      const { svc, notify, logFindMany } = setupWishlist(['u1', 'u2'], 'x', { merged: [{ id: 'old1', mergedIntoId: 'u1' }], recentlyAlerted: ['old1'] });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('u2', 'PRICE_DROP_ALERT', expect.anything(), expect.anything());
      expect([...logFindMany.mock.calls[0][0].where.userId.in].sort()).toEqual(['old1', 'u1', 'u2']);
    });

    it('u1 và tài khoản nguồn old1 cùng yêu thích, chưa ai được báo → chỉ báo MỘT lần, bằng id đích u1', async () => {
      const { svc, notify } = setupWishlist(['u1', 'old1'], 'x', { merged: [{ id: 'old1', mergedIntoId: 'u1' }] });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]![0]).toBe('u1');
    });

    it('khách đã gộp có dòng yêu thích ở hai trang khác nhau → vẫn chỉ nhận một tin (seenOwners dùng chung mọi trang)', async () => {
      const page1 = Array.from({ length: 2000 }, (_, i) => ({ id: `w${String(i).padStart(5, '0')}`, userId: i === 0 ? 'u1' : `x${i}` }));
      const page2 = [{ id: 'w99999', userId: 'old1' }];
      const { svc, notify, findMany, logFindMany } = setupWishlist([], 'x', { merged: [{ id: 'old1', mergedIntoId: 'u1' }] });
      findMany.mockReset().mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
      // 1999 người của trang 1 đang cooldown nên vòng lặp còn chỗ và đọc sang trang 2 (nơi old1 nằm).
      logFindMany.mockReset().mockImplementation(async ({ where }: { where: { userId: { in: string[] } } }) => where.userId.in.filter((u) => u.startsWith('x')).map((userId) => ({ userId })));
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify.mock.calls.filter((c) => c[0] === 'u1')).toHaveLength(1);
      expect(notify.mock.calls.some((c) => c[0] === 'old1')).toBe(false);
    });

    it('khách tắt khuyến mãi hoặc bị khoá không chiếm trần người nhận và không được gọi notify', async () => {
      const { svc, notify } = setupWishlist(['u1', 'u2', 'u3'], 'x', { promoOff: ['u1'], blocked: ['u2'] });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify.mock.calls.map((c) => c[0])).toEqual(['u3']);
    });

    it('2000 người đầu tắt khuyến mãi: người ở trang sau vẫn được báo (người tắt không chiếm trần)', async () => {
      const page1 = Array.from({ length: 2001 }, (_, i) => ({ id: `w${String(i).padStart(5, '0')}`, userId: `off${i}` }));
      const page2 = [{ id: 'w99999', userId: 'late' }];
      const { svc, notify, findMany } = setupWishlist([], 'x');
      findMany.mockReset().mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
      const userFindMany = (svc as unknown as { prisma: { user: { findMany: jest.Mock } } }).prisma.user.findMany;
      userFindMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
        (where.id?.in ?? []).map((id) => ({ id, mergedIntoId: null, notifyPromo: !id.startsWith('off'), isBlocked: false })),
      );
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify.mock.calls.map((c) => c[0])).toEqual(['late']);
    });

    it('user đã được báo sản phẩm này trong cooldown → bỏ qua, người khác vẫn được báo', async () => {
      const { svc, notify, logFindMany } = setupWishlist(['u1', 'u2'], 'x', { recentlyAlerted: ['u1'] });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('u2', 'PRICE_DROP_ALERT', expect.anything(), dedupe('p1', 'u2'));
      const where = logFindMany.mock.calls[0][0].where;
      expect(where.templateCode).toBe('PRICE_DROP_ALERT');
      expect(where.userId).toEqual({ in: ['u1', 'u2'] });
      expect(where.payload).toEqual({ path: ['data', 'product_id'], equals: 'p1' });
      const days = (Date.now() - where.sentAt.gte.getTime()) / 864e5;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThan(7.01);
    });

    it('wishlist.price_drop_cooldown_days = 0 → tắt cooldown, không truy vấn log', async () => {
      const { svc, notify, logFindMany } = setupWishlist(['u1'], 'x', { cfg: { 'wishlist.price_drop_cooldown_days': 0 } });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(logFindMany).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
      // dedupeWithinMs = 0 sẽ bị notify hiểu là "chặn vĩnh viễn": cooldown tắt thì không được gắn khoá.
      expect(notify.mock.calls[0][3]).toBeUndefined();
    });

    it('cooldown đổi bằng wishlist.price_drop_cooldown_days → cửa sổ chống trùng đúng bằng cooldown', async () => {
      const { svc, notify } = setupWishlist(['u1'], 'x', { cfg: { 'wishlist.price_drop_cooldown_days': 3 } });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify.mock.calls[0][3]).toEqual(dedupe('p1', 'u1', 3 * 864e5));
    });

    it('cooldown cấu hình sai (âm, chữ, quá 90 ngày) → rơi về 7 ngày cho cả đọc log lẫn chống trùng', async () => {
      for (const bad of [-1, 'abc', 91, Number.NaN]) {
        const { svc, notify } = setupWishlist(['u1'], 'x', { cfg: { 'wishlist.price_drop_cooldown_days': bad } });
        await svc.notifyWishlistPriceDrop('p1', 'X');
        expect(notify.mock.calls[0][3]).toEqual(dedupe('p1', 'u1'));
      }
    });

    it('tất cả đều đang trong cooldown → không báo ai', async () => {
      const { svc, notify } = setupWishlist(['u1'], 'x', { recentlyAlerted: ['u1'] });
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(notify).not.toHaveBeenCalled();
    });
  });

  // C-T-PRICE-DROP-2: cron Giờ vàng và đồng bộ Pancake cùng gọi hàm này; cả hai đọc log cooldown trước khi bên nào kịp ghi tin.
  describe('hai lượt chạy chồng cho cùng sản phẩm (cron Giờ vàng + đồng bộ Pancake)', () => {
    function dedupingNotify() {
      const seen = new Map<string, number>();
      const delivered: string[] = [];
      const notify = jest.fn(async (userId: string, _tpl: string, data: Record<string, string>, opts?: { dedupeKey?: string; dedupeWithinMs?: number }) => {
        // Giả lập NotificationsService.notify: kiểm-và-ghi theo (khách, dedupeKey) không có điểm nhường giữa hai bước, như khoá advisory.
        await Promise.resolve();
        if (opts?.dedupeKey) {
          const k = `${userId}|${opts.dedupeKey}`;
          const at = seen.get(k);
          if (at !== undefined && (!opts.dedupeWithinMs || Date.now() - at < opts.dedupeWithinMs)) return true;
          seen.set(k, Date.now());
        }
        delivered.push(`${userId}|${data.product_id}`);
        return true;
      });
      return { notify, delivered };
    }

    it('Promise.all hai lượt cùng sản phẩm, cùng khách: chỉ một tin được gửi', async () => {
      const { notify, delivered } = dedupingNotify();
      const { svc } = setupWishlist(['u1', 'u2'], 'x', { notify });
      await Promise.all([
        svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 80_000 }),
        svc.notifyWishlistPriceDrop('p1', 'X', { oldPrice: 100_000, newPrice: 80_000 }),
      ]);
      expect(delivered.sort()).toEqual(['u1|p1', 'u2|p1']);
    });

    it('khác sản phẩm hoặc khác khách thì khoá khác nhau: không chặn nhau', async () => {
      const { notify, delivered } = dedupingNotify();
      const { svc } = setupWishlist(['u1', 'u2'], 'x', { notify });
      await Promise.all([svc.notifyWishlistPriceDrop('p1', 'X'), svc.notifyWishlistPriceDrop('p2', 'Y')]);
      expect(delivered.sort()).toEqual(['u1|p1', 'u1|p2', 'u2|p1', 'u2|p2']);
      const keys = notify.mock.calls.map((c) => (c[3] as { dedupeKey: string }).dedupeKey);
      expect(new Set(keys)).toEqual(new Set(['price-drop:p1', 'price-drop:p2']));
    });
  });

  describe('chạm trần số trang đọc wishlist', () => {
    function rows(n: number) {
      return Array.from({ length: n }, (_, i) => ({ id: `w${String(i + 1).padStart(6, '0')}`, userId: `u${i + 1}` }));
    }
    function setupPaged(all: { id: string; userId: string }[], alertedAll: boolean) {
      const findMany = jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
        const after = args.where.id?.gt;
        return all.filter((r) => (after === undefined ? true : r.id > after)).slice(0, args.take);
      });
      const logFindMany = jest.fn(async (args: { where: { userId: { in: string[] } } }) =>
        alertedAll ? args.where.userId.in.map((userId) => ({ userId })) : [],
      );
      const prisma = {
        user: { findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in ?? []).map((id) => ({ id, mergedIntoId: null, notifyPromo: true, isBlocked: false }))) },
        wishlist: { findMany },
        product: { findUnique: jest.fn().mockResolvedValue({ slug: 's', isActive: true, approvalStatus: 'APPROVED' }) },
        notificationLog: { findMany: logFindMany },
      } as unknown as PrismaService;
      const notify = jest.fn().mockResolvedValue(undefined);
      const cfg = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
      return { svc: new LifecycleService(prisma, cfg, { notify, notifySafe: notify } as unknown as NotificationsService), findMany };
    }

    afterEach(() => jest.restoreAllMocks());

    it('đúng 20.000 dòng wishlist (hết ở biên trang cuối): không ghi warn "chạm trần" nhầm', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { svc, findMany } = setupPaged(rows(20_000), true);
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(findMany).toHaveBeenCalledTimes(10);
      expect(warn).not.toHaveBeenCalled();
    });

    it('đọc hết PRICE_DROP_MAX_PAGES trang mà người chưa được báo chưa đủ: ghi warn (không im lặng bỏ phần còn lại)', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { svc, findMany } = setupPaged(rows(22_000), true);
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(findMany).toHaveBeenCalledTimes(10);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('p1');
    });

    it('đọc hết wishlist trước khi chạm trần trang: không warn', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { svc } = setupPaged(rows(2_500), true);
      await svc.notifyWishlistPriceDrop('p1', 'X');
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
