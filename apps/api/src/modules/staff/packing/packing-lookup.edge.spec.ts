import { NotFoundException } from '@nestjs/common';
import { PackingLookupService } from './packing-lookup.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';

/** P-T-TG-STAFF: tra mã ở bàn đóng gói chỉ đọc, chỉ trả trường an toàn, theo đúng thứ tự khớp và cờ tắt thì 404. */
const orderRow = { code: 'TUBU123', status: 'CONFIRMED', source: 'web', pancakeOrderId: 'pk1', id: 'o1', type: 'RETAIL', fulfiller: 'TUBU', paymentMethod: 'COD', paymentStatus: 'UNPAID', items: [] };

function setup(opts: { flag?: unknown; order?: Array<Record<string, unknown> | null>; external?: Record<string, unknown> | null } = {}) {
  const orderFind = jest.fn();
  for (const r of opts.order ?? [null, null, null]) orderFind.mockResolvedValueOnce(r);
  orderFind.mockResolvedValue(null);
  const externalFind = jest.fn().mockResolvedValue(opts.external ?? null);
  const prisma = { order: { findFirst: orderFind }, externalOrder: { findFirst: externalFind }, wasteGiftRedemption: { findMany: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
  const get = jest.fn().mockResolvedValue(opts.flag === undefined ? true : opts.flag);
  const svc = new PackingLookupService(prisma, { get } as unknown as SystemConfigService);
  return { svc, orderFind, externalFind, get };
}

describe('PackingLookupService.lookup', () => {
  it.each([false, undefined, null, 'true', 1, 'false'])('cờ packing.photos_enabled = %p (không phải đúng true): 404, không đọc đơn nào', async (flag) => {
    const { svc, orderFind, externalFind } = setup({ flag: flag === undefined ? 'unset' : flag });
    // 'unset' thay cho undefined để helper không đổi về true; giá trị nào khác đúng `true` đều bị chặn
    await expect(svc.lookup('TUBU123')).rejects.toBeInstanceOf(NotFoundException);
    expect(orderFind).not.toHaveBeenCalled();
    expect(externalFind).not.toHaveBeenCalled();
  });

  it('mã rỗng, toàn khoảng trắng hoặc dài hơn 64 ký tự: UNMATCHED, không đọc DB', async () => {
    const { svc, orderFind, externalFind } = setup();
    for (const code of ['', '   ', 'A'.repeat(65)]) await expect(svc.lookup(code)).resolves.toEqual({ result: 'UNMATCHED' });
    expect(orderFind).not.toHaveBeenCalled();
    expect(externalFind).not.toHaveBeenCalled();
  });

  it('mã dài đúng 64 ký tự vẫn được tra', async () => {
    const { svc, orderFind } = setup();
    await svc.lookup('A'.repeat(64));
    expect(orderFind).toHaveBeenCalled();
  });

  it('khớp mã đơn web trước: trả đúng các trường an toàn, không có dữ liệu khách', async () => {
    const { svc, orderFind } = setup({ order: [orderRow] });
    const res = await svc.lookup('  tubu123 ');
    expect(res).toEqual({ result: 'MATCHED', kind: 'ORDER', code: 'TUBU123', channel: 'web', status: 'CONFIRMED', itemCount: 0, pancakeOrderId: 'pk1', items: [], canPack: true, blockReason: null });
    expect(orderFind.mock.calls[0][0].where).toEqual({ code: { in: ['tubu123', 'TUBU123'] } });
    expect(orderFind).toHaveBeenCalledTimes(1);
  });

  it('thứ tự khớp: mã đơn → pancakeOrderId → mã vận đơn web → đơn sàn', async () => {
    const byPancake = setup({ order: [null, orderRow] });
    await byPancake.svc.lookup('PK00000001');
    expect(byPancake.orderFind).toHaveBeenCalledTimes(2);
    expect(byPancake.orderFind.mock.calls[1][0].where).toHaveProperty('pancakeOrderId');

    const byShipping = setup({ order: [null, null, orderRow] });
    const res = await byShipping.svc.lookup('SPX1234567');
    expect(res).toMatchObject({ kind: 'ORDER' });
    expect(byShipping.orderFind.mock.calls[2][0].where).toHaveProperty('shippingCode');
    expect(byShipping.externalFind).not.toHaveBeenCalled();
  });

  it('mã có dấu gạch/khoảng trắng được chuẩn hoá thêm vào danh sách tra (SPX-123-4567 → SPX1234567)', async () => {
    const { svc, orderFind } = setup();
    await svc.lookup('spx-123-4567');
    expect(orderFind.mock.calls[0][0].where.code.in).toEqual(['spx-123-4567', 'SPX-123-4567', 'SPX1234567']);
  });

  it('đơn sàn: mã hiển thị theo thứ tự mã vận đơn → mã đơn sàn → pancakeOrderId; kênh theo channel rồi source; số dòng từ payload; không rò payload', async () => {
    const base = { pancakeOrderId: 'pk9', source: 'SHOPEE', channel: null, status: 'SHIPPED', trackingCode: null, marketplaceOrderSn: null, lastPayload: { items: [{}, {}], customer: { phone: '0900000000' } } };
    const a = await setup({ external: { ...base, trackingCode: 'TRK1', marketplaceOrderSn: 'SN1' } }).svc.lookup('TRK1');
    expect(a).toEqual({ result: 'MATCHED', kind: 'EXTERNAL_ORDER', code: 'TRK1', channel: 'SHOPEE', status: 'SHIPPED', itemCount: 2, pancakeOrderId: 'pk9', items: null, canPack: false, blockReason: null });
    expect((await setup({ external: { ...base, marketplaceOrderSn: 'SN1' } }).svc.lookup('SN1'))).toMatchObject({ code: 'SN1' });
    expect((await setup({ external: base }).svc.lookup('pk9'))).toMatchObject({ code: 'pk9' });
    expect((await setup({ external: { ...base, channel: 'TIKTOK' } }).svc.lookup('X1'))).toMatchObject({ channel: 'TIKTOK' });
    expect(JSON.stringify(a)).not.toContain('0900000000');
  });

  it('đơn sàn: payload thiếu / không phải đối tượng / items không phải mảng → itemCount null', async () => {
    const mk = (lastPayload: unknown) => setup({ external: { pancakeOrderId: 'pk9', source: 'X', channel: null, status: 'S', trackingCode: 'T1', marketplaceOrderSn: null, lastPayload } });
    for (const p of [null, undefined, 'text', 5, { items: 'no' }, {}]) expect(await mk(p).svc.lookup('T1')).toMatchObject({ itemCount: null });
  });

  it('không khớp đơn nào: UNMATCHED; truy vấn đơn sàn dùng hasSome cho mảng mã vận đơn và sắp đơn sàn thắng', async () => {
    const { svc, externalFind } = setup();
    await expect(svc.lookup('ZZZ99999')).resolves.toEqual({ result: 'UNMATCHED' });
    const q = externalFind.mock.calls[0][0];
    expect(q.where.OR[0]).toEqual({ trackingCodes: { hasSome: ['ZZZ99999'] } });
    expect(q.orderBy).toEqual([{ source: 'asc' }, { firstSeenAt: 'desc' }]);
  });
});
