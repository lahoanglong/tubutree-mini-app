import { BadRequestException } from '@nestjs/common';
import { AdminReportsService, VERTICAL_FUNNEL_MAX_DAYS } from './admin-reports.service';

const NOW = new Date('2026-12-09T05:00:00Z');
function setup(rows: unknown[] = []) {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue(rows) };
  return { prisma, svc: new AdminReportsService(prisma as never) };
}
const sqlText = (call: unknown[]): string => {
  const s = call[0] as { strings?: string[]; sql?: string };
  return (s.strings ?? [s.sql ?? '']).join(' ');
};

describe('AdminReportsService.verticalFunnelReport', () => {
  it('đọc đơn trong khoảng ngày bằng MỘT truy vấn chỉ đọc, gom theo mảng, trả đủ 4 mảng và khoảng ngày; không chữ nào cá nhân trong câu lệnh', async () => {
    const { prisma, svc } = setup([
      { status: 'DELIVERED', paymentStatus: 'PAID', total: 120000, skus: ['CDL-RAU1'], slugs: ['rau'] },
      { status: 'CONFIRMED', paymentStatus: 'PAID', total: 68000, skus: ['RC500'], slugs: ['nuoc-rua-chen'] },
    ]);
    const r = await svc.verticalFunnelReport({ from: '2026-12-01', to: '2026-12-08' }, NOW);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const text = sqlText(prisma.$queryRaw.mock.calls[0]!);
    expect(text).toMatch(/FROM orders/i);
    expect(text).not.toMatch(/phone|address|fullName|email|shippingAddress/i);
    expect(text).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(r.range).toMatchObject({ from: '2026-12-01', to: '2026-12-08' });
    expect(r.verticals.map((v) => v.vertical)).toEqual(['household', 'food', 'flower', 'mixed']);
    expect(r.verticals.find((v) => v.vertical === 'food')).toMatchObject({ placed: 1, delivered: 1, gmv: 120000 });
    expect(r.verticals.find((v) => v.vertical === 'household')).toMatchObject({ placed: 1, confirmed: 1, gmv: 68000 });
  });
  it('khoảng ngày quá trần: 400; không đọc DB', async () => {
    const { prisma, svc } = setup();
    await expect(svc.verticalFunnelReport({ from: '2020-01-01', to: '2026-12-08' }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(VERTICAL_FUNNEL_MAX_DAYS).toBeLessThanOrEqual(180);
  });
  it('không có đơn: bốn mảng toàn 0', async () => {
    const { svc } = setup([]);
    const r = await svc.verticalFunnelReport({}, NOW);
    expect(r.verticals.every((v) => v.placed === 0 && v.gmv === 0)).toBe(true);
  });
});
