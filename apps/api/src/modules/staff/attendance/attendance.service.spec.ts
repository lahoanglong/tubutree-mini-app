import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AttendanceService } from './attendance.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';

const CFG: Record<string, unknown> = {
  'attendance.office_ips': ['113.161.1.0/24'],
  'attendance.office_lat': 10.7769,
  'attendance.office_lng': 106.7009,
  'attendance.radius_m': 150,
  'attendance.enforce_ip': true,
  'attendance.late_grace_min': 30,
  'attendance.checkin_early_min': 60,
  'attendance.heartbeat_stale_min': 10,
};
const config = {
  get: jest.fn(async (k: string, d: unknown) => (k in CFG ? CFG[k] : d)),
} as unknown as SystemConfigService;

function makePrisma(over: Record<string, unknown> = {}) {
  const base = {
    shift: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    attendanceSession: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'sess1' }),
      update: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  return { ...base, ...over } as unknown as PrismaService;
}
const mk = (p: PrismaService) => new AttendanceService(p, config);

/** Áp `data` của Prisma lên một dòng trong bộ nhớ (gán trường, `{ increment }` thì cộng dồn) để test kiểm tác dụng lên dòng chứ không chỉ số lần gọi. */
function applyData(row: Record<string, any>, data: Record<string, any>) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
    else row[k] = v;
  }
}

const IN = { lat: 10.7769, lng: 106.7009 };
const GOOD_IP = '113.161.1.5';

describe('AttendanceService.checkin', () => {
  it('ca không APPROVED/không thuộc mình → NotFound', async () => {
    const prisma = makePrisma({ shift: { findFirst: jest.fn().mockResolvedValue(null) } });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sai IP → BadRequest', async () => {
    const prisma = makePrisma({
      shift: { findFirst: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', status: 'APPROVED', startAt: new Date(), endAt: new Date(Date.now() + 8 * 3600_000), approvedStart: null, approvedEnd: null }) },
    });
    await expect(mk(prisma).checkin('u1', '8.8.8.8', { shiftId: 's1', ...IN })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('đang có phiên mở → BadRequest', async () => {
    const prisma = makePrisma({
      shift: { findFirst: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', status: 'APPROVED', startAt: new Date(), endAt: new Date(Date.now() + 8 * 3600_000), approvedStart: null, approvedEnd: null }) },
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue({ id: 'open1' }),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('race: 2 checkin() song song — pre-check đọc "chưa có phiên mở" nhưng create() đụng unique index partial → BadRequest (không tạo 2 phiên mở, không khai khống giờ payroll)', async () => {
    const create = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    const prisma = makePrisma({
      shift: { findFirst: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', status: 'APPROVED', startAt: new Date(), endAt: new Date(Date.now() + 8 * 3600_000), approvedStart: null, approvedEnd: null }) },
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue(null), // pre-check: chưa thấy phiên mở (thua race)
        count: jest.fn().mockResolvedValue(0),
        create,
        update: jest.fn(),
      },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).rejects.toThrow(
      'Bạn đang trong ca, hãy checkout trước.',
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('checkin đúng, đúng giờ → tạo phiên, isLate=false', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'sess1' });
    const prisma = makePrisma({
      shift: {
        findFirst: jest.fn().mockResolvedValue({
          id: 's1',
          staffId: 'u1',
          status: 'APPROVED',
          startAt: new Date(Date.now() - 5 * 60000), // ca vừa bắt đầu 5' trước
          endAt: new Date(Date.now() + 8 * 3600_000),
          approvedStart: null,
          approvedEnd: null,
        }),
      },
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create,
        update: jest.fn(),
      },
    });
    const out = await mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN });
    expect(out).toEqual({ sessionId: 'sess1', isLate: false });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isLate: false, shiftId: 's1' }) }),
    );
  });

  it('checkin phiên đầu ca trễ > grace → isLate=true', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'sess1' });
    const prisma = makePrisma({
      shift: {
        findFirst: jest.fn().mockResolvedValue({
          id: 's1',
          staffId: 'u1',
          status: 'APPROVED',
          startAt: new Date(Date.now() - 60 * 60000), // ca bắt đầu 60' trước, grace 30' → trễ
          endAt: new Date(Date.now() + 7 * 3600_000),
          approvedStart: null,
          approvedEnd: null,
        }),
      },
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create,
        update: jest.fn(),
      },
    });
    const out = await mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN });
    expect(out.isLate).toBe(true);
  });
});

describe('AttendanceService.checkin — cửa sổ thời gian của ca', () => {
  const shiftAt = (startOffsetMs: number, durationMs = 9 * 3600_000) => ({
    shift: {
      findFirst: jest.fn().mockResolvedValue({
        id: 's1',
        staffId: 'u1',
        status: 'APPROVED',
        startAt: new Date(Date.now() + startOffsetMs),
        endAt: new Date(Date.now() + startOffsetMs + durationMs),
        approvedStart: null,
        approvedEnd: null,
      }),
    },
  });

  /**
   * Trước đây checkin nhận BẤT KỲ ca đã duyệt nào của mình, không xét ngày giờ. NV đang ở công
   * ty lúc 17:05 có thể checkin vào ca 08:00–17:00 NGÀY MAI: phiên mở ra, cron chỉ đóng phiên
   * khi đã quá giờ hết ca nên tới 17:00 hôm sau nó mới đóng — payroll lấy phần giao nhau với
   * cửa sổ ca = 9 giờ công đầy đủ cho một ngày không đi làm phút nào.
   */
  it('ca ngày mai (chưa tới cửa sổ) → BadRequest, không tạo phiên', async () => {
    const create = jest.fn();
    const prisma = makePrisma({
      ...shiftAt(24 * 3600_000),
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create, update: jest.fn() },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('tới sớm trong hạn cho phép (30 phút trước giờ vào) → vẫn checkin được', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'sess1' });
    const prisma = makePrisma({
      ...shiftAt(30 * 60000),
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create, update: jest.fn() },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).resolves.toMatchObject({ sessionId: 'sess1' });
  });

  it('ca đã kết thúc → BadRequest (bổ sung phiên là việc của quản lý, không phải mở phiên mới)', async () => {
    const create = jest.fn();
    const prisma = makePrisma({
      ...shiftAt(-10 * 3600_000),
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create, update: jest.fn() },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('ca qua đêm: checkin lúc 00:30 của ngày hôm sau vẫn hợp lệ (không chặn theo ngày lịch)', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'sess1' });
    const prisma = makePrisma({
      ...shiftAt(-90 * 60000, 3 * 3600_000), // ca bắt đầu 1,5h trước, còn 1,5h nữa mới hết
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create, update: jest.fn() },
    });
    await expect(mk(prisma).checkin('u1', GOOD_IP, { shiftId: 's1', ...IN })).resolves.toMatchObject({ sessionId: 'sess1' });
  });
});

describe('AttendanceService.checkout / heartbeat', () => {
  const OPEN_CHECKIN = () => new Date(Date.now() - 4 * 3600 * 1000); // 4h trước

  // Dựng prisma ghi nhận mọi phương thức GHI của attendanceSession, để khẳng định checkout chỉ đi qua updateMany có guard.
  function checkoutPrisma(opts: { open?: Record<string, unknown> | null; updateManyResult?: { count: number } } = {}) {
    const open = opts.open === undefined ? { id: 'open1', checkinAt: OPEN_CHECKIN() } : opts.open;
    const writes = {
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue(opts.updateManyResult ?? { count: 1 }),
      create: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      upsert: jest.fn().mockResolvedValue({}),
    };
    const prisma = makePrisma({
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(open), ...writes },
    });
    return { prisma, ...writes };
  }

  it('checkout không có phiên mở → BadRequest, không ghi gì', async () => {
    const { prisma, update, updateMany } = checkoutPrisma({ open: null });
    await expect(mk(prisma).checkout('u1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(mk(prisma).checkout('u1')).rejects.toThrow('Không có phiên đang mở để checkout.');
    expect(updateMany).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('checkout phiên đang mở → updateMany có guard checkoutAt:null, ghi giờ hiện tại + MANUAL, trả đúng {checkedOut:true}', async () => {
    const { prisma, update, updateMany } = checkoutPrisma();
    const before = Date.now();
    const out = await mk(prisma).checkout('u1');
    const after = Date.now();
    expect(out).toEqual({ checkedOut: true });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'open1', checkoutAt: null },
      data: { checkoutAt: expect.any(Date), closeReason: 'MANUAL' },
    });
    const written = updateMany.mock.calls[0][0].data.checkoutAt as Date;
    expect(written.getTime()).toBeGreaterThanOrEqual(before);
    expect(written.getTime()).toBeLessThanOrEqual(after);
    expect(update).not.toHaveBeenCalled();
  });

  it('checkout lùi giờ hợp lệ (quá khứ, sau checkin) → dùng giờ đó, vẫn qua guard checkoutAt:null', async () => {
    const at = new Date(Date.now() - 1 * 3600 * 1000); // 1h trước
    const { prisma, updateMany } = checkoutPrisma();
    const out = await mk(prisma).checkout('u1', at);
    expect(out).toEqual({ checkedOut: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'open1', checkoutAt: null },
      data: { checkoutAt: at, closeReason: 'MANUAL' },
    });
  });

  it('Ra ca không chọn giờ (không có at) đua với heartbeat: phiên đã bị đóng OUT_OF_RANGE giữa lúc đọc và lúc ghi → {checkedOut, alreadyClosed}, không ghi đè', async () => {
    const { prisma, update, updateMany, create, delete: del, deleteMany, upsert } = checkoutPrisma({
      updateManyResult: { count: 0 },
    });
    const out = await mk(prisma).checkout('u1');
    expect(out).toEqual({ checkedOut: true, alreadyClosed: true });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'open1', checkoutAt: null });
    for (const w of [update, create, del, deleteMany, upsert]) expect(w).not.toHaveBeenCalled();
  });

  it('checkout CÓ giờ lùi (at) nhưng phiên đã bị đóng giữa lúc đọc và lúc ghi (count 0) → BadRequest "đóng trước khi lưu giờ ra", không báo thành công, không ghi gì thêm', async () => {
    const at = new Date(Date.now() - 1 * 3600 * 1000);
    const { prisma, update, updateMany, create, delete: del, deleteMany, upsert } = checkoutPrisma({
      updateManyResult: { count: 0 },
    });
    const err = await mk(prisma).checkout('u1', at).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toMatch(/đóng trước khi lưu giờ ra/);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'open1', checkoutAt: null },
      data: { checkoutAt: at, closeReason: 'MANUAL' },
    });
    for (const w of [update, create, del, deleteMany, upsert]) expect(w).not.toHaveBeenCalled();
  });

  it('heartbeat đóng OUT_OF_RANGE chen giữa đọc và ghi của checkout → giờ ra + lý do của heartbeat giữ nguyên', async () => {
    const checkinAt = new Date(Date.now() - 3 * 3600_000);
    const since = new Date(Date.now() - 6 * 60_000);
    const row: Record<string, any> = {
      id: 'open1',
      staffId: 'u1',
      checkinAt,
      checkoutAt: null,
      closeReason: null,
      outOfRangeCount: 2,
      outOfRangeSince: since,
    };
    let afterRead: (() => Promise<unknown>) | null = null;
    const fake = {
      findFirst: jest.fn(async () => {
        if (row.checkoutAt !== null) return null;
        const snapshot = { ...row };
        const hook = afterRead;
        afterRead = null;
        if (hook) await hook();
        return snapshot;
      }),
      update: jest.fn(async ({ data }: any) => {
        applyData(row, data);
        return { outOfRangeCount: row.outOfRangeCount, outOfRangeSince: row.outOfRangeSince };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.checkoutAt === null && row.checkoutAt !== null) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    };
    const prisma = makePrisma({ attendanceSession: fake });
    afterRead = async () => {
      expect(await mk(prisma).heartbeat('u1', '8.8.8.8', IN)).toEqual({
        open: false,
        closed: true,
        reason: 'IP_NOT_ALLOWED',
      });
    };

    const out = await mk(prisma).checkout('u1');

    expect(out).toEqual({ checkedOut: true, alreadyClosed: true });
    expect(row.checkoutAt).toEqual(since);
    expect(row.closeReason).toBe('OUT_OF_RANGE');
    expect(fake.updateMany).toHaveBeenCalledTimes(2); // heartbeat đóng + checkout bị guard chặn
  });

  it('checkout lùi giờ tương lai → BadRequest', async () => {
    const checkinAt = new Date(Date.now() - 4 * 3600 * 1000);
    const prisma = makePrisma({
      attendanceSession: { findFirst: jest.fn().mockResolvedValue({ id: 'open1', checkinAt }), update: jest.fn() },
    });
    await expect(mk(prisma).checkout('u1', new Date(Date.now() + 3600 * 1000))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('checkout lùi giờ trước/bằng checkin → BadRequest', async () => {
    const checkinAt = new Date(Date.now() - 2 * 3600 * 1000);
    const prisma = makePrisma({
      attendanceSession: { findFirst: jest.fn().mockResolvedValue({ id: 'open1', checkinAt }), update: jest.fn() },
    });
    await expect(
      mk(prisma).checkout('u1', new Date(checkinAt.getTime() - 60000)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('heartbeat không phiên → {open:false}', async () => {
    const prisma = makePrisma({
      attendanceSession: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    expect(await mk(prisma).heartbeat('u1', GOOD_IP, IN)).toEqual({ open: false });
  });

  it('heartbeat còn trong vùng → cập nhật lastHeartbeatAt, {open:true}', async () => {
    const update = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      attendanceSession: { findFirst: jest.fn().mockResolvedValue({ id: 'open1' }), update },
    });
    const out = await mk(prisma).heartbeat('u1', GOOD_IP, IN);
    expect(out).toEqual({ open: true });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastHeartbeatAt: expect.any(Date) }) }),
    );
  });

  // C-056: GPS nhảy một nhịp không được tự chấm ra, mất giờ công.
  describe('heartbeat ngoài vùng — grace nhiều nhịp', () => {
    const checkinAt = new Date(Date.now() - 3 * 3600_000);
    const OUT_IP = '8.8.8.8';

    function sessionPrisma(openRow: Record<string, unknown>, afterIncrement: Record<string, unknown>) {
      const update = jest.fn().mockResolvedValue(afterIncrement);
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma = makePrisma({
        attendanceSession: {
          findFirst: jest.fn().mockResolvedValue({ id: 'open1', checkinAt, ...openRow }),
          update,
          updateMany,
        },
      });
      return { prisma, update, updateMany };
    }

    afterEach(() => {
      delete CFG['attendance.out_of_range_max_count'];
      delete CFG['attendance.out_of_range_max_min'];
    });

    it('nhịp ngoài vùng đầu tiên → KHÔNG checkout, tăng bộ đếm + ghi mốc bắt đầu ngoài vùng', async () => {
      const { prisma, update, updateMany } = sessionPrisma(
        { outOfRangeCount: 0, outOfRangeSince: null },
        { outOfRangeCount: 1, outOfRangeSince: new Date() },
      );
      const out = await mk(prisma).heartbeat('u1', OUT_IP, IN);
      expect(out).toEqual({ open: true, outOfRange: true, reason: 'IP_NOT_ALLOWED', missed: 1, maxMissed: 3 });
      expect(updateMany).not.toHaveBeenCalled();
      const data = update.mock.calls[0][0].data;
      expect(data.outOfRangeCount).toEqual({ increment: 1 });
      expect(data.outOfRangeSince).toBeInstanceOf(Date);
      expect(data.checkoutAt).toBeUndefined();
      expect(data.closeReason).toBeUndefined();
    });

    it('nhịp ngoài vùng thứ 2 → vẫn mở, không ghi đè mốc bắt đầu ngoài vùng', async () => {
      const since = new Date(Date.now() - 3 * 60_000);
      const { prisma, update, updateMany } = sessionPrisma(
        { outOfRangeCount: 1, outOfRangeSince: since },
        { outOfRangeCount: 2, outOfRangeSince: since },
      );
      const out = await mk(prisma).heartbeat('u1', OUT_IP, IN);
      expect(out).toMatchObject({ open: true, outOfRange: true, missed: 2 });
      expect(updateMany).not.toHaveBeenCalled();
      expect(update.mock.calls[0][0].data.outOfRangeSince).toBeUndefined();
    });

    it('đủ N nhịp liên tiếp → đóng OUT_OF_RANGE, giờ ra = nhịp ngoài vùng ĐẦU TIÊN (không cộng giờ ngoài vùng)', async () => {
      const since = new Date(Date.now() - 6 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { outOfRangeCount: 2, outOfRangeSince: since },
        { outOfRangeCount: 3, outOfRangeSince: since },
      );
      const out = await mk(prisma).heartbeat('u1', OUT_IP, IN);
      expect(out).toEqual({ open: false, closed: true, reason: 'IP_NOT_ALLOWED' });
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: 'open1', checkoutAt: null },
        data: { checkoutAt: since, closeReason: 'OUT_OF_RANGE' },
      });
    });

    it('N đọc từ SystemConfig: N=2 thì nhịp thứ 2 đã đóng, N=5 thì nhịp thứ 3 chưa đóng', async () => {
      CFG['attendance.out_of_range_max_count'] = 2;
      const since = new Date(Date.now() - 3 * 60_000);
      const a = sessionPrisma({ outOfRangeCount: 1, outOfRangeSince: since }, { outOfRangeCount: 2, outOfRangeSince: since });
      expect(await mk(a.prisma).heartbeat('u1', OUT_IP, IN)).toMatchObject({ closed: true });

      CFG['attendance.out_of_range_max_count'] = 5;
      const b = sessionPrisma({ outOfRangeCount: 2, outOfRangeSince: since }, { outOfRangeCount: 3, outOfRangeSince: since });
      expect(await mk(b.prisma).heartbeat('u1', OUT_IP, IN)).toMatchObject({ open: true, outOfRange: true, maxMissed: 5 });
      expect(b.updateMany).not.toHaveBeenCalled();
    });

    it('chưa đủ N nhưng ngoài vùng quá M phút (heartbeat thưa vì cất điện thoại) → đóng, giờ ra = mốc bắt đầu ngoài vùng', async () => {
      const since = new Date(Date.now() - 40 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { outOfRangeCount: 1, outOfRangeSince: since },
        { outOfRangeCount: 2, outOfRangeSince: since },
      );
      const out = await mk(prisma).heartbeat('u1', OUT_IP, IN);
      expect(out).toMatchObject({ open: false, closed: true });
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { checkoutAt: since, closeReason: 'OUT_OF_RANGE' } }),
      );
    });

    it('M đọc từ SystemConfig: M=60 thì 40 phút ngoài vùng chưa đóng', async () => {
      CFG['attendance.out_of_range_max_min'] = 60;
      const since = new Date(Date.now() - 40 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { outOfRangeCount: 1, outOfRangeSince: since },
        { outOfRangeCount: 2, outOfRangeSince: since },
      );
      expect(await mk(prisma).heartbeat('u1', OUT_IP, IN)).toMatchObject({ open: true, outOfRange: true });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('mốc bắt đầu ngoài vùng bị sửa lệch trước giờ checkin → giờ ra không lùi trước giờ checkin', async () => {
      const lateCheckin = new Date(Date.now() - 60_000);
      const since = new Date(Date.now() - 6 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { checkinAt: lateCheckin, outOfRangeCount: 2, outOfRangeSince: since },
        { outOfRangeCount: 3, outOfRangeSince: since },
      );
      await mk(prisma).heartbeat('u1', OUT_IP, IN);
      expect(updateMany.mock.calls[0][0].data.checkoutAt).toEqual(lateCheckin);
    });

    it('giá trị cấu hình rác (0, âm, chuỗi) → rơi về mặc định N=3, M=15', async () => {
      CFG['attendance.out_of_range_max_count'] = 0;
      CFG['attendance.out_of_range_max_min'] = 'abc';
      const since = new Date(Date.now() - 3 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { outOfRangeCount: 1, outOfRangeSince: since },
        { outOfRangeCount: 2, outOfRangeSince: since },
      );
      expect(await mk(prisma).heartbeat('u1', OUT_IP, IN)).toMatchObject({ open: true, maxMissed: 3 });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('phiên đã bị đóng song song (checkout tay) → không ghi đè, trả {open:false}', async () => {
      const since = new Date(Date.now() - 6 * 60_000);
      const { prisma, updateMany } = sessionPrisma(
        { outOfRangeCount: 2, outOfRangeSince: since },
        { outOfRangeCount: 3, outOfRangeSince: since },
      );
      updateMany.mockResolvedValue({ count: 0 });
      expect(await mk(prisma).heartbeat('u1', OUT_IP, IN)).toEqual({ open: false });
    });

    it('heartbeat hợp lệ trở lại → reset bộ đếm + mốc ngoài vùng', async () => {
      const { prisma, update } = sessionPrisma(
        { outOfRangeCount: 2, outOfRangeSince: new Date(Date.now() - 6 * 60_000) },
        {},
      );
      const out = await mk(prisma).heartbeat('u1', GOOD_IP, IN);
      expect(out).toEqual({ open: true });
      expect(update).toHaveBeenCalledWith({
        where: { id: 'open1' },
        data: { lastHeartbeatAt: expect.any(Date), outOfRangeCount: 0, outOfRangeSince: null },
      });
    });
  });
});

describe('AttendanceService.adminEditSession / adminAddSession', () => {
  it('sửa checkout ≤ checkin → BadRequest', async () => {
    const checkinAt = new Date('2026-07-03T02:00:00Z');
    const prisma = makePrisma({
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', checkinAt, checkoutAt: null, shift: { workDate: new Date('2026-07-03') } }),
        update: jest.fn(),
      },
    });
    await expect(
      mk(prisma).adminEditSession('s1', { checkoutAt: new Date('2026-07-03T01:00:00Z') }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sửa hợp lệ → update + trả {staffId, workDate}', async () => {
    const checkinAt = new Date('2026-07-03T02:00:00Z');
    const workDate = new Date('2026-07-03');
    const update = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', shiftId: 'sh1', checkinAt, checkoutAt: null, shift: { workDate } }),
        findMany: jest.fn().mockResolvedValue([]),
        update,
      },
    });
    const out = await mk(prisma).adminEditSession('s1', { checkoutAt: new Date('2026-07-03T05:00:00Z') });
    expect(out).toEqual({ staffId: 'u1', workDate });
    expect(update).toHaveBeenCalled();
  });

  it('thêm phiên checkout ≤ checkin → BadRequest', async () => {
    await expect(
      mk(makePrisma()).adminAddSession('sh1', new Date('2026-07-03T05:00:00Z'), new Date('2026-07-03T05:00:00Z')),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('thêm phiên hợp lệ → create + trả {staffId, workDate}', async () => {
    const workDate = new Date('2026-07-03');
    const create = jest.fn().mockResolvedValue({ id: 'new1' });
    const prisma = makePrisma({
      shift: { findUnique: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 'u1', workDate }) },
      attendanceSession: { create, findMany: jest.fn().mockResolvedValue([]) },
    });
    const out = await mk(prisma).adminAddSession('sh1', new Date('2026-07-03T01:00:00Z'), new Date('2026-07-03T05:00:00Z'));
    expect(out).toEqual({ staffId: 'u1', workDate });
    expect(create).toHaveBeenCalled();
  });
});

describe('AttendanceService.adminEditSession — dữ liệu ghi xuống phiên', () => {
  const workDate = new Date('2026-07-03');
  const checkinAt = new Date('2026-07-03T02:00:00Z');

  function editPrisma(session: Record<string, unknown>) {
    const update = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', staffId: 'u1', shiftId: 'sh1', checkinAt, shift: { workDate }, ...session }),
        findMany: jest.fn().mockResolvedValue([]),
        update,
      },
    });
    return { prisma, update };
  }

  it('chỉ sửa checkinAt → update chỉ ghi { checkinAt }, không ghi lại checkoutAt/closeReason đã đọc', async () => {
    const { prisma, update } = editPrisma({
      checkoutAt: new Date('2026-07-03T10:00:00Z'),
      closeReason: 'OUT_OF_RANGE',
    });
    const newCheckinAt = new Date('2026-07-03T01:00:00Z');
    await mk(prisma).adminEditSession('s1', { checkinAt: newCheckinAt });
    expect(update).toHaveBeenCalledTimes(1);
    const arg = update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 's1' });
    expect(arg.data).toEqual({ checkinAt: newCheckinAt });
    expect(Object.keys(arg.data)).toEqual(['checkinAt']);
  });

  it('sửa checkoutAt thành giờ cụ thể → ghi { checkinAt hiện có, checkoutAt, closeReason: ADMIN }', async () => {
    const { prisma, update } = editPrisma({ checkoutAt: null, closeReason: null });
    const newCheckoutAt = new Date('2026-07-03T05:00:00Z');
    await mk(prisma).adminEditSession('s1', { checkoutAt: newCheckoutAt });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data).toEqual({ checkinAt, checkoutAt: newCheckoutAt, closeReason: 'ADMIN' });
  });

  it('sửa checkoutAt = null (mở lại phiên) → ghi closeReason: null', async () => {
    const { prisma, update } = editPrisma({
      checkoutAt: new Date('2026-07-03T10:00:00Z'),
      closeReason: 'OUT_OF_RANGE',
    });
    await mk(prisma).adminEditSession('s1', { checkoutAt: null });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data).toEqual({ checkinAt, checkoutAt: null, closeReason: null });
  });

  it('heartbeat đóng OUT_OF_RANGE chen giữa đọc và ghi của adminEditSession (chỉ sửa checkinAt) → giờ ra + lý do của heartbeat giữ nguyên, phiên không bị mở lại', async () => {
    const openCheckinAt = new Date(Date.now() - 3 * 3600_000);
    const newCheckinAt = new Date(openCheckinAt.getTime() - 30 * 60_000);
    const since = new Date(Date.now() - 6 * 60_000);
    const row: Record<string, any> = {
      id: 's1',
      staffId: 'u1',
      shiftId: 'sh1',
      checkinAt: openCheckinAt,
      checkoutAt: null,
      closeReason: null,
      outOfRangeCount: 2,
      outOfRangeSince: since,
    };
    let afterRead: (() => Promise<unknown>) | null = null;
    const fake = {
      findUnique: jest.fn(async () => {
        const snapshot = { ...row, shift: { workDate: new Date('2026-07-03') } };
        const hook = afterRead;
        afterRead = null;
        if (hook) await hook();
        return snapshot;
      }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(async () => (row.checkoutAt !== null ? null : { ...row })),
      update: jest.fn(async ({ data }: any) => {
        applyData(row, data);
        return { outOfRangeCount: row.outOfRangeCount, outOfRangeSince: row.outOfRangeSince };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.checkoutAt === null && row.checkoutAt !== null) return { count: 0 };
        applyData(row, data);
        return { count: 1 };
      }),
    };
    const prisma = makePrisma({ attendanceSession: fake });
    afterRead = async () => {
      expect(await mk(prisma).heartbeat('u1', '8.8.8.8', IN)).toEqual({
        open: false,
        closed: true,
        reason: 'IP_NOT_ALLOWED',
      });
    };

    await mk(prisma).adminEditSession('s1', { checkinAt: newCheckinAt });

    expect(row.checkinAt).toEqual(newCheckinAt);
    expect(row.checkoutAt).toEqual(since);
    expect(row.closeReason).toBe('OUT_OF_RANGE');
    const [lastUpdate] = fake.update.mock.lastCall as unknown as [{ data: Record<string, unknown> }];
    expect(Object.keys(lastUpdate.data)).toEqual(['checkinAt']);
  });
});

/**
 * sumWorkedMinutes cộng phần giao của TỪNG phiên với cửa sổ ca, nên hai phiên 08:00–17:00 của
 * cùng một ca cho ra 18 giờ công trong một ngày. Quản lý tưởng nhân viên quên chấm rồi thêm tay
 * một phiên nữa là đủ để xảy ra — mà endpoint thêm phiên còn không có UI nên rất dễ lọt.
 */
describe('AttendanceService — không cho phiên chấm công chồng giờ', () => {
  const workDate = new Date('2026-07-03');
  const existing = { checkinAt: new Date('2026-07-03T01:00:00Z'), checkoutAt: new Date('2026-07-03T10:00:00Z') };

  it('thêm phiên trùng giờ với phiên đã có của cùng ca → BadRequest', async () => {
    const create = jest.fn();
    const prisma = makePrisma({
      shift: { findUnique: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 'u1', workDate }) },
      attendanceSession: { create, findMany: jest.fn().mockResolvedValue([existing]) },
    });
    await expect(
      mk(prisma).adminAddSession('sh1', new Date('2026-07-03T02:00:00Z'), new Date('2026-07-03T08:00:00Z')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('thêm phiên nối tiếp (không chồng) → cho qua', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'new1' });
    const prisma = makePrisma({
      shift: { findUnique: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 'u1', workDate }) },
      attendanceSession: { create, findMany: jest.fn().mockResolvedValue([existing]) },
    });
    await mk(prisma).adminAddSession('sh1', new Date('2026-07-03T10:00:00Z'), new Date('2026-07-03T12:00:00Z'));
    expect(create).toHaveBeenCalled();
  });

  /**
   * Phiên CHƯA ĐÓNG kết thúc ở "bây giờ", không phải vô hạn: coi là vô hạn sẽ chặn đúng tình
   * huống cần sửa nhất — nhân viên quên checkout, quản lý muốn thêm phiên bù giúp.
   */
  it('phiên chưa đóng (bắt đầu trong quá khứ) → chặn khoảng giờ TRÙNG, kèm thông báo chỉ đúng việc cần làm', async () => {
    const create = jest.fn();
    const openStart = new Date(Date.now() - 4 * 3600_000);
    const prisma = makePrisma({
      shift: { findUnique: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 'u1', workDate }) },
      attendanceSession: { create, findMany: jest.fn().mockResolvedValue([{ checkinAt: openStart, checkoutAt: null }]) },
    });
    await expect(
      mk(prisma).adminAddSession('sh1', new Date(Date.now() - 2 * 3600_000), new Date(Date.now() - 3600_000)),
    ).rejects.toThrow(/CHƯA ĐÓNG/);
    expect(create).not.toHaveBeenCalled();
  });

  it('phiên chưa đóng → thêm phiên ở khoảng giờ TƯƠNG LAI vẫn được (không coi là vô hạn)', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'new1' });
    const openStart = new Date(Date.now() - 4 * 3600_000);
    const prisma = makePrisma({
      shift: { findUnique: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 'u1', workDate }) },
      attendanceSession: { create, findMany: jest.fn().mockResolvedValue([{ checkinAt: openStart, checkoutAt: null }]) },
    });
    await mk(prisma).adminAddSession('sh1', new Date(Date.now() + 3600_000), new Date(Date.now() + 2 * 3600_000));
    expect(create).toHaveBeenCalled();
  });

  it('sửa phiên: không tự so với CHÍNH NÓ (loại trừ theo id)', async () => {
    const update = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue({
          id: 's1', staffId: 'u1', shiftId: 'sh1',
          checkinAt: existing.checkinAt, checkoutAt: existing.checkoutAt,
          shift: { workDate },
        }),
        findMany: jest.fn().mockResolvedValue([]), // đã loại trừ chính nó
        update,
      },
    });
    await mk(prisma).adminEditSession('s1', { checkoutAt: new Date('2026-07-03T11:00:00Z') });
    expect(update).toHaveBeenCalled();
  });
});

describe('AttendanceService.sessionOwner / shiftOwner', () => {
  it('trả {staffId, workDate} để controller kiểm khoá tháng TRƯỚC khi ghi', async () => {
    const workDate = new Date('2026-07-03');
    const prisma = makePrisma({
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue({ staffId: 'u1', shift: { workDate } }),
        findFirst: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      shift: { findUnique: jest.fn().mockResolvedValue({ staffId: 'u2', workDate }), findMany: jest.fn(), findFirst: jest.fn() },
    });

    await expect(mk(prisma).sessionOwner('s1')).resolves.toEqual({ staffId: 'u1', workDate });
    await expect(mk(prisma).shiftOwner('sh1')).resolves.toEqual({ staffId: 'u2', workDate });
  });

  it('không tìm thấy → NotFound (không để controller đọc undefined)', async () => {
    const prisma = makePrisma({
      attendanceSession: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
      shift: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn(), findFirst: jest.fn() },
    });
    await expect(mk(prisma).sessionOwner('sX')).rejects.toBeInstanceOf(NotFoundException);
    await expect(mk(prisma).shiftOwner('shX')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AttendanceService.status — webCheckin (TB-87)', () => {
  const withCfg = async (over: Record<string, unknown>) => {
    const saved = { ...CFG };
    Object.assign(CFG, over);
    try {
      return await mk(makePrisma()).status('s1');
    } finally {
      for (const k of Object.keys(CFG)) delete CFG[k];
      Object.assign(CFG, saved);
    }
  };

  it('cờ tắt/thiếu/không phải boolean true: webCheckin=false dù IP văn phòng đang bật', async () => {
    expect((await withCfg({})).webCheckin).toBe(false);
    for (const v of [false, 'true', 1, null]) expect((await withCfg({ 'attendance.web_checkin_enabled': v })).webCheckin).toBe(false);
  });

  it('cờ bật + kiểm IP bật có IP: webCheckin=true', async () => {
    expect((await withCfg({ 'attendance.web_checkin_enabled': true })).webCheckin).toBe(true);
  });

  it('cờ bật nhưng KHÔNG nới IP: enforce_ip tắt hoặc danh sách IP rỗng thì webCheckin=false', async () => {
    expect((await withCfg({ 'attendance.web_checkin_enabled': true, 'attendance.enforce_ip': false })).webCheckin).toBe(false);
    expect((await withCfg({ 'attendance.web_checkin_enabled': true, 'attendance.office_ips': [] })).webCheckin).toBe(false);
  });

  it('cờ bật không đổi kiểm IP của checkin: IP lạ vẫn bị từ chối IP_NOT_ALLOWED', async () => {
    const saved = { ...CFG };
    CFG['attendance.web_checkin_enabled'] = true;
    try {
      const NOW = new Date();
      const prisma = makePrisma({ shift: { findFirst: jest.fn().mockResolvedValue({ id: 'sh1', staffId: 's1', status: 'APPROVED', startAt: new Date(NOW.getTime() - 600_000), endAt: new Date(NOW.getTime() + 3_600_000), workDate: NOW }), findMany: jest.fn().mockResolvedValue([]) } });
      await expect(mk(prisma).checkin('s1', '8.8.8.8', { shiftId: 'sh1', ...IN })).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      for (const k of Object.keys(CFG)) delete CFG[k];
      Object.assign(CFG, saved);
    }
  });
});
