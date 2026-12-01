import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { ZALO_LINK_TESTER_IDS_KEY } from '../system-config/zalo-link-public';
import type { PrismaService } from '../../prisma/prisma.service';

/** PUT /admin/config → AdminService.setConfig → SystemConfigService.set thật; DB chưa có dòng của khoá, bảng users có `userIds`. */
function mk(userIds: string[]) {
  const tx = {
    systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const findMany = jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(userIds.filter((id) => where.id.in.includes(id)).map((id) => ({ id }))),
  );
  const prisma = {
    systemConfig: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { findMany },
    $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(tx)),
  } as unknown as PrismaService;
  const admin = new AdminService(
    prisma,
    new SystemConfigService(prisma),
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { admin, tx, findMany };
}

describe('auth.zalo_link_tester_ids chỉ nhận mã tài khoản có thật (tubu-w81-03)', () => {
  it('mọi mã là users.id có thật: ghi được', async () => {
    const ids = ['cmh8x2k9p0001qz7l3v5a1b2c', 'cmh8x2k9p0002qz7l3v5a1b2d'];
    const { admin, tx } = mk(ids);
    await expect(admin.setConfig('admin-1', ZALO_LINK_TESTER_IDS_KEY, ids)).resolves.toMatchObject({ ok: true, value: ids });
    expect(tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('danh sách rỗng ghi được, không cần hỏi bảng users', async () => {
    const { admin, tx, findMany } = mk([]);
    await expect(admin.setConfig('admin-1', ZALO_LINK_TESTER_IDS_KEY, [])).resolves.toMatchObject({ ok: true, value: [] });
    expect(findMany).not.toHaveBeenCalled();
    expect(tx.systemConfig.upsert).toHaveBeenCalled();
  });

  it('admin dán mã Zalo (chỉ chữ số) thay cho users.id: 400 nêu đúng mã lạ, không ghi', async () => {
    const { admin, tx } = mk(['cmh8x2k9p0001qz7l3v5a1b2c']);
    const save = admin.setConfig('admin-1', ZALO_LINK_TESTER_IDS_KEY, ['cmh8x2k9p0001qz7l3v5a1b2c', '7812345678']);
    await expect(save).rejects.toBeInstanceOf(BadRequestException);
    await expect(save).rejects.toThrow(/7812345678/);
    await expect(save).rejects.not.toThrow(/cmh8x2k9p0001qz7l3v5a1b2c/);
    expect(tx.systemConfig.upsert).not.toHaveBeenCalled();
  });
});
