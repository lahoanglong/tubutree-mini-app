import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { AdminOrderTestGrantController, GrantOrderTestDto } from './order-test-grant.admin';

const errorsOf = async (body: object) => (await validate(plainToInstance(GrantOrderTestDto, body))).map((e) => e.property);

describe('cấp quyền đặt thử', () => {
  it('chỉ ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminOrderTestGrantController)).toEqual(['ADMIN']);
  });
  it('bắt buộc số hợp lệ và hạn từ 1 tới 30 ngày', async () => {
    expect(await errorsOf({ phone: '0900000001', days: 7 })).toEqual([]);
    expect(await errorsOf({ phone: '0900000001' })).toEqual(['days']);
    expect(await errorsOf({ phone: '0900000001', days: 0 })).toEqual(['days']);
    expect(await errorsOf({ phone: '0900000001', days: 31 })).toEqual(['days']);
    expect(await errorsOf({ phone: 'abc', days: 7 })).toEqual(['phone']);
  });
  it('cấp lại thay cấp cũ, hạn tính từ lúc cấp', async () => {
    const updateMany = jest.fn(async (_a: any) => ({ count: 1 }));
    const create = jest.fn(async (a: any) => a.data);
    const prisma = { orderTestGrant: { updateMany, create }, $transaction: (ops: Promise<unknown>[]) => Promise.all(ops) };
    const before = Date.now();
    await new AdminOrderTestGrantController(prisma as never).grant('admin1', { phone: '0900000001', days: 7, note: 'Zalo duyệt' });
    expect(updateMany.mock.calls[0]![0].where).toEqual({ phone: '0900000001', revokedAt: null });
    const data = create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ phone: '0900000001', grantedBy: 'admin1', note: 'Zalo duyệt' });
    expect(data.expiresAt.getTime() - before).toBeGreaterThanOrEqual(7 * 864e5);
    expect(data.expiresAt.getTime() - before).toBeLessThan(7 * 864e5 + 60_000);
  });
});
