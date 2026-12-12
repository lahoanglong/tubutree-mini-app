import { ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { AdminCouponBatchService, CARD_CODE_ALPHABET, CARD_CODE_LENGTH, cardCode, claimUrl } from './admin-coupon-batch.service';

const FUTURE = new Date(Date.now() + 30 * 864e5).toISOString();
const NOW = new Date().toISOString();
const INPUT = { prefix: 'SHOPEE', quantity: 3, type: 'AMOUNT' as const, value: 30000, minOrder: 99000, startAt: NOW, endAt: FUTURE, newCustomerOnly: true };

function config(base: unknown = 'https://zalo.me/s/123/', live: unknown = true) {
  return { get: jest.fn(async (key: string) => (key === 'miniapp.live_enabled' ? live : base)) } as unknown as SystemConfigService;
}

function make(opts: { existing?: number; inserted?: number[]; base?: unknown; live?: unknown } = {}) {
  const calls: string[] = [];
  const inserted = [...(opts.inserted ?? [])];
  // Mã thực sự vào bảng (ON CONFLICT bỏ qua phần trùng: mô phỏng bằng cách giữ `count` dòng đầu).
  const stored: string[] = [];
  const createMany = jest.fn().mockImplementation(({ data }: { data: { code: string }[] }) => {
    calls.push('insert');
    const n = inserted.length ? inserted.shift()! : data.length;
    stored.push(...data.slice(0, n).map((r) => r.code));
    return Promise.resolve({ count: n });
  });
  const count = jest.fn().mockImplementation(() => {
    calls.push('exists?');
    return Promise.resolve(opts.existing ?? 0);
  });
  const executeRaw = jest.fn().mockImplementation(() => {
    calls.push('lock');
    return Promise.resolve(0);
  });
  const findMany = jest
    .fn()
    .mockImplementation(async () => stored.map((code) => ({ code, isActive: true, _count: { claims: 0, redemptions: 0 } })));
  const base: Record<string, unknown> = {
    coupon: { createMany, count, findMany, updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
    $executeRaw: executeRaw,
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  base.$transaction = jest.fn().mockImplementation((cb: (tx: unknown) => unknown) => cb(base));
  const svc = new AdminCouponBatchService(base as unknown as PrismaService, config(opts.base ?? 'https://zalo.me/s/123/', opts.live ?? true));
  return { svc, calls, createMany, findMany, prisma: base };
}

describe('cardCode / claimUrl', () => {
  it('mã thẻ = TIỀN TỐ-8 ký tự ngẫu nhiên, không có ký tự dễ đọc nhầm (0 O 1 I)', () => {
    for (let i = 0; i < 200; i++) {
      const code = cardCode('SHOPEE');
      expect(code).toMatch(new RegExp(`^SHOPEE-[${CARD_CODE_ALPHABET}]{${CARD_CODE_LENGTH}}$`));
      expect(code.slice(7)).not.toMatch(/[01OI]/);
    }
    expect(new Set(Array.from({ length: 500 }, () => cardCode('X'))).size).toBe(500);
  });

  it('link nhận = URL gốc Mini App (bỏ "/" cuối) + ?claim=; chưa cấu hình thì đường dẫn tương đối', () => {
    expect(claimUrl('https://zalo.me/s/123/', 'SHOPEE-AB')).toBe('https://zalo.me/s/123/?claim=SHOPEE-AB');
    expect(claimUrl('https://zalo.me/s/123', 'SHOPEE-AB')).toBe('https://zalo.me/s/123/?claim=SHOPEE-AB');
    expect(claimUrl('', 'SHOPEE-AB')).toBe('/?claim=SHOPEE-AB');
  });
  it('trang đích scan kèm src, card: mở thẳng màn tích điểm đơn sàn và giữ nhãn nguồn', () => {
    expect(claimUrl('https://zalo.me/s/123', 'SHOPEE-AB', { page: 'scan', src: 'shopee', card: '2611' })).toBe(
      'https://zalo.me/s/123/points/scan?src=shopee&card=2611&claim=SHOPEE-AB',
    );
    expect(claimUrl('https://zalo.me/s/123', 'A-B', { page: 'home', src: 'lazada' })).toBe('https://zalo.me/s/123/?src=lazada&claim=A-B');
    expect(claimUrl('', 'A-B', { page: 'scan' })).toBe('/points/scan?claim=A-B');
  });
});

describe('AdminCouponBatchService.create (D2-03: lô mã in thẻ hộp hàng)', () => {
  it('khoá theo tiền tố, kiểm tiền tố chưa dùng, rồi ghi N mã CLAIM cùng cấu hình (mỗi mã 1 lượt nhận, 1 lượt dùng)', async () => {
    const { svc, calls, createMany } = make();
    const out = await svc.create(INPUT);
    expect(calls.slice(0, 3)).toEqual(['lock', 'exists?', 'insert']);
    const rows = createMany.mock.calls[0][0].data as Record<string, unknown>[];
    expect(createMany.mock.calls[0][0].skipDuplicates).toBe(true);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.code)).size).toBe(3);
    for (const r of rows) {
      expect(r).toMatchObject({
        type: 'AMOUNT',
        value: 30000,
        minOrder: 99000,
        usageLimit: 1,
        perUserLimit: 1,
        scope: 'CLAIM',
        newCustomerOnly: true,
        batch: 'SHOPEE',
        batchLink: { page: 'home' },
      });
    }
    expect(out).toMatchObject({ batch: 'SHOPEE', created: 3, claimUrlBase: 'https://zalo.me/s/123' });
    expect(out.codes.map((c) => c.code).sort()).toEqual(rows.map((r) => r.code as string).sort());
    const first = out.codes[0]!;
    expect(first.url).toBe(`https://zalo.me/s/123/?claim=${first.code}`);
  });

  it('link trong kết quả tạo lô mang trang đích, src, card theo lựa chọn', async () => {
    const { svc } = make();
    const out = await svc.create({ ...INPUT, link: { page: 'scan', src: 'tiktok', card: '2611' } });
    expect(out.codes[0]!.url).toBe(`https://zalo.me/s/123/points/scan?src=tiktok&card=2611&claim=${out.codes[0]!.code}`);
  });

  it('không truyền link: lưu và dùng trang chủ (tương thích web cũ, script)', async () => {
    const { svc } = make();
    const out = await svc.create(INPUT);
    expect(out.link).toEqual({ page: 'home' });
  });

  it('link được lưu cùng mọi mã của lô để tải lại CSV ra đúng link', async () => {
    const { svc, createMany } = make();
    const out = await svc.create({ ...INPUT, link: { page: 'home', src: 'lazada', card: '2611' } });
    for (const call of createMany.mock.calls) {
      for (const row of call[0].data) expect(row.batchLink).toEqual({ page: 'home', src: 'lazada', card: '2611' });
    }
    expect(out.link).toEqual({ page: 'home', src: 'lazada', card: '2611' });
  });

  it('mã sinh ra trùng mã đã có (ON CONFLICT bỏ qua) → sinh bù đúng số thiếu', async () => {
    const { svc, createMany } = make({ inserted: [2, 1] });
    const out = await svc.create(INPUT);
    expect(createMany).toHaveBeenCalledTimes(2);
    expect((createMany.mock.calls[1][0].data as unknown[]).length).toBe(1);
    expect(out.created).toBe(3);
    expect(out.codes).toHaveLength(3);
  });

  it('ghi sổ ai tạo lô (nhân viên Marketing tạo được, D1-05)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc } = make();
    await svc.create(INPUT, { id: 's1', staff: true });
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('Nhân viên s1') && m.includes('SHOPEE'))).toBe(true);
    warn.mockRestore();
  });

  it('link gốc Mini App cho mã chung (nhân viên Marketing không đọc được tab Cấu hình)', async () => {
    const { svc } = make();
    await expect(svc.claimBase()).resolves.toEqual({ claimUrlBase: 'https://zalo.me/s/123', miniappLive: true });
  });

  it('tiền tố đã có lô → 409, không ghi', async () => {
    const { svc, createMany } = make({ existing: 5 });
    await expect(svc.create(INPUT)).rejects.toBeInstanceOf(ConflictException);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('luật tiền chung với tạo mã lẻ (mức giảm phải nhỏ hơn đơn tối thiểu...) → 400, không ghi', async () => {
    const { svc, createMany } = make();
    await expect(svc.create({ ...INPUT, value: 100000, minOrder: 99000 })).rejects.toThrow('nhỏ hơn đơn tối thiểu');
    await expect(svc.create({ ...INPUT, type: 'PERCENT', value: 60 })).rejects.toThrow('Giảm tối đa');
    expect(createMany).not.toHaveBeenCalled();
  });

  it('newCustomerOnly bỏ trống → false', async () => {
    const { svc, createMany } = make();
    await svc.create({ ...INPUT, newCustomerOnly: undefined });
    expect((createMany.mock.calls[0][0].data as Record<string, unknown>[])[0]).toMatchObject({ newCustomerOnly: false });
  });

  it('R53b: Mini App chưa Live → link thẻ là link web (không zalo.me), màn tích điểm là /quet-ma, claimBase báo miniappLive=false', async () => {
    const { svc } = make({ live: false });
    await expect(svc.claimBase()).resolves.toEqual({ claimUrlBase: 'https://tubutree.com', miniappLive: false });
    const out = await svc.create({ ...INPUT, link: { page: 'scan' } } as never);
    expect(out.codes[0]!.url).toMatch(/^https:\/\/tubutree\.com\/quet-ma\?claim=SHOPEE-/);
    expect(JSON.stringify(out.codes)).not.toContain('zalo.me');
    expect(claimUrl('https://tubutree.com', 'A-B')).toBe('https://tubutree.com/?claim=A-B');
  });

  it('chưa cấu hình URL gốc Mini App → vẫn tạo, claimUrlBase null để màn admin cảnh báo', async () => {
    const { svc } = make({ base: '' });
    const out = await svc.create(INPUT);
    expect(out.claimUrlBase).toBeNull();
    expect(out.codes[0]!.url).toMatch(/^\/\?claim=SHOPEE-/);
  });
});

describe('AdminCouponBatchService.codes / setActive', () => {
  it('codes: mỗi mã kèm link nhận, đã nhận/đã dùng (để xuất lại CSV và soát thẻ)', async () => {
    const { svc, findMany } = make();
    findMany.mockResolvedValue([
      { code: 'SHOPEE-AAAA2222', isActive: true, batchLink: null, _count: { claims: 1, redemptions: 1 } },
      { code: 'SHOPEE-BBBB3333', isActive: true, batchLink: null, _count: { claims: 0, redemptions: 0 } },
    ]);
    const out = await svc.codes('shopee');
    expect(out.link).toBeNull();
    expect(findMany.mock.calls[0][0].where).toEqual({ batch: 'SHOPEE' });
    expect(out.codes).toEqual([
      { code: 'SHOPEE-AAAA2222', url: 'https://zalo.me/s/123/?claim=SHOPEE-AAAA2222', claimed: true, used: true, isActive: true },
      { code: 'SHOPEE-BBBB3333', url: 'https://zalo.me/s/123/?claim=SHOPEE-BBBB3333', claimed: false, used: false, isActive: true },
    ]);
  });

  it('codes: lô có link đã lưu thì mọi mã dùng link đó; link hỏng bị lọc', async () => {
    const { svc, findMany } = make();
    const saved = { page: 'scan', src: 'shopee', card: '2611' };
    findMany.mockResolvedValue([{ code: 'SHOPEE-AAAA2222', isActive: true, batchLink: saved, _count: { claims: 0, redemptions: 0 } }]);
    const out = await svc.codes('shopee');
    expect(out.link).toEqual(saved);
    expect(out.codes[0]!.url).toBe('https://zalo.me/s/123/points/scan?src=shopee&card=2611&claim=SHOPEE-AAAA2222');
    findMany.mockResolvedValue([{ code: 'SHOPEE-AAAA2222', isActive: true, batchLink: { page: 'scan', src: 'A B&x=1', card: 5 }, _count: { claims: 0, redemptions: 0 } }]);
    expect((await svc.codes('shopee')).codes[0]!.url).toBe('https://zalo.me/s/123/points/scan?claim=SHOPEE-AAAA2222');
  });

  describe('codes: nhân viên chỉ xem mã lô do chính mình tạo (chặn gom mã đem nhận bằng tài khoản khác)', () => {
    const row = (createdById: string | null) => ({ code: 'SHOPEE-AAAA2222', isActive: true, createdById, _count: { claims: 0, redemptions: 0 } });

    it('lô của chính nhân viên → xem được', async () => {
      const { svc, findMany } = make();
      findMany.mockResolvedValue([row('s1'), row('s1')]);
      await expect(svc.codes('shopee', { id: 's1', staff: true })).resolves.toMatchObject({ batch: 'SHOPEE' });
    });

    it('lô do ADMIN / hệ thống tạo → 403', async () => {
      const { svc, findMany } = make();
      findMany.mockResolvedValue([row('a1')]);
      await expect(svc.codes('shopee', { id: 's1', staff: true })).rejects.toThrow('chỉ ADMIN xem được mã');
      findMany.mockResolvedValue([row(null)]);
      await expect(svc.codes('shopee', { id: 's1', staff: true })).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lô của nhân viên khác, hoặc lẫn một mã của người khác → 403', async () => {
      const { svc, findMany } = make();
      findMany.mockResolvedValue([row('s2')]);
      await expect(svc.codes('shopee', { id: 's1', staff: true })).rejects.toBeInstanceOf(ForbiddenException);
      findMany.mockResolvedValue([row('s1'), row('s2')]);
      await expect(svc.codes('shopee', { id: 's1', staff: true })).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('ADMIN xem được mọi lô', async () => {
      const { svc, findMany } = make();
      findMany.mockResolvedValue([row('s2')]);
      await expect(svc.codes('shopee', { id: 'a1', staff: false })).resolves.toMatchObject({ batch: 'SHOPEE' });
    });
  });

  it('list: mỗi lô kèm `mine` (xem được mã không); nhân viên theo createdById, ADMIN luôn true', async () => {
    const { svc, prisma } = make();
    const rows = [
      { batch: 'AAA', mine: true },
      { batch: 'BBB', mine: false },
    ];
    (prisma.$queryRaw as jest.Mock).mockResolvedValue(rows);
    const staffOut = await svc.list({ id: 's1', staff: true });
    expect(staffOut.map((b) => b.mine)).toEqual([true, false]);
    expect((prisma.$queryRaw as jest.Mock).mock.calls[0].slice(1)).toContain('s1');
    const adminOut = await svc.list({ id: 'a1', staff: false });
    expect(adminOut.map((b) => b.mine)).toEqual([true, true]);
  });

  it('codes: lô không tồn tại → 404', async () => {
    const { svc, findMany } = make();
    findMany.mockResolvedValue([]);
    await expect(svc.codes('NOPE')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('setActive: tắt/bật cả lô (thẻ bị lộ) bằng một lệnh', async () => {
    const { svc, prisma } = make();
    await expect(svc.setActive('shopee', false)).resolves.toEqual({ batch: 'SHOPEE', updated: 3 });
    expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({ where: { batch: 'SHOPEE' }, data: { isActive: false } });
  });
});

describe('AdminCouponBatchService — nhân viên Marketing (D1-05)', () => {
  const staff = { id: 's1', staff: true };
  const admin = { id: 'a1', staff: false };
  const withUsers = (prisma: Record<string, unknown>, users: { id: string; role: string }[]) => {
    prisma.user = {
      findMany: jest.fn(async ({ where }: { where: { role?: string } }) => (where.role === 'ADMIN' ? users.filter((u) => u.role === 'ADMIN').map((u) => ({ id: u.id })) : users)),
    };
  };

  it('nhân viên tạo lô vượt trần (mỗi thẻ giảm quá 100.000đ) → 403, không sinh mã', async () => {
    const { svc, createMany } = make();
    await expect(svc.create({ ...INPUT, value: 150_000, minOrder: 500_000 }, staff)).rejects.toThrow(ForbiddenException);
    await expect(svc.create({ ...INPUT, type: 'PERCENT', value: 20 }, staff)).rejects.toThrow('Giảm tối đa');
    expect(createMany).not.toHaveBeenCalled();
  });

  it('ngân sách ngày của nhân viên tính cả lô: số mã × mức giảm mỗi mã (mỗi mã 1 lượt)', async () => {
    const big = make();
    await expect(big.svc.create({ ...INPUT, quantity: 2000, value: 20_000 }, staff)).rejects.toThrow(/40\.000\.000đ.*còn 10\.000\.000đ/);
    expect(big.createMany).not.toHaveBeenCalled();

    const near = make();
    near.prisma.$queryRaw = jest.fn().mockResolvedValue([{ used: BigInt(5_000_000) }]);
    await expect(near.svc.create({ ...INPUT, quantity: 300, value: 20_000 }, staff)).rejects.toThrow('còn 5.000.000đ');
    expect(near.createMany).not.toHaveBeenCalled();

    const ok = make();
    ok.prisma.$queryRaw = jest.fn().mockResolvedValue([{ used: BigInt(4_000_000) }]);
    await ok.svc.create({ ...INPUT, quantity: 300, value: 20_000 }, staff);
    expect(ok.createMany).toHaveBeenCalled();
    const locks = (ok.prisma.$executeRaw as jest.Mock).mock.calls.flatMap((c: unknown[]) => c.slice(1));
    expect(locks).toContain('coupon.staff_budget:s1');
  });

  it('quản trị viên tạo lô lớn: không tính ngân sách nhân viên', async () => {
    const { svc, createMany, prisma } = make();
    await svc.create({ ...INPUT, quantity: 2000, value: 200_000, minOrder: 500_000 }, admin);
    expect(createMany).toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('nhân viên tạo lô trong trần → mỗi mã ghi người tạo', async () => {
    const { svc, createMany } = make();
    await svc.create(INPUT, staff);
    for (const r of createMany.mock.calls[0][0].data as Record<string, unknown>[]) {
      expect(r).toMatchObject({ createdById: 's1', updatedById: 's1' });
    }
  });

  it('quản trị viên không bị trần nhân viên', async () => {
    const { svc, createMany } = make();
    await svc.create({ ...INPUT, value: 300_000, minOrder: 500_000 }, admin);
    expect((createMany.mock.calls[0][0].data as Record<string, unknown>[])[0]).toMatchObject({ createdById: 'a1' });
  });

  const batchRow = (over: Record<string, unknown> = {}) => ({ createdById: 's2', type: 'AMOUNT', value: 30_000, maxDiscount: null, usageLimit: 1, ...over });

  it('nhân viên không tắt/bật lô do quản trị viên hoặc hệ thống tạo', async () => {
    for (const [row, users] of [
      [batchRow({ createdById: 'a1' }), [{ id: 'a1', role: 'ADMIN' }]],
      [batchRow({ createdById: null }), []],
    ] as const) {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([row]);
      withUsers(prisma, [...users]);
      await expect(svc.setActive('shopee', true, staff)).rejects.toThrow(ForbiddenException);
      expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
    }
  });

  it('nhân viên bật lại lô nhân viên tạo → ghi người sửa', async () => {
    const { svc, prisma, findMany } = make();
    findMany.mockResolvedValueOnce([batchRow()]);
    withUsers(prisma, [{ id: 's2', role: 'STAFF' }]);
    await svc.setActive('shopee', true, staff);
    expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({
      where: { batch: 'SHOPEE', isActive: false, OR: [{ updatedById: null }, { updatedById: { notIn: [] } }] },
      data: { isActive: true, updatedById: 's1' },
    });
  });

  it('lô nhân viên tạo đã vượt trần mới → nhân viên không bật lại; tắt thì được', async () => {
    const { svc, prisma, findMany } = make();
    findMany.mockResolvedValue([batchRow({ value: 150_000 })]);
    withUsers(prisma, [{ id: 's2', role: 'STAFF' }]);
    await expect(svc.setActive('shopee', true, staff)).rejects.toThrow('100.000');
    expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
    await svc.setActive('shopee', false, staff);
    expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({
      where: { batch: 'SHOPEE', isActive: true },
      data: { isActive: false, updatedById: 's1' },
    });
  });

  describe('lô quản trị viên đã tắt: nhân viên không bật lại', () => {
    const usersById = (prisma: Record<string, unknown>, all: Record<string, string>) => {
      prisma.user = {
        findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] }; role?: string } }) =>
          where.role === 'ADMIN'
            ? Object.keys(all).filter((id) => all[id] === 'ADMIN').map((id) => ({ id }))
            : where.id!.in.filter((id) => all[id]).map((id) => ({ id, role: all[id] })),
        ),
      };
    };
    const updateMany = (prisma: Record<string, unknown>) => (prisma.coupon as { updateMany: jest.Mock }).updateMany;

    it('ADMIN tắt lô do nhân viên tạo: nhân viên bật lại 403 với câu nhờ quản trị viên, không ghi gì', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ updatedById: 'a1' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      const err = await svc.setActive('shopee', true, staff).catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as Error).message).toBe('Quản trị viên đã tắt lô này, nhờ quản trị viên bật lại.');
      expect(updateMany(prisma)).not.toHaveBeenCalled();
    });

    it('chỉ cần MỘT mã trong lô có người sửa là ADMIN cũng chặn', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ updatedById: 's1' }), batchRow({ updatedById: 'a1' })]);
      usersById(prisma, { s2: 'STAFF', s1: 'STAFF', a1: 'ADMIN' });
      await expect(svc.setActive('shopee', true, staff)).rejects.toBeInstanceOf(ForbiddenException);
      expect(updateMany(prisma)).not.toHaveBeenCalled();
    });

    it('nhân viên tự tắt thì tự bật lại được (người sửa là nhân viên)', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ updatedById: 's1' })]);
      usersById(prisma, { s2: 'STAFF', s1: 'STAFF' });
      await svc.setActive('shopee', true, staff);
      expect(updateMany(prisma)).toHaveBeenCalledWith({ where: { batch: 'SHOPEE', isActive: false, OR: [{ updatedById: null }, { updatedById: { notIn: [] } }] }, data: { isActive: true, updatedById: 's1' } });
    });

    it('R10-LOWS-POST-FIX: nhân viên bật lô chỉ ghi mã ĐANG TẮT, bỏ mã tắt do ADMIN sửa cuối; vế updatedById rỗng viết rõ (NOT IN với NULL làm rơi mã)', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ isActive: false, updatedById: null }), batchRow({ isActive: true, updatedById: 'a1' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      await svc.setActive('shopee', true, staff);
      expect(updateMany(prisma)).toHaveBeenCalledWith({
        where: { batch: 'SHOPEE', isActive: false, OR: [{ updatedById: null }, { updatedById: { notIn: ['a1'] } }] },
        data: { isActive: true, updatedById: 's1' },
      });
    });

    it('R10-LOWS-POST-FIX: lô đã bật hết (kể cả mã do ADMIN sửa cuối): nhân viên bật lại trả updated 0, không ghi, không báo lỗi giả 409', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ isActive: true, updatedById: 'a1' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      await expect(svc.setActive('shopee', true, staff)).resolves.toEqual({ batch: 'SHOPEE', updated: 0 });
      expect(updateMany(prisma)).not.toHaveBeenCalled();
    });

    it('updatedById null: như hiện nay, bật được', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ updatedById: null })]);
      usersById(prisma, { s2: 'STAFF' });
      await svc.setActive('shopee', true, staff);
      expect(updateMany(prisma)).toHaveBeenCalled();
    });

    it('lô bị lộ mà ADMIN đã tắt riêng một mã: nhân viên vẫn tắt được phần còn bật, không đè người sửa của mã ADMIN đã tắt', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ isActive: false, updatedById: 'a1' }), batchRow({ isActive: true, updatedById: 's2' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      updateMany(prisma).mockResolvedValueOnce({ count: 499 });
      await expect(svc.setActive('shopee', false, staff)).resolves.toEqual({ batch: 'SHOPEE', updated: 499 });
      expect(updateMany(prisma)).toHaveBeenLastCalledWith({ where: { batch: 'SHOPEE', isActive: true }, data: { isActive: false, updatedById: 's1' } });
    });

    it('nhân viên bật lô: quản trị viên vừa tắt một mã giữa lúc đọc và ghi bị loại ngay trong where; không mã nào ghi được thì 409', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ isActive: false, updatedById: 's2' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      updateMany(prisma).mockResolvedValueOnce({ count: 0 });
      await expect(svc.setActive('shopee', true, staff)).rejects.toBeInstanceOf(ConflictException);
      expect(updateMany(prisma)).toHaveBeenLastCalledWith({ where: { batch: 'SHOPEE', isActive: false, OR: [{ updatedById: null }, { updatedById: { notIn: ['a1'] } }] }, data: { isActive: true, updatedById: 's1' } });
    });

    it('nhân viên TẮT lô đang bật mà ADMIN từng sửa: vẫn được', async () => {
      const { svc, prisma, findMany } = make();
      findMany.mockResolvedValueOnce([batchRow({ isActive: true, updatedById: 'a1' })]);
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      await svc.setActive('shopee', false, staff);
      expect(updateMany(prisma)).toHaveBeenCalled();
    });

    it('hai bước: nhân viên tắt lô bị lộ được (chỉ mã đang bật), rồi bật lại thì 403 vì còn mã ADMIN đã tắt', async () => {
      const { svc, prisma, findMany } = make();
      usersById(prisma, { s2: 'STAFF', a1: 'ADMIN' });
      findMany.mockResolvedValueOnce([batchRow({ updatedById: 'a1' })]);
      updateMany(prisma).mockResolvedValueOnce({ count: 0 });
      await expect(svc.setActive('shopee', false, staff)).resolves.toEqual({ batch: 'SHOPEE', updated: 0 });
      expect(updateMany(prisma)).toHaveBeenLastCalledWith({ where: { batch: 'SHOPEE', isActive: true }, data: { isActive: false, updatedById: 's1' } });
      findMany.mockResolvedValueOnce([batchRow({ updatedById: 'a1' })]);
      await expect(svc.setActive('shopee', true, staff)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('ADMIN tắt lô: không giới hạn theo mã đang bật, lô không tồn tại vẫn 404', async () => {
      const { svc, prisma } = make();
      await svc.setActive('shopee', false, admin);
      expect(updateMany(prisma)).toHaveBeenLastCalledWith({ where: { batch: 'SHOPEE' }, data: { isActive: false, updatedById: 'a1' } });
      updateMany(prisma).mockResolvedValueOnce({ count: 0 });
      await expect(svc.setActive('khong-co', false, admin)).rejects.toThrow('Không tìm thấy lô mã.');
    });

    it('ADMIN bật lại lô của mình hay của nhân viên: không bị chặn', async () => {
      const { svc, prisma } = make();
      await svc.setActive('shopee', true, admin);
      expect(updateMany(prisma)).toHaveBeenCalledWith({ where: { batch: 'SHOPEE' }, data: { isActive: true, updatedById: 'a1' } });
    });
  });

  it('quản trị viên tắt/bật mọi lô, ghi người sửa và sổ', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, prisma } = make();
    await svc.setActive('shopee', false, admin);
    expect((prisma.coupon as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({
      where: { batch: 'SHOPEE' },
      data: { isActive: false, updatedById: 'a1' },
    });
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('Admin a1') && m.includes('SHOPEE'))).toBe(true);
    warn.mockRestore();
  });
});
