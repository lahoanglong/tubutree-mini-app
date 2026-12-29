import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';

const config = {
  get: jest.fn(async (_k: string, d: unknown) => d),
} as unknown as SystemConfigService;

function makePrisma(over: Record<string, unknown> = {}) {
  const base = {
    shift: { findMany: jest.fn().mockResolvedValue([]) },
    payrollAdjustment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    payrollDay: { upsert: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    payrollMonth: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 30000 }), upsert: jest.fn() },
    attendanceSession: { count: jest.fn().mockResolvedValue(0) },
    user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue({ role: 'STAFF', staffProfile: null }) },
    $executeRaw: jest.fn(),
  } as Record<string, unknown>;
  const merged = { ...base, ...over } as Record<string, unknown>;
  // adjust() luôn tự mở $transaction(cb) (không nhận tx ngoài) — mock chạy cb với chính `merged`
  // này (mirror coupons.service.spec.ts) để findFirst/create bên trong dùng CHUNG mock đã set ở
  // trên (kể cả khi test gán đè `prisma.payrollAdjustment = {...}` SAU khi gọi makePrisma, vì
  // cb đọc property tại thời điểm gọi, không snapshot).
  merged.$transaction = jest.fn().mockImplementation((cb: (tx: unknown) => unknown) => cb(merged));
  return merged as unknown as PrismaService;
}
const mk = (p: PrismaService) => new PayrollService(p, config);
/** recomputeDayIn là private (chỉ gọi trong khoá tháng); spec gọi thẳng với `db` giả. */
const recomputeDay = (db: unknown, staffId: string, workDate: Date, opts: { reprice?: boolean; monthAlreadyChecked?: boolean } = {}) =>
  (mk(db as PrismaService) as unknown as { recomputeDayIn: (...a: unknown[]) => Promise<{ gross: number; net: number }> }).recomputeDayIn(db, staffId, workDate, opts);

describe('PayrollService.ensureFines', () => {
  it('có phiên trễ → tạo LATE (1 lần)', async () => {
    const createMany = jest.fn();
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([{ id: 's1', cancelPenalty: false, sessions: [{ isLate: true }] }]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue(null), createMany },
    });
    await mk(prisma).ensureFines('u1', new Date('2026-07-03'), 30000);
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ type: 'LATE', amount: 10000, shiftId: 's1' })],
      skipDuplicates: true,
    });
  });

  it('ca huỷ trễ (cancelPenalty) → tạo LATE_CANCEL = 1h công (rate)', async () => {
    const createMany = jest.fn();
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([{ id: 's1', cancelPenalty: true, sessions: [] }]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue(null), createMany },
    });
    await mk(prisma).ensureFines('u1', new Date('2026-07-03'), 25000);
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ type: 'LATE_CANCEL', amount: 25000 })],
      skipDuplicates: true,
    });
  });

  it('phạt đã tồn tại, số tiền đúng → không tạo trùng, không sửa', async () => {
    const create = jest.fn();
    const update = jest.fn();
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([{ id: 's1', cancelPenalty: false, sessions: [{ isLate: true }] }]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue({ id: 'a1', amount: 10000 }), create, update },
    });
    await mk(prisma).ensureFines('u1', new Date('2026-07-03'), 30000);
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  /**
   * Phạt huỷ ca = 1 GIỜ CÔNG nên phụ thuộc đơn giá. Tạo một lần rồi không bao giờ cập nhật
   * nghĩa là: nhân viên mới chưa có hồ sơ lương (rate = 0) huỷ ca trễ → phiếu phạt amount = 0
   * VĨNH VIỄN, sau này admin đặt đơn giá thật cũng không sửa được.
   */
  it('phạt huỷ ca đã tồn tại với số tiền cũ (0đ vì chưa có đơn giá) → cập nhật theo đơn giá hiện tại', async () => {
    const update = jest.fn();
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([{ id: 's1', cancelPenalty: true, sessions: [] }]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue({ id: 'a1', amount: 0 }), create: jest.fn(), update },
    });
    await mk(prisma).ensureFines('u1', new Date('2026-07-03'), 30000);
    expect(update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { amount: 30000 } });
  });

  it('race: pre-check đọc "chưa có phạt" nhưng bản ghi đã có → createMany skipDuplicates (ON CONFLICT DO NOTHING) nên không throw, không làm hỏng transaction, không trừ lương 2 lần', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([{ id: 's1', cancelPenalty: false, sessions: [{ isLate: true }] }]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue(null), createMany },
    });
    await expect(mk(prisma).ensureFines('u1', new Date('2026-07-03'), 30000)).resolves.toBeUndefined();
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
});

describe('PayrollService.recomputeDayIn', () => {
  it('upsert PayrollDay với gross/net đúng (2h × 30k = 60k)', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 30000 }) },
      shift: {
        findMany: jest
          .fn()
          // ensureFines call
          .mockResolvedValueOnce([])
          // recomputeDay shifts call
          .mockResolvedValueOnce([
            {
              startAt: new Date('2026-07-03T01:00:00Z'),
              endAt: new Date('2026-07-03T05:00:00Z'),
              approvedStart: null,
              approvedEnd: null,
              sessions: [{ checkinAt: new Date('2026-07-03T01:00:00Z'), checkoutAt: new Date('2026-07-03T03:00:00Z') }],
            },
          ]),
      },
      payrollAdjustment: { findFirst: jest.fn(), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      payrollDay: { upsert, findUnique: jest.fn().mockResolvedValue(null) },
    });
    const pay = await recomputeDay(prisma, 'u1', new Date('2026-07-03'));
    expect(pay.gross).toBe(60000);
    expect(pay.net).toBe(60000);
    expect(upsert).toHaveBeenCalled();
  });
});

describe('PayrollService.recomputeStaffMonth', () => {
  it('tháng đã PAID → không recompute, trả nguyên', async () => {
    const upsert = jest.fn();
    const prisma = makePrisma({
      payrollMonth: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', status: 'PAID' }), upsert },
    });
    const out = await mk(prisma).recomputeStaffMonth('u1', 2026, 7);
    expect(out).toEqual({ id: 'm1', status: 'PAID' });
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('PayrollService — khoá tháng (D4-03)', () => {
  it('recompute, chốt và đã chi đều lấy khoá advisory (staffId, năm, tháng) TRƯỚC khi đọc/ghi', async () => {
    for (const run of [
      (svc: PayrollService) => svc.recomputeStaffMonth('u1', 2026, 7),
      (svc: PayrollService) => svc.finalize('u1', 2026, 7),
      (svc: PayrollService) => svc.markPaid('u1', 2026, 7, 'http://img/p.jpg', undefined, 'a1'),
    ]) {
      const order: string[] = [];
      const prisma = makePrisma({
        payrollMonth: {
          findUnique: jest.fn().mockImplementation(async () => {
            order.push('read');
            return null;
          }),
          upsert: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        $executeRaw: jest.fn().mockImplementation(async () => {
          order.push('lock');
        }),
      });
      await run(mk(prisma));
      expect(order[0]).toBe('lock');
      expect(((prisma as unknown as { $executeRaw: jest.Mock }).$executeRaw.mock.calls[0] as unknown[]).slice(1)).toEqual(['payroll:u1:2026-7']);
    }
  });
});

describe('PayrollService.adjust: kiểm đối tượng lương dưới khoá tháng (R10-LOWS-POST-FIX)', () => {
  it('khoá advisory (staffId, năm, tháng) lấy TRƯỚC, rồi mới kiểm tài khoản có phải đối tượng lương không (đọc dưới khoá, cùng cách chốt/trả/mở lại)', async () => {
    const order: string[] = [];
    const prisma = makePrisma({
      $executeRaw: jest.fn().mockImplementation(async () => {
        order.push('lock');
      }),
    });
    (prisma.user.findUnique as jest.Mock).mockImplementation(async () => {
      order.push('kiem-doi-tuong');
      return { role: 'STAFF', staffProfile: null };
    });
    await mk(prisma).adjust('u1', new Date('2026-07-10T00:00:00Z'), 50_000, 'thưởng', 'a1');
    expect(order.slice(0, 2)).toEqual(['lock', 'kiem-doi-tuong']);
  });

  it('cựu nhân viên (đã hạ quyền, còn hồ sơ lương, kể cả không active): điều chỉnh kỳ cũ được, cùng luật với chốt/trả/mở lại', async () => {
    for (const staffProfile of [{ active: true }, { active: false }]) {
      const prisma = makePrisma();
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile });
      await expect(mk(prisma).adjust('x1', new Date('2026-07-10T00:00:00Z'), 50_000, 'thưởng', 'a1')).resolves.toMatchObject({ adjusted: true });
    }
  });

  it('khách không có hồ sơ lương: 400 và KHÔNG ghi khoản điều chỉnh', async () => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: null });
    await expect(mk(prisma).adjust('x1', new Date('2026-07-10T00:00:00Z'), 50_000, 'x', 'a1')).rejects.toBeInstanceOf(BadRequestException);
    expect((prisma as unknown as { payrollAdjustment: { create: jest.Mock } }).payrollAdjustment.create).not.toHaveBeenCalled();
  });
});

describe('PayrollService.markPaid / finalize', () => {
  it('markPaid thiếu proof → BadRequest', async () => {
    await expect(mk(makePrisma()).markPaid('u1', 2026, 7, '', undefined, 'a1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('markPaid đã trả (updateMany count 0, bảng lương vẫn tồn tại) → BadRequest', async () => {
    const prisma = makePrisma({
      payrollMonth: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ status: 'PAID' }),
        upsert: jest.fn().mockResolvedValue({}),
      },
    });
    await expect(
      mk(prisma).markPaid('u1', 2026, 7, 'http://img/proof.jpg', undefined, 'a1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('markPaid khi CHƯA có bảng lương → NotFound (trước đây báo nhầm "đã trả", che mất lỗi gõ sai staffId)', async () => {
    const prisma = makePrisma({
      payrollMonth: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
      },
    });
    await expect(
      mk(prisma).markPaid('u1', 2026, 7, 'http://img/proof.jpg', undefined, 'a1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('markPaid tính lại tháng TRƯỚC khi đóng băng (tháng OPEN có thể vừa nhận thêm phiên)', async () => {
    const monthUpsert = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      payrollMonth: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: monthUpsert,
      },
    });
    await mk(prisma).markPaid('u1', 2026, 7, 'http://img/proof.jpg', undefined, 'a1');
    expect(monthUpsert).toHaveBeenCalled();
  });

  it('finalize tháng không mở → BadRequest', async () => {
    const prisma = makePrisma({
      payrollMonth: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      shift: { findMany: jest.fn().mockResolvedValue([]) },
      payrollAdjustment: { findMany: jest.fn().mockResolvedValue([]) },
      payrollDay: { findMany: jest.fn().mockResolvedValue([]) },
    });
    await expect(mk(prisma).finalize('u1', 2026, 7)).rejects.toBeInstanceOf(BadRequestException);
  });
});

/**
 * Đơn giá giờ phải KHOÁ THEO NGÀY. Trước đây recomputeDay luôn đọc hourlyRate HIỆN TẠI của hồ
 * sơ, còn recomputeStaffMonth thì tính lại MỌI ngày trong tháng — nên đổi đơn giá ngày 11 là tự
 * động định giá lại cả 10 ngày đã làm xong (trả dư khi tăng, ăn bớt lương đã làm khi giảm). Chỉ
 * cần NV mở màn "Lương của tôi" là recompute chạy.
 */
describe('PayrollService.recomputeDayIn — đơn giá khoá theo ngày', () => {
  const dayWithTwoHours = (over: Record<string, unknown> = {}) =>
    makePrisma({
      shift: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              startAt: new Date('2026-07-03T01:00:00Z'),
              endAt: new Date('2026-07-03T05:00:00Z'),
              approvedStart: null,
              approvedEnd: null,
              sessions: [{ checkinAt: new Date('2026-07-03T01:00:00Z'), checkoutAt: new Date('2026-07-03T03:00:00Z') }],
            },
          ]),
      },
      ...over,
    });

  it('ngày đã có bản ghi lương với đơn giá cũ → giữ đơn giá CŨ, không định giá lại', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = dayWithTwoHours({
      staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 40000 }) }, // đơn giá MỚI
      payrollDay: { upsert, findUnique: jest.fn().mockResolvedValue({ hourlyRate: 25000 }) },
    });

    const pay = await recomputeDay(prisma, 'u1', new Date('2026-07-03'));

    expect(pay.gross).toBe(50000); // 2h × 25k, KHÔNG phải 2h × 40k
    expect(upsert.mock.calls[0][0].update.hourlyRate).toBe(25000);
  });

  it('ngày chưa có bản ghi → lấy đơn giá hiện hành của hồ sơ', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = dayWithTwoHours({
      staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 40000 }) },
      payrollDay: { upsert, findUnique: jest.fn().mockResolvedValue(null) },
    });

    const pay = await recomputeDay(prisma, 'u1', new Date('2026-07-03'));

    expect(pay.gross).toBe(80000);
  });

  it('bản ghi cũ có đơn giá 0 (chưa từng set) → dùng đơn giá hiện hành', async () => {
    const prisma = dayWithTwoHours({
      staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 40000 }) },
      payrollDay: { upsert: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue({ hourlyRate: 0 }) },
    });

    const pay = await recomputeDay(prisma, 'u1', new Date('2026-07-03'));

    expect(pay.gross).toBe(80000);
  });

  it('reprice: true (quản lý bấm tính lại có chủ đích) → mới áp đơn giá mới cho ngày cũ', async () => {
    const prisma = dayWithTwoHours({
      staffProfile: { findUnique: jest.fn().mockResolvedValue({ hourlyRate: 40000 }) },
      payrollDay: { upsert: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue({ hourlyRate: 25000 }) },
    });

    const pay = await recomputeDay(prisma, 'u1', new Date('2026-07-03'), { reprice: true });

    expect(pay.gross).toBe(80000);
  });
});

describe('PayrollService.recomputeStaffMonth — tiền phạt thật sự bị trừ', () => {
  it('ngày huỷ ca (net âm) kéo giảm thực nhận cả tháng', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue([]) },
      payrollAdjustment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      payrollDay: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([
          { workedMinutes: 480, gross: 240000, fines: 0, net: 240000 },
          { workedMinutes: 0, gross: 0, fines: 30000, net: -30000 },
        ]),
      },
      payrollMonth: { findUnique: jest.fn().mockResolvedValue(null), upsert },
    });

    await mk(prisma).recomputeStaffMonth('u1', 2026, 7);

    expect(upsert.mock.calls[0][0].update).toMatchObject({ gross: 240000, totalFines: 30000, net: 210000 });
  });

  it('phạt vượt lương cả tháng → thực nhận 0, không đòi ngược nhân viên', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      payrollDay: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([{ workedMinutes: 0, gross: 0, fines: 30000, net: -30000 }]),
      },
      payrollMonth: { findUnique: jest.fn().mockResolvedValue(null), upsert },
    });

    await mk(prisma).recomputeStaffMonth('u1', 2026, 7);

    expect(upsert.mock.calls[0][0].update.net).toBe(0);
  });
});

/**
 * FINALIZED từng là ngõ cụt: không có endpoint nào đưa tháng về OPEN, recompute bị chặn vĩnh
 * viễn, FE ẩn luôn nút "Chốt" khi khác OPEN. Phát hiện sai giờ sau khi chốt là hết cách sửa
 * trong app — mà sửa giờ phiên vẫn ghi đè PayrollDay trong khi tổng tháng đứng yên, nên màn
 * hình hiện đồng thời số ngày MỚI và tổng tháng CŨ.
 */
describe('PayrollService — tháng đã chốt là khoá, nhưng mở lại được', () => {
  const locked = (status: string) =>
    makePrisma({
      payrollMonth: {
        findUnique: jest.fn().mockResolvedValue({ status }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      payrollDay: { upsert: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    });

  it('sửa giờ ngày thuộc tháng đã CHỐT → từ chối thay vì ghi đè lệch với tổng tháng', async () => {
    const prisma = locked('FINALIZED');
    await expect(recomputeDay(prisma, 'u1', new Date('2026-07-03'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('điều chỉnh tay vào tháng đã TRẢ → từ chối', async () => {
    const prisma = locked('PAID');
    await expect(mk(prisma).adjust('u1', new Date('2026-07-03'), 50000, 'thưởng', 'a1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('mở lại tháng đã chốt → về OPEN rồi tính lại', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      payrollMonth: { findUnique: jest.fn().mockResolvedValue(null), updateMany, upsert },
      payrollDay: { upsert: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    });

    await mk(prisma).reopen('u1', 2026, 7, 'admin1');

    // Xoá cả dấu vết ĐÃ TRẢ: giữ lại paidAt/proofImageUrl trong khi `net` sắp đổi sẽ khiến sổ
    // sách nói "đã chuyển X đồng, ảnh chứng từ Y" cho một số tiền không còn là X.
    expect(updateMany).toHaveBeenCalledWith({
      where: { staffId: 'u1', year: 2026, month: 7, status: { in: ['FINALIZED', 'PAID'] } },
      data: { status: 'OPEN', finalizedAt: null, paidAt: null, paidBy: null, proofImageUrl: null },
    });
    expect(upsert).toHaveBeenCalled();
  });

  it('mở lại tháng đang mở → BadRequest (không có gì để mở)', async () => {
    const prisma = makePrisma({
      payrollMonth: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    });
    await expect(mk(prisma).reopen('u1', 2026, 7, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

/**
 * Unique (shiftId, type) không áp cho MANUAL vì shiftId là NULL, mà Postgres coi mỗi NULL là một
 * giá trị riêng. Một lần retry/timeout mạng khi gửi khoản trừ 500.000 trước đây tạo hai bản ghi
 * → trừ một triệu, và không có gì báo cho ai biết.
 */
describe('PayrollService.adjust — chống gửi trùng', () => {
  const base = () =>
    makePrisma({
      payrollMonth: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      payrollDay: { upsert: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    });

  // R4-ADMIN-9: lần gửi thứ hai trước đây trả {adjusted:true, deduped:true} — admin thấy "thành công" trong khi khoản
  // phạt thứ hai (hợp lệ, cùng ngày cùng số tiền) không được ghi.
  it('cùng ngày + cùng số tiền + cùng lý do trong 5 phút → 409 PAYROLL_ADJUST_DUPLICATE, không ghi, không báo thành công', async () => {
    const create = jest.fn();
    const prisma = base();
    (prisma as unknown as { payrollAdjustment: Record<string, jest.Mock> }).payrollAdjustment = {
      findFirst: jest.fn().mockResolvedValue({ id: 'adj-1', createdAt: new Date('2026-07-03T02:15:00Z') }),
      create,
      findMany: jest.fn().mockResolvedValue([]),
    };

    const err = await mk(prisma)
      .adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1')
      .then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    const body = (err as ConflictException).getResponse() as { code: string; message: string; adjustmentId: string };
    expect(body.code).toBe('PAYROLL_ADJUST_DUPLICATE');
    expect(body.adjustmentId).toBe('adj-1');
    expect(body.message).toMatch(/giống hệt/);
    expect(body.message).toMatch(/09:15/);
    expect(create).not.toHaveBeenCalled();
  });

  it('admin xác nhận đây là khoản thứ hai (allowDuplicate) → ghi thêm, không tra trùng', async () => {
    const create = jest.fn().mockResolvedValue({});
    const findFirst = jest.fn().mockResolvedValue({ id: 'adj-1', createdAt: new Date() });
    const prisma = base();
    (prisma as unknown as { payrollAdjustment: Record<string, jest.Mock> }).payrollAdjustment = {
      findFirst,
      create,
      findMany: jest.fn().mockResolvedValue([]),
    };

    await expect(
      mk(prisma).adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1', { allowDuplicate: true }),
    ).resolves.toEqual({ adjusted: true });
    expect(findFirst).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({
      data: { staffId: 'u1', workDate: new Date('2026-07-03'), type: 'MANUAL', amount: 500000, reason: 'trừ tạm ứng', createdBy: 'a1' },
    });
  });

  it('chưa có khoản giống hệt → vẫn tạo bình thường', async () => {
    const create = jest.fn().mockResolvedValue({});
    const prisma = base();
    (prisma as unknown as { payrollAdjustment: Record<string, jest.Mock> }).payrollAdjustment = {
      findFirst: jest.fn().mockResolvedValue(null),
      create,
      findMany: jest.fn().mockResolvedValue([]),
    };

    await mk(prisma).adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1');
    expect(create).toHaveBeenCalled();
  });

  /**
   * findFirst pre-check KHÔNG phải constraint DB thật (shiftId NULL cho MANUAL nên unique
   * (shiftId,type) không áp) — 2 request gần nhau (double-click, retry mạng) có thể ĐỀU đọc
   * "chưa có" trước khi request đầu commit. Khoá advisory (mirror coupons.service.ts) phải BỌC
   * cả check LẪN create trong CÙNG 1 transaction, và phải LẤY LOCK TRƯỚC khi check — nếu không,
   * request thứ 2 vẫn có thể check xong trước khi request 1 tạo xong.
   */
  it('khoá tháng PHẢI lấy trước, rồi kiểm tháng, check trùng, tạo, tính lại ngày (order: lock → month → check → create → recompute) — để request đến sau luôn thấy bản ghi request trước vừa commit', async () => {
    const order: string[] = [];
    const prisma = base();
    (prisma as unknown as { payrollAdjustment: Record<string, jest.Mock> }).payrollAdjustment = {
      findFirst: jest.fn().mockImplementation(async () => {
        order.push('check');
        return null;
      }),
      create: jest.fn().mockImplementation(async () => {
        order.push('create');
        return {};
      }),
      findMany: jest.fn().mockResolvedValue([]),
    };
    const executeRaw = jest.fn().mockImplementation(async () => {
      order.push('lock');
    });
    (prisma as unknown as { $executeRaw: jest.Mock }).$executeRaw = executeRaw;
    (prisma as unknown as { payrollMonth: Record<string, jest.Mock> }).payrollMonth.findUnique = jest.fn().mockImplementation(async () => {
      order.push('month');
      return null;
    });
    (prisma as unknown as { payrollDay: Record<string, jest.Mock> }).payrollDay.upsert = jest.fn().mockImplementation(async () => {
      order.push('recompute');
      return {};
    });

    await mk(prisma).adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1');

    expect(order).toEqual(['lock', 'month', 'check', 'create', 'recompute']);
    // Một khoá duy nhất theo (nhân viên, năm, tháng) — cùng khoá với recompute/chốt/đã chi, nên khoản ghi không lọt vào tháng vừa PAID.
    expect(executeRaw.mock.calls).toHaveLength(1);
    expect(executeRaw.mock.calls[0].slice(1)).toEqual(['payroll:u1:2026-7']);
  });

  it('2 request "đồng thời" cùng ngày/số tiền/lý do (giả lập tuần tự do mock $transaction chạy đồng bộ) → chỉ request đầu tạo bản ghi, request sau tự nhận biết đã trùng', async () => {
    const create = jest.fn().mockResolvedValue({});
    const existing: { id: string; createdAt: Date }[] = [];
    const prisma = base();
    (prisma as unknown as { payrollAdjustment: Record<string, jest.Mock> }).payrollAdjustment = {
      // Mô phỏng DB thật: findFirst thấy bản ghi mà lần gọi create() trước đã "commit".
      findFirst: jest.fn().mockImplementation(async () => existing[0] ?? null),
      create: jest.fn().mockImplementation(async () => {
        existing.push({ id: 'adj-1', createdAt: new Date() });
        return create();
      }),
      findMany: jest.fn().mockResolvedValue([]),
    };

    const r1 = await mk(prisma).adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1');
    const r2 = mk(prisma).adjust('u1', new Date('2026-07-03'), 500000, 'trừ tạm ứng', 'a1');

    expect(r1).toEqual({ adjusted: true });
    await expect(r2).rejects.toBeInstanceOf(ConflictException);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('PayrollService.writeInMonth — ghi dữ liệu đầu vào dưới khoá tháng', () => {
  const day = new Date('2026-07-03');

  it('tháng đã chốt/đã trả → 400 TRƯỚC khi ghi, không tính lại', async () => {
    const prisma = makePrisma({
      payrollMonth: { findUnique: jest.fn().mockResolvedValue({ status: 'PAID' }), upsert: jest.fn() },
    });
    const write = jest.fn();
    await expect(mk(prisma).writeInMonth('u1', day, write)).rejects.toBeInstanceOf(BadRequestException);
    expect(write).not.toHaveBeenCalled();
    expect((prisma as unknown as { payrollDay: { upsert: jest.Mock } }).payrollDay.upsert).not.toHaveBeenCalled();
  });

  it('tháng mở → khoá, ghi bằng tx, rồi tính lại ngày trong cùng transaction; trả kết quả của write', async () => {
    const order: string[] = [];
    const prisma = makePrisma();
    (prisma as unknown as { $executeRaw: jest.Mock }).$executeRaw = jest.fn().mockImplementation(async () => order.push('lock'));
    (prisma as unknown as { payrollDay: Record<string, jest.Mock> }).payrollDay.upsert = jest.fn().mockImplementation(async () => {
      order.push('recompute');
      return {};
    });
    const out = await mk(prisma).writeInMonth('u1', day, async (tx) => {
      order.push('write');
      expect(tx).toBe(prisma);
      return 'kq';
    });
    expect(out).toBe('kq');
    expect(order).toEqual(['lock', 'write', 'recompute']);
  });

  it('write ném lỗi (vd phiên đã đóng) → không tính lại', async () => {
    const prisma = makePrisma();
    await expect(
      mk(prisma).writeInMonth('u1', day, async () => {
        throw new BadRequestException('Phiên đã đóng.');
      }),
    ).rejects.toThrow('Phiên đã đóng');
    expect((prisma as unknown as { payrollDay: { upsert: jest.Mock } }).payrollDay.upsert).not.toHaveBeenCalled();
  });
});

/**
 * Mỗi lần admin mở tab Lương (kể cả chỉ để xem tháng cũ) trước đây chạy recompute tuần tự cho
 * từng nhân sự — một GET gây ghi PayrollDay/PayrollMonth cho cả tháng đã qua, kèm findUnique hồ
 * sơ trong vòng lặp (N+1).
 */
describe('PayrollService.adminMonth — GET không ghi dữ liệu tháng cũ', () => {
  const members = [
    { id: 'u1', fullName: 'A', phone: '01' },
    { id: 'u2', fullName: 'B', phone: '02' },
  ];

  function mkPrisma() {
    const monthUpsert = jest.fn().mockResolvedValue({});
    const profileFindMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      user: { findMany: jest.fn().mockResolvedValue(members) },
      staffProfile: { findMany: profileFindMany, findUnique: jest.fn().mockResolvedValue(null) },
      payrollMonth: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: monthUpsert,
      },
      payrollDay: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      payrollAdjustment: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
    });
    return { prisma, monthUpsert, profileFindMany };
  }

  afterEach(() => jest.useRealTimers());

  it('xem THÁNG CŨ → không recompute, không ghi gì', async () => {
    const { prisma, monthUpsert } = mkPrisma();
    await mk(prisma).adminMonth(2020, 1);
    expect(monthUpsert).not.toHaveBeenCalled();
  });

  it('xem THÁNG HIỆN TẠI → vẫn tính lại để số liệu tươi', async () => {
    // Test và service cùng đọc đồng hồ: đứng giữa tháng để hai lần đọc không lệch tháng.
    jest.useFakeTimers({
      now: new Date('2026-12-16T12:00:00+07:00'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'hrtime'],
    });
    const { prisma, monthUpsert } = mkPrisma();
    const vnNow = new Date(Date.now() + 7 * 3600_000);
    await mk(prisma).adminMonth(vnNow.getUTCFullYear(), vnNow.getUTCMonth() + 1);
    expect(monthUpsert).toHaveBeenCalled();
  });

  it('nạp hồ sơ lương theo LÔ, không findUnique trong vòng lặp', async () => {
    const { prisma, profileFindMany } = mkPrisma();
    const rows = await mk(prisma).adminMonth(2020, 1);
    expect(rows).toHaveLength(2);
    expect(profileFindMany).toHaveBeenCalledTimes(1);
  });

  it('chưa có bảng lương tháng đó → trả số 0, không tạo bản ghi rỗng', async () => {
    const { prisma, monthUpsert } = mkPrisma();
    const rows = await mk(prisma).adminMonth(2020, 1);
    expect(rows[0]!.month).toMatchObject({ net: 0, status: 'OPEN' });
    expect(monthUpsert).not.toHaveBeenCalled();
  });
});

/**
 * Màn Lương của admin có một dòng cho mỗi nhân sự. Ảnh QR tĩnh và ảnh xác nhận đã chuyển có thể là base64 hàng trăm KB: ảnh QR
 * đã nằm ở `qrImageUrl` của dòng nên không lặp lại trong `profile`, còn ảnh xác nhận không ai đọc ở danh sách này.
 */
describe('PayrollService.adminMonth — select gọn (L3-17)', () => {
  const PROFILE = { bankBin: '970436', bankAccountNo: '123', bankAccountName: 'A', qrImageUrl: 'data:image/png;base64,AAAA', hourlyRate: 30000, active: true };

  function mkPrisma() {
    const profileFindMany = jest.fn().mockResolvedValue([{ userId: 'u1', ...PROFILE }]);
    const monthFindMany = jest.fn().mockResolvedValue([
      { staffId: 'u1', year: 2020, month: 1, totalMinutes: 60, gross: 100, totalFines: 0, net: 100, status: 'PAID', finalizedAt: null, paidAt: null, paidBy: null, note: null },
    ]);
    const prisma = makePrisma({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'A', phone: '01' }]) },
      staffProfile: { findMany: profileFindMany },
      payrollMonth: { findMany: monthFindMany },
      payrollAdjustment: { groupBy: jest.fn().mockResolvedValue([]) },
    });
    return { prisma, profileFindMany, monthFindMany };
  }

  it('không chọn cột ảnh xác nhận đã chuyển của tháng lương', async () => {
    const { prisma, monthFindMany } = mkPrisma();
    await mk(prisma).adminMonth(2020, 1);
    const select = monthFindMany.mock.calls[0]![0].select as Record<string, boolean>;
    expect(select).toBeDefined();
    expect(select).not.toHaveProperty('proofImageUrl');
    expect(select).toMatchObject({ staffId: true, status: true, net: true, totalMinutes: true });
  });

  it('hồ sơ chọn đúng cột cần, QR ở dòng giữ nguyên nhưng không lặp lại trong profile', async () => {
    const { prisma, profileFindMany } = mkPrisma();
    const rows = await mk(prisma).adminMonth(2020, 1);
    expect(profileFindMany.mock.calls[0]![0].select).toBeDefined();
    expect(rows[0]!.qrImageUrl).toBe(PROFILE.qrImageUrl);
    expect(rows[0]!.profile).toMatchObject({ hourlyRate: 30000, bankAccountNo: '123', bankAccountName: 'A', active: true });
    expect(rows[0]!.profile).not.toHaveProperty('qrImageUrl');
    expect(JSON.stringify(rows).split('data:image').length - 1).toBe(1);
    expect(rows[0]!.month).not.toHaveProperty('proofImageUrl');
  });
});

describe('PayrollService.recomputeStaffMonth — không kiểm trạng thái tháng lặp lại cho từng ngày', () => {
  it('tháng 26 ngày công → chỉ 1 lần đọc PayrollMonth để kiểm khoá, không phải 26', async () => {
    const days = Array.from({ length: 26 }, (_, i) => ({
      id: `sh${i}`,
      workDate: new Date(Date.UTC(2026, 6, i + 1)),
      cancelPenalty: false,
      sessions: [],
      startAt: new Date(Date.UTC(2026, 6, i + 1, 1)),
      endAt: new Date(Date.UTC(2026, 6, i + 1, 9)),
      approvedStart: null,
      approvedEnd: null,
    }));
    const monthFindUnique = jest.fn().mockResolvedValue(null);
    const prisma = makePrisma({
      shift: { findMany: jest.fn().mockResolvedValue(days) },
      payrollAdjustment: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      payrollDay: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
      },
      payrollMonth: { findUnique: monthFindUnique, upsert: jest.fn().mockResolvedValue({}) },
    });

    await mk(prisma).recomputeStaffMonth('u1', 2026, 7);

    // 1 lần duy nhất ở đầu recomputeStaffMonth — recomputeDay không kiểm lại.
    expect(monthFindUnique).toHaveBeenCalledTimes(1);
  });

  it('gọi recomputeDayIn không báo đã kiểm tháng → vẫn kiểm khoá tháng', async () => {
    const monthFindUnique = jest.fn().mockResolvedValue({ status: 'FINALIZED' });
    const prisma = makePrisma({
      payrollMonth: { findUnique: monthFindUnique, upsert: jest.fn() },
      payrollDay: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    });

    await expect(recomputeDay(prisma, 'u1', new Date('2026-07-03'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(monthFindUnique).toHaveBeenCalled();
  });
});

describe('PayrollService — các đường ghi và đóng băng tháng cùng một khoá', () => {
  const lockKeys = (p: any) => p.$executeRaw.mock.calls.flatMap((c: unknown[]) => c.slice(1));

  it('reopen: chuyển OPEN và tính lại nằm trong khoá tháng, không ghi ngoài transaction', async () => {
    const prisma = makePrisma() as any;
    // Mock dùng chung một object cho prisma và tx nên không phân biệt được ngoài/trong transaction: kiểm thứ tự khoá trước ghi.
    const order: string[] = [];
    prisma.$executeRaw = jest.fn().mockImplementation(async () => order.push('lock'));
    prisma.payrollMonth.updateMany = jest.fn().mockImplementation(async () => (order.push('reopen'), { count: 1 }));
    prisma.payrollMonth.findUnique = jest.fn().mockImplementation(async () => (order.push('read'), null));
    prisma.payrollMonth.upsert = jest.fn().mockResolvedValue({ status: 'OPEN' });
    await mk(prisma).reopen('u1', 2026, 7, 'a1');
    expect(order.slice(0, 3)).toEqual(['lock', 'reopen', 'read']);
    expect(lockKeys(prisma)).toContain('payroll:u1:2026-7');
  });

  it('reopen tháng đang mở → 400, không tính lại', async () => {
    const prisma = makePrisma() as any;
    prisma.payrollMonth.updateMany = jest.fn().mockResolvedValue({ count: 0 });
    await expect(mk(prisma).reopen('u1', 2026, 7, 'a1')).rejects.toThrow('Tháng lương đang mở');
    expect(prisma.payrollMonth.upsert).not.toHaveBeenCalled();
  });

  it('Chốt và Đã chi bị chặn khi còn phiên chấm công chưa đóng trong tháng, không ghi gì', async () => {
    const prisma = makePrisma() as any;
    prisma.attendanceSession.count = jest.fn().mockResolvedValue(1);
    await expect(mk(prisma).finalize('u1', 2026, 7)).rejects.toThrow('phiên chấm công chưa đóng');
    await expect(mk(prisma).markPaid('u1', 2026, 7, 'https://x/p.png', undefined, 'a1')).rejects.toThrow('phiên chấm công chưa đóng');
    expect(prisma.payrollMonth.updateMany).not.toHaveBeenCalled();
    expect(prisma.attendanceSession.count).toHaveBeenCalledWith({
      where: { staffId: 'u1', checkoutAt: null, shift: { workDate: { gte: new Date('2026-07-01T00:00:00Z'), lt: new Date('2026-08-01T00:00:00Z') } } },
    });
  });

  it('writeInMonth với recompute:false khoá và kiểm tháng nhưng không tính lại ngày', async () => {
    const prisma = makePrisma() as any;
    const write = jest.fn().mockResolvedValue('ok');
    await expect(mk(prisma).writeInMonth('u1', new Date('2026-07-03'), write, undefined, { recompute: false })).resolves.toBe('ok');
    expect(write).toHaveBeenCalledTimes(1);
    expect(prisma.payrollDay.upsert).not.toHaveBeenCalled();
    expect(lockKeys(prisma)).toContain('payroll:u1:2026-7');

    prisma.payrollMonth.findUnique = jest.fn().mockResolvedValue({ status: 'PAID' });
    await expect(mk(prisma).writeInMonth('u1', new Date('2026-07-03'), write, undefined, { recompute: false })).rejects.toThrow('đã chốt/đã trả');
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('PayrollService: thưởng tách khỏi phạt (TB-30)', () => {
  const ADJ = [
    { id: 'a1', workDate: new Date('2026-11-03T00:00:00Z'), type: 'LATE', amount: 30000, reason: 'Đi trễ 20 phút', createdBy: 'admin-x', shiftId: 'sh1' },
    { id: 'a2', workDate: new Date('2026-11-05T00:00:00Z'), type: 'MANUAL', amount: -50000, reason: 'Thưởng bán tốt', createdBy: 'admin-x', shiftId: null },
    { id: 'a3', workDate: new Date('2026-11-06T00:00:00Z'), type: 'MANUAL', amount: 0, reason: 'Ghi chú', createdBy: 'admin-x', shiftId: null },
  ];

  function mkMine(rows: typeof ADJ) {
    const adjFindMany = jest.fn().mockImplementation(async (a: { where: { staffId: string }; select?: unknown }) =>
      // findMany của recomputeDayIn (select amount) và của danh sách khoản: lọc theo staffId như DB thật.
      rows.filter(() => a.where.staffId === 'staff-a').map((r) => ({ ...r })),
    );
    const prisma = makePrisma({
      payrollAdjustment: { findMany: adjFindMany, findFirst: jest.fn().mockResolvedValue(null), groupBy: jest.fn().mockResolvedValue([]) },
      payrollMonth: { findUnique: jest.fn().mockResolvedValue({ status: 'PAID' }), upsert: jest.fn(), updateMany: jest.fn() },
    });
    return { prisma, adjFindMany };
  }

  it('trả khoản của chính người gọi: đúng dấu (thưởng/phạt), số dương, bỏ khoản 0, KHÔNG có createdBy/shiftId', async () => {
    const { prisma } = mkMine(ADJ);
    const out = await mk(prisma).getMyPayroll('staff-a', 2026, 11);
    expect(out.adjustments).toEqual([
      { id: 'a1', workDate: '2026-11-03', kind: 'FINE', source: 'LATE', amount: 30000, reason: 'Đi trễ 20 phút' },
      { id: 'a2', workDate: '2026-11-05', kind: 'BONUS', source: 'MANUAL', amount: 50000, reason: 'Thưởng bán tốt' },
    ]);
    expect(JSON.stringify(out.adjustments)).not.toContain('admin-x');
  });

  it('nhân viên A không đọc được khoản của B: truy vấn luôn lọc theo staffId của người gọi', async () => {
    const { prisma, adjFindMany } = mkMine(ADJ);
    const b = await mk(prisma).getMyPayroll('staff-b', 2026, 11);
    expect(b.adjustments).toEqual([]);
    const listCall = adjFindMany.mock.calls.find((c) => (c[0] as { select: Record<string, boolean> }).select.reason);
    expect(listCall![0].where.staffId).toBe('staff-b');
    expect(listCall![0].where.workDate).toEqual({ gte: new Date(Date.UTC(2026, 10, 1)), lt: new Date(Date.UTC(2026, 11, 1)) });
  });

  it('adminMonth: totalBonus = Σ khoản âm theo nhân viên, 0 khi không có; thực nhận/phạt không đổi', async () => {
    const groupBy = jest.fn().mockResolvedValue([{ staffId: 'u1', _sum: { amount: -80000 } }]);
    const prisma = makePrisma({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'A', phone: '01' }, { id: 'u2', fullName: 'B', phone: '02' }]) },
      staffProfile: { findMany: jest.fn().mockResolvedValue([]) },
      payrollMonth: {
        findMany: jest.fn().mockResolvedValue([
          { staffId: 'u1', year: 2020, month: 1, totalMinutes: 60, gross: 100000, totalFines: 20000, net: 160000, status: 'PAID' },
        ]),
      },
      payrollAdjustment: { groupBy },
    });
    const rows = await mk(prisma).adminMonth(2020, 1);
    expect(rows.map((r) => r.month.totalBonus)).toEqual([80000, 0]);
    expect(rows[0]!.month).toMatchObject({ gross: 100000, totalFines: 20000, net: 160000 });
    expect(groupBy.mock.calls[0]![0].where).toMatchObject({ staffId: { in: ['u1', 'u2'] }, amount: { lt: 0 } });
  });
});

describe('PayrollService — xem/tính lại lương của admin chỉ cho nhân viên (W556f)', () => {
  const customer = { role: 'CUSTOMER', staffProfile: null };
  const noWrites = (prisma: PrismaService) => {
    const p = prisma as unknown as { payrollMonth: { upsert: jest.Mock }; payrollDay: { upsert: jest.Mock } };
    expect(p.payrollMonth.upsert).not.toHaveBeenCalled();
    expect(p.payrollDay.upsert).not.toHaveBeenCalled();
  };

  it.each([
    ['id của khách', customer],
    ['id không tồn tại', null],
  ])('GET chi tiết với %s: 400 và KHÔNG tạo dòng payrollMonth/payrollDay', async (_n, user) => {
    const prisma = makePrisma({ user: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(user) } });
    await expect(mk(prisma).getStaffPayrollForAdmin('x1', 2026, 12)).rejects.toBeInstanceOf(BadRequestException);
    noWrites(prisma);
  });

  it.each([
    ['id của khách', customer],
    ['id không tồn tại', null],
  ])('POST tính lại với %s: 400 và không ghi', async (_n, user) => {
    const prisma = makePrisma({ user: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(user) } });
    await expect(mk(prisma).recomputeStaffMonthForAdmin('x1', 2026, 12)).rejects.toBeInstanceOf(BadRequestException);
    noWrites(prisma);
  });

  it('nhân viên (STAFF, ADMIN) và người đã hạ quyền còn hồ sơ lương đang dùng: xem và tính lại được', async () => {
    for (const user of [{ role: 'STAFF', staffProfile: null }, { role: 'ADMIN', staffProfile: null }, { role: 'CUSTOMER', staffProfile: { active: true } }]) {
      const prisma = makePrisma({ user: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(user) } });
      await expect(mk(prisma).getStaffPayrollForAdmin('s1', 2026, 12)).resolves.toBeDefined();
      await expect(mk(prisma).recomputeStaffMonthForAdmin('s1', 2026, 12)).resolves.toBeDefined();
    }
  });

  it('R10-LOWS-POST: người đã nghỉ (còn hồ sơ lương, không active) xem và tính lại được, cùng MỘT luật với chốt/trả/mở lại (assertPayrollTarget)', async () => {
    const prisma = makePrisma({ user: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue({ role: 'CUSTOMER', staffProfile: { active: false } }) } });
    await expect(mk(prisma).getStaffPayrollForAdmin('s1', 2026, 12)).resolves.toBeDefined();
    await expect(mk(prisma).recomputeStaffMonthForAdmin('s1', 2026, 12)).resolves.toBeDefined();
  });

  it('R10-LOWS-POST: khách không có hồ sơ lương vẫn bị từ chối ở mọi thao tác, kể cả điều chỉnh', async () => {
    const prisma = makePrisma({ user: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue({ role: 'CUSTOMER', staffProfile: null }) } });
    await expect(mk(prisma).adjust('x1', new Date('2026-12-05T00:00:00Z'), 50_000, 'thưởng', 'a1')).rejects.toBeInstanceOf(BadRequestException);
    noWrites(prisma);
  });
});


describe('PayrollService — chốt/đã chi/mở lại chỉ cho nhân viên (R10-FIX)', () => {
  it.each([
    ['finalize', (s: ReturnType<typeof mk>) => s.finalize('x1', 2026, 12)],
    ['markPaid', (s: ReturnType<typeof mk>) => s.markPaid('x1', 2026, 12, 'https://x/p.jpg', undefined, 'a1')],
    ['reopen', (s: ReturnType<typeof mk>) => s.reopen('x1', 2026, 12, 'a1')],
  ])('%s với id của khách: 400, không ghi gì', async (_n, run) => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: null });
    await expect(run(mk(prisma))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.payrollMonth.upsert).not.toHaveBeenCalled();
    expect(prisma.payrollMonth.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['finalize', (s: ReturnType<typeof mk>) => s.finalize('x1', 2026, 12)],
    ['markPaid', (s: ReturnType<typeof mk>) => s.markPaid('x1', 2026, 12, 'https://x/p.jpg', undefined, 'a1')],
    ['reopen', (s: ReturnType<typeof mk>) => s.reopen('x1', 2026, 12, 'a1')],
  ])('%s với id của khách đã có dòng lương từ bản #9: vẫn 400, không ghi gì', async (_n, run) => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: null });
    (prisma.payrollMonth.findUnique as jest.Mock).mockResolvedValue({ id: 'm1', status: 'OPEN' });
    await expect(run(mk(prisma))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.payrollMonth.upsert).not.toHaveBeenCalled();
    expect(prisma.payrollMonth.updateMany).not.toHaveBeenCalled();
  });

  it('reopen của người đã nghỉ (có hồ sơ lương, không còn active): làm được, cùng luật với chốt/trả', async () => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: { active: false } });
    (prisma.payrollMonth.findUnique as jest.Mock).mockResolvedValue({ id: 'm1', status: 'PAID' });
    await expect(mk(prisma).reopen('x1', 2026, 12, 'a1')).resolves.toBeDefined();
  });
});

describe('PayrollService.markPaid / finalize — không tạo bảng lương cho người không phải nhân viên', () => {
  const calls = [
    ['finalize', (svc: PayrollService) => svc.finalize('c1', 2026, 7)],
    ['markPaid', (svc: PayrollService) => svc.markPaid('c1', 2026, 7, 'http://img/p.jpg', undefined, 'a1')],
  ] as const;

  it.each(calls)('%s với id khách: BadRequest, không upsert', async (_name, call) => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: null });

    await expect(call(mk(prisma))).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.payrollMonth.upsert).not.toHaveBeenCalled();
    expect(prisma.payrollMonth.updateMany).not.toHaveBeenCalled();
  });

  it.each(calls)('%s tháng đã có của người đã nghỉ vẫn làm được', async (_name, call) => {
    const prisma = makePrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'CUSTOMER', staffProfile: { active: false } });
    (prisma.payrollMonth.findUnique as jest.Mock).mockResolvedValue({ id: 'm1', status: 'FINALIZED' });

    await expect(call(mk(prisma))).resolves.toBeDefined();
  });
});
