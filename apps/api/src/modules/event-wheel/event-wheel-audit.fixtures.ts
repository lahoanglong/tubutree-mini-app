import { NotFoundException } from '@nestjs/common';

/**
 * Thay cho `event-wheel-audit` trong spec dùng Prisma giả: chạy thẳng phần lưu, không chụp trước/sau. Sổ được kiểm trên Postgres thật ở
 * `test/integration-race/event-wheel-audit.race-spec.ts`.
 */
export const auditPassthrough = () => ({
  auditedWheelUpdate: async (db: any, id: string, _meta: unknown, work: (tx: any, event: any) => Promise<unknown>) => {
    const event = await db.seasonalEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    return work(db, event);
  },
  auditedWheelCreate: async (db: any, _meta: unknown, work: (tx: any) => Promise<unknown>) => (db.$transaction ? db.$transaction(work) : work(db)),
});
