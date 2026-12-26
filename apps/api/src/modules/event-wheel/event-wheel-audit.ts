import { NotFoundException } from '@nestjs/common';
import type { Prisma, SeasonalEvent } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_QUEST_SETTINGS } from '../event-quests/event-quests.rules';
import { ratesByTier, winRates } from './event-wheel-campaign.rules';
import { parseEventConfig } from './event-wheel.rules';

/** Sổ thao tác quản trị của vòng quay: một dòng `admin_audit_logs` cho mỗi lần lưu có đổi, cùng transaction với thay đổi. */
export const WHEEL_AUDIT_TARGET = 'SEASONAL_EVENT';
export const WHEEL_HISTORY_PAGE = 20;

export type WheelAuditAction =
  | 'EVENT_WHEEL_CREATE'
  | 'EVENT_WHEEL_SEED'
  | 'EVENT_WHEEL_PRESET'
  | 'EVENT_WHEEL_CLONE'
  | 'EVENT_WHEEL_UPDATE'
  | 'EVENT_WHEEL_PRIZE_SAVE'
  | 'EVENT_WHEEL_MISSION_SAVE'
  | 'EVENT_WHEEL_RATES'
  | 'EVENT_WHEEL_MISSIONS_ACTIVE'
  | 'EVENT_QUESTS_SETTINGS'
  | 'EVENT_QUESTS_SAVE'
  | 'EVENT_QUESTS_PRESET'
  | 'EVENT_QUESTS_COPY';

type Tx = Prisma.TransactionClient;
type Fields = Record<string, unknown>;
type Kind = 'event' | 'prize' | 'mission' | 'quest' | 'questSettings';

export interface WheelChange {
  kind: Kind;
  /** Nhiệm vụ của vòng quay dùng mã (LOGIN_BONUS…), còn lại là id dòng. */
  id: string;
  label: string;
  /** null = vừa được tạo. */
  before: Fields | null;
  after: Fields;
}

interface Item {
  kind: Kind;
  id: string;
  label: string;
  fields: Fields;
}

interface Snapshot {
  event: SeasonalEvent;
  items: Map<string, Item>;
  /** % đã đặt của từng giải; null khi sự kiện chia trọng số theo hạng (một con số không diễn tả được ba hạng). */
  rates: Map<string, number> | null;
}

/** Bỏ khoá kỹ thuật và số tự chạy: `claimedCount` đổi theo lượt quay của khách, không phải do quản trị sửa. */
const drop = (row: object, keys: readonly string[]): Fields => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

async function snapshot(tx: Tx, eventId: string): Promise<Snapshot> {
  const event = await tx.seasonalEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
  const prizes = await tx.seasonalEventPrize.findMany({ where: { eventId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  const missions = await tx.seasonalEventMission.findMany({ where: { eventId }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  const quests = await tx.seasonalEventQuest.findMany({ where: { eventId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  const settings = await tx.seasonalEventQuestSettings.findUnique({ where: { eventId } });
  const variationIds = prizes.flatMap((p) => (p.variationId ? [p.variationId] : []));
  const couponIds = prizes.flatMap((p) => (p.couponId ? [p.couponId] : []));
  const variations = variationIds.length ? await tx.variation.findMany({ where: { id: { in: variationIds } }, select: { id: true, sku: true } }) : [];
  const coupons = couponIds.length ? await tx.coupon.findMany({ where: { id: { in: couponIds } }, select: { id: true, code: true } }) : [];
  const sku = new Map(variations.map((v) => [v.id, v.sku]));
  const code = new Map(coupons.map((c) => [c.id, c.code]));

  const items: Item[] = [
    {
      kind: 'event',
      id: event.id,
      label: event.title,
      fields: {
        ...drop(event, ['id', 'configJson', 'createdAt', 'updatedAt']),
        ...Object.fromEntries(Object.entries(parseEventConfig(event.configJson)).map(([k, v]) => [`config.${k}`, v])),
      },
    },
    ...prizes.map((p) => ({
      kind: 'prize' as const,
      id: p.id,
      label: p.label,
      fields: {
        // productId suy từ variationId; giải cũ còn trống và được điền khi lưu lại, không phải quản trị đổi quà.
        ...drop(p, ['id', 'eventId', 'claimedCount', 'productId']),
        sku: p.variationId ? (sku.get(p.variationId) ?? null) : null,
        couponCode: p.couponId ? (code.get(p.couponId) ?? null) : null,
      },
    })),
    ...missions.map((m) => ({ kind: 'mission' as const, id: m.code, label: m.title, fields: drop(m, ['id', 'eventId', 'code']) })),
    ...quests.map((q) => ({ kind: 'quest' as const, id: q.id, label: q.title, fields: drop(q, ['id', 'eventId', 'createdAt', 'updatedAt']) })),
    // Chưa có dòng cài đặt thì máy chủ đang chạy theo mặc định: so với mặc định để lần lưu đầu chỉ ghi phần thật sự đổi.
    { kind: 'questSettings', id: event.id, label: '', fields: settings ? drop(settings, ['eventId', 'updatedAt']) : { ...DEFAULT_QUEST_SETTINGS } },
  ];
  return {
    event,
    items: new Map(items.map((i) => [`${i.kind}:${i.id}`, i])),
    rates: ratesByTier(prizes) ? null : new Map(winRates(prizes).map((r) => [r.id, r.setPct])),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const pick = (from: Fields, keys: readonly string[]): Fields => Object.fromEntries(keys.map((k) => [k, from[k] ?? null]));

/** Không đường ghi nào của quản trị xoá dòng, nên chỉ có hai loại: mới tạo và đổi giá trị. */
function diff(before: Snapshot | null, after: Snapshot): WheelChange[] {
  const out: WheelChange[] = [];
  for (const [key, item] of after.items) {
    const old = before?.items.get(key);
    const head = { kind: item.kind, id: item.id, label: item.label };
    if (!old && item.kind !== 'questSettings') {
      const rate = item.kind === 'prize' ? after.rates?.get(item.id) : undefined;
      out.push({ ...head, before: null, after: { ...item.fields, ...(rate === undefined ? {} : { ratePct: rate }) } });
      continue;
    }
    const was: Fields = old ? old.fields : { ...DEFAULT_QUEST_SETTINGS };
    const keys = Object.keys(item.fields).filter((k) => !same(was[k], item.fields[k]));
    if (keys.length === 0) continue;
    const change = { ...head, before: pick(was, keys), after: pick(item.fields, keys) };
    if (item.kind === 'prize' && (keys.includes('weight') || keys.includes('isActive'))) {
      const [from, to] = [before?.rates?.get(item.id), after.rates?.get(item.id)];
      if (from !== undefined && to !== undefined) {
        change.before.ratePct = from;
        change.after.ratePct = to;
      }
    }
    out.push(change);
  }
  return out;
}

async function log(tx: Tx, meta: WheelAuditMeta, before: Snapshot | null, after: Snapshot): Promise<void> {
  const changes = diff(before, after);
  if (changes.length === 0) return;
  await tx.adminAuditLog.create({
    data: {
      actorId: meta.actorId,
      action: meta.action,
      targetType: WHEEL_AUDIT_TARGET,
      targetIds: [after.event.id],
      // Qua JSON để Date thành chuỗi ISO và bỏ undefined.
      payload: JSON.parse(JSON.stringify({ ...meta.extra, changes })) as Prisma.InputJsonObject,
    },
  });
}

/** CLI tạo sự kiện đã mở transaction và đưa thẳng `tx` vào service: ghi tiếp trong đó, không lồng transaction. */
function inTx<T>(db: PrismaService, work: (tx: Tx) => Promise<T>): Promise<T> {
  return typeof (db as Partial<PrismaService>).$transaction === 'function' ? db.$transaction((tx) => work(tx)) : work(db);
}

export interface WheelAuditMeta {
  actorId: string;
  action: WheelAuditAction;
  /** Ghi kèm vào payload, vd `source` khi chép. `work` được điền thêm vào đây; sổ đọc sau khi `work` xong. */
  extra?: Record<string, unknown>;
}

/**
 * Sửa một sự kiện đã có. Khoá dòng sự kiện trước khi đọc nên hai quản trị lưu cùng lúc nối đuôi nhau: giá trị "trước" luôn là bản thật sự bị thay.
 * NO KEY UPDATE: không chặn khoá ngoại của bảng con và không chặn lượt quay của khách. `work` nhận bản sự kiện đọc dưới khoá.
 */
export function auditedWheelUpdate<T>(db: PrismaService, eventId: string, meta: WheelAuditMeta, work: (tx: Tx, event: SeasonalEvent) => Promise<T>): Promise<T> {
  return inTx(db, async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "seasonal_events" WHERE "id" = ${eventId} FOR NO KEY UPDATE`;
    const before = await snapshot(tx, eventId);
    const out = await work(tx, before.event);
    await log(tx, meta, before, await snapshot(tx, eventId));
    return out;
  });
}

/** Tạo sự kiện mới: `work` trả sự kiện vừa tạo, sổ ghi toàn bộ giá trị ban đầu. */
export function auditedWheelCreate(db: PrismaService, meta: WheelAuditMeta, work: (tx: Tx) => Promise<SeasonalEvent>): Promise<SeasonalEvent> {
  return inTx(db, async (tx) => {
    const event = await work(tx);
    await log(tx, meta, null, await snapshot(tx, event.id));
    return event;
  });
}

export interface WheelHistoryItem {
  id: string;
  at: Date;
  actorId: string;
  /** null = tài khoản không còn, hoặc dòng do lệnh chạy ở máy chủ ghi. */
  by: string | null;
  action: string;
  source: { id: string; title: string } | null;
  changes: WheelChange[];
}

/** Lịch sử một sự kiện, mới nhất trước. `cursor` là id dòng cuối của trang trước. */
export async function wheelHistory(db: PrismaService, eventId: string, cursor?: string): Promise<{ items: WheelHistoryItem[]; nextCursor: string | null }> {
  if (!(await db.seasonalEvent.findUnique({ where: { id: eventId }, select: { id: true } }))) throw new NotFoundException('Không tìm thấy sự kiện.');
  const where = { targetType: WHEEL_AUDIT_TARGET, targetIds: { has: eventId } };
  const last = cursor ? await db.adminAuditLog.findFirst({ where: { ...where, id: cursor }, select: { id: true, createdAt: true } }) : null;
  if (cursor && !last) return { items: [], nextCursor: null };
  const rows = await db.adminAuditLog.findMany({
    where: last ? { ...where, OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: WHEEL_HISTORY_PAGE + 1,
  });
  const page = rows.slice(0, WHEEL_HISTORY_PAGE);
  const actors = page.length ? await db.user.findMany({ where: { id: { in: [...new Set(page.map((r) => r.actorId))] } }, select: { id: true, fullName: true } }) : [];
  const nameOf = new Map(actors.map((u) => [u.id, u.fullName]));
  return {
    items: page.map((r) => {
      const payload = r.payload as unknown as { changes?: WheelChange[]; source?: WheelHistoryItem['source'] };
      return { id: r.id, at: r.createdAt, actorId: r.actorId, by: nameOf.get(r.actorId) ?? null, action: r.action, source: payload.source ?? null, changes: payload.changes ?? [] };
    }),
    nextCursor: rows.length > WHEEL_HISTORY_PAGE ? page[page.length - 1]!.id : null,
  };
}
