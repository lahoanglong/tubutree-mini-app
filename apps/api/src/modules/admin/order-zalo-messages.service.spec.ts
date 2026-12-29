import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import { OrderZaloMessagesController } from './order-zalo-messages.controller';
import { OrderZaloMessagesService } from './order-zalo-messages.service';

const T = (m: number) => new Date(Date.UTC(2026, 11, 29, 3, m));
const PHONE = '0912345678';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  eventType: 'order.created',
  recipientRole: 'buyer',
  status: 'RESULT_SENT',
  resultReason: null,
  body: JSON.stringify({ recipient: { phone: PHONE, name: 'Nguyễn Văn An' }, order: { address: '12 Lê Lợi' } }),
  createdAt: T(0),
  deliveredAt: T(1),
  resultAt: T(2),
  fallbackChannel: null,
  fallbackAt: null,
  lastError: 'HTTP 500 từ https://noi-bo.example/secret',
  ...over,
});

function setup(rows: unknown[], order: { id: string; code: string } | null = { id: 'o1', code: 'TBK7M4' }) {
  const prisma = {
    order: { findFirst: jest.fn().mockResolvedValue(order) },
    mssOrderEventOutbox: { findMany: jest.fn().mockResolvedValue(rows) },
  };
  return { svc: new OrderZaloMessagesService(prisma as never), prisma };
}

describe('OrderZaloMessagesService: tin Zalo của một đơn', () => {
  it('trả từng tin kèm kết quả và giờ; SĐT luôn che, không trả thân tin hay lỗi kỹ thuật', async () => {
    const { svc, prisma } = setup([
      row(),
      row({ id: 'r2', eventType: 'order.cancelled', status: 'RESULT_SKIPPED', resultReason: 'not_friend', resultAt: T(5), fallbackChannel: 'IN_APP_ONLY', fallbackAt: T(6) }),
      row({ id: 'r3', eventType: 'order.shipping', status: 'PENDING', deliveredAt: null, resultAt: null, body: 'hỏng' }),
    ]);
    const res = await svc.list('TBK7M4');
    expect(res).toEqual({
      orderCode: 'TBK7M4',
      messages: [
        { id: 'r1', eventType: 'order.created', recipientRole: 'buyer', status: 'RESULT_SENT', reason: null, phone: '091****678', createdAt: T(0).toISOString(), at: T(2).toISOString(), fallbackChannel: null, fallbackAt: null },
        { id: 'r2', eventType: 'order.cancelled', recipientRole: 'buyer', status: 'RESULT_SKIPPED', reason: 'not_friend', phone: '091****678', createdAt: T(0).toISOString(), at: T(5).toISOString(), fallbackChannel: 'IN_APP_ONLY', fallbackAt: T(6).toISOString() },
        { id: 'r3', eventType: 'order.shipping', recipientRole: 'buyer', status: 'PENDING', reason: null, phone: null, createdAt: T(0).toISOString(), at: null, fallbackChannel: null, fallbackAt: null },
      ],
    });
    expect(prisma.mssOrderEventOutbox.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { orderId: 'o1' } }));
    for (const secret of [PHONE, 'Nguyễn Văn An', 'Lê Lợi', 'noi-bo']) expect(JSON.stringify(res)).not.toContain(secret);
  });

  it('đơn không có: 404', async () => {
    await expect(setup([], null).svc.list('SAI')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chỉ ADMIN và nhân viên CSKH, kho, kế toán', () => {
    expect(Reflect.getMetadata(ROLES_KEY, OrderZaloMessagesController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, OrderZaloMessagesController.prototype.list)).toEqual(['CSKH', 'KHO', 'KE_TOAN']);
  });
});
