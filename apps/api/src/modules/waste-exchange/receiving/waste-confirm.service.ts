import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, WasteActorRole, WasteCloseReason, WasteRequestStatus } from '@prisma/client';
import type {
  WasteConfirmLineInput,
  WasteConfirmRequest,
  WasteConfirmResultDTO,
  WasteCloseLostRequest,
  WasteMatchInput,
  WasteRejectRequest,
  WasteRejectResultDTO,
  WasteRequestAdminDetailDTO,
} from '@tubutree/shared-types';
import { WASTE_ONE_TAP_MAX_UNITS, WASTE_ONE_TAP_OVER_CAP_TEXT } from '@tubutree/shared-types';
import { assertActiveAdmin } from '../../../common/staff-access';
import { formatPoints } from '../../../common/format-points';
import { vnMonthKey } from '../../../common/vn-time';
import { PrismaService } from '../../../prisma/prisma.service';
import { AnalyticsEventsService } from '../../analytics/analytics-events.service';
import { RewardPointsService } from '../../wallet/reward-points.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { initialEcoImpact } from '../../game/game-profile';
import { WasteAccessService } from '../core/waste-access.service';
import { checkCaps, type WasteCapItem } from '../core/waste-caps';
import { readItemCapUsage } from '../core/waste-cap-usage';
import { WasteConfigService, type WasteConfigSnapshot } from '../core/waste-config.service';
import { WASTE_MESSAGES } from '../core/waste-messages';
import { writeWasteEvent, type WasteDeviceMeta } from '../core/waste-events';
import { WasteNotifierService } from '../core/waste-notifier.service';
import { WasteShipLockService } from '../core/waste-ship-lock.service';
import { WASTE_RECEIVED_CREDIT_KEY, WASTE_REQUEST_POINTS_MAX } from '../waste.constants';
import { lockWasteCustomer, lockWasteStaffCap } from '../waste-locks';
import { BULK_TEXT } from './waste-bulk-action';
import { hasOpenParcelForRequest } from './waste-open-parcel';
import { loadAdminRequestDetail } from './waste-admin-detail.mapper';
import { validateConfirmLines, validateCreditLines, type WasteCreditLine, type WasteCreditRate } from './waste-confirm-lines';
import { evaluateMatch, matchReasonText, type WasteMatchOutcome } from './waste-match';
import { incrementPointUsage, pointUsage, staffConfirmedToday } from './waste-quota';

export interface WasteStaffCall {
  callerUserId: string;
  requestId: string;
  route: 'DESK' | 'ADMIN';
  device: WasteDeviceMeta;
}

type StoredLine = { itemId: string; declaredQty: number; receivedQty: number | null; shortfallReason: string | null };
type StoredRequest = {
  id: string;
  code: string;
  pointId: string;
  status: WasteRequestStatus;
  confirmedByUserId: string | null;
  pointsAwarded: number | null;
  dropsAwarded: number | null;
  lines: StoredLine[];
};
const CONFIRM_INCLUDE = {
  lines: { include: { item: { select: { warehouseOnly: true } } } },
  user: { select: { id: true, phone: true, isBlocked: true } },
  order: { select: { status: true } },
} satisfies Prisma.WasteRequestInclude;
type WasteConfirmRow = Prisma.WasteRequestGetPayload<{ include: typeof CONFIRM_INCLUDE }>;
type TxResult = { replay: boolean; result: WasteConfirmResultDTO; userId: string; code: string; method: string; pointKind: string | null; lineCount: number };

const NOT_FOUND = 'Không tìm thấy mã';
const RETRY = 'Bạn thử lại nhé';
const DIFFERENT_FIGURES = 'Yêu cầu đã được xác nhận với số liệu khác';
const PARTNER_NOT_ACCEPTED = 'Điểm đại lý không xác nhận được món chỉ kho Tubu HCMC nhận. Từ chối yêu cầu hoặc chuyển khách tới kho.';
const PROGRAMME_OFF = 'Tính năng Đổi rác lấy quà đang tắt. Liên hệ quản trị viên.';
const ONE_TAP_NOT_RECEIVED = 'Yêu cầu chưa tới bước đếm ở kho, đếm ở màn chi tiết';
const ONE_TAP_NOT_DECLARED = 'Cộng điểm một chạm chỉ ghi đúng số khách khai';

/**
 * Luật của nút Cộng điểm một chạm (spec PO A6): chỉ kiện kho đã nhận (DROP_OFF còn mở chưa chắc khách đã tới), số nhận bằng số
 * khai, và tổng khai không quá WASTE_ONE_TAP_MAX_UNITS. Kiểm theo dòng đã lưu, không theo thân request.
 */
function assertOneTapAllowed(status: WasteRequestStatus, stored: ReadonlyArray<{ declaredQty: number }>, lines: ReadonlyArray<{ declaredQty: number; receivedQty: number }>) {
  if (status !== 'RECEIVED') throw new ConflictException(ONE_TAP_NOT_RECEIVED);
  if (lines.some((l) => l.receivedQty !== l.declaredQty)) throw new BadRequestException(ONE_TAP_NOT_DECLARED);
  if (stored.reduce((s, l) => s + l.declaredQty, 0) > WASTE_ONE_TAP_MAX_UNITS) throw new ConflictException(WASTE_ONE_TAP_OVER_CAP_TEXT);
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';
}

@Injectable()
export class WasteConfirmService {
  private readonly logger = new Logger(WasteConfirmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: WasteConfigService,
    private readonly access: WasteAccessService,
    private readonly rewards: RewardPointsService,
    private readonly systemConfig: SystemConfigService,
    private readonly notifier: WasteNotifierService,
    private readonly shipLock: WasteShipLockService,
    private readonly analytics: AnalyticsEventsService,
  ) {}

  /**
   * Cờ received_credit bật: số nhận có thể vượt số khai và có món khách không khai, nên trần ngày/tháng THEO MÓN (chủ chốt 05/12:
   * "bỏ trần" chỉ bỏ trần ĐIỂM) phải kiểm lại trên số nhận, cùng ngày/tháng với lúc giữ chỗ. Phiếu này bị bỏ khỏi phép đếm (không tự cộng vào chính nó).
   */
  private async assertItemCaps(
    tx: Prisma.TransactionClient,
    req: { id: string; userId: string; capDayKey: string; capMonthKey: string },
    lines: ReadonlyArray<{ itemId: string; declaredQty: number; receivedQty: number }>,
  ): Promise<void> {
    // Chỉ dòng nhận QUÁ số khai: phần khai đã qua kiểm trần lúc giữ chỗ (trần ngày chỉ kiểm ở DROP_OFF, các phiếu khác cùng ngày có thể đã làm số đã dùng vượt) nên nhận đúng số khai không bị từ chối.
    const over = lines.filter((l) => l.receivedQty > l.declaredQty);
    const ids = [...new Set(over.map((l) => l.itemId))];
    if (ids.length === 0) return;
    const rows = await tx.wasteItem.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unitLabel: true, dailyCapQty: true, monthlyCapQty: true } });
    const items = new Map<string, WasteCapItem>();
    for (const i of rows) items.set(i.id, { id: i.id, name: i.name, unitLabel: i.unitLabel, dailyCapQty: i.dailyCapQty ?? null, monthlyCapQty: i.monthlyCapQty ?? null });
    if (![...items.values()].some((i) => i.dailyCapQty !== null || i.monthlyCapQty !== null)) return;
    const usage = await readItemCapUsage(tx, req.userId, req.capDayKey, req.capMonthKey, req.id);
    const violations = checkCaps({
      lines: over.map((l) => ({ itemId: l.itemId, declaredQty: l.receivedQty })),
      items,
      usage: { ...usage, pointsMonth: 0, openCount: 0, pickupPendingCode: null },
      estimatedPoints: 0,
      monthlyCapPoints: 0,
      checkDay: true,
      skipMonthPoints: true,
    });
    const v = violations[0];
    if (!v || v.code === 'POINTS_MONTH_CAP') return;
    const item = items.get(v.itemId) as WasteCapItem;
    const text = v.code === 'ITEM_DAY_CAP' ? WASTE_MESSAGES.ITEM_DAY_CAP : WASTE_MESSAGES.ITEM_MONTH_CAP;
    throw new ConflictException(text(item.name, v.remaining, item.unitLabel));
  }

  async confirm(call: WasteStaffCall, body: WasteConfirmRequest): Promise<WasteConfirmResultDTO> {
    const id = call.requestId;
    const caller = call.callerUserId;
    // Everything that reads config or opens a second connection happens before the transaction holds a row lock and a connection.
    const cfg = await this.config.snapshot();
    const expiresAt = await this.rewards.expiresAt();
    const tankCap = await this.systemConfig.get<number>('game.tank_capacity', 500);
    const ecoImpact = await initialEcoImpact(this.systemConfig);
    const creditFlag = (await this.systemConfig.get<unknown>(WASTE_RECEIVED_CREDIT_KEY, false)) === true;
    const now = new Date();

    await this.assertCallerAccess(call, cfg);
    const pre = creditFlag ? await this.prisma.wasteRequest.findUnique({ where: { id }, select: { userId: true, method: true } }) : null;
    const creditUserId = pre?.method === 'DROP_OFF' ? pre.userId : null;

    let done: TxResult;
    try {
      done = await this.prisma.$transaction(async (tx): Promise<TxResult> => {
        // Khoá khách TRƯỚC dòng yêu cầu (cùng thứ tự với đường khách sửa/tạo phiếu, ngược lại hai bên khoá chéo nhau); cũng tuần tự hoá ghi điểm/hồ sơ game của khách.
        if (creditUserId !== null) await lockWasteCustomer(tx, creditUserId);
        const checked = await this.lockAndCheck(tx, call, body.match, 'CONFIRM', cfg);
        if (checked.replay) {
          const req = checked.req;
          if (!this.sameAsStored(req, caller, body.lines)) throw new ConflictException(DIFFERENT_FIGURES);
          return { replay: true, result: await this.storedResult(tx, req, caller, now, cfg), userId: req.userId, code: req.code, method: req.method, pointKind: null, lineCount: req.lines.length };
        }
        const { req, actorRole, pointKind, quota, m } = checked;

        if (body.receivedWeightGrams !== undefined && pointKind !== 'WAREHOUSE') {
          throw new BadRequestException('Chỉ kho Tubu mới ghi khối lượng cân');
        }
        const storedLines = req.lines.map((l) => ({
          id: l.id,
          itemId: l.itemId,
          declaredQty: l.declaredQty,
          unitsPerPoint: l.unitsPerPoint,
          pointsPerGroup: l.pointsPerGroup,
          dropsPerUnit: l.dropsPerUnit,
          gramsPerUnit: l.gramsPerUnit,
        }));
        const credit = creditUserId !== null && body.oneTap !== true;
        if (credit && req.userId !== creditUserId) throw new ConflictException(RETRY);
        let lines: WasteCreditLine[];
        if (credit) {
          const extraIds = [...new Set(body.lines.map((b) => b.itemId).filter((i) => !storedLines.some((s) => s.itemId === i)))];
          const creditable = new Map<string, WasteCreditRate>();
          if (extraIds.length > 0) {
            const items = await tx.wasteItem.findMany({
              where: { id: { in: extraIds }, status: 'ACTIVE', ...(pointKind === 'PARTNER' ? { warehouseOnly: false, pointLinks: { some: { pointId: req.pointId } } } : {}) },
              select: { id: true, code: true, name: true, unitLabel: true, unitsPerPoint: true, pointsPerGroup: true, dropsPerUnit: true, gramsPerUnit: true },
            });
            for (const i of items) {
              creditable.set(i.id, { itemId: i.id, itemCode: i.code, itemName: i.name, unitLabel: i.unitLabel, unitsPerPoint: i.unitsPerPoint, pointsPerGroup: i.pointsPerGroup, dropsPerUnit: i.dropsPerUnit, gramsPerUnit: i.gramsPerUnit });
            }
          }
          lines = validateCreditLines(storedLines, body.lines, creditable);
          await this.assertItemCaps(tx, req, lines);
          // Khách tự mang tới: cộng đủ theo số thực nhận, KHÔNG áp trần điểm tháng của khách (chủ chọn Bỏ trần 05/12). Trần xác nhận của nhân viên và hạn mức điểm đại lý vẫn giữ ở dưới.
        } else {
          lines = validateConfirmLines(storedLines, body.lines).map((l) => ({ ...l, newLine: null }));
        }
        if (body.oneTap === true) assertOneTapAllowed(req.status, req.lines, lines);
        // After the replay branch on purpose: a request completed before the rule keeps answering its retries.
        // Counted 0 is let through: nothing from the warehouse-only line reaches the partner point, and the customer keeps the other lines.
        if (pointKind === 'PARTNER') {
          const warehouseOnly = new Set(req.lines.filter((l) => l.item.warehouseOnly).map((l) => l.itemId));
          if (lines.some((l) => l.receivedQty > 0 && warehouseOnly.has(l.itemId))) throw new ConflictException(PARTNER_NOT_ACCEPTED);
        }
        const points = lines.reduce((s, l) => s + l.pointsAwarded, 0);
        const bonus = lines.reduce((s, l) => s + l.drops, 0);
        if (points > WASTE_REQUEST_POINTS_MAX) throw new BadRequestException('Số điểm của một yêu cầu không được vượt 2.000.000');
        if (!credit && points > req.estimatedPoints) {
          this.logger.error(`Yêu cầu ${req.code}: tính ra ${points} điểm, vượt ${req.estimatedPoints} điểm đã giữ`);
          throw new InternalServerErrorException('Số điểm tính ra vượt số điểm đã giữ, đã báo quản trị viên.');
        }

        await lockWasteStaffCap(tx, caller);
        const staffUsed = await staffConfirmedToday(tx, caller, now);
        if (staffUsed + points > cfg.staffDailyCapPoints) throw new ConflictException('Bạn đã chạm trần điểm xác nhận hôm nay');

        let pointUsed = 0;
        if (pointKind === 'PARTNER') {
          const monthKey = vnMonthKey(now);
          if (points > 0) {
            const newUsed = await incrementPointUsage(tx, req.pointId, monthKey, points, quota as number);
            if (newUsed === null) {
              const u = await pointUsage(tx, req.pointId, monthKey);
              throw new ConflictException(`Điểm đã hết hạn mức tháng, còn ${formatPoints(Math.max(0, (quota as number) - u.pointsUsed))} điểm`);
            }
            pointUsed = newUsed;
          } else {
            pointUsed = (await pointUsage(tx, req.pointId, monthKey)).pointsUsed;
          }
        }

        const allowed: WasteRequestStatus[] = req.method === 'DROP_OFF' ? ['OPEN'] : ['OPEN', 'IN_TRANSIT', 'RECEIVED'];
        const res = await tx.wasteRequest.updateMany({
          where: { id, status: { in: allowed }, ...(req.method === 'PICKUP' ? { orderId: req.orderId } : {}) },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            closedAt: now,
            confirmedByUserId: caller,
            pointsAwarded: points,
            dropsAwarded: bonus > 0 ? undefined : 0,
            ...(body.receivedWeightGrams !== undefined ? { receivedWeightGrams: body.receivedWeightGrams } : {}),
          },
        });
        if (res.count !== 1) throw new ConflictException(RETRY);
        for (const l of lines) {
          if (l.lineId === null) {
            const r = l.newLine as WasteCreditRate;
            await tx.wasteRequestLine.create({
              data: {
                requestId: id,
                itemId: l.itemId,
                itemCode: r.itemCode,
                itemName: r.itemName,
                unitLabel: r.unitLabel,
                unitsPerPoint: r.unitsPerPoint,
                pointsPerGroup: r.pointsPerGroup,
                dropsPerUnit: r.dropsPerUnit,
                gramsPerUnit: r.gramsPerUnit,
                declaredQty: 0,
                receivedQty: l.receivedQty,
                shortfallReason: null,
                pointsAwarded: l.pointsAwarded,
              },
            });
            continue;
          }
          await tx.wasteRequestLine.update({
            where: { id: l.lineId },
            data: { receivedQty: l.receivedQty, shortfallReason: l.shortfallReason, pointsAwarded: l.pointsAwarded },
          });
        }

        if (points > 0) {
          const ok = await this.rewards.grant(req.userId, points, `RECYCLE:${req.code}`, 'RECYCLE', req.id, tx, expiresAt);
          if (!ok) {
            this.logger.error(`Yêu cầu ${req.code}: không cộng được ${points} Điểm Xanh cho user ${req.userId}`);
            throw new InternalServerErrorException('Không cộng được Điểm Xanh, đã báo quản trị viên.');
          }
        }

        let dropsAwarded = 0;
        if (bonus > 0) {
          await tx.gameProfile.upsert({ where: { userId: req.userId }, create: { userId: req.userId, ecoImpact }, update: {} });
          const [row] = await tx.$queryRaw<{ totalSeeds: number }[]>`SELECT "totalSeeds" FROM "game_profiles" WHERE "userId" = ${req.userId} FOR UPDATE`;
          dropsAwarded = Math.max(0, Math.min(bonus, tankCap - Number(row?.totalSeeds ?? 0)));
          if (dropsAwarded > 0) {
            await tx.gameProfile.update({ where: { userId: req.userId }, data: { totalSeeds: { increment: dropsAwarded } } });
          }
          await tx.wasteRequest.update({ where: { id }, data: { dropsAwarded } });
        }

        await tx.wastePoint.update({ where: { id: req.pointId }, data: { lastConfirmedAt: now } });
        await writeWasteEvent(tx, {
          kind: 'REQUEST_CONFIRMED',
          actorUserId: caller,
          actorRole,
          requestId: id,
          pointId: req.pointId,
          meta: {
            route: call.route,
            device: call.device,
            matchBasis: m?.ok ? m.basis : null,
            subjectUserId: req.userId,
            staffUserId: caller,
            before: { status: req.status },
            after: { status: 'COMPLETED', pointsAwarded: points, dropsAwarded },
            lines: lines.map(({ itemId, declaredQty, receivedQty, shortfallReason }) => ({ itemId, declaredQty, receivedQty, shortfallReason })),
            receivedWeightGrams: body.receivedWeightGrams ?? null,
            oneTap: body.oneTap === true,
            ...(credit ? { receivedCredit: true } : {}),
          },
        });

        const result: WasteConfirmResultDTO = {
          requestId: id,
          code: req.code,
          status: 'COMPLETED',
          pointsAwarded: points,
          dropsAwarded,
          quota: pointKind === 'PARTNER' ? { limit: quota as number, used: pointUsed, remaining: Math.max(0, (quota as number) - pointUsed) } : null,
          staffDailyCapRemaining: Math.max(0, cfg.staffDailyCapPoints - staffUsed - points),
        };
        return { replay: false, result, userId: req.userId, code: req.code, method: req.method, pointKind, lineCount: lines.length };
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const again = await this.prisma.wasteRequest.findUnique({ where: { id }, include: { lines: true } });
      if (again && again.status === 'COMPLETED' && this.sameAsStored(again, caller, body.lines)) {
        return this.storedResult(this.prisma, again, caller, now, cfg);
      }
      throw new ConflictException(RETRY);
    }

    if (!done.replay) {
      // Số "đã nhận rác thật" của phễu Đổi rác chỉ đến từ đây (kho/quầy/admin xác nhận), client không tự ghi được. Best-effort, ngoài giao dịch.
      await this.analytics.recordBestEffort({
        eventName: 'recycle_confirmed',
        userId: done.userId,
        platform: 'system',
        props: {
          requestId: id,
          code: done.code,
          method: done.method,
          route: call.route,
          pointKind: done.pointKind,
          pointsAwarded: done.result.pointsAwarded,
          dropsAwarded: done.result.dropsAwarded,
          lineCount: done.lineCount,
        },
      });
      try {
        await this.notifier.pointsCredited(done.userId, { id, code: done.code }, done.result.pointsAwarded, done.result.dropsAwarded);
      } catch (e) {
        this.logger.warn(`Không gửi được tin cộng điểm của ${done.code}: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        await this.shipLock.evaluateAndLock(done.userId, { shortfallLockPct: cfg.shortfallLockPct, shortfallLockStreak: cfg.shortfallLockStreak });
      } catch (e) {
        this.logger.warn(`Không đánh giá được khoá gửi của user ${done.userId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return done.result;
  }

  async reject(call: WasteStaffCall, body: WasteRejectRequest): Promise<WasteRejectResultDTO> {
    const id = call.requestId;
    const caller = call.callerUserId;
    const cfg = await this.config.snapshot();
    const now = new Date();
    await this.assertCallerAccess(call, cfg);

    const done = await this.prisma.$transaction(async (tx) => {
      const checked = await this.lockAndCheck(tx, call, body.match, 'REJECT', cfg);
      const stored = (r: WasteConfirmRow): WasteRejectResultDTO => ({ requestId: r.id, code: r.code, status: 'REJECTED' });
      if (checked.replay) {
        const r = checked.req;
        if (r.confirmedByUserId !== caller || r.rejectionReason !== body.rejectionReason) throw new ConflictException('Yêu cầu đã bị từ chối');
        return { replay: true, result: stored(r), userId: r.userId, code: r.code, method: r.method, reason: body.rejectionReason };
      }
      const { req, actorRole, m } = checked;

      const note = body.rejectionNote?.trim() || null;
      if (body.rejectionReason === 'OTHER' && !note) throw new BadRequestException('Lý do Khác cần ghi chú');

      const allowed: WasteRequestStatus[] = req.method === 'DROP_OFF' ? ['OPEN'] : ['OPEN', 'IN_TRANSIT', 'RECEIVED'];
      const res = await tx.wasteRequest.updateMany({
        where: { id, status: { in: allowed }, ...(req.method === 'PICKUP' ? { orderId: req.orderId } : {}) },
        data: { status: 'REJECTED', closedAt: now, rejectionReason: body.rejectionReason, rejectionNote: note, confirmedByUserId: caller },
      });
      if (res.count !== 1) throw new ConflictException(RETRY);

      await writeWasteEvent(tx, {
        kind: 'REQUEST_REJECTED',
        actorUserId: caller,
        actorRole,
        requestId: id,
        pointId: req.pointId,
        meta: {
          route: call.route,
          device: call.device,
          matchBasis: m?.ok ? m.basis : null,
          rejectionReason: body.rejectionReason,
          rejectionNote: note,
          subjectUserId: req.userId,
          staffUserId: caller,
          before: { status: req.status },
          after: { status: 'REJECTED' },
        },
      });
      return { replay: false, result: stored(req), userId: req.userId, code: req.code, method: req.method, reason: body.rejectionReason };
    });

    if (!done.replay) {
      try {
        await this.notifier.requestRejected(done.userId, { id, code: done.code }, done.reason);
      } catch (e) {
        this.logger.warn(`Không gửi được tin từ chối của ${done.code}: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (done.method === 'MAIL_IN' || done.method === 'PICKUP' || done.method === 'HOME_PICKUP') {
        try {
          await this.shipLock.evaluateAndLock(done.userId, { shortfallLockPct: cfg.shortfallLockPct, shortfallLockStreak: cfg.shortfallLockStreak });
        } catch (e) {
          this.logger.warn(`Không đánh giá được khoá gửi của user ${done.userId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    return done.result;
  }

  async closeLost(adminUserId: string, requestId: string, body: WasteCloseLostRequest): Promise<WasteRequestAdminDetailDTO> {
    await assertActiveAdmin(this.prisma, adminUserId);
    const now = new Date();

    const done = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "waste_requests" WHERE "id" = ${requestId} FOR UPDATE`;
      const req = await tx.wasteRequest.findUnique({
        where: { id: requestId },
        select: { id: true, code: true, userId: true, method: true, status: true, orderId: true, pointId: true, trackingNorm: true },
      });
      if (!req) throw new NotFoundException(NOT_FOUND);

      const closeReason: WasteCloseReason | null =
        (req.method === 'MAIL_IN' || req.method === 'HOME_PICKUP') && req.status === 'IN_TRANSIT'
          ? 'LOST'
          : (req.method === 'MAIL_IN' || req.method === 'PICKUP' || req.method === 'HOME_PICKUP') && req.status === 'RECEIVED'
            ? 'LOST_AT_WAREHOUSE'
            : null;
      if (!closeReason) throw new ConflictException('Yêu cầu này không đóng vì thất lạc được');
      // Cùng rào với đóng hàng loạt: còn kiện «hàng không rõ chủ» mở của yêu cầu này thì kiện đang ở kho, báo khách "thất lạc" là sai.
      if (await hasOpenParcelForRequest(tx, req)) throw new ConflictException(BULK_TEXT.OPEN_UNMATCHED_PARCEL);

      const res = await tx.wasteRequest.updateMany({
        where: { id: requestId, status: req.status, method: req.method, ...(req.method === 'PICKUP' ? { orderId: req.orderId } : {}) },
        data: { status: 'EXPIRED', closedAt: now, closeReason },
      });
      if (res.count !== 1) throw new ConflictException(RETRY);

      await writeWasteEvent(tx, {
        kind: 'REQUEST_CLOSED_LOST',
        actorUserId: adminUserId,
        actorRole: 'ADMIN',
        requestId,
        pointId: req.pointId,
        meta: {
          reason: body.reason,
          closeReason,
          subjectUserId: req.userId,
          before: { status: req.status },
          after: { status: 'EXPIRED', closeReason },
        },
      });
      return { userId: req.userId, code: req.code, closeReason };
    });

    try {
      await this.notifier.requestExpired(done.userId, { id: requestId, code: done.code }, done.closeReason, now);
    } catch (e) {
      this.logger.warn(`Không gửi được tin đóng thất lạc của ${done.code}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return loadAdminRequestDetail(this.prisma, this.access, requestId, true);
  }

  /** The permission re-read before the transaction holds a row lock and a connection; the transaction repeats it under the lock. */
  private async assertCallerAccess(call: WasteStaffCall, cfg: Pick<WasteConfigSnapshot, 'enabled'>): Promise<void> {
    if (call.route === 'DESK') {
      const pre = await this.prisma.wasteRequest.findUnique({ where: { id: call.requestId }, select: { pointId: true } });
      if (!pre) throw new NotFoundException(NOT_FOUND);
      await this.access.assertPointAccess(call.callerUserId, pre.pointId, { programmeEnabled: cfg.enabled });
    } else {
      await this.access.assertWarehouseActor(call.callerUserId);
    }
  }

  /** Steps 1 to 4 shared by confirm and reject so the two cannot drift: row lock, replay detection, point, status and match rules, bans. */
  private async lockAndCheck(
    tx: Prisma.TransactionClient,
    call: WasteStaffCall,
    match: WasteMatchInput | undefined,
    mode: 'CONFIRM' | 'REJECT',
    cfg: WasteConfigSnapshot,
  ): Promise<
    | { replay: true; req: WasteConfirmRow }
    | { replay: false; req: WasteConfirmRow; actorRole: WasteActorRole; pointKind: 'PARTNER' | 'WAREHOUSE'; quota: number | null; m: WasteMatchOutcome | undefined }
  > {
    const id = call.requestId;
    const caller = call.callerUserId;
    await tx.$queryRaw`SELECT "id" FROM "waste_requests" WHERE "id" = ${id} FOR UPDATE`;
    const req = await tx.wasteRequest.findUnique({ where: { id }, include: CONFIRM_INCLUDE });
    if (!req) throw new NotFoundException(NOT_FOUND);

    if (req.status === (mode === 'CONFIRM' ? 'COMPLETED' : 'REJECTED')) return { replay: true, req };

    let actorRole: WasteActorRole;
    let callerPhone: string | null;
    let pointKind: 'PARTNER' | 'WAREHOUSE';
    let quota: number | null;
    if (call.route === 'DESK') {
      const access = await this.access.assertPointAccess(caller, req.pointId, { programmeEnabled: cfg.enabled, db: tx });
      actorRole = access.actorRole;
      callerPhone = access.caller.phone;
      pointKind = access.kind === 'WAREHOUSE' ? 'WAREHOUSE' : 'PARTNER';
      quota = access.monthlyQuotaPoints;
    } else {
      const staff = await this.access.assertWarehouseActor(caller, tx);
      const wh = await this.access.warehousePoint(tx);
      if (req.pointId !== wh?.id) throw new ConflictException('Yêu cầu này không xác nhận ở kho');
      actorRole = staff.role;
      callerPhone = staff.phone;
      pointKind = 'WAREHOUSE';
      quota = null;
    }

    let m: WasteMatchOutcome | undefined;
    if (req.method === 'DROP_OFF') {
      if (mode === 'CONFIRM' && !cfg.enabled) throw new ForbiddenException(PROGRAMME_OFF);
      if (req.status !== 'OPEN') throw new ConflictException('Yêu cầu không ở trạng thái xác nhận được');
    } else {
      if (!['OPEN', 'IN_TRANSIT', 'RECEIVED'].includes(req.status) || pointKind !== 'WAREHOUSE') {
        throw new ConflictException('Yêu cầu không ở trạng thái xác nhận được');
      }
      if (req.method === 'PICKUP' && (!req.orderId || !req.order || !['DELIVERED', 'RETURNED'].includes(req.order.status))) {
        throw new ConflictException('Đơn gắn kèm chưa giao xong, chưa xác nhận được');
      }
      if (req.status !== 'RECEIVED') {
        m = await evaluateMatch(tx, req, match);
        if (!m.ok) {
          throw new ConflictException(
            `Căn cứ đối chiếu không hợp lệ: ${matchReasonText(m.reason)}. Dùng Nhận kiện để đưa kiện vào hàng không rõ chủ.`,
          );
        }
      }
    }

    if (caller === req.userId || (callerPhone && callerPhone === req.user.phone)) {
      throw new ForbiddenException('Bạn không thể xác nhận yêu cầu này');
    }
    if (pointKind === 'PARTNER') {
      const colleague = await tx.wastePointStaff.count({ where: { pointId: req.pointId, userId: req.userId, isActive: true } });
      if (colleague > 0) throw new ForbiddenException('Bạn không thể xác nhận yêu cầu này');
    }
    if (mode === 'CONFIRM') {
      const flags = await tx.wasteUserFlags.findUnique({ where: { userId: req.userId }, select: { blockedAt: true } });
      if (req.user.isBlocked || flags?.blockedAt) {
        throw new ConflictException(
          actorRole === 'POINT_STAFF' ? 'Yêu cầu này đang chờ Tubu xử lý, chưa xác nhận được tại điểm' : 'Khách đang bị khoá, không cộng điểm được',
        );
      }
    }
    return { replay: false, req, actorRole, pointKind, quota, m };
  }

  /** declaredQty and receivedWeightGrams are ignored on purpose: a retry after the customer edited or the scale changed is still a replay. */
  private sameAsStored(req: StoredRequest, caller: string, sent: ReadonlyArray<WasteConfirmLineInput>): boolean {
    const known = new Set(req.lines.map((l) => l.itemId));
    // Món kho thêm mà đếm 0 không thành dòng, nên lần gửi lại vẫn mang nó.
    const body = sent.filter((b) => known.has(b.itemId) || b.declaredQty !== 0 || b.receivedQty !== 0);
    if (req.confirmedByUserId !== caller || body.length !== req.lines.length) return false;
    const byItem = new Map<string, WasteConfirmLineInput>();
    for (const b of body) {
      if (byItem.has(b.itemId)) return false;
      byItem.set(b.itemId, b);
    }
    return req.lines.every((s) => {
      const b = byItem.get(s.itemId);
      if (!b || b.receivedQty !== s.receivedQty) return false;
      const full = b.receivedQty >= s.declaredQty;
      return (full ? null : (b.shortfallReason ?? null)) === (s.shortfallReason ?? null);
    });
  }

  private async storedResult(
    db: Prisma.TransactionClient,
    req: StoredRequest,
    caller: string,
    now: Date,
    cfg: Pick<WasteConfigSnapshot, 'staffDailyCapPoints'>,
  ): Promise<WasteConfirmResultDTO> {
    const p = await db.wastePoint.findUnique({ where: { id: req.pointId }, select: { kind: true, monthlyQuotaPoints: true } });
    let quota: WasteConfirmResultDTO['quota'] = null;
    if (p?.kind === 'PARTNER' && p.monthlyQuotaPoints !== null) {
      const u = await pointUsage(db, req.pointId, vnMonthKey(now));
      quota = { limit: p.monthlyQuotaPoints, used: u.pointsUsed, remaining: Math.max(0, p.monthlyQuotaPoints - u.pointsUsed) };
    }
    return {
      requestId: req.id,
      code: req.code,
      status: 'COMPLETED',
      pointsAwarded: req.pointsAwarded ?? 0,
      dropsAwarded: req.dropsAwarded ?? 0,
      quota,
      staffDailyCapRemaining: Math.max(0, cfg.staffDailyCapPoints - (await staffConfirmedToday(db, caller, now))),
    };
  }
}
