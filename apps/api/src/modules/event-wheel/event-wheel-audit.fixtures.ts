import { NotFoundException } from '@nestjs/common';

interface FakeDb {
  seasonalEvent: { findUnique: (args: { where: { id: string } }) => Promise<unknown> };
  $transaction?: (work: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
}

/**
 * Thay cho `event-wheel-audit` trong spec dùng Prisma giả: chạy thẳng phần lưu, không chụp trước/sau. Sổ được kiểm trên Postgres thật ở
 * `test/integration-race/event-wheel-audit.race-spec.ts`.
 */
export const auditPassthrough = () => ({
  auditedWheelUpdate: async (db: FakeDb, id: string, _meta: unknown, work: (tx: unknown, event: unknown) => Promise<unknown>) => {
    const event = await db.seasonalEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    return work(db, event);
  },
  auditedWheelCreate: async (db: FakeDb, _meta: unknown, work: (tx: unknown) => Promise<unknown>) => (db.$transaction ? db.$transaction(work) : work(db)),
});
