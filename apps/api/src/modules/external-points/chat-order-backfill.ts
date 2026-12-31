import type { Prisma } from '@prisma/client';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { startOfVnMonth, vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import type { PancakeClient } from '../integrations/pancake/pancake.client';
import type { SystemConfigService } from '../system-config/system-config.service';
import {
  advisoryPhoneLock,
  chatMonthPoints,
  creatorIsReceiver,
  creatorMonthPoints,
  phoneBelongsToStaff,
  phoneHolderId,
  resolveMemberByPhone,
} from './external-chat.claim';
import { loadChatConfig, loadStaffMap } from './external-chat.config';
import { chatCarrierOk, creatorStaffUserId, evaluateChatClaim, holdUntilOf, releaseAtOf } from './external-chat.rules';
import { DEFAULT_ORDER_SOURCE_MAP, ORDER_SOURCE_MAP_KEY, resolveOrderSourceMap } from './external-order.config';
import { ingestExternalOrder } from './external-order.ingest';
import {
  buyerPhone,
  classifyPancakeOrder,
  deliveredAt,
  externalStatusOf,
  extractTrackingCodes,
  goodsValue,
  marketplaceOrderIdCode,
  pancakeCreatorId,
  pancakeCreatorRefs,
  pancakeTime,
} from './external-order.mapper';

type Data = Record<string, unknown>;
type Config = Pick<SystemConfigService, 'get'>;

const PAGE_SIZE = 50;
const MAX_PAGES = 200;
const REST_MS = 700;
const GET_TIMEOUT_MS = 30_000;
const TX = { timeout: 30_000, maxWait: 10_000 };

const idOf = (o: Data): string => String(o['id'] ?? '');
const inc = (o: Record<string, number>, k: string) => void (o[k] = (o[k] ?? 0) + 1);

/** Kéo mọi đơn của một nguồn đã cập nhật từ `since`, nghỉ giữa các trang. Chạm trần trang thì ném: danh sách cụt trông giống danh sách đủ. */
export async function pullSourceOrders(
  client: Pick<PancakeClient, 'listUpdatedOrders'>,
  source: string,
  since: Date,
  rest: () => Promise<unknown> = () => new Promise((r) => setTimeout(r, REST_MS)),
): Promise<Data[]> {
  const byId = new Map<string, Data>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await rest();
    const list = (await client.listUpdatedOrders({
      sinceEpochSec: Math.floor(since.getTime() / 1000),
      orderSources: [source],
      page,
      pageSize: PAGE_SIZE,
      timeoutMs: GET_TIMEOUT_MS,
    })) as unknown as Data[];
    for (const o of list) if (idOf(o)) byId.set(idOf(o), o);
    if (list.length < PAGE_SIZE) return [...byId.values()];
  }
  throw new Error(`Quá ${MAX_PAGES} trang, danh sách có thể thiếu: thu hẹp --since`);
}

export type SkipReason = 'DON_APP' | 'DA_LUU' | 'KHONG_PHAI_DON_CHAT_DA_KHAI' | 'THIEU_NGAY_TAO' | 'TRUOC_MOC';

/** Đơn cần nạp, cũ trước mới sau. Đơn đã có dòng thì bỏ hẳn: webhook và lượt kéo thường lo việc cập nhật. */
export async function selectMissingChatOrders(
  prisma: PrismaService,
  config: Config,
  orders: Data[],
  since: Date,
): Promise<{ missing: Data[]; skipped: Partial<Record<SkipReason, number>> }> {
  const map = resolveOrderSourceMap(await config.get<unknown>(ORDER_SOURCE_MAP_KEY, DEFAULT_ORDER_SOURCE_MAP));
  const { externalSince } = await loadChatConfig(config);
  const from = externalSince && externalSince > since ? externalSince : since;
  const ids = orders.map(idOf);
  const [stored, linked] = await Promise.all([
    prisma.externalOrder.findMany({ where: { pancakeOrderId: { in: ids } }, select: { pancakeOrderId: true } }),
    prisma.order.findMany({ where: { pancakeOrderId: { in: ids }, ...INCLUDE_DELETED }, select: { pancakeOrderId: true } }),
  ]);
  const have = new Set(stored.map((r) => r.pancakeOrderId));
  const app = new Set(linked.map((r) => r.pancakeOrderId));

  const skipReason = (o: Data): SkipReason | null => {
    const kind = classifyPancakeOrder(o, map).kind;
    if (kind === 'APP' || app.has(idOf(o))) return 'DON_APP';
    if (have.has(idOf(o))) return 'DA_LUU';
    if (kind !== 'CHAT') return 'KHONG_PHAI_DON_CHAT_DA_KHAI';
    const at = pancakeTime(o['inserted_at']);
    // Thiếu ngày tạo thì luật tuổi đơn lấy lúc nạp làm ngày tạo, đơn cũ nào cũng lọt.
    if (!at) return 'THIEU_NGAY_TAO';
    return at < from ? 'TRUOC_MOC' : null;
  };

  const skipped: Partial<Record<SkipReason, number>> = {};
  const missing = orders.filter((o) => {
    const why = skipReason(o);
    if (why) skipped[why] = (skipped[why] ?? 0) + 1;
    return why === null;
  });
  const time = (o: Data) => pancakeTime(o['inserted_at'])!.getTime();
  return { missing: missing.sort((a, b) => time(a) - time(b)), skipped };
}

export interface PointsEstimate {
  /** Khoá: PENDING hay REVIEW, kèm có thành viên hay chưa. */
  groups: Record<string, { orders: number; points: number }>;
  skipped: Record<string, number>;
  /** Mã các đơn được tính trong `groups`. */
  claimable: string[];
  /** Mã các đơn chưa có thành viên mà hạn giữ (giao + chờ + giữ) đã qua: nạp vào là claim hết hiệu lực luôn, không tạo lại được. */
  expired: string[];
  /** Ngày VN mà điểm giữ đầu tiên hết hạn. */
  firstHoldEnds: string | null;
}

const CRON_STATUSES: readonly string[] = ['OPEN', 'DELIVERED', 'PARTIAL_RETURN'];

/** Bộ lọc SQL của `backfillChatClaims`, chạy trước `evaluateChatClaim`: đơn không qua thì không bao giờ có claim dù đủ mọi luật khác. */
function cronPicksUp(o: Data, requireCarrier: boolean): boolean {
  const { status, pancakeStatus } = externalStatusOf(o);
  if (!CRON_STATUSES.includes(status)) return false;
  // Cùng cách ingestExternalOrder chọn `trackingCode` cho đơn chat.
  const internalId = marketplaceOrderIdCode(o);
  return !requireCarrier || pancakeStatus === 16 || extractTrackingCodes(o).some((c) => c !== internalId);
}

/** Đơn sẽ nạp: bỏ đơn đã quá hạn giữ điểm, đơn được điểm đứng trước để `--limit` nhỏ vẫn thử được cả đường tạo claim. */
export function ordersToStore(missing: Data[], est: Pick<PointsEstimate, 'claimable' | 'expired'>): Data[] {
  const expired = new Set(est.expired);
  const claimable = new Set(est.claimable);
  const rank = (o: Data) => (claimable.has(idOf(o)) ? 0 : 1);
  return missing.filter((o) => !expired.has(idOf(o))).sort((a, b) => rank(a) - rank(b));
}

/**
 * Điểm mà cron sẽ tạo nếu nạp các đơn này lúc `now`. Mọi claim đều tính vào trần của THÁNG CHẠY LỆNH, nên cộng dồn theo SĐT và theo người tạo,
 * theo thứ tự cron xét (nạp sau xét trước). Chỉ đọc.
 */
export async function estimateChatPoints(prisma: PrismaService, config: Config, missing: Data[], now: Date): Promise<PointsEstimate> {
  const cfg = await loadChatConfig(config);
  const staffMap = await loadStaffMap(config);
  const verify = { now, maxDays: cfg.phoneVerifiedMaxDays };
  const since = startOfVnMonth(now);
  const month = new Map<string, number>();
  const byCreator = new Map<string, number>();
  const out: PointsEstimate = { groups: {}, skipped: {}, claimable: [], expired: [], firstHoldEnds: null };
  for (const o of [...missing].reverse()) {
    const phone = buyerPhone(o);
    const member = phone ? await resolveMemberByPhone(prisma, phone, verify) : null;
    const holder = member?.id ?? (phone ? await phoneHolderId(prisma, phone) : null);
    const who = holder ?? phone ?? '';
    if (!month.has(who)) month.set(who, phone ? await chatMonthPoints(prisma, { phone, userId: holder, since }) : 0);
    const creator = pancakeCreatorId(o);
    if (creator && !byCreator.has(creator)) byCreator.set(creator, await creatorMonthPoints(prisma, { creatorRef: creator, since }));
    const { status, pancakeStatus } = externalStatusOf(o);
    const d = evaluateChatClaim({
      now,
      cfg,
      order: {
        status,
        pancakeStatus,
        hasExtendCode: chatCarrierOk(o, null),
        hasTrackingCode: extractTrackingCodes(o).length > 0,
        goodsValue: goodsValue(o),
        insertedAt: pancakeTime(o['inserted_at'])!,
        phone,
      },
      member,
      phoneIsStaff: phone ? await phoneBelongsToStaff(prisma, phone) : false,
      monthPoints: month.get(who)!,
      creatorIsMember: await creatorIsReceiver(prisma, creatorStaffUserId(pancakeCreatorRefs(o), staffMap), member?.id ?? null, phone),
      creatorMonthPoints: creator ? byCreator.get(creator)! : null,
    });
    if (d.kind === 'SKIP') {
      inc(out.skipped, d.reason);
      continue;
    }
    if (!cronPicksUp(o, cfg.requireCarrier)) {
      inc(out.skipped, 'CRON_KHONG_XET');
      continue;
    }
    // Thiếu lịch sử trạng thái thì lúc nạp ngày giao lấy `updated_at`: xem storeMissingChatOrders.
    const delivered = !member && status === 'DELIVERED' ? (deliveredAt(o) ?? pancakeTime(o['updated_at'])) : null;
    const holdEnds = delivered ? holdUntilOf(releaseAtOf(delivered, cfg), cfg) : null;
    if (holdEnds && holdEnds <= now) {
      out.expired.push(idOf(o));
      continue;
    }
    if (holdEnds && (!out.firstHoldEnds || vnDateKey(holdEnds) < out.firstHoldEnds)) out.firstHoldEnds = vnDateKey(holdEnds);
    out.claimable.push(idOf(o));
    const g= (out.groups[`${d.state} ${member ? 'có thành viên' : 'chưa có thành viên'}`] ??= { orders: 0, points: 0 });
    g.orders++;
    g.points += d.points;
    month.set(who, month.get(who)! + d.points);
    if (creator && d.state === 'PENDING') byCreator.set(creator, byCreator.get(creator)! + d.points);
  }
  return out;
}

export interface JournalLine {
  pancakeOrderId: string;
  rowId: string;
  /** Mốc lúc nạp: hoàn tác chỉ xoá dòng còn đúng mốc này. */
  pancakeUpdatedAt: string | null;
}

class AlreadyStored extends Error {}

/**
 * Nạp từng đơn bằng `ingestExternalOrder`, mỗi đơn một giao dịch. Chỉ TẠO dòng: webhook chen vào tạo trước thì quay lui, để webhook giữ quyền cập
 * nhật (cập nhật ở đây sẽ đổi trạng thái đơn mà claim không biết). `journal` chạy trước commit nên nhật ký có thể thừa dòng, không bao giờ thiếu.
 * Không tạo claim, không cộng điểm: cron `backfillChatClaims` quyết theo luật hiện hành.
 */
export async function storeMissingChatOrders(
  prisma: PrismaService,
  config: Config,
  missing: Data[],
  journal: (line: JournalLine) => void,
): Promise<{ created: number; alreadyStored: number; failed: Record<string, number> }> {
  const map = resolveOrderSourceMap(await config.get<unknown>(ORDER_SOURCE_MAP_KEY, DEFAULT_ORDER_SOURCE_MAP));
  const out = { created: 0, alreadyStored: 0, failed: {} as Record<string, number> };
  for (const o of missing) {
    const pancakeOrderId = idOf(o);
    try {
      await prisma.$transaction(async (tx) => {
        if (await tx.order.findFirst({ where: { pancakeOrderId, ...INCLUDE_DELETED }, select: { id: true } })) throw new AlreadyStored();
        const createOnly = {
          externalOrder: {
            createMany: async (args: Prisma.ExternalOrderCreateManyArgs) => {
              const res = await tx.externalOrder.createMany(args);
              if (res.count === 0) throw new AlreadyStored();
              return res;
            },
          },
        } as unknown as Parameters<typeof ingestExternalOrder>[0];
        // `updated_at` thay cho giờ chạy: đơn đã giao mà thiếu lịch sử trạng thái không bị coi là vừa giao hôm nay.
        const res = await ingestExternalOrder(createOnly, o, map, pancakeTime(o['updated_at']) ?? new Date());
        if (res.kind !== 'CHAT') throw new Error('Đơn không còn là đơn chat');
        const row = await tx.externalOrder.findUniqueOrThrow({ where: { pancakeOrderId }, select: { id: true, pancakeUpdatedAt: true } });
        journal({ pancakeOrderId, rowId: row.id, pancakeUpdatedAt: row.pancakeUpdatedAt?.toISOString() ?? null });
      }, TX);
      out.created++;
    } catch (err) {
      if (err instanceof AlreadyStored) out.alreadyStored++;
      else inc(out.failed, err instanceof Error ? err.name : 'Error');
    }
  }
  return out;
}

export type UndoKeep = 'KHONG_CON_DONG' | 'DON_DA_DOI' | 'YEU_CAU_DIEM_DA_XU_LY' | 'CO_LAN_GUI_MA';

const UNTOUCHED_STATES: readonly string[] = ['PENDING', 'REVIEW', 'HELD_NO_MEMBER'];

/**
 * Hoàn tác một nhật ký. Chỉ xoá đơn chưa đổi từ lúc nạp mà claim (nếu có) do máy tạo, chưa ai nhận, chưa ai duyệt, chưa cộng. Còn lại giữ nguyên và trả
 * về để người xử lý ở màn Đơn ngoài app. Xoá claim chứ không VOID: claim VOID chặn việc tạo lại mãi mãi. `backup` nhận bản sao trước khi xoá.
 */
export async function undoChatOrderBackfill(
  prisma: PrismaService,
  lines: readonly JournalLine[],
  backup: (removed: unknown) => void,
): Promise<{ removed: number; kept: { reason: UndoKeep; claimId: string | null; points: number }[] }> {
  const kept: { reason: UndoKeep; claimId: string | null; points: number }[] = [];
  let removed = 0;
  for (const line of lines) {
    const keep = await prisma.$transaction(async (tx) => {
      const gone = { reason: 'KHONG_CON_DONG' as UndoKeep, claimId: null, points: 0 };
      const head = await tx.externalOrder.findUnique({ where: { id: line.rowId }, select: { phone: true, claim: { select: { orderPhone: true } } } });
      if (!head) return gone;
      // Cùng thứ tự khoá với đường tạo, liên kết và cộng: SĐT (theo chữ), đơn, claim.
      const phones = [head.phone, head.claim?.orderPhone].filter((p): p is string => !!p);
      for (const p of [...new Set(phones)].sort()) await advisoryPhoneLock(tx, p);
      await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ${line.rowId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "externalOrderId" = ${line.rowId} FOR UPDATE`;
      const order = await tx.externalOrder.findUnique({ where: { id: line.rowId }, include: { claim: true } });
      if (!order) return gone;
      const claim = order.claim;
      const stay = (reason: UndoKeep) => ({ reason, claimId: claim?.id ?? null, points: claim?.points ?? 0 });
      if (claim && (claim.userId || claim.decidedById || claim.pointsTxId || !UNTOUCHED_STATES.includes(claim.state))) return stay('YEU_CAU_DIEM_DA_XU_LY');
      if ((order.pancakeUpdatedAt?.toISOString() ?? null) !== line.pancakeUpdatedAt) return stay('DON_DA_DOI');
      if (await tx.externalClaimAttempt.findFirst({ where: { externalOrderId: order.id }, select: { id: true } })) return stay('CO_LAN_GUI_MA');
      const events = claim ? await tx.externalClaimEvent.findMany({ where: { claimId: claim.id } }) : [];
      backup({ ...line, claim: claim ? { ...claim, orderPhone: null } : null, events });
      if (claim) {
        await tx.externalClaimEvent.deleteMany({ where: { claimId: claim.id } });
        await tx.externalPointsClaim.delete({ where: { id: claim.id } });
      }
      await tx.externalOrder.delete({ where: { id: order.id } });
      return null;
    }, TX);
    if (keep) kept.push(keep);
    else removed++;
  }
  return { removed, kept };
}
