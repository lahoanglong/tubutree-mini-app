/**
 * Kiểm `create-event.cli` trên DB TẠM (tên DB phải chứa "tmp", không thì dừng): seed sản phẩm quà + khách, dry-run (không ghi), apply (tạo TẮT),
 * apply lần hai (slug đã có, không tạo trùng), rồi bật sự kiện ngay trên DB tạm và quay thật qua `EventWheelService`; cuối cùng cho mọi quà hết
 * suất và kiểm lượt trúng quà rơi về "Chúc may mắn".
 *
 *   DATABASE_URL=postgresql://…/<db có chữ tmp> pnpm --filter @tubutree/api exec tsx scripts/verify-seasonal-event-tmpdb.ts [tệp.json]
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { guardDbTarget, guardedPrismaOptions, parseDbTarget } from '../src/common/db-target-guard';
import { CLI_ACTOR, main as cli } from '../src/modules/event-wheel/create-event.cli';
import { EventWheelAdminService } from '../src/modules/event-wheel/event-wheel-admin.service';
import { EventWheelService } from '../src/modules/event-wheel/event-wheel.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const SPEC = resolve(process.argv[2] ?? `${__dirname}/../../../scripts/ops/data/xmas-2026-giang-sinh-xanh.json`);
const parsedTarget = parseDbTarget(process.env.DATABASE_URL);
const target = parsedTarget.label;
if (!/tmp/i.test(parsedTarget.db)) {
  console.error(`Chỉ chạy trên DB tạm (tên có "tmp"); đang trỏ ${target}.`);
  process.exit(2);
}
// Ghi DB tạm trên máy này: cổng vẫn chặn DB không phải local, tên DB đã buộc có "tmp" ở trên.
const prisma = new PrismaClient(guardedPrismaOptions(guardDbTarget(process.env.DATABASE_URL, { apply: true, confirmDb: target })));
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ĐẠT ' : 'LỖI '} ${what}`);
  if (!ok) failures.push(what);
};

interface GiftSpec {
  label: string;
  type: string;
  weight: number;
  productId?: string;
  variationId?: string;
  totalQuota?: number;
}

async function seed(prizes: GiftSpec[]) {
  for (const [i, g] of prizes.filter((p) => p.type === 'PHYSICAL_GIFT').entries()) {
    const productId = g.productId!;
    await prisma.product.create({
      data: { id: productId, brand: 'Kiểm', slug: `kiem-${productId}`, name: g.label, description: 'Sản phẩm thử', basePrice: 100_000 + i * 1_000, isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU' },
    });
    const variation = (id: string, sku: string, stock: number) =>
      prisma.variation.create({
        data: { id, productId, sku, name: '', attributes: {}, retailPrice: 120_000 + i * 1_000, salePrice: 100_000 + i * 1_000, stock, pancakeId: `kiem-pc-${id}`, isActive: true },
      });
    await variation(g.variationId ?? `${productId}-a`, `KIEM-${i}-A`, 48);
    // Sản phẩm chỉ ghi productId: thêm biến thể thứ hai nhiều hàng hơn, script phải chọn biến thể này.
    if (!g.variationId) await variation(`${productId}-b`, `KIEM-${i}-B`, 150);
  }
  for (let n = 1; n <= 60; n++) {
    const tail = String(n).padStart(3, '0');
    await prisma.user.create({
      data: { id: `kiem-u${tail}`, phone: `0900000${tail}`, phoneVerifiedAt: new Date(), zaloId: `kiem-zalo-${tail}`, referralCode: `KIEM${tail}`, fullName: `Khách ${tail}` },
    });
  }
}

async function run(args: string[]): Promise<number> {
  process.exitCode = 0;
  await cli(args);
  const code = Number(process.exitCode ?? 0);
  process.exitCode = 0;
  return code;
}

async function main() {
  const raw = JSON.parse(readFileSync(SPEC, 'utf8')) as { prizes: GiftSpec[]; missions: { code: string; isActive?: boolean }[] };
  await seed(raw.prizes);

  expect((await run([`--file=${SPEC}`])) === 0, 'dry-run chạy xong, mã thoát 0');
  expect((await prisma.seasonalEvent.count()) === 0, 'dry-run không ghi sự kiện nào');

  expect((await run([`--file=${SPEC}`, '--apply', '--confirm-db=sai/db'])) === 2, 'apply với --confirm-db sai: dừng, mã 2');
  expect((await run([`--file=${SPEC}`, '--apply', `--confirm-db=${target}`])) === 0, 'apply chạy xong, mã thoát 0');
  expect((await run([`--file=${SPEC}`, '--apply', `--confirm-db=${target}`])) === 1, 'apply lần hai: slug đã có, dừng, mã 1');
  const events = await prisma.seasonalEvent.findMany({ include: { prizes: { orderBy: { sortOrder: 'asc' } }, missions: true } });
  expect(events.length === 1, 'đúng một sự kiện');
  const ev = events[0]!;
  expect(ev.isActive === false, 'sự kiện TẮT (isActive=false)');
  expect(ev.prizes.length === raw.prizes.length, `${raw.prizes.length} giải`);
  expect(
    ev.prizes.every((p, i) => p.label === raw.prizes[i]!.label && p.weight === raw.prizes[i]!.weight && p.totalQuota === (raw.prizes[i]!.totalQuota ?? null)),
    'tên, trọng số, số suất đúng bảng',
  );
  expect(
    ev.prizes.every((p, i) => {
      const g = raw.prizes[i]!;
      return g.type !== 'PHYSICAL_GIFT' || p.variationId === (g.variationId ?? `${g.productId}-b`);
    }),
    'quà hiện vật: đúng variationId trong bảng; chỉ ghi productId thì chọn biến thể còn nhiều hàng nhất',
  );
  expect(ev.prizes.some((p) => p.type === 'NONE' && p.totalQuota === null), 'ô Chúc may mắn (NONE) không giới hạn suất');
  const active = ev.missions.filter((m) => m.isActive).map((m) => m.code).sort();
  const wanted = raw.missions.filter((m) => m.isActive !== false).map((m) => m.code).sort();
  expect(JSON.stringify(active) === JSON.stringify(wanted), `nhiệm vụ bật: ${active.join(', ')}`);
  const flags = await prisma.systemConfig.findMany({ where: { key: { in: ['event_wheel.enabled', 'event_quests.enabled'] } } });
  expect(flags.every((f) => f.value === false), 'cờ event_wheel.enabled / event_quests.enabled không bị bật (không dòng, hoặc dòng của migration giá trị false)');

  // Từ đây chỉ là dựng cảnh trên DB tạm: bật sự kiện, dời giờ mở về trước, để quay thật.
  const admin = new EventWheelAdminService(prisma as unknown as PrismaService);
  const made = await prisma.adminAuditLog.findMany({ where: { targetIds: { has: ev.id } } });
  expect(
    made.some((r) => r.action === 'EVENT_WHEEL_CREATE') && made.filter((r) => r.action === 'EVENT_WHEEL_PRIZE_SAVE').length === raw.prizes.length && made.every((r) => r.actorId === CLI_ACTOR),
    'sổ quản trị có dòng tạo sự kiện và một dòng mỗi giải, người ghi là lệnh tạo',
  );
  await admin.update('kiem-admin', ev.id, { isActive: true, startsAt: new Date(Date.now() - 24 * 3_600_000) });
  const wheel = new EventWheelService(
    prisma as unknown as PrismaService,
    { get: async () => true } as never,
    { pointsExpiresAt: async () => new Date(Date.now() + 365 * 86_400_000) } as never,
    { get: () => 'kiem-secret' } as never,
    { recordManyBestEffort: async () => undefined } as never,
  );
  const tally: Record<string, number> = {};
  const errors: string[] = [];
  for (let n = 1; n <= 40; n++) {
    const user = `kiem-u${String(n).padStart(3, '0')}`;
    await wheel.enter(ev.slug, user);
    for (let k = 0; k < 3; k++) {
      const out = await wheel.spin(ev.slug, user, `kiem-spin-${n}-${k}-xx`).catch((e: unknown) => {
        errors.push(String((e as Error).message));
        return null;
      });
      if (out) tally[out.result.type] = (tally[out.result.type] ?? 0) + 1;
    }
  }
  console.log(`120 lượt quay: ${JSON.stringify(tally)}${errors.length ? ` | lỗi: ${[...new Set(errors)].join('; ')}` : ''}`);
  expect(errors.length === 0, '120 lượt quay không lượt nào lỗi');
  const spins = await prisma.seasonalEventSpin.findMany({ where: { eventId: ev.id } });
  const pointsWon = spins.reduce((s, x) => s + (x.pointsAmount ?? 0), 0);
  const ledger = await prisma.pointsTransaction.aggregate({ where: { reason: { startsWith: 'GAME_EVENT_WHEEL_WIN:' } }, _sum: { delta: true } });
  expect((ledger._sum.delta ?? 0) === pointsWon, `Điểm Xanh vào sổ điểm khớp lượt trúng (${pointsWon})`);
  const after = await prisma.seasonalEventPrize.findMany({ where: { eventId: ev.id, type: 'PHYSICAL_GIFT' } });
  expect(after.every((p) => p.claimedCount <= (p.totalQuota ?? 0)), 'không giải nào vượt số suất');

  // Mọi quà hết suất và bị bốc gần như mọi lượt: lượt nào bốc ra quà cũng phải rơi về Chúc may mắn.
  await prisma.$executeRaw`UPDATE "seasonal_event_prizes" SET "claimedCount" = "totalQuota", "weight" = 1000000 WHERE "eventId" = ${ev.id} AND "type" = 'PHYSICAL_GIFT'`;
  const late: Record<string, number> = {};
  for (let n = 41; n <= 60; n++) {
    const user = `kiem-u${String(n).padStart(3, '0')}`;
    await wheel.enter(ev.slug, user);
    const out = await wheel.spin(ev.slug, user, `kiem-late-${n}-xxx`);
    late[out.result.type] = (late[out.result.type] ?? 0) + 1;
  }
  console.log(`20 lượt sau khi quà hết suất: ${JSON.stringify(late)}`);
  expect((late.NONE ?? 0) === 20, 'quà hết suất: cả 20 lượt rơi về Chúc may mắn');
  const noneSpin = await prisma.seasonalEventSpin.findFirst({ where: { eventId: ev.id, prizeType: 'NONE' } });
  expect(noneSpin?.pointsAmount === null, 'lượt Chúc may mắn không cộng điểm');

  console.log(failures.length ? `\nKHÔNG ĐẠT: ${failures.length} mục` : '\nĐẠT tất cả');
  process.exitCode = failures.length ? 1 : 0;
}

main()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
