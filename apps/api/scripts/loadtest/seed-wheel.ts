/**
 * Đo tải vòng quay CỤC BỘ: thêm một sự kiện đang mở vào DB tạm đã chạy seed.ts.
 * Chạy: DATABASE_URL=... LT_OUT=/tmp/w212-fixture.json pnpm tsx scripts/loadtest/seed-wheel.ts
 * Mỗi khách trong fixture được 500 lượt quay để kịch bản spin không cạn lượt.
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { DEFAULT_MISSIONS, EVENT_WHEEL_ENABLED_KEY } from '../../src/modules/event-wheel/event-wheel.rules';

const url = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error('Chỉ seed DB localhost.');

const SLUG = 'lt-wheel';
const prisma = new PrismaClient();
const fx = JSON.parse(readFileSync(process.env.LT_OUT ?? '/tmp/w212-fixture.json', 'utf8')) as {
  users: { userId: string }[];
  variationIds: string[];
};

async function main() {
  const now = Date.now();
  const event = await prisma.seasonalEvent.create({
    data: {
      slug: SLUG,
      title: 'Vòng quay đo tải',
      startsAt: new Date(now - 3_600_000),
      endsAt: new Date(now + 7 * 86_400_000),
      isActive: true,
      configJson: { milestones: [3], pointsTotalCap: 50_000_000, pointsPerUserCap: 10_000_000 },
      prizes: {
        create: [
          { label: 'Quà hiện vật', type: 'PHYSICAL_GIFT', variationId: fx.variationIds[0], weight: 10, totalQuota: 50, sortOrder: 0 },
          { label: '2.000 Điểm Xanh', type: 'POINTS', pointsAmount: 2000, weight: 50, sortOrder: 1 },
          { label: '5.000 Điểm Xanh', type: 'POINTS', pointsAmount: 5000, weight: 20, sortOrder: 2 },
          { label: 'Thêm lượt', type: 'EXTRA_SPIN', weight: 20, sortOrder: 3 },
        ],
      },
      missions: { create: DEFAULT_MISSIONS.map((m) => ({ ...m })) },
    },
  });
  await prisma.seasonalEventTicketLedger.createMany({
    data: fx.users.map((u) => ({ eventId: event.id, userId: u.userId, delta: 500, reason: 'loadtest', idempotencyKey: `lt-${event.id}-${u.userId}` })),
  });
  await prisma.systemConfig.upsert({
    where: { key: EVENT_WHEEL_ENABLED_KEY },
    create: { key: EVENT_WHEEL_ENABLED_KEY, value: true, category: 'event_wheel' },
    update: { value: true },
  });
  console.log(`seed-wheel ok: ${SLUG}, ${fx.users.length} khách × 500 lượt`);
}
main().finally(() => prisma.$disconnect());
