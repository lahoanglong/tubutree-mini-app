import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createUser, uniquePhone, warmPool } from './helpers';

// Tài khoản chỉ OTP SMS (zaloId null + SĐT đã xác minh) không được rời CUSTOMER (W319c). createUser mặc định cho tài khoản có SĐT một zaloId giả,
// nên các ca dưới đây truyền `zaloId: null` rõ để chạm đúng nhánh từ chối, kể cả khi nhiều lời gọi đến cùng lúc.
describe('Tài khoản chỉ OTP: cấp quyền bị từ chối, kể cả đồng thời (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let rbac: RbacService;
  let boss: { id: string };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [SystemConfigService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    rbac = new RbacService(prisma, undefined, moduleRef.get(SystemConfigService));
    boss = await createUser(prisma, { role: 'ADMIN' });
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  const roleOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).role;

  it('ba addGrant STAFF đồng thời cho tài khoản chỉ OTP: cả ba 400, không có dòng grant, vai trò vẫn CUSTOMER', async () => {
    const phone = uniquePhone();
    const user = await createUser(prisma, { role: 'CUSTOMER', phone, zaloId: null });
    const results = await Promise.allSettled([1, 2, 3].map(() => rbac.addGrant(boss.id, phone, 'STAFF', ['KHO'])));
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);
    }
    expect(await prisma.roleGrant.count({ where: { phone, revokedAt: null } })).toBe(0);
    expect(await roleOf(user.id)).toBe('CUSTOMER');
  });

  it('lời mời có sẵn cho số đó rồi tài khoản chỉ OTP đăng nhập: applyGrants không nâng vai trò', async () => {
    const phone = uniquePhone();
    await rbac.addGrant(boss.id, phone, 'STAFF', ['KHO']);
    const user = await createUser(prisma, { role: 'CUSTOMER', phone, zaloId: null });
    const out = await Promise.all([rbac.applyGrants(user), rbac.applyGrants(user)]);
    for (const o of out) expect(o.role).toBe('CUSTOMER');
    expect(await roleOf(user.id)).toBe('CUSTOMER');
  });

  it('đối chứng: cùng kịch bản nhưng tài khoản có Zalo thì được nâng STAFF', async () => {
    const phone = uniquePhone();
    await rbac.addGrant(boss.id, phone, 'STAFF', ['KHO']);
    const user = await createUser(prisma, { role: 'CUSTOMER', phone });
    expect((await rbac.applyGrants(user)).role).toBe('STAFF');
    expect(await roleOf(user.id)).toBe('STAFF');
  });
});
