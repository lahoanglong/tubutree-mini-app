import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AdminExternalPhotoClaimListResponse,
  AdminExternalPhotoClaimPhotosResponse,
  AdminExternalPhotoClaimRow,
  ApproveExternalPhotoClaimBody,
  ApproveExternalPhotoClaimResponse,
  ExternalPhotoChannel,
  ExternalPhotoClaimState,
  ExternalPhotoVoidCode,
  SubmitExternalPhotoClaimResponse,
} from '@tubutree/shared-types';
import { formatPoints } from '../../common/format-points';
import { parseTypedVnPhone } from '../../common/phone';
import { safeErrorText } from '../../common/prisma-log-safe';
import { isSignedInUser } from '../../common/real-user';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { pointsExpiryFrom } from '../loyalty/points-expiry-date';
import { applyPointsDelta } from '../loyalty/points-ledger';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { canonicalUserId, recordClaimEvent } from './external-claim-audit';
import { GUEST_CLAIM_OFF_MESSAGE, loadClaimConfig, loadGuestClaimEnabled, loadGuestMaskedPhotoEnabled } from './external-claim.config';
import { advisoryPhoneLock } from './external-chat.claim';
import { linkableMemberPhone } from './external-chat.rules';
import { maskPhoneKeepLast3 } from '../../common/mask-pii';
import { findExternalOrderByCode, GUEST_PHONE_MESSAGE, guestSubject, rejectionOf } from './external-claim.service';
import { normalizeTrackingCode } from './external-order.mapper';
import { orderPhoneVisibleDigits } from './order-phone-match';
import { maskClaimCode } from './external-points-rate';
import {
  checkPhotoPoints,
  isPhotoChannel,
  lockPhotoCodes,
  photoClaimTakesCode,
  photoCodesOf,
  PHOTO_DAILY_MAX,
  PHOTO_LEDGER_REASON_PREFIX,
  PHOTO_LEDGER_REF_TYPE,
  PHOTO_OPEN_MAX,
  PHOTO_REVIEW_GLOBAL_MAX,
  PHOTO_VOID_DETAIL,
  photoLookupUrl,
  photoPointsLimits,
} from './external-photo-claim.rules';

type Tx = Prisma.TransactionClient;

/** Yêu cầu ảnh còn hiệu lực (khớp partial unique "external_photo_claims_code_open_key"). */
const OPEN_STATES: ExternalPhotoClaimState[] = ['REVIEW', 'HELD', 'CREDITED'];
/** Claim tự động (đơn đã về Pancake) đã chiếm mã thì yêu cầu ảnh trùng. */
const AUTO_TAKEN_STATES = ['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED'] as const;

const PHOTO_TAKEN_MESSAGE = 'Mã này đã được gửi ảnh để kiểm tra. Nếu đây là đơn của bạn, bạn nhắn Zalo Tubu Tree nhé.';

export const PHOTO_RECEIVED_MESSAGE = (masked: string) =>
  `Tubu Tree đã nhận ảnh đơn ${masked}. Nhân viên sẽ kiểm tra, nếu đủ điều kiện điểm sẽ được cộng và bạn nhận tin qua Zalo.`;

/** Thành viên nhận điểm của SĐT: đã xác minh SĐT, tài khoản thật, không khoá, không gộp, là khách (không phải nhân viên/admin). Cùng luật r49. */
export async function photoMemberForPhone(db: Pick<Tx, 'user'>, phone: string): Promise<string | null> {
  const m = await db.user.findFirst({
    where: { phone, phoneVerifiedAt: { not: null }, isBlocked: false, mergedIntoId: null, role: 'CUSTOMER', zaloId: { not: null }, NOT: { zaloId: { startsWith: 'guest_' } } },
    select: { id: true },
  });
  return m?.id ?? null;
}

export interface PhotoInput {
  code: unknown;
  channel: unknown;
  photos: string[];
}

type Submitter = { kind: 'user'; userId: string } | { kind: 'guest'; phone: unknown };

type LinkUser = { id: string; phone: string | null; phoneVerifiedAt: Date | null; zaloId: string | null; isBlocked: boolean; mergedIntoId: string | null; role?: string };

/**
 * R52: đơn sàn chưa nối Pancake. Mã không có trong external_orders thì khách gửi kèm 1–3 ảnh đơn; nhân viên xem ảnh, nhập số điểm, duyệt.
 * Bảng riêng (`external_photo_claims`) để không đụng luồng claim tự động (đơn, cron cộng, đảo khi hoàn). Hai luồng chặn trùng nhau: đơn đã về
 * Pancake thì không nhận ảnh, ảnh đã duyệt thì claim tự động của cùng mã bị từ chối "đã tích" (`photoClaimTakesCode`).
 */
@Injectable()
export class ExternalPhotoClaimService {
  private readonly logger = new Logger(ExternalPhotoClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  submitForUser(userId: string, input: PhotoInput): Promise<SubmitExternalPhotoClaimResponse> {
    return this.submit({ kind: 'user', userId }, input);
  }

  submitGuest(input: PhotoInput & { phone: unknown }): Promise<SubmitExternalPhotoClaimResponse> {
    return this.submit({ kind: 'guest', phone: input.phone }, input);
  }

  private async submit(who: Submitter, input: PhotoInput): Promise<SubmitExternalPhotoClaimResponse> {
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) throw rejectionOf('DISABLED');
    if (who.kind === 'guest' && !(await loadGuestClaimEnabled(this.config))) throw new NotFoundException(GUEST_CLAIM_OFF_MESSAGE);
    const code = normalizeTrackingCode(input.code);
    if (!code) throw rejectionOf('INVALID_CODE');
    if (!isPhotoChannel(input.channel)) throw new BadRequestException('Bạn chọn sàn đã mua đơn này nhé.');
    const channel: ExternalPhotoChannel = input.channel;
    const photos = input.photos;
    if (photos.length < 1) throw new BadRequestException('Bạn thêm ít nhất 1 ảnh đơn hàng nhé.');
    const masked = maskClaimCode(code);
    const now = new Date();
    const dayKey = vnDateKey(now);
    // R66: bật thì khách vãng lai gửi được ảnh cho đơn đã về hệ thống (che hết SĐT, hoặc còn số mà khách gõ sai). Mọi trường hợp
    // (không đơn, đơn có hay không có SĐT, đơn đã có claim) trả CÙNG một lời nhận nên người ngoài không dò ra mã có thật hay không.
    const maskedAware = who.kind === 'guest' && (await loadGuestMaskedPhotoEnabled(this.config));

    let phone: string;
    let userId: string | null;
    let subject: string;
    if (who.kind === 'user') {
      const u = await this.prisma.user.findUnique({ where: { id: who.userId }, select: { id: true, phone: true, zaloId: true, isBlocked: true, role: true, mergedIntoId: true } });
      if (!u || !isSignedInUser(u) || u.isBlocked || u.mergedIntoId) throw rejectionOf('NOT_ELIGIBLE_USER');
      if (!u.phone) throw new BadRequestException('Bạn thêm số điện thoại vào tài khoản để Tubu Tree báo kết quả nhé.');
      // Nhân viên/admin gửi thử: không lưu, không chiếm mã của khách thật (cùng luật quét thử r49).
      if (u.role === 'STAFF' || u.role === 'ADMIN') {
        return { id: '', state: 'REVIEW', maskedCode: masked, existing: false, message: 'Đây là lượt gửi thử của tài khoản nhân viên: không lưu yêu cầu, khách thật vẫn gửi được mã này.' };
      }
      phone = u.phone;
      userId = u.id;
      subject = u.id;
    } else {
      const p = typeof who.phone === 'string' ? parseTypedVnPhone(who.phone) : null;
      if (!p) throw new BadRequestException(GUEST_PHONE_MESSAGE);
      phone = p;
      userId = null;
      subject = guestSubject(p);
    }

    try {
      const out = await this.prisma.$transaction(
        async (tx) => {
          await advisoryPhoneLock(tx, phone);
          await lockPhotoCodes(tx, [code]);
          const order = await findExternalOrderByCode(tx, code);
          // R66: giữ nguyên thứ tự báo lỗi cũ khi cờ tắt. Cờ bật: kiểm mã đang mở và các trần TRƯỚC khi nhìn đơn, để mã thật hay giả đều gặp cùng lỗi.
          if (!maskedAware) {
            if (order) {
              throw new ConflictException({ code: 'ORDER_FOUND', message: 'Đơn này đã có trên hệ thống Tubu Tree. Bạn quét lại mã để tích điểm nhé.' });
            }
            if (await autoClaimOfCode(tx, code)) throw rejectionOf('ALREADY_CLAIMED');
          }
          const open = await tx.externalPhotoClaim.findFirst({ where: { code, state: { in: OPEN_STATES } }, select: { id: true, state: true, phone: true, userId: true } });
          if (open) {
            const mine = open.phone === phone || (userId !== null && open.userId === userId);
            if (!mine) throw new ConflictException({ code: 'PHOTO_TAKEN', message: PHOTO_TAKEN_MESSAGE });
            return { id: open.id, state: open.state, existing: true, stored: true };
          }
          const [today, waiting, queue] = await Promise.all([
            tx.externalPhotoClaim.count({ where: { subject, dayKey } }),
            tx.externalPhotoClaim.count({ where: { phone, state: 'REVIEW' } }),
            tx.externalPhotoClaim.count({ where: { state: 'REVIEW' } }),
          ]);
          if (today >= PHOTO_DAILY_MAX) {
            throw new HttpException({ code: 'PHOTO_DAILY_LIMIT', message: `Mỗi ngày bạn gửi được tối đa ${PHOTO_DAILY_MAX} đơn kèm ảnh. Bạn gửi tiếp vào ngày mai nhé.` }, HttpStatus.TOO_MANY_REQUESTS);
          }
          if (waiting >= PHOTO_OPEN_MAX) {
            throw new HttpException({ code: 'PHOTO_OPEN_LIMIT', message: 'Bạn đang có nhiều đơn chờ kiểm tra. Tubu Tree xử lý xong các đơn này rồi bạn gửi tiếp nhé.' }, HttpStatus.TOO_MANY_REQUESTS);
          }
          if (queue >= PHOTO_REVIEW_GLOBAL_MAX) {
            throw new HttpException({ code: 'PHOTO_QUEUE_FULL', message: 'Tubu Tree đang kiểm tra nhiều đơn. Bạn gửi lại ảnh sau ít giờ nữa nhé.' }, HttpStatus.TOO_MANY_REQUESTS);
          }
          let orderNote = '';
          if (maskedAware) {
            // Đơn (hoặc mã) đã có claim tự động của người khác: vẫn lưu REVIEW kèm ghi chú (người nhận thật có thể bị người cầm số trên đơn tích
            // trước), nhân viên đối chiếu; duyệt ảnh vẫn bị chặn tới khi claim tự động được xử lý. Claim đó của chính SĐT này thì không có gì để xem:
            // không lưu. Mọi nhánh trả cùng một lời nhận. Đơn còn số để so thì lưu REVIEW kèm ghi chú để nhân viên đối chiếu.
            const taken = order ? await autoClaimHolder(tx, photoCodesOf(code, order), order.id) : await autoClaimHolder(tx, [code], null);
            if (taken) {
              const member = await photoMemberForPhone(tx, phone);
              if (taken.orderPhone === phone || (member !== null && taken.userId === member)) return { id: decoyId(), state: 'REVIEW' as const, existing: false, stored: false };
              orderNote = PHOTO_AUTO_TAKEN_NOTE;
            } else if (order) {
              orderNote = orderPhoneVisibleDigits(order) > 0 ? ', khách gõ sai SĐT, đơn còn số để đối chiếu' : ', đơn đã về hệ thống nhưng che hết SĐT';
            }
          }
          const ownerId = userId ?? (await photoMemberForPhone(tx, phone));
          const row = await tx.externalPhotoClaim.create({ data: { code, channel, userId: ownerId, phone, subject, photos, dayKey }, select: { id: true, state: true } });
          await recordClaimEvent(tx, {
            claimId: row.id,
            action: 'PHOTO_CREATED',
            actorId: userId,
            toState: 'REVIEW',
            userIdAfter: ownerId,
            note: `Ảnh đơn ${channel}, ${photos.length} ảnh${orderNote}`,
          });
          return { id: row.id, state: row.state, existing: false, stored: true };
        },
        { timeout: 15_000, maxWait: 10_000 },
      );
      return {
        id: out.id,
        state: out.state,
        maskedCode: masked,
        existing: out.existing,
        message: !out.existing ? PHOTO_RECEIVED_MESSAGE(masked) : out.state === 'REVIEW' ? `Tubu Tree đã nhận ảnh đơn ${masked} từ trước và đang kiểm tra. Bạn không cần gửi lại.` : `Đơn ${masked} đã được Tubu Tree kiểm tra và tích điểm.`,
      };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException({ code: 'PHOTO_TAKEN', message: PHOTO_TAKEN_MESSAGE });
      throw e;
    }
  }

  /** `fullPhone`: chỉ vai duyệt (ADMIN, nhân viên nhóm CSKH) nhận SĐT đầy đủ; vai chỉ xem (Kế toán) nhận 3 số cuối, không sao chép được. */
  async listForAdmin(
    actorId: string,
    q: { state?: ExternalPhotoClaimState; page: number; limit: number },
    opts: { fullPhone: boolean } = { fullPhone: false },
  ): Promise<AdminExternalPhotoClaimListResponse> {
    const cfg = await loadClaimConfig(this.config);
    const limits = photoPointsLimits(cfg);
    const where: Prisma.ExternalPhotoClaimWhereInput = q.state ? { state: q.state } : {};
    const page = Math.max(1, q.page);
    const limit = Math.min(Math.max(1, q.limit), 50);
    const [rows, total, reviewCount, actor] = await Promise.all([
      this.prisma.externalPhotoClaim.findMany({
        where,
        // R61 E3: không đọc cột ảnh (tới 3 × 400 KB mỗi dòng); số ảnh đếm riêng bên dưới, ảnh tải theo dòng.
        select: {
          id: true,
          code: true,
          channel: true,
          phone: true,
          userId: true,
          state: true,
          orderValue: true,
          points: true,
          voidCode: true,
          staffNote: true,
          decidedById: true,
          decidedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: q.state === 'REVIEW' ? 'asc' : 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.externalPhotoClaim.count({ where }),
      this.prisma.externalPhotoClaim.count({ where: { state: 'REVIEW' } }),
      this.prisma.user.findUnique({ where: { id: actorId }, select: { phone: true } }),
    ]);
    const ids = rows.map((r) => r.id);
    const counts = ids.length
      ? await this.prisma.$queryRaw<{ id: string; n: number }[]>`
          SELECT "id", COALESCE(cardinality("photos"), 0)::int AS "n" FROM "external_photo_claims" WHERE "id" = ANY(${ids}::text[])`
      : [];
    const photoCountOf = new Map(counts.map((c) => [c.id, Number(c.n)]));
    const codes = [...new Set(rows.map((r) => r.code))];
    const deciders = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
    const [taken, names] = await Promise.all([
      codes.length ? this.prisma.externalPointsClaim.findMany({ where: { claimedCode: { in: codes }, state: { in: [...AUTO_TAKEN_STATES] } }, select: { claimedCode: true } }) : Promise.resolve([]),
      deciders.length ? this.prisma.user.findMany({ where: { id: { in: deciders } }, select: { id: true, fullName: true } }) : Promise.resolve([]),
    ]);
    const takenSet = new Set(taken.map((t) => t.claimedCode));
    const nameOf = new Map(names.map((n) => [n.id, n.fullName]));
    const data: AdminExternalPhotoClaimRow[] = rows.map((r) => ({
      id: r.id,
      code: r.code,
      channel: isPhotoChannel(r.channel) ? r.channel : 'other',
      // Chủ chốt 13/12: vai chỉ xem (Kế toán) chỉ thấy 3 số cuối.
      phone: opts.fullPhone ? r.phone : maskPhoneKeepLast3(r.phone),
      ...(opts.fullPhone ? {} : { phoneMasked: true as const }),
      member: r.userId !== null,
      photoCount: photoCountOf.get(r.id) ?? 0,
      state: r.state,
      orderValue: r.orderValue,
      points: r.points,
      voidCode: (r.voidCode as ExternalPhotoVoidCode | null) ?? null,
      staffNote: r.staffNote,
      decidedByName: r.decidedById ? (nameOf.get(r.decidedById) ?? null) : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      lookupUrl: photoLookupUrl(r.code),
      autoClaimed: takenSet.has(r.code),
      own: r.userId === actorId || (!!actor?.phone && actor.phone === r.phone),
    }));
    return { data, meta: { page, limit, total }, reviewCount, ...limits };
  }

  /** R61 E3: ảnh của một yêu cầu cho màn admin (ảnh đã bỏ sau hạn giữ thì mảng rỗng). */
  async photosForAdmin(id: string): Promise<AdminExternalPhotoClaimPhotosResponse> {
    const row = await this.prisma.externalPhotoClaim.findUnique({ where: { id }, select: { id: true, photos: true } });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu.');
    return { id: row.id, photos: row.photos };
  }

  /** Không ai duyệt/từ chối yêu cầu của chính mình: cùng tài khoản (kể cả tài khoản đã gộp) hoặc cùng SĐT. */
  private async forbidSelf(tx: Tx, actorId: string, row: { userId: string | null; phone: string }): Promise<void> {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { phone: true } });
    const sameUser = row.userId !== null && (row.userId === actorId || (await canonicalUserId(tx, row.userId)) === (await canonicalUserId(tx, actorId)));
    if (sameUser || (!!actor?.phone && actor.phone === row.phone)) {
      throw new ForbiddenException({ code: 'SELF_ACTION', message: 'Bạn không được xử lý yêu cầu tích điểm của chính mình.' });
    }
  }

  async approve(actorId: string, id: string, body: ApproveExternalPhotoClaimBody): Promise<ApproveExternalPhotoClaimResponse> {
    const cfg = await loadClaimConfig(this.config);
    const limits = photoPointsLimits(cfg);
    const orderValue = body.orderValue ?? null;
    const check = checkPhotoPoints(body.points, orderValue, limits, body.confirmHigh === true);
    if (!check.ok) {
      if (check.kind === 'CONFIRM_REQUIRED') throw new ConflictException({ code: 'POINTS_CONFIRM_REQUIRED', message: check.message });
      throw new BadRequestException({ code: 'POINTS_INVALID', message: check.message });
    }
    const points = body.points;
    const expiryMonths = await this.config.get<unknown>('loyalty.point_expire_months', 12);
    const now = new Date();
    const head = await this.prisma.externalPhotoClaim.findUnique({ where: { id }, select: { phone: true, code: true } });
    if (!head) throw new NotFoundException('Không tìm thấy yêu cầu.');
    // Đơn có thể đã về Pancake với mã khác (mã đơn sàn và mã vận đơn): khoá và so trùng theo mọi mã của đơn, cùng khoá claim tự động lấy.
    const codes = photoCodesOf(head.code, await findExternalOrderByCode(this.prisma, head.code));

    const out = await this.prisma.$transaction(
      async (tx) => {
        await advisoryPhoneLock(tx, head.phone);
        await lockPhotoCodes(tx, codes);
        await tx.$queryRaw`SELECT "id" FROM "external_photo_claims" WHERE "id" = ${id} FOR UPDATE`;
        const c = await tx.externalPhotoClaim.findUniqueOrThrow({ where: { id } });
        if (c.state !== 'REVIEW') throw new ConflictException('Yêu cầu đã xử lý xong.');
        await this.forbidSelf(tx, actorId, c);
        const order = await findExternalOrderByCode(tx, c.code);
        const gate = photoOrderGate(order?.status);
        if (gate === 'CLOSED') {
          throw new ConflictException({ code: 'ORDER_CLOSED', message: 'Đơn này đã huỷ, hoàn hoặc xoá trên sàn: hãy từ chối yêu cầu, không cộng điểm.' });
        }
        if (gate === 'WAIT') {
          throw new ConflictException({ code: 'ORDER_RETURNING', message: 'Đơn này đang hoàn trên sàn: để yêu cầu chờ, duyệt lại khi đơn giao xong hoặc từ chối khi đã hoàn.' });
        }
        if (await autoClaimOfOrder(tx, photoCodesOf(c.code, order), order?.id ?? null)) {
          throw new ConflictException({ code: 'AUTO_CLAIMED', message: 'Đơn này đã về Pancake và đã có yêu cầu tích tự động. Hãy từ chối với lý do “Đã tích trước đó” để không cộng hai lần.' });
        }
        if (await photoClaimTakesCode(tx, photoCodesOf(c.code, order), id)) {
          throw new ConflictException({ code: 'PHOTO_DUPLICATE', message: 'Đơn này đã được duyệt tích điểm qua một yêu cầu ảnh khác (mã đơn sàn hoặc mã vận đơn). Hãy từ chối với lý do “Đã tích trước đó”.' });
        }
        // Tài khoản đã gộp: cộng vào tài khoản gốc, không cộng vào tài khoản đã đóng.
        const ownerId = c.userId ? await canonicalUserId(tx, c.userId) : await photoMemberForPhone(tx, c.phone);
        const decided = { decidedById: actorId, decidedAt: now, points, orderValue, staffNote: body.staffNote?.trim() || null };
        if (!ownerId) {
          await tx.externalPhotoClaim.update({ where: { id }, data: { ...decided, state: 'HELD' } });
          await recordClaimEvent(tx, { claimId: id, action: 'PHOTO_HOLD', actorId, fromState: 'REVIEW', toState: 'HELD', note: noteOf(points, orderValue, body.staffNote) });
          return { state: 'HELD' as const, ownerId: null, phone: c.phone, code: c.code };
        }
        const txId = await creditPhotoPoints(tx, { id, userId: ownerId, points, now, expiryMonths });
        await tx.externalPhotoClaim.update({ where: { id }, data: { ...decided, state: 'CREDITED', userId: ownerId, pointsTxId: txId, creditedAt: now } });
        await recordClaimEvent(tx, { claimId: id, action: 'PHOTO_APPROVE', actorId, fromState: 'REVIEW', toState: 'CREDITED', userIdBefore: c.userId, userIdAfter: ownerId, note: noteOf(points, orderValue, body.staffNote) });
        return { state: 'CREDITED' as const, ownerId, phone: c.phone, code: c.code };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );

    const data = { points: formatPoints(points), code: maskClaimCode(out.code) };
    if (out.ownerId) {
      await this.notifications
        .notify(out.ownerId, 'EXTERNAL_POINTS_CREDITED', data, { dedupeKey: `ext-photo-credit:${id}` })
        .catch((e: unknown) => this.logger.warn(`Gửi tin cộng điểm ảnh đơn lỗi id=${id}: ${safeErrorText(e)}`));
    } else {
      // Chưa có thành viên: điểm đã chốt, cộng khi chủ SĐT đăng nhập. Báo theo SĐT (cờ Zalo tắt thì không gửi gì).
      await this.notifications.forwardPointsByPhone(out.phone, 'EXTERNAL_POINTS_PENDING', data, { dedupeKey: `ext-photo-held:${id}` });
    }
    return { id, state: out.state, points };
  }

  async reject(actorId: string, id: string, voidCode: ExternalPhotoVoidCode, staffNote?: string): Promise<{ id: string; state: 'VOIDED' }> {
    const now = new Date();
    const detail = PHOTO_VOID_DETAIL[voidCode];
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "external_photo_claims" WHERE "id" = ${id} FOR UPDATE`;
      const c = await tx.externalPhotoClaim.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Không tìm thấy yêu cầu.');
      if (c.state !== 'REVIEW') throw new ConflictException('Yêu cầu đã xử lý xong.');
      await this.forbidSelf(tx, actorId, c);
      await tx.externalPhotoClaim.update({ where: { id }, data: { state: 'VOIDED', voidCode, voidReason: detail, staffNote: staffNote?.trim() || null, decidedById: actorId, decidedAt: now } });
      await recordClaimEvent(tx, { claimId: id, action: 'PHOTO_VOID', actorId, fromState: 'REVIEW', toState: 'VOIDED', userIdBefore: c.userId, userIdAfter: c.userId, note: [voidCode, staffNote?.trim()].filter(Boolean).join(': ') });
      return c;
    });
    const data = { code: maskClaimCode(out.code), detail };
    if (out.userId) {
      await this.notifications
        .notify(out.userId, 'EXTERNAL_POINTS_VOIDED', data, { dedupeKey: `ext-photo-void:${id}` })
        .catch((e: unknown) => this.logger.warn(`Gửi tin từ chối ảnh đơn lỗi id=${id}: ${safeErrorText(e)}`));
    } else {
      await this.notifications.forwardPointsByPhone(out.phone, 'EXTERNAL_POINTS_VOIDED', data, { dedupeKey: `ext-photo-void:${id}` });
    }
    return { id, state: 'VOIDED' };
  }

  /**
   * Chủ SĐT đăng nhập (SĐT đã xác minh): cộng các yêu cầu ảnh đã duyệt đang giữ (HELD) của SĐT đó, và gắn yêu cầu đang chờ duyệt vào tài khoản.
   * Không bao giờ ném: tích điểm không được làm rớt đăng nhập.
   */
  async linkByPhone(user: LinkUser, now: Date = new Date()): Promise<{ credited: number }> {
    try {
      const phone = linkableMemberPhone(user);
      if (!phone || (user.role && user.role !== 'CUSTOMER')) return { credited: 0 };
      const waiting = await this.prisma.externalPhotoClaim.findFirst({ where: { phone, userId: null, state: { in: ['REVIEW', 'HELD'] } }, select: { id: true } });
      if (!waiting) return { credited: 0 };
      const expiryMonths = await this.config.get<unknown>('loyalty.point_expire_months', 12);
      const credited = await this.prisma.$transaction(
        async (tx) => {
          await advisoryPhoneLock(tx, phone);
          const ownerId = await photoMemberForPhone(tx, phone);
          if (ownerId !== user.id) return [];
          await tx.externalPhotoClaim.updateMany({ where: { phone, userId: null, state: 'REVIEW' }, data: { userId: ownerId } });
          const held = await tx.externalPhotoClaim.findMany({ where: { phone, userId: null, state: 'HELD' }, orderBy: { createdAt: 'asc' }, take: 50 });
          const done: { id: string; points: number; code: string; voided?: boolean }[] = [];
          for (const c of held) {
            if (!c.points) continue;
            // Duyệt xong mới giữ (HELD) thì đơn có thể đã huỷ/hoàn trong lúc chờ chủ SĐT đăng nhập.
            const gate = photoOrderGate((await findExternalOrderByCode(tx, c.code))?.status);
            if (gate === 'WAIT') continue;
            if (gate === 'CLOSED') {
              const voided = await tx.externalPhotoClaim.updateMany({
                where: { id: c.id, state: 'HELD', userId: null },
                data: { state: 'VOIDED', voidCode: 'NOT_DELIVERED', voidReason: PHOTO_VOID_DETAIL.NOT_DELIVERED, userId: ownerId },
              });
              if (voided.count !== 1) throw new Error(`linkByPhone ảnh đơn ${c.id}: trạng thái đổi giữa chừng`);
              await recordClaimEvent(tx, { claimId: c.id, action: 'PHOTO_VOID', fromState: 'HELD', toState: 'VOIDED', userIdBefore: null, userIdAfter: ownerId, note: 'Đơn đã huỷ, hoàn hoặc xoá trên sàn trước khi cộng' });
              done.push({ id: c.id, points: c.points, code: c.code, voided: true });
              continue;
            }
            const txId = await creditPhotoPoints(tx, { id: c.id, userId: ownerId, points: c.points, now, expiryMonths });
            const moved = await tx.externalPhotoClaim.updateMany({ where: { id: c.id, state: 'HELD', userId: null }, data: { state: 'CREDITED', userId: ownerId, pointsTxId: txId, creditedAt: now } });
            if (moved.count !== 1) throw new Error(`linkByPhone ảnh đơn ${c.id}: trạng thái đổi giữa chừng`);
            await recordClaimEvent(tx, { claimId: c.id, action: 'PHOTO_LINK', fromState: 'HELD', toState: 'CREDITED', userIdBefore: null, userIdAfter: ownerId, note: `${c.points} điểm` });
            done.push({ id: c.id, points: c.points, code: c.code });
          }
          return done;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
      for (const c of credited) {
        const send = c.voided
          ? this.notifications.notify(user.id, 'EXTERNAL_POINTS_VOIDED', { code: maskClaimCode(c.code), detail: PHOTO_VOID_DETAIL.NOT_DELIVERED }, { dedupeKey: `ext-photo-void:${c.id}` })
          : this.notifications.notify(user.id, 'EXTERNAL_POINTS_CREDITED', { points: formatPoints(c.points), code: maskClaimCode(c.code) }, { dedupeKey: `ext-photo-credit:${c.id}` });
        await send.catch((e: unknown) => this.logger.warn(`Gửi tin ảnh đơn lỗi id=${c.id}: ${safeErrorText(e)}`));
      }
      return { credited: credited.filter((c) => !c.voided).length };
    } catch (err) {
      this.logger.error(`linkByPhone ảnh đơn user=${user.id} lỗi: ${safeErrorText(err)}`);
      return { credited: 0 };
    }
  }

  /**
   * Cron 30 phút: SĐT có yêu cầu ảnh chưa có chủ mà nay đã thuộc thành viên (xác minh SĐT ở thiết bị khác, chưa đăng nhập lại). Ghép với
   * bảng users ngay trong câu truy vấn để chỉ lấy SĐT đã có thành viên: SĐT khách vãng lai không bao giờ đăng ký không chiếm chỗ của lô.
   */
  async linkWaiting(now: Date = new Date()): Promise<number> {
    const phones = await this.prisma.$queryRaw<{ phone: string }[]>`
      SELECT DISTINCT p."phone" FROM "external_photo_claims" p
      JOIN "users" u ON u."phone" = p."phone"
      WHERE p."userId" IS NULL AND p."state" IN ('REVIEW', 'HELD')
        AND u."phoneVerifiedAt" IS NOT NULL AND u."isBlocked" = false AND u."mergedIntoId" IS NULL AND u."role" = 'CUSTOMER'
        AND u."zaloId" IS NOT NULL AND left(u."zaloId", 6) <> 'guest_'
      LIMIT 100`;
    let credited = 0;
    for (const { phone } of phones) {
      const member = await this.prisma.user.findFirst({
        where: { phone, phoneVerifiedAt: { not: null }, isBlocked: false, mergedIntoId: null, role: 'CUSTOMER', zaloId: { not: null }, NOT: { zaloId: { startsWith: 'guest_' } } },
        select: { id: true, phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true, mergedIntoId: true, role: true },
      });
      if (member) credited += (await this.linkByPhone(member, now)).credited;
    }
    return credited;
  }
}

/** Ghi chú nhật ký khi ảnh gửi cho đơn đã được tích tự động cho SĐT khác (chỉ nhân viên thấy). */
export const PHOTO_AUTO_TAKEN_NOTE = ', đơn đã được tích tự động cho số khác';

/** Mã yêu cầu giả cùng dạng id thật (cuid 25 ký tự), trả khi không lưu gì: phản hồi không khác lượt có lưu. */
/**
 * Điểm ảnh cộng ngay, không qua hạn giữ và không bị đảo khi đơn hoàn sau đó, nên chỉ cộng khi đơn (nếu đã về hệ thống) chưa đóng.
 * Đơn đang hoàn (Pancake 4) có thể quay lại đã giao: chờ, không từ chối.
 */
function photoOrderGate(status: string | null | undefined): 'OK' | 'WAIT' | 'CLOSED' {
  if (status === 'RETURNING') return 'WAIT';
  if (status === 'CANCELLED' || status === 'RETURNED' || status === 'DELETED') return 'CLOSED';
  return 'OK';
}

function decoyId(): string {
  return `c${randomBytes(12).toString('hex')}`;
}

function noteOf(points: number, orderValue: number | null, staffNote?: string): string {
  return [`${points} điểm`, orderValue !== null ? `giá trị đơn ${orderValue}đ` : null, staffNote?.trim() || null].filter(Boolean).join(', ');
}

/** Claim tự động (đơn đã về Pancake) còn hiệu lực của mã này. */
async function autoClaimOfCode(tx: Pick<Tx, 'externalPointsClaim'>, code: string): Promise<boolean> {
  return autoClaimOfOrder(tx, [code], null);
}

/** Người giữ claim tự động còn hiệu lực của các mã (hoặc của chính đơn): để biết ảnh gửi tới có phải của cùng người không. */
async function autoClaimHolder(tx: Pick<Tx, 'externalPointsClaim'>, codes: string[], externalOrderId: string | null): Promise<{ userId: string | null; orderPhone: string | null } | null> {
  return tx.externalPointsClaim.findFirst({
    where: { state: { in: [...AUTO_TAKEN_STATES] }, OR: [{ claimedCode: { in: codes } }, ...(externalOrderId ? [{ externalOrderId }] : [])] },
    select: { userId: true, orderPhone: true },
  });
}

/** Claim tự động còn hiệu lực theo bất kỳ mã nào của đơn, hoặc theo chính đơn đó (claim tạo từ mã khác của cùng đơn). */
async function autoClaimOfOrder(tx: Pick<Tx, 'externalPointsClaim'>, codes: string[], externalOrderId: string | null): Promise<boolean> {
  const hit = await tx.externalPointsClaim.findFirst({
    where: { state: { in: [...AUTO_TAKEN_STATES] }, OR: [{ claimedCode: { in: codes } }, ...(externalOrderId ? [{ externalOrderId }] : [])] },
    select: { id: true },
  });
  return !!hit;
}

/** Ghi đúng một dòng sổ điểm (lô MARKETPLACE như điểm đơn sàn, có hạn). Dòng đã có = sổ và yêu cầu lệch nhau: ném để rollback, không đoán. */
async function creditPhotoPoints(tx: Tx, a: { id: string; userId: string; points: number; now: Date; expiryMonths: unknown }): Promise<string> {
  const res = await applyPointsDelta(tx, {
    userId: a.userId,
    delta: a.points,
    lot: 'MARKETPLACE',
    reason: `${PHOTO_LEDGER_REASON_PREFIX}${a.id}`,
    refType: PHOTO_LEDGER_REF_TYPE,
    refId: a.id,
    expiresAt: pointsExpiryFrom(a.now, a.expiryMonths),
    skipDuplicates: true,
  });
  if (!res.applied || !res.entryId) throw new Error(`creditPhotoPoints ${a.id}: đã có dòng sổ`);
  return res.entryId;
}
