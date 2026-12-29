import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CONTACT_PHONE_NEEDS_SUPPORT_MESSAGE, CONTACT_PHONE_TAKEN_MESSAGE, UsersService, normalizeVnContactPhone } from './users.service';
import { eligibilityOf } from '../waste-exchange/core/waste-access.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SystemConfigService } from '../system-config/system-config.service';

function prismaWithUpdate(updateSpy: jest.Mock, updateManySpy: jest.Mock = jest.fn().mockResolvedValue({ count: 1 })) {
  return { user: { update: updateSpy, updateMany: updateManySpy } } as unknown as PrismaService;
}
const fakeUser = { id: 'u1', zaloId: null, phone: null, email: null, fullName: 'A', dob: null, avatarUrl: null, role: 'CUSTOMER', tierId: null, referralCode: 'R', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, cashbackPending: 0, metadata: null, tier: null };

describe('UsersService.updateMe', () => {
  it('ép dob "YYYY-MM-DD" về Date trước khi ghi Prisma (qua updateMany có khoá dob:null, không phải update)', async () => {
    const update = jest.fn().mockResolvedValue(fakeUser);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const svc = new UsersService(prismaWithUpdate(update, updateMany));
    await svc.updateMe('u1', { dob: '1995-03-20', fullName: 'Tester' });

    const guardArgs = updateMany.mock.calls[0][0];
    expect(guardArgs.where).toEqual({ id: 'u1', dob: null });
    expect(guardArgs.data.dob).toBeInstanceOf(Date);
    expect((guardArgs.data.dob as Date).toISOString().slice(0, 10)).toBe('1995-03-20');

    const data = update.mock.calls[0][0].data;
    expect('dob' in data).toBe(false); // dob đã ghi qua updateMany ở trên, không lặp lại ở đây
    expect(data.fullName).toBe('Tester');
  });

  // A3-04 (audit 2026-09): dob trước đây sửa được tự do bất kỳ lúc nào → khách đổi dob sang
  // "ngày mai" mỗi tháng để cày voucher sinh nhật (50k, không minOrder). Khoá: dob chỉ ĐẶT
  // ĐƯỢC MỘT LẦN.
  it('A3-04: user ĐÃ có dob (khác null) → sửa lần 2 bị chặn, thông báo rõ ràng hướng dẫn CSKH, KHÔNG ghi update', async () => {
    const update = jest.fn();
    // where dob:null không khớp dòng nào (dob hiện đã khác null) → count=0.
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const svc = new UsersService(prismaWithUpdate(update, updateMany));

    await expect(svc.updateMe('u1', { dob: '1995-03-20' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateMe('u1', { dob: '1995-03-20' })).rejects.toThrow(/CSKH/);
    expect(update).not.toHaveBeenCalled();
  });

  it('A3-04: user MỚI (dob chưa từng đặt) → đặt lần đầu thành công, trả dob đã set', async () => {
    const update = jest.fn().mockResolvedValue({ ...fakeUser, dob: new Date('1995-03-20T00:00:00Z') });
    // where dob:null khớp đúng 1 dòng (dob đang null) → count=1, cho phép set.
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const svc = new UsersService(prismaWithUpdate(update, updateMany));

    const res = await svc.updateMe('u1', { dob: '1995-03-20' });

    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'u1', dob: null }, data: { dob: expect.any(Date) } });
    expect(res.dob).toBe('1995-03-20');
  });

  it('không gắn dob khi không gửi', async () => {
    const update = jest.fn().mockResolvedValue(fakeUser);
    const svc = new UsersService(prismaWithUpdate(update));
    await svc.updateMe('u1', { fullName: 'Chỉ tên' });
    expect('dob' in update.mock.calls[0][0].data).toBe(false);
  });

  it('serialize trả dob dạng YYYY-MM-DD', async () => {
    const update = jest.fn().mockResolvedValue({ ...fakeUser, dob: new Date('1995-03-20T00:00:00Z') });
    const svc = new UsersService(prismaWithUpdate(update));
    const res = await svc.updateMe('u1', { dob: '1995-03-20' });
    expect(res.dob).toBe('1995-03-20');
  });

  it('dob khớp regex nhưng tháng không hợp lệ (2024-13-01) → BadRequestException, KHÔNG gọi update', async () => {
    const update = jest.fn();
    const svc = new UsersService(prismaWithUpdate(update));
    await expect(svc.updateMe('u1', { dob: '2024-13-01' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('dob khớp regex nhưng ngày không tồn tại (2024-02-30 lăn âm thầm sang tháng 3) → BadRequestException', async () => {
    const update = jest.fn();
    const svc = new UsersService(prismaWithUpdate(update));
    await expect(svc.updateMe('u1', { dob: '2024-02-30' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('dob 29/2 năm nhuận (2024) → hợp lệ, không throw', async () => {
    const update = jest.fn().mockResolvedValue(fakeUser);
    const svc = new UsersService(prismaWithUpdate(update));
    await expect(svc.updateMe('u1', { dob: '2024-02-29' })).resolves.toBeDefined();
  });

  it('dob 29/2 năm KHÔNG nhuận (2023) → BadRequestException', async () => {
    const update = jest.fn();
    const svc = new UsersService(prismaWithUpdate(update));
    await expect(svc.updateMe('u1', { dob: '2023-02-29' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });
});

/** Mock prisma cho createAddress/updateAddress: $transaction chạy callback với `tx` = chính base. */
function prismaForAddress(opts: {
  count?: number;
  findUnique?: unknown;
  updateMany?: jest.Mock;
  create?: jest.Mock;
  update?: jest.Mock;
}) {
  const updateMany = opts.updateMany ?? jest.fn().mockResolvedValue({ count: 0 });
  const create = opts.create ?? jest.fn().mockImplementation(({ data }) => data);
  const update = opts.update ?? jest.fn().mockImplementation(({ data }) => data);
  const txSpy = jest.fn();
  const base: Record<string, unknown> = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    address: {
      count: jest.fn().mockResolvedValue(opts.count ?? 0),
      findUnique: jest.fn().mockResolvedValue(opts.findUnique ?? { id: 'a1', userId: 'u1' }),
      updateMany,
      create,
      update,
    },
  };
  base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown, txOpts?: unknown) => {
    txSpy(txOpts);
    return cb(base);
  });
  return { prisma: base as unknown as PrismaService, updateMany, create, update, txSpy };
}

const GEO = { provinceCode: '84_VN01', wardCode: '84_VN01_00004' };

describe('UsersService.updateMe: tên có < > (BAOMAT-09)', () => {
  function svcWithName(stored: string) {
    const update = jest.fn().mockResolvedValue(fakeUser);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const findUnique = jest.fn().mockResolvedValue({ fullName: stored });
    const prisma = { user: { update, updateMany, findUnique } } as unknown as PrismaService;
    return { svc: new UsersService(prisma), update };
  }
  it('tên đang lưu "A", gửi "<b>x" → 400, không ghi', async () => {
    const { svc, update } = svcWithName('A');
    await expect(svc.updateMe('u1', { fullName: '<b>x' })).rejects.toThrow('Tên không được chứa ký tự < hoặc >.');
    expect(update).not.toHaveBeenCalled();
  });
  it('tên đang lưu "Hoa <3", gửi lại "Hoa <3" kèm dob → ghi được', async () => {
    const { svc, update } = svcWithName('Hoa <3');
    await svc.updateMe('u1', { fullName: 'Hoa <3', dob: '1995-03-20' });
    expect(update).toHaveBeenCalled();
  });
  it('tên đang lưu " Hoa <3" (khoảng trắng thừa từ Zalo), client gửi đã trim → ghi được', async () => {
    const { svc, update } = svcWithName(' Hoa <3 ');
    await svc.updateMe('u1', { fullName: 'Hoa <3' });
    expect(update).toHaveBeenCalled();
  });
  it('tên đang lưu có ký tự vô hình hai đầu (U+200B từ Zalo), DTO đã cắt bằng Trim → vẫn coi là tên cũ, ghi được', async () => {
    const { svc, update } = svcWithName('​Hoa <3﻿');
    await svc.updateMe('u1', { fullName: 'Hoa <3', dob: '1995-03-20' });
    expect(update).toHaveBeenCalled();
  });
  it('tên đang lưu "Hoa <3", gửi "Hoa <4" → 400', async () => {
    const { svc, update } = svcWithName('Hoa <3');
    await expect(svc.updateMe('u1', { fullName: 'Hoa <4' })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('UsersService.createAddress: trần số địa chỉ (BAOMAT-07)', () => {
  it('đã đủ 20 địa chỉ → từ chối với câu rõ, không ghi', async () => {
    const { prisma, create, updateMany } = prismaForAddress({ count: 20 });
    await expect(new UsersService(prisma).createAddress('u1', { line1: 'A', ...GEO } as never)).rejects.toThrow(
      'Bạn đã lưu đủ 20 địa chỉ. Bạn xoá bớt địa chỉ cũ rồi thêm tiếp nhé.',
    );
    expect(create).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('còn 19 địa chỉ → thêm được cái thứ 20', async () => {
    const { prisma, create } = prismaForAddress({ count: 19 });
    await new UsersService(prisma).createAddress('u1', { line1: 'A', ...GEO } as never);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('UsersService.createAddress', () => {
  it('địa chỉ ĐẦU TIÊN (count=0) → luôn isDefault=true dù dto không gửi, KHÔNG cần updateMany reset (chưa có địa chỉ khác)', async () => {
    const { prisma, updateMany, create } = prismaForAddress({ count: 0 });
    const svc = new UsersService(prisma);
    await svc.createAddress('u1', { line1: 'A', ...GEO } as never);
    expect(updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: { isDefault: false } });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isDefault: true, userId: 'u1' }) });
  });

  it('không phải địa chỉ đầu (count>0) + dto không gửi isDefault → isDefault=false, KHÔNG updateMany', async () => {
    const { prisma, updateMany, create } = prismaForAddress({ count: 2 });
    const svc = new UsersService(prisma);
    await svc.createAddress('u1', { line1: 'B', ...GEO } as never);
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isDefault: false }) });
  });

  it('địa chỉ ĐẦU TIÊN gửi isDefault=false → vẫn là mặc định (sổ luôn có một địa chỉ mặc định)', async () => {
    const { prisma, create } = prismaForAddress({ count: 0 });
    await new UsersService(prisma).createAddress('u1', { line1: 'A', isDefault: false, ...GEO } as never);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isDefault: true }) });
  });

  it('địa chỉ thứ hai gửi isDefault=false → giữ false, không đụng địa chỉ khác', async () => {
    const { prisma, create, updateMany } = prismaForAddress({ count: 1 });
    await new UsersService(prisma).createAddress('u1', { line1: 'B', isDefault: false, ...GEO } as never);
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isDefault: false }) });
  });

  it('mở transaction bằng khoá advisory theo khách (U6-2), trước khi đếm địa chỉ, không Serializable', async () => {
    const { prisma, txSpy } = prismaForAddress({ count: 0 });
    await new UsersService(prisma).createAddress('u1', { line1: 'A', ...GEO } as never);
    const tx = prisma as unknown as { $executeRaw: jest.Mock; address: { count: jest.Mock } };
    expect(String((tx.$executeRaw.mock.calls[0] as [TemplateStringsArray])[0].join('?'))).toContain('pg_advisory_xact_lock');
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.address.count.mock.invocationCallOrder[0]!);
    expect(txSpy).toHaveBeenCalledWith(undefined);
  });
});

describe('UsersService.updateAddress', () => {
  it('dto.isDefault=true → reset các địa chỉ khác trước khi update', async () => {
    const { prisma, updateMany, update } = prismaForAddress({});
    const svc = new UsersService(prisma);
    await svc.updateAddress('u1', 'a1', { isDefault: true } as never);
    expect(updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: { isDefault: false } });
    expect(update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { isDefault: true } });
  });

  it('bỏ cờ mặc định của địa chỉ đang mặc định (isDefault=false) → 400, không ghi gì (sổ phải còn một mặc định)', async () => {
    const { prisma, update, updateMany } = prismaForAddress({ findUnique: { id: 'a1', userId: 'u1', isDefault: true } });
    await expect(new UsersService(prisma).updateAddress('u1', 'a1', { isDefault: false } as never)).rejects.toThrow(BadRequestException);
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('isDefault=false trên địa chỉ KHÔNG mặc định → cho qua như thường', async () => {
    const { prisma, update } = prismaForAddress({ findUnique: { id: 'a1', userId: 'u1', isDefault: false } });
    await new UsersService(prisma).updateAddress('u1', 'a1', { isDefault: false } as never);
    expect(update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { isDefault: false } });
  });

  it('dto.isDefault không gửi → KHÔNG đụng địa chỉ khác', async () => {
    const { prisma, updateMany } = prismaForAddress({});
    const svc = new UsersService(prisma);
    await svc.updateAddress('u1', 'a1', { line1: 'Mới' } as never);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('địa chỉ không thuộc user → ForbiddenException, không vào transaction', async () => {
    const { prisma } = prismaForAddress({ findUnique: { id: 'a1', userId: 'khac' } });
    const svc = new UsersService(prisma);
    await expect(svc.updateAddress('u1', 'a1', { isDefault: true } as never)).rejects.toThrow(
      'không thuộc về bạn',
    );
  });

  it('mở transaction bằng khoá advisory theo khách, không Serializable (tránh 40001 khi giao dịch khác UPDATE users)', async () => {
    const { prisma, txSpy } = prismaForAddress({});
    await new UsersService(prisma).updateAddress('u1', 'a1', { isDefault: true } as never);
    const tx = prisma as unknown as { $executeRaw: jest.Mock; address: { updateMany: jest.Mock } };
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.address.updateMany.mock.invocationCallOrder[0]!);
    expect(txSpy).toHaveBeenCalledWith(undefined);
  });
});

/** Sổ địa chỉ trong bộ nhớ: deleteAddress cần đọc/ghi thật để kiểm "ai là mặc định sau khi xoá". */
function prismaWithBook(rows: { id: string; userId: string; isDefault: boolean }[]) {
  const book = rows.map((r) => ({ ...r }));
  const txSpy = jest.fn();
  const base: Record<string, unknown> = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([]),
    subscription: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    address: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => book.find((a) => a.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        [...book].filter((a) => a.userId === where.userId).sort((a, b) => (a.id < b.id ? -1 : 1))[0] ?? null),
      delete: jest.fn(async ({ where }: { where: { id: string } }) => {
        book.splice(book.findIndex((a) => a.id === where.id), 1);
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { isDefault: boolean } }) => {
        Object.assign(book.find((a) => a.id === where.id)!, data);
      }),
    },
  };
  base.$transaction = jest.fn(async (cb: (tx: unknown) => unknown, txOpts?: unknown) => {
    txSpy(txOpts);
    return cb(base);
  });
  return { prisma: base as unknown as PrismaService, book, txSpy };
}

describe('UsersService.deleteAddress: giữ một địa chỉ mặc định (U6-B07)', () => {
  it('xoá địa chỉ mặc định khi còn địa chỉ khác → địa chỉ đầu tiên còn lại (theo id) thành mặc định', async () => {
    const { prisma, book } = prismaWithBook([
      { id: 'a3', userId: 'u1', isDefault: false },
      { id: 'a1', userId: 'u1', isDefault: true },
      { id: 'a2', userId: 'u1', isDefault: false },
    ]);
    await expect(new UsersService(prisma).deleteAddress('u1', 'a1')).resolves.toEqual({ ok: true });
    expect(book.map((a) => [a.id, a.isDefault]).sort()).toEqual([['a2', true], ['a3', false]]);
  });

  it('xoá địa chỉ không mặc định → mặc định giữ nguyên', async () => {
    const { prisma, book } = prismaWithBook([
      { id: 'a1', userId: 'u1', isDefault: true },
      { id: 'a2', userId: 'u1', isDefault: false },
    ]);
    await new UsersService(prisma).deleteAddress('u1', 'a2');
    expect(book).toEqual([{ id: 'a1', userId: 'u1', isDefault: true }]);
  });

  it('xoá địa chỉ cuối cùng → không lỗi, sổ trống', async () => {
    const { prisma, book } = prismaWithBook([{ id: 'a1', userId: 'u1', isDefault: true }]);
    await expect(new UsersService(prisma).deleteAddress('u1', 'a1')).resolves.toEqual({ ok: true });
    expect(book).toEqual([]);
  });
});

describe('Sổ địa chỉ chỉ nhận địa chỉ gửi được sang Pancake (PANCAKE-16, MONEY-12)', () => {
  const geoReturning = (r: 'ok' | 'invalid' | 'unknown') => ({ checkWard: jest.fn().mockResolvedValue(r) }) as never;

  it('mã cũ ("00", tỉnh hệ 3 cấp) → 400 ADDRESS_OUTDATED, không ghi DB', async () => {
    const { prisma, create } = prismaForAddress({});
    const svc = new UsersService(prisma, undefined, geoReturning('ok'));
    for (const codes of [{ provinceCode: '00', wardCode: '00' }, { provinceCode: '01', wardCode: '00004' }]) {
      const err = await svc.createAddress('u1', { line1: 'A', ...codes } as never).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'ADDRESS_OUTDATED' });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('phường không thuộc tỉnh (theo danh mục Pancake) → 400; Pancake lỗi (unknown) → vẫn lưu', async () => {
    const bad = prismaForAddress({});
    await expect(new UsersService(bad.prisma, undefined, geoReturning('invalid')).createAddress('u1', GEO as never)).rejects.toThrow(
      'Phường/xã không thuộc tỉnh/thành',
    );
    expect(bad.create).not.toHaveBeenCalled();
    const down = prismaForAddress({});
    await new UsersService(down.prisma, undefined, geoReturning('unknown')).createAddress('u1', GEO as never);
    expect(down.create).toHaveBeenCalled();
  });

  it('sửa địa chỉ: đổi tỉnh mà giữ phường cũ → đối chiếu cặp mới; chỉ đặt mặc định thì không bắt sửa địa giới', async () => {
    const legacy = { id: 'a1', userId: 'u1', provinceCode: '00', wardCode: '00' };
    const geo = { checkWard: jest.fn().mockResolvedValue('invalid') };
    const { prisma, update } = prismaForAddress({ findUnique: { ...legacy, provinceCode: '84_VN01', wardCode: '84_VN01_00004' } });
    await expect(new UsersService(prisma, undefined, geo as never).updateAddress('u1', 'a1', { provinceCode: '84_VN79' } as never)).rejects.toThrow(
      BadRequestException,
    );
    expect(geo.checkWard).toHaveBeenCalledWith('84_VN79', '84_VN01_00004');
    expect(update).not.toHaveBeenCalled();

    const old = prismaForAddress({ findUnique: legacy });
    await new UsersService(old.prisma, undefined, geo as never).updateAddress('u1', 'a1', { isDefault: true } as never);
    expect(old.update).toHaveBeenCalled();
  });
});

// A1-03 (docs/audit-2026-09/01-ia-navigation.md): nút "Gửi yêu cầu xoá tài khoản" trước đây chỉ
// hiện snackbar giả, không gọi API nào. Giờ ghi nhận YÊU CẦU thật (KHÔNG xoá thật) + báo admin.
describe('UsersService.requestAccountDeletion', () => {
  function makePrisma(over: Record<string, unknown> = {}) {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: 0 }]),
      accountDeletionRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'req1', createdAt: new Date('2026-09-27T00:00:00Z') }),
        update: jest.fn(),
      },
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', fullName: 'Nguyễn Văn A', phone: '0900000000' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]),
      },
      ...over,
    } as Record<string, unknown>;
    prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
    return prisma as unknown as PrismaService;
  }

  it('chưa từng gửi yêu cầu → tạo mới, báo TẤT CẢ admin, message KHÔNG hứa "đã xoá"', async () => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const prisma = makePrisma();
    const svc = new UsersService(prisma, { notify } as unknown as NotificationsService);

    const res = await svc.requestAccountDeletion('u1', 'Không dùng nữa');

    expect(res.alreadyRequested).toBe(false);
    expect(res.message).not.toMatch(/đã xoá|đã xóa/i); // honest: KHÔNG được nói đã xoá xong
    expect(prisma.accountDeletionRequest.create).toHaveBeenCalledWith({
      data: { userId: 'u1', reason: 'Không dùng nữa' },
    });
    expect(notify).toHaveBeenCalledWith('admin1', 'ACCOUNT_DELETION_REQUESTED', {
      user: 'Nguyễn Văn A',
      phone: '0900000000',
    });
  });

  it('đã có yêu cầu PENDING → trả lại yêu cầu cũ, KHÔNG tạo dòng mới, KHÔNG báo admin lại (idempotent)', async () => {
    const notify = jest.fn();
    const existing = { id: 'req0', createdAt: new Date('2026-09-01T00:00:00Z'), status: 'PENDING' };
    const create = jest.fn();
    const prisma = makePrisma({ accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(existing), create } });
    const svc = new UsersService(prisma, { notify } as unknown as NotificationsService);

    const res = await svc.requestAccountDeletion('u1');

    expect(res.alreadyRequested).toBe(true);
    expect(res.createdAt).toBe(existing.createdAt);
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('hợp đồng DTO khách (P-T2-426): phản hồi cho khách không chứa adminNote hay lý do nội bộ của yêu cầu xoá', async () => {
    const internal = 'NỘI BỘ 0900000000';
    const existing = { id: 'req0', createdAt: new Date('2026-09-01T00:00:00Z'), status: 'PENDING', adminNote: internal, reason: internal, walletForfeitAmount: 0 };
    const prisma = makePrisma({ accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(existing), create: jest.fn() } });
    const svc = new UsersService(prisma, { notify: jest.fn() } as unknown as NotificationsService);
    const res = await svc.requestAccountDeletion('u1');
    expect(JSON.stringify(res)).not.toContain('NỘI BỘ');
    expect(JSON.stringify(res)).not.toContain('0900000000');
    expect(Object.keys(res).sort()).toEqual(['alreadyRequested', 'createdAt', 'message']);
  });

  it('không có NotificationsService wiring → vẫn ghi nhận yêu cầu thành công (không throw)', async () => {
    const prisma = makePrisma();
    const svc = new UsersService(prisma); // không truyền notifications (Optional)

    const res = await svc.requestAccountDeletion('u1');

    expect(res.alreadyRequested).toBe(false);
    expect(prisma.accountDeletionRequest.create).toHaveBeenCalled();
  });

  it('không còn tài khoản ADMIN nào → vẫn ghi nhận yêu cầu, không throw', async () => {
    const notify = jest.fn();
    const prisma = makePrisma({ user: { findUniqueOrThrow: jest.fn().mockResolvedValue(fakeUser), findMany: jest.fn().mockResolvedValue([]) } });
    const svc = new UsersService(prisma, { notify } as unknown as NotificationsService);

    const res = await svc.requestAccountDeletion('u1');

    expect(res.alreadyRequested).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('UsersService.requestAccountDeletionByZaloId', () => {
  function build(found: { id: string } | null, existing: unknown = null) {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: 0 }]),
      accountDeletionRequest: {
        findFirst: jest.fn().mockResolvedValue(existing),
        create: jest.fn().mockResolvedValue({ id: 'req1', createdAt: new Date('2026-10-31T00:00:00Z') }),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(found),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', fullName: 'A', phone: null }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as Record<string, unknown>;
    prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
    return prisma as unknown as PrismaService;
  }

  it('khớp zaloId → tạo yêu cầu xoá PENDING (không ẩn danh ngay), kèm lý do', async () => {
    const prisma = build({ id: 'u1' });
    const res = await new UsersService(prisma).requestAccountDeletionByZaloId('z1', 'lý do');
    expect(res).toEqual({ userId: 'u1', alreadyRequested: false });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { zaloId: 'z1' }, select: { id: true, createdAt: true } });
    expect(prisma.accountDeletionRequest.create).toHaveBeenCalledWith({ data: { userId: 'u1', reason: 'lý do' } });
  });

  it('đã có yêu cầu PENDING → không tạo thêm', async () => {
    const prisma = build({ id: 'u1' }, { id: 'r0', createdAt: new Date(), status: 'PENDING' });
    const res = await new UsersService(prisma).requestAccountDeletionByZaloId('z1', 'x');
    expect(res).toEqual({ userId: 'u1', alreadyRequested: true });
    expect(prisma.accountDeletionRequest.create).not.toHaveBeenCalled();
  });

  it('không có user khớp → no-op', async () => {
    const prisma = build(null);
    const res = await new UsersService(prisma).requestAccountDeletionByZaloId('z-la', 'x');
    expect(res).toEqual({ userId: null, alreadyRequested: false });
    expect(prisma.accountDeletionRequest.create).not.toHaveBeenCalled();
  });
});

describe('UsersService.requestAccountDeletion — số dư Ví và đồng ý bỏ số dư', () => {
  function build(balance: number, existing: unknown = null) {
    const update = jest.fn();
    const create = jest.fn().mockResolvedValue({ id: 'req1', createdAt: new Date('2026-10-25T00:00:00Z') });
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: balance }]),
      accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(existing), create, update },
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', fullName: 'A', phone: '0900000000' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as Record<string, unknown>;
    prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
    return { svc: new UsersService(prisma as unknown as PrismaService), create, update };
  }
  const blocked = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as { code: string; walletBalance: number; message: string };
  };

  it('client cũ chỉ gửi { reason } mà Ví còn tiền → vẫn tạo yêu cầu như trước, không ghi đồng ý', async () => {
    const { svc, create } = build(20_000);
    const res = await svc.requestAccountDeletion('u1', 'Không dùng nữa');
    expect(res.alreadyRequested).toBe(false);
    expect(create).toHaveBeenCalledWith({ data: { userId: 'u1', reason: 'Không dùng nữa' } });
  });

  it('client cũ gửi lại khi đã có yêu cầu PENDING → giữ yêu cầu, không ghi đồng ý', async () => {
    const existing = { id: 'req0', createdAt: new Date('2026-10-01T00:00:00Z'), status: 'PENDING' };
    const { svc, create, update } = build(20_000, existing);
    const res = await svc.requestAccountDeletion('u1');
    expect(res.alreadyRequested).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('có trường đồng ý nhưng chưa tick (accepted=false) → lỗi WALLET_FORFEIT_CONSENT kèm số dư, không tạo yêu cầu', async () => {
    const { svc, create } = build(20_000);
    const body = await blocked(svc.requestAccountDeletion('u1', undefined, { accepted: false, acknowledgedWalletBalance: 20_000 }));
    expect(body).toMatchObject({ code: 'WALLET_FORFEIT_CONSENT', walletBalance: 20_000 });
    expect(body.message).toContain('Ví Tubu còn 20.000đ');
    expect(create).not.toHaveBeenCalled();
  });

  it('chỉ có số dư mà thiếu accepted → lỗi', async () => {
    const { svc } = build(20_000);
    await blocked(svc.requestAccountDeletion('u1', undefined, { acknowledgedWalletBalance: 20_000 }));
  });

  it('tick đồng ý nhưng số khách thấy khác số dư hiện tại → lỗi kèm số mới, không tạo yêu cầu', async () => {
    const { svc, create } = build(30_000);
    const body = await blocked(svc.requestAccountDeletion('u1', undefined, { accepted: true, acknowledgedWalletBalance: 20_000 }));
    expect(body).toMatchObject({ code: 'WALLET_FORFEIT_CONSENT', walletBalance: 30_000 });
    expect(body.message).toContain('vừa đổi');
    expect(create).not.toHaveBeenCalled();
  });

  it('đồng ý đúng số dư → lưu số tiền và thời điểm đồng ý vào yêu cầu', async () => {
    const { svc, create } = build(20_000);
    await svc.requestAccountDeletion('u1', undefined, { accepted: true, acknowledgedWalletBalance: 20_000 });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'u1', reason: null, walletForfeitAmount: 20_000, walletForfeitConsentAt: expect.any(Date) },
    });
  });

  it('Ví bằng 0 → không cần đồng ý, không lưu số tiền', async () => {
    const { svc, create } = build(0);
    await svc.requestAccountDeletion('u1');
    expect(create).toHaveBeenCalledWith({ data: { userId: 'u1', reason: null } });
  });

  it('đã có yêu cầu PENDING mà khách đồng ý lại với số dư mới → cập nhật đồng ý trên yêu cầu cũ, không tạo dòng mới', async () => {
    const existing = { id: 'req0', createdAt: new Date('2026-10-01T00:00:00Z'), status: 'PENDING' };
    const { svc, create, update } = build(35_000, existing);
    const res = await svc.requestAccountDeletion('u1', undefined, { accepted: true, acknowledgedWalletBalance: 35_000 });
    expect(res.alreadyRequested).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: 'req0' },
      data: { walletForfeitAmount: 35_000, walletForfeitConsentAt: expect.any(Date) },
    });
  });

  it('khoá dòng user trước khi đọc số dư', async () => {
    const { svc } = build(0);
    await svc.requestAccountDeletion('u1');
    // $queryRaw là tagged template: phần chuỗi đầu có FOR NO KEY UPDATE
    const strings = ((svc as unknown as { prisma: { $queryRaw: jest.Mock } }).prisma.$queryRaw.mock.calls[0] ?? [])[0] as TemplateStringsArray;
    expect(strings.join('?')).toContain('FOR NO KEY UPDATE');
  });
});

// C-040: đặc tả bản chép tay `notifyAdminsOfDeletionRequest` (qua requestAccountDeletion) trước khi
// gom cùng hai bản của dealer về một helper chung.
describe('UsersService.requestAccountDeletion — báo admin (đặc tả notifyAdminsOfDeletionRequest, C-040)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  function build(opts: {
    admins?: { id: string }[];
    user?: { id: string; fullName: string | null; phone: string | null };
    notify?: jest.Mock;
    wired?: boolean;
  } = {}) {
    const notify = opts.notify ?? jest.fn().mockResolvedValue(undefined);
    const user = {
      findUniqueOrThrow: jest.fn().mockResolvedValue(opts.user ?? { id: 'u1', fullName: 'Nguyễn Văn A', phone: '0900000000' }),
      findMany: jest.fn().mockResolvedValue(opts.admins ?? [{ id: 'admin1' }]),
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: 0 }]),
      accountDeletionRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'req1', createdAt: new Date('2026-09-27T00:00:00Z') }),
      },
      user,
    } as Record<string, unknown>;
    prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
    const svc = new UsersService(prisma as unknown as PrismaService, opts.wired === false ? undefined : ({ notify } as unknown as NotificationsService));
    return { svc, user, notify };
  }

  it('lấy tối đa 20 admin chưa bị khoá', async () => {
    const { svc, user } = build();
    await svc.requestAccountDeletion('u1');
    expect(user.findMany).toHaveBeenCalledWith({ where: { role: 'ADMIN', isBlocked: false }, select: { id: true }, take: 20 });
  });

  it('payload gửi MỌI admin: user, phone', async () => {
    const { svc, notify } = build({ admins: [{ id: 'a1' }, { id: 'a2' }] });
    await svc.requestAccountDeletion('u1');
    expect(notify).toHaveBeenCalledTimes(2);
    for (const id of ['a1', 'a2']) {
      expect(notify).toHaveBeenCalledWith(id, 'ACCOUNT_DELETION_REQUESTED', { user: 'Nguyễn Văn A', phone: '0900000000' });
    }
  });

  it.each([
    ['không tên -> SĐT', { id: 'u1', fullName: null, phone: '0900000000' }, { user: '0900000000', phone: '0900000000' }],
    ['không tên không SĐT -> userId, phone rỗng', { id: 'u1', fullName: null, phone: null }, { user: 'u1', phone: '' }],
  ])('tên hiển thị: %s', async (_label, user, expected) => {
    const { svc, notify } = build({ user });
    await svc.requestAccountDeletion('u1');
    expect(notify).toHaveBeenCalledWith('admin1', 'ACCOUNT_DELETION_REQUESTED', expected);
  });

  it('không có admin -> không notify, cảnh báo, yêu cầu vẫn ghi nhận', async () => {
    const { svc, notify } = build({ admins: [] });
    await expect(svc.requestAccountDeletion('u1')).resolves.toMatchObject({ alreadyRequested: false });
    expect(notify).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Không có tài khoản ADMIN'));
  });

  it('chưa wiring NotificationsService -> không truy vấn admin, cảnh báo kèm mã yêu cầu, vẫn ghi nhận', async () => {
    const { svc, user } = build({ wired: false });
    await expect(svc.requestAccountDeletion('u1')).resolves.toMatchObject({ alreadyRequested: false });
    expect(user.findMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/chưa wiring.*req1/));
  });

  it('một admin lỗi -> admin còn lại vẫn nhận, ghi cảnh báo "lỗi 1/2", không throw', async () => {
    const notify = jest.fn(async (id: string) => {
      if (id === 'a1') throw new Error('zns down');
    });
    const { svc } = build({ admins: [{ id: 'a1' }, { id: 'a2' }], notify });
    await expect(svc.requestAccountDeletion('u1')).resolves.toMatchObject({ alreadyRequested: false });
    expect(notify).toHaveBeenCalledWith('a2', 'ACCOUNT_DELETION_REQUESTED', expect.anything());
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('lỗi 1/2'));
  });

  it('truy vấn admin lỗi -> vẫn ghi nhận, ghi cảnh báo kèm nội dung lỗi', async () => {
    const { svc, user } = build();
    user.findMany.mockRejectedValue(new Error('db down'));
    await expect(svc.requestAccountDeletion('u1')).resolves.toMatchObject({ alreadyRequested: false });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });
});

describe('UsersService.getMe: Điểm Xanh hai lô (review C1)', () => {
  // AuthUser và /loyalty/me đã trả cả hai lô; /me chỉ trả lô thường thì client đọc điểm từ đây sẽ thiếu phần
  // điểm quy đổi (tiền trả trước, không hết hạn).
  it('trả pointsBalance, pointsConvertedBalance và pointsTotal = tổng hai lô', async () => {
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ ...fakeUser, pointsBalance: 30, pointsConvertedBalance: 124 });
    const svc = new UsersService({ user: { findUniqueOrThrow } } as unknown as PrismaService);
    const me = await svc.getMe('u1');
    expect(me).toMatchObject({ pointsBalance: 30, pointsConvertedBalance: 124, pointsTotal: 154 });
  });

  it('chỉ có điểm quy đổi vẫn có pointsTotal > 0', async () => {
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ ...fakeUser, pointsBalance: 0, pointsConvertedBalance: 1250 });
    const svc = new UsersService({ user: { findUniqueOrThrow } } as unknown as PrismaService);
    expect((await svc.getMe('u1')).pointsTotal).toBe(1250);
  });
});

describe('UsersService.getMe: phoneVerified (W45)', () => {
  const meOf = async (over: Record<string, unknown>) => {
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ ...fakeUser, ...over });
    return new UsersService({ user: { findUniqueOrThrow } } as unknown as PrismaService).getMe('u1');
  };
  it('SĐT Zalo đã xác minh: phoneVerified true', async () => {
    expect(await meOf({ phone: '0912345678', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z') })).toMatchObject({ phone: '0912345678', phoneVerified: true });
  });
  it('SĐT liên hệ tự gõ trên Web (phoneVerifiedAt null) hoặc chưa có SĐT: phoneVerified false', async () => {
    expect(await meOf({ phone: '0912345678', phoneVerifiedAt: null })).toMatchObject({ phoneVerified: false });
    expect(await meOf({ phone: null, phoneVerifiedAt: null })).toMatchObject({ phone: null, phoneVerified: false });
  });
});

describe('UsersService.getMe: linkedZalo (W80-01, Zalo vừa gắn vào tài khoản Email)', () => {
  const meOf = async (over: Record<string, unknown>) => {
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ ...fakeUser, ...over });
    return new UsersService({ user: { findUniqueOrThrow } } as unknown as PrismaService).getMe('u1');
  };
  const LINK = { name: 'Lan Zalo', avatarUrl: 'https://s120-ava-talk.zadn.vn/a.jpg', linkedAt: '2026-12-01T01:00:00.000Z' };

  it('tài khoản đã gắn Zalo qua web: trả tên và ảnh Zalo đã lưu lúc gắn', async () => {
    expect((await meOf({ zaloId: '5544332211', metadata: { segments: [], zaloLink: LINK } })).linkedZalo).toEqual({ name: 'Lan Zalo', avatarUrl: 'https://s120-ava-talk.zadn.vn/a.jpg' });
  });

  it('không gắn qua web (tài khoản Zalo gốc, Email chưa gắn, khách guest_, dữ liệu hỏng): null', async () => {
    expect((await meOf({ zaloId: '5544332211', metadata: { segments: [] } })).linkedZalo).toBeNull();
    expect((await meOf({ zaloId: 'email_abc', metadata: { zaloLink: LINK } })).linkedZalo).toBeNull();
    expect((await meOf({ zaloId: 'guest_abc', metadata: { zaloLink: LINK } })).linkedZalo).toBeNull();
    expect((await meOf({ zaloId: '5544332211', metadata: { zaloLink: 'Lan' } })).linkedZalo).toBeNull();
    expect((await meOf({ zaloId: '5544332211', metadata: null })).linkedZalo).toBeNull();
  });

  it('trường sai kiểu thành null, ảnh không phải https thành null', async () => {
    expect((await meOf({ zaloId: '5544332211', metadata: { zaloLink: { name: 42, avatarUrl: 'javascript:alert(1)' } } })).linkedZalo).toEqual({ name: null, avatarUrl: null });
  });
});

describe('UsersService /me: zaloLinkOpen (W81-03, nút "Xác minh bằng Zalo" chỉ cho tester khi cờ công khai tắt)', () => {
  const TESTER = 'cmh8x2k9p0001qz7l3v5a1b2c';
  const configOf = (stored: Record<string, unknown>) =>
    ({ get: jest.fn(async (key: string, fallback?: unknown) => (key in stored ? stored[key] : fallback)) }) as unknown as SystemConfigService;
  const meOf = async (userId: string, stored: Record<string, unknown> | null) => {
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ ...fakeUser, id: userId, zaloId: 'email_abc' });
    const prisma = { user: { findUniqueOrThrow } } as unknown as PrismaService;
    return new UsersService(prisma, undefined, undefined, stored ? configOf(stored) : undefined).getMe(userId);
  };

  it('cờ tắt, chưa có danh sách (mặc định trên PROD): không ai thấy nút', async () => {
    expect((await meOf(TESTER, {})).zaloLinkOpen).toBe(false);
  });

  it('cờ tắt: chỉ mã tài khoản có trong auth.zalo_link_tester_ids thấy nút', async () => {
    const stored = { 'auth.zalo_link_tester_ids': [TESTER] };
    expect((await meOf(TESTER, stored)).zaloLinkOpen).toBe(true);
    expect((await meOf('cmh8x2k9p0002zz7l3v5a1b2c', stored)).zaloLinkOpen).toBe(false);
  });

  it('cờ auth.zalo_link_public = true: mọi tài khoản thấy nút; chỉ boolean true thật mới bật', async () => {
    expect((await meOf('u-any', { 'auth.zalo_link_public': true })).zaloLinkOpen).toBe(true);
    expect((await meOf('u-any', { 'auth.zalo_link_public': 'true' })).zaloLinkOpen).toBe(false);
  });

  it('danh sách hỏng (không phải mảng, phần tử không phải chuỗi) không mở cho ai ngoài mã khớp đúng', async () => {
    expect((await meOf(TESTER, { 'auth.zalo_link_tester_ids': TESTER })).zaloLinkOpen).toBe(false);
    expect((await meOf(TESTER, { 'auth.zalo_link_tester_ids': { [TESTER]: true } })).zaloLinkOpen).toBe(false);
    expect((await meOf(TESTER, { 'auth.zalo_link_tester_ids': [42, null, TESTER] })).zaloLinkOpen).toBe(true);
    expect((await meOf('42', { 'auth.zalo_link_tester_ids': [42] })).zaloLinkOpen).toBe(false);
  });

  it('không có SystemConfigService (dựng service trong test cũ): đóng', async () => {
    expect((await meOf(TESTER, null)).zaloLinkOpen).toBe(false);
  });

  it('PATCH /me và PATCH /me/contact-phone trả cùng trường (web ghi thẳng kết quả vào cache hồ sơ, không được làm nút chớp tắt)', async () => {
    const config = configOf({ 'auth.zalo_link_tester_ids': [TESTER] });
    const update = jest.fn().mockResolvedValue({ ...fakeUser, id: TESTER, zaloId: 'email_abc' });
    const patched = await new UsersService(prismaWithUpdate(update), undefined, undefined, config).updateMe(TESTER, { fullName: 'B' });
    expect(patched.zaloLinkOpen).toBe(true);

    const current = { ...fakeUser, id: TESTER, zaloId: 'email_abc', phone: '0912345678', phoneVerifiedAt: null };
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(current) } } as unknown as PrismaService;
    const same = await new UsersService(prisma, undefined, undefined, config).setContactPhone(TESTER, '0912345678');
    expect(same.zaloLinkOpen).toBe(true);
  });
});

describe('UsersService.setContactPhone (W171 native web recycle)', () => {
  function buildContactPrisma(opts: {
    current?: Record<string, unknown> | null;
    owner?: { id: string } | null;
    grant?: { id: string } | null;
    updateManyCount?: number;
    throwP2002?: boolean;
  } = {}) {
    const current =
      opts.current === undefined
        ? { ...fakeUser, id: 'u1', zaloId: 'zalo_web_123', phone: null, phoneVerifiedAt: null }
        : opts.current;
    const findUnique = jest.fn().mockImplementation(async ({ where }: { where: { id?: string; phone?: string } }) => {
      if (where.phone) return opts.owner ?? null;
      return current;
    });
    const findUniqueOrThrow = jest.fn().mockImplementation(async () => ({
      ...(current ?? fakeUser),
      phone: '0912345678',
      phoneVerifiedAt: null,
    }));
    const updateMany = opts.throwP2002
      ? jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: '6.0.0' }))
      : jest.fn().mockResolvedValue({ count: opts.updateManyCount ?? 1 });
    const roleGrantFindFirst = jest.fn().mockResolvedValue(opts.grant ?? null);
    const adminEventCreate = jest.fn().mockResolvedValue({});
    const tx: Record<string, unknown> = {
      user: { findUnique, findUniqueOrThrow, updateMany },
      roleGrant: { findFirst: roleGrantFindFirst },
      userAdminEvent: { create: adminEventCreate },
    };
    tx.$transaction = jest.fn((cb: (c: unknown) => unknown) => cb(tx));
    return {
      prisma: tx as unknown as PrismaService,
      svc: new UsersService(tx as unknown as PrismaService),
      updateMany,
      adminEventCreate,
    };
  }

  it('dò SĐT: sau 3 lần 409 (SĐT đã có người dùng hoặc có lời mời quyền) lượt kế tiếp bị 429 và KHÔNG tra DB nữa; SĐT khác cũng bị chặn; tài khoản khác không bị ảnh hưởng', async () => {
    const { svc, prisma } = buildContactPrisma({ owner: { id: 'someone-else' } });
    for (const p of ['0912345671', '0912345672', '0912345673']) await expect(svc.setContactPhone('u1', p)).rejects.toBeInstanceOf(ConflictException);
    const findUnique = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;
    findUnique.mockClear();
    await expect(svc.setContactPhone('u1', '0912345674')).rejects.toMatchObject({ status: 429 });
    expect(findUnique).not.toHaveBeenCalled();
    // người dùng khác (cùng service) vẫn dùng được
    await expect(svc.setContactPhone('u2', '0912345675')).rejects.toBeInstanceOf(ConflictException);
  });

  it('dò SĐT: lượt hợp lệ (SĐT chưa ai dùng) không bị tính, và 2 lần gõ nhầm số người khác vẫn lưu được số đúng sau đó', async () => {
    const { svc, prisma } = buildContactPrisma({ owner: { id: 'someone-else' } });
    await expect(svc.setContactPhone('u1', '0912345671')).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.setContactPhone('u1', '0912345672')).rejects.toBeInstanceOf(ConflictException);
    const findUnique = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;
    findUnique.mockImplementation(async ({ where }: { where: { id?: string; phone?: string } }) => (where.phone ? null : { ...fakeUser, id: 'u1', zaloId: 'zalo_web_123', phone: null, phoneVerifiedAt: null }));
    const res = await svc.setContactPhone('u1', '0912345678');
    expect(res).toBeDefined();
  });

  it('P2002 (hai request đồng thời cùng SĐT) cũng được tính vào lượt dò', async () => {
    const { svc } = buildContactPrisma({ throwP2002: true });
    for (let i = 0; i < 3; i++) await expect(svc.setContactPhone('u1', `091234567${i}`)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.setContactPhone('u1', '0912345679')).rejects.toMatchObject({ status: 429 });
  });

  it('chuẩn hoá +84 / khoảng trắng / gạch ngang về 0xxxxxxxxx, giữ phoneVerifiedAt=null và mở khoá WasteAccessService.eligibilityOf === OK', async () => {
    expect(normalizeVnContactPhone('+84 912-345-678')).toBe('0912345678');
    expect(normalizeVnContactPhone('0084.388.111.222')).toBe('0388111222');
    expect(normalizeVnContactPhone('0243822111')).toBeNull(); // máy bàn 02x bị từ chối

    const { svc, updateMany, adminEventCreate } = buildContactPrisma();
    const res = await svc.setContactPhone('u1', '+84 912 345 678');

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', phone: null },
      data: { phone: '0912345678' },
    });
    expect(adminEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'u1',
        kind: 'CONTACT_PHONE_SET',
        toValue: '0912345678',
        actorId: 'u1',
      }),
    });
    expect(res.phone).toBe('0912345678');
    expect(eligibilityOf({ zaloId: 'zalo_web_123', phone: res.phone })).toBe('OK');
  });

  it('SĐT sai định dạng di động VN → 400 BadRequestException, không ghi DB', async () => {
    const { svc, updateMany } = buildContactPrisma();
    await expect(svc.setContactPhone('u1', '0123456789')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setContactPhone('u1', '091234567')).rejects.toBeInstanceOf(BadRequestException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('tài khoản khách vãng lai (guest_*) → 403 ForbiddenException', async () => {
    const { svc, updateMany } = buildContactPrisma({
      current: { ...fakeUser, id: 'u1', zaloId: 'guest_abc', phone: null },
    });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toBeInstanceOf(ForbiddenException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('SĐT đã thuộc tài khoản khác → 409 ConflictException chống chiếm đoạt tài khoản, không gộp hay ghi đè', async () => {
    const { svc, updateMany } = buildContactPrisma({ owner: { id: 'u-other' } });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('SĐT đang nằm trong lời mời nhân sự (role_grants) → 409 ConflictException chống leo thang đặc quyền', async () => {
    const { svc, updateMany } = buildContactPrisma({ grant: { id: 'grant-1' } });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('chỉ vướng lời mời quyền còn mở: câu báo không nói "tài khoản khác", không lộ lời mời, và lỗi không kèm mã phân biệt', async () => {
    const { svc } = buildContactPrisma({ grant: { id: 'grant-1' } });
    const err = (await svc.setContactPhone('u1', '0912345678').catch((e: unknown) => e)) as ConflictException;
    const body = err.getResponse() as Record<string, unknown>;
    expect(body.message).toBe(CONTACT_PHONE_NEEDS_SUPPORT_MESSAGE);
    expect(String(body.message)).not.toMatch(/tài khoản khác|quyền|lời mời|nhân viên|nhân sự|quản trị|0912/i);
    expect(Object.keys(body).sort()).toEqual(['error', 'message', 'statusCode']);
  });

  it('số vừa có tài khoản khác giữ vừa có lời mời quyền: vẫn là câu "tài khoản khác"', async () => {
    const { svc } = buildContactPrisma({ owner: { id: 'u-other' }, grant: { id: 'grant-1' } });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toThrow(CONTACT_PHONE_TAKEN_MESSAGE);
  });

  it('vướng lời mời quyền vẫn tính vào lượt dò số: sau 3 lần thì 429', async () => {
    const { svc } = buildContactPrisma({ grant: { id: 'grant-1' } });
    for (let i = 0; i < 3; i++) await expect(svc.setContactPhone('u1', `091234567${i}`)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.setContactPhone('u1', '0912345679')).rejects.toMatchObject({ status: 429 });
  });

  it('đua song song vấp P2002 unique → chuyển sạch sang 409 ConflictException', async () => {
    const { svc } = buildContactPrisma({ throwP2002: true });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toBeInstanceOf(ConflictException);
  });

  it('tài khoản đã gắn SĐT khác từ trước → 409 ConflictException bảo vệ số đã lưu; gửi lại đúng số của mình thì idempotent', async () => {
    const { svc, updateMany } = buildContactPrisma({
      current: { ...fakeUser, id: 'u1', zaloId: 'zalo_web_123', phone: '0987654321' },
    });
    await expect(svc.setContactPhone('u1', '0912345678')).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.setContactPhone('u1', '+84 987 654 321')).resolves.toMatchObject({ phone: '0987654321' });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
