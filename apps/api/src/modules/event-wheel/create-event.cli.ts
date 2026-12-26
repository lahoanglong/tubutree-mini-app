/**
 * Tạo một sự kiện vòng quay (sự kiện + giải + nhiệm vụ + trần Điểm Xanh) từ một tệp JSON, qua đúng service và luật kiểm của trang quản trị
 * (`EventWheelAdminService.create / savePrize / saveMission`, DTO kiểm như ValidationPipe của API). Sự kiện luôn tạo ở trạng thái TẮT; không đụng
 * cờ `event_wheel.enabled` hay `event_quests.enabled`.
 *
 *   pnpm --filter @tubutree/api exec tsx src/modules/event-wheel/create-event.cli.ts --file=<json|->                 # DRY-RUN (mặc định)
 *   pnpm --filter @tubutree/api exec tsx src/modules/event-wheel/create-event.cli.ts --file=<json|-> --apply --confirm-db=<host:port/db>
 * Trên PROD container chỉ có `dist/`: docker compose exec -T api node dist/modules/event-wheel/create-event.cli.js --file=- [--apply --confirm-db=…] < tệp.json
 *
 * Cả lượt ghi nằm trong một transaction: một giải hỏng (SKU không bán được, số suất vượt tồn) thì không tạo gì. Slug đã có thì dừng, không sửa.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFileSync } from 'node:fs';
import { exitCodeFor, guardDbTarget, guardedPrismaOptions, type GuardedDbTarget } from '../../common/db-target-guard';
import { safeErrorText } from '../../common/prisma-log-safe';
import { translateValidationErrors } from '../../common/validation-pipe';
import type { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { CreateSeasonalEventDto, SaveMissionDto, SavePrizeDto } from './dto/event-wheel.dto';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { DEFAULT_MISSIONS, hasPointsBudget, parseEventConfig } from './event-wheel.rules';

type Db = Pick<Prisma.TransactionClient, 'variation' | 'seasonalEvent' | 'seasonalEventGiftClaim'>;

export interface PrizeSpec {
  label: string;
  type: SavePrizeDto['type'];
  weight: number;
  totalQuota?: number | null;
  pointsAmount?: number;
  couponCode?: string;
  sortOrder?: number;
  isMilestoneReward?: boolean;
  milestoneAt?: number | null;
  tierWeights?: { new: number; buyer: number; loyal: number } | null;
  /** Quà hiện vật: biến thể giao kèm đơn. */
  variationId?: string;
  /** Quà hiện vật: sản phẩm; thiếu `variationId` thì chọn biến thể đang bán còn nhiều hàng nhất. */
  productId?: string;
}

export interface EventSpec {
  event: Omit<CreateSeasonalEventDto, 'isActive'>;
  prizes: PrizeSpec[];
  missions: SaveMissionDto[];
  /** Nhiệm vụ mặc định không có trong `missions` thì tắt. */
  deactivateOtherMissions: boolean;
}

/** Người ghi trong sổ `admin_audit_logs` khi sự kiện được tạo bằng lệnh này, không qua tài khoản quản trị nào. */
export const CLI_ACTOR = 'create-event.cli';

const SPEC_KEYS = ['event', 'prizes', 'missions', 'deactivateOtherMissions', 'note'];

async function check<T extends object>(cls: new () => T, plain: unknown, where: string): Promise<{ value: T; errors: string[] }> {
  const value = plainToInstance(cls, plain);
  const found = await validate(value, { whitelist: true, forbidNonWhitelisted: true });
  return { value, errors: found.length ? translateValidationErrors(found).map((m) => `${where}: ${m}`) : [] };
}

/** Đọc và kiểm tệp JSON bằng đúng DTO của API. Không đọc DB. */
export async function parseSpec(raw: string): Promise<{ ok: true; value: EventSpec } | { ok: false; errors: string[] }> {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch (e) {
    return { ok: false, errors: [`Tệp không phải JSON hợp lệ: ${safeErrorText(e)}`] };
  }
  const errors: string[] = [];
  for (const k of Object.keys(json)) if (!SPEC_KEYS.includes(k)) errors.push(`Trường lạ ở gốc tệp: ${k}`);
  const ev = (json.event ?? {}) as Record<string, unknown>;
  if ('isActive' in ev) errors.push('event.isActive: script luôn tạo sự kiện ở trạng thái TẮT, bỏ trường này khỏi tệp.');
  const { isActive: _ignored, ...evFields } = ev;
  const event = await check(CreateSeasonalEventDto, evFields, 'event');
  errors.push(...event.errors);

  const prizes: PrizeSpec[] = [];
  const rawPrizes = Array.isArray(json.prizes) ? (json.prizes as Record<string, unknown>[]) : [];
  if (rawPrizes.length === 0) errors.push('prizes: cần ít nhất một giải.');
  for (const [i, p] of rawPrizes.entries()) {
    const where = `prizes[${i}] ${String(p.label ?? '')}`.trim();
    const { variationId, productId, ...rest } = p;
    if ('id' in rest || 'sku' in rest || 'isActive' in rest) errors.push(`${where}: không ghi id/sku/isActive; quà hiện vật dùng variationId hoặc productId.`);
    const r = await check(SavePrizeDto, rest, where);
    errors.push(...r.errors);
    const gift = rest.type === 'PHYSICAL_GIFT';
    if (gift && typeof variationId !== 'string' && typeof productId !== 'string') errors.push(`${where}: quà hiện vật cần variationId hoặc productId.`);
    if (!gift && (variationId !== undefined || productId !== undefined)) errors.push(`${where}: chỉ quà hiện vật mới có variationId/productId.`);
    prizes.push({
      ...(r.value as unknown as PrizeSpec),
      ...(gift ? { variationId: variationId as string | undefined, productId: productId as string | undefined } : {}),
    });
  }
  if (prizes.filter((p) => !p.isMilestoneReward).reduce((s, p) => s + p.weight, 0) <= 0) errors.push('prizes: tổng trọng số của vòng quay phải lớn hơn 0.');

  const missions: SaveMissionDto[] = [];
  const rawMissions = Array.isArray(json.missions) ? json.missions : [];
  for (const [i, m] of rawMissions.entries()) {
    const r = await check(SaveMissionDto, m, `missions[${i}]`);
    errors.push(...r.errors);
    missions.push(r.value);
  }
  const codes = missions.map((m) => m.code);
  if (new Set(codes).size !== codes.length) errors.push('missions: mã nhiệm vụ bị trùng.');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { event: event.value, prizes, missions, deactivateOtherMissions: json.deactivateOtherMissions === true } };
}

export interface GiftLine {
  index: number;
  variationId: string;
  productId: string;
  sku: string;
  name: string;
  stock: number;
  held: number;
  unitPrice: number;
  candidates: number;
}

export interface Plan {
  slugTaken: boolean;
  gifts: GiftLine[];
  missions: { code: string; title: string; ticketsReward: number; maxCompletions: number; isActive: boolean }[];
  problems: string[];
}

/** Chỉ đọc DB: slug đã có chưa, biến thể quà nào, tồn và quà đã trúng chưa giao, bộ nhiệm vụ sau khi tạo. */
export async function planSpec(db: Db, spec: EventSpec): Promise<Plan> {
  const problems: string[] = [];
  const slugTaken = !!(await db.seasonalEvent.findUnique({ where: { slug: spec.event.slug }, select: { id: true } }));
  if (slugTaken) problems.push(`Slug "${spec.event.slug}" đã có sự kiện. Không tạo lại, không sửa.`);
  const gifts: GiftLine[] = [];
  const select = { id: true, productId: true, sku: true, name: true, stock: true, retailPrice: true, salePrice: true, product: { select: { name: true } } } as const;
  for (const [index, p] of spec.prizes.entries()) {
    if (p.type !== 'PHYSICAL_GIFT') continue;
    const rows = p.variationId
      ? await db.variation.findMany({ where: { id: p.variationId, ...SELLABLE_PANCAKE_VARIATION_WHERE }, select })
      : await db.variation.findMany({
          where: { productId: p.productId!, stock: { gt: 0 }, ...SELLABLE_PANCAKE_VARIATION_WHERE },
          orderBy: [{ stock: 'desc' }, { id: 'asc' }],
          select,
        });
    const v = rows[0];
    if (!v) {
      problems.push(`${p.label}: không có biến thể đang bán (kho Tubu giao${p.variationId ? '' : ', còn hàng'}) cho ${p.variationId ? `variationId ${p.variationId}` : `productId ${p.productId}`}.`);
      continue;
    }
    if (p.productId && v.productId !== p.productId) problems.push(`${p.label}: biến thể ${v.id} thuộc sản phẩm ${v.productId}, không phải ${p.productId}.`);
    const held = await db.seasonalEventGiftClaim.count({
      where: { variationId: v.id, status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: new Date() } },
    });
    const quota = p.totalQuota ?? 0;
    if (quota + held > v.stock) problems.push(`${p.label}: cần ${quota} suất${held ? ` (+${held} quà trúng chưa giao)` : ''}, kho còn ${v.stock}.`);
    gifts.push({
      index,
      variationId: v.id,
      productId: v.productId,
      sku: v.sku,
      name: v.name ? `${v.product.name} · ${v.name}` : v.product.name,
      stock: v.stock,
      held,
      unitPrice: v.salePrice ?? v.retailPrice,
      candidates: rows.length,
    });
  }
  const listed = new Map(spec.missions.map((m) => [m.code, m]));
  const missions = [
    ...DEFAULT_MISSIONS.map((d) => {
      const m = listed.get(d.code);
      return {
        code: d.code,
        title: m?.title ?? d.title,
        ticketsReward: m?.ticketsReward ?? d.ticketsReward,
        maxCompletions: m?.maxCompletions ?? d.maxCompletions,
        isActive: m ? (m.isActive ?? true) : !spec.deactivateOtherMissions,
      };
    }),
    ...spec.missions
      .filter((m) => !DEFAULT_MISSIONS.some((d) => d.code === m.code))
      .map((m) => ({ code: m.code, title: m.title, ticketsReward: m.ticketsReward, maxCompletions: m.maxCompletions ?? 1, isActive: m.isActive ?? true })),
  ];
  return { slugTaken, gifts, missions, problems };
}

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const num = (n: number) => n.toLocaleString('vi-VN');
const vnTime = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
const pct = (w: number, total: number) => `${((w / total) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;

export interface Totals {
  totalWeight: number;
  giftUnits: number;
  giftValue: number;
  pointsPerSpin: number;
  maxSpinsPerUser: number;
  maxPointsPerUser: number;
  spinsCoveredByCap: number | null;
}

export function totalsOf(spec: EventSpec, plan: Plan): Totals {
  const wheel = spec.prizes.filter((p) => !p.isMilestoneReward);
  const totalWeight = wheel.reduce((s, p) => s + p.weight, 0);
  const quotaOf = (g: GiftLine) => spec.prizes[g.index]!.totalQuota ?? 0;
  const pointsPerSpin = wheel.filter((p) => p.type === 'POINTS').reduce((s, p) => s + (p.pointsAmount ?? 0) * (p.weight / totalWeight), 0);
  const maxSpinsPerUser = plan.missions.filter((m) => m.isActive).reduce((s, m) => s + m.ticketsReward * m.maxCompletions, 0);
  const biggest = Math.max(0, ...wheel.filter((p) => p.type === 'POINTS').map((p) => p.pointsAmount ?? 0));
  const cfg = parseEventConfig(spec.event.config ?? {});
  return {
    totalWeight,
    giftUnits: plan.gifts.reduce((s, g) => s + quotaOf(g), 0),
    giftValue: plan.gifts.reduce((s, g) => s + quotaOf(g) * g.unitPrice, 0),
    pointsPerSpin,
    maxSpinsPerUser,
    maxPointsPerUser: maxSpinsPerUser * biggest,
    spinsCoveredByCap: cfg.pointsTotalCap && pointsPerSpin > 0 ? Math.floor(cfg.pointsTotalCap / pointsPerSpin) : null,
  };
}

export function renderPlan(spec: EventSpec, plan: Plan): string {
  const e = spec.event;
  const cfg = parseEventConfig(e.config ?? {});
  const t = totalsOf(spec, plan);
  const lines = [
    `Sự kiện: ${e.title} (slug ${e.slug}, theme ${e.themeKey ?? 'custom'}) — TẮT (isActive=false)`,
    `Thời gian (giờ VN): ${vnTime(e.startsAt)} → ${vnTime(e.endsAt)}`,
    `Miễn phí giao từ ${vnd(e.freeshipThresholdVnd ?? 199_000)}; giữ quà ${e.giftClaimExpireDays ?? 7} ngày; tối đa ${e.maxPhysicalGiftsPerUser ?? 1} quà hiện vật/khách`,
    `Cấu hình: đăng nhập Zalo ${cfg.requireZalo ? 'bắt buộc' : 'không bắt buộc'}; chia suất theo giờ ${cfg.dailyPacing ? 'BẬT' : 'tắt'}; rương ${cfg.milestones.length ? cfg.milestones.join(', ') : 'không có'}`,
    `Trần Điểm Xanh: cả sự kiện ${cfg.pointsTotalCap ? num(cfg.pointsTotalCap) : 'CHƯA ĐẶT'}; mỗi khách ${cfg.pointsPerUserCap ? num(cfg.pointsPerUserCap) : 'CHƯA ĐẶT'}${hasPointsBudget(cfg) ? '' : ' (thiếu thì không bật được)'}`,
    '',
    `Giải (${spec.prizes.length}, tổng trọng số ${num(t.totalWeight)}):`,
  ];
  for (const [i, p] of spec.prizes.entries()) {
    const g = plan.gifts.find((x) => x.index === i);
    const odds = p.isMilestoneReward ? `rương mốc ${p.milestoneAt}` : pct(p.weight, t.totalWeight);
    const quota = p.totalQuota == null ? 'không giới hạn' : `${num(p.totalQuota)} suất`;
    let extra = '';
    if (p.type === 'PHYSICAL_GIFT' && g)
      extra = ` | SKU ${g.sku} (${g.name}) | tồn ${num(g.stock)}${g.held ? `, đang giữ ${g.held}` : ''} | ${vnd(g.unitPrice)} × ${num(p.totalQuota ?? 0)} = ${vnd(g.unitPrice * (p.totalQuota ?? 0))}${g.candidates > 1 ? ` | chọn biến thể nhiều hàng nhất trong ${g.candidates}` : ''}`;
    else if (p.type === 'POINTS') extra = ` | ${num(p.pointsAmount ?? 0)} điểm`;
    else if (p.type === 'VOUCHER') extra = ` | mã mẫu ${p.couponCode}`;
    lines.push(`  ${String(i + 1).padStart(2)}. ${p.label} [${p.type}] ${odds} | ${quota}${extra}`);
  }
  lines.push(
    '',
    `Quà hiện vật: ${num(t.giftUnits)} suất, tổng giá trị theo giá bán ${vnd(t.giftValue)}`,
    `Điểm Xanh: kỳ vọng ${num(Math.round(t.pointsPerSpin))} điểm/lượt; khách quay tối đa ${t.maxSpinsPerUser} lượt (nhiệm vụ đang bật) → tối đa ${num(t.maxPointsPerUser)} điểm/khách`,
    t.spinsCoveredByCap !== null
      ? `Trần tổng đủ cho khoảng ${num(t.spinsCoveredByCap)} lượt quay ở đúng tỉ lệ (≈ ${num(Math.floor(t.spinsCoveredByCap / Math.max(1, t.maxSpinsPerUser)))} khách quay đủ ${t.maxSpinsPerUser} lượt)`
      : 'Trần tổng: chưa đặt',
    '',
    'Nhiệm vụ:',
    ...plan.missions.map((m) => `  ${m.isActive ? 'BẬT' : 'tắt'}  ${m.code} — ${m.title} (+${m.ticketsReward} lượt × tối đa ${m.maxCompletions})`),
  );
  if (plan.problems.length) lines.push('', 'VẤN ĐỀ (không ghi gì):', ...plan.problems.map((p) => `  - ${p}`));
  return lines.join('\n');
}

/** Ghi qua service quản trị trong một transaction. Trả id sự kiện. */
export async function applySpec(prisma: PrismaClient, spec: EventSpec, plan: Plan): Promise<string> {
  return prisma.$transaction(
    async (tx) => {
      const admin = new EventWheelAdminService(tx as unknown as PrismaService);
      const created = await admin.create(CLI_ACTOR, Object.assign(new CreateSeasonalEventDto(), spec.event, { isActive: false }));
      for (const [i, p] of spec.prizes.entries()) {
        const { variationId: _v, productId: _p, ...fields } = p;
        const g = plan.gifts.find((x) => x.index === i);
        await admin.savePrize(CLI_ACTOR, created.id, Object.assign(new SavePrizeDto(), fields, g ? { sku: g.sku } : {}));
      }
      for (const m of spec.missions) await admin.saveMission(CLI_ACTOR, created.id, m);
      if (spec.deactivateOtherMissions) {
        for (const d of DEFAULT_MISSIONS) {
          if (spec.missions.some((m) => m.code === d.code)) continue;
          await admin.saveMission(CLI_ACTOR, created.id, Object.assign(new SaveMissionDto(), { ...d, url: d.url ?? undefined, isActive: false }));
        }
      }
      const row = await tx.seasonalEvent.findUniqueOrThrow({ where: { id: created.id }, select: { isActive: true } });
      if (row.isActive) throw new Error('Sự kiện vừa tạo đang BẬT: huỷ, không ghi gì.');
      return created.id;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const file = argv.find((a) => a.startsWith('--file='))?.slice('--file='.length);
  const apply = argv.includes('--apply');
  const unknown = argv.filter((a) => !/^--(file=.+|apply|dry-run|allow-remote|confirm-db=.+)$/.test(a));
  if (!file || unknown.length || (apply && argv.includes('--dry-run'))) {
    console.error('Dùng: create-event.cli --file=<json|-> [--allow-remote] [--dry-run | --apply --confirm-db=<user@host:port/db>]');
    process.exitCode = 2;
    return;
  }
  let db: GuardedDbTarget;
  try {
    db = guardDbTarget(process.env.DATABASE_URL, {
      apply,
      allowRemote: argv.includes('--allow-remote'),
      confirmDb: argv.find((a) => a.startsWith('--confirm-db='))?.slice('--confirm-db='.length),
    });
  } catch (err) {
    console.error(safeErrorText(err));
    process.exitCode = exitCodeFor(err);
    return;
  }
  console.log(`\n=== TẠO SỰ KIỆN VÒNG QUAY ${apply ? '(APPLY — sẽ ghi DB, sự kiện TẮT)' : '(DRY-RUN — chỉ xem, không ghi)'} ===`);
  console.log(`DB đích: ${db.label}\n`);
  const parsed = await parseSpec(readFileSync(file === '-' ? 0 : file, 'utf8'));
  if (!parsed.ok) {
    console.error(['Tệp JSON chưa hợp lệ (không ghi gì):', ...parsed.errors.map((why) => `  - ${why}`)].join('\n'));
    process.exitCode = 2;
    return;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(db));
  try {
    const plan = await planSpec(prisma, parsed.value);
    console.log(renderPlan(parsed.value, plan));
    if (plan.problems.length) {
      process.exitCode = 1;
      return;
    }
    if (!apply) {
      console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=… để tạo.');
      return;
    }
    const id = await applySpec(prisma, parsed.value, plan);
    const made = await new EventWheelAdminService(prisma as unknown as PrismaService).detail(id);
    console.log(
      `\nĐÃ TẠO sự kiện ${made.slug} (id ${id}), isActive=${made.isActive}, ${made.prizes.length} giải, ${made.missions.filter((m) => m.isActive).length}/${made.missions.length} nhiệm vụ bật.`,
    );
    console.log('Cờ event_wheel.enabled và event_quests.enabled KHÔNG đổi. Bật sự kiện ở trang quản trị khi chủ nói "bật".');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(safeErrorText(err));
    process.exitCode = exitCodeFor(err);
  });
}
