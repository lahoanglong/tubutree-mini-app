import { ConflictException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { MINIAPP_LIVE_KEY } from '../system-config/miniapp-live';
import { TENANT_ROOT_DOMAIN } from '../../common/cors';
import {
  actorLabel,
  actorUserId,
  assertCouponInput,
  assertStaffCouponCaps,
  assertNotDisabledByAdmin,
  assertStaffCreatedCoupons,
  assertStaffDailyBudget,
  loadStaffCouponCaps,
  parseCouponInstant,
  staffCouponPerUse,
  SYSTEM_ACTOR,
  type CouponActor,
} from './coupon-input-rules';

/** Trần mã mỗi lô: một lần in thẻ; lô lớn hơn thì chia nhiều tiền tố. */
export const COUPON_BATCH_MAX = 2000;
/** Tiền tố = tên lô (vd SHOPEE10): chữ in hoa và số, để mã in ra gõ lại được. */
export const BATCH_PREFIX_RE = /^[A-Z0-9]{2,16}$/;
/** Bỏ 0/O/1/I: khách gõ tay mã in trên thẻ hay đọc nhầm. 32^8 ≈ 1,1 nghìn tỉ mã, throttle /coupons/claim chặn dò. */
export const CARD_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CARD_CODE_LENGTH = 8;
const BATCH_LOCK = 'coupon-batch';
const MAX_FILL_ROUNDS = 5;
const MINIAPP_BASE_URL_KEY = 'app.miniapp_base_url';
/** Gốc link thẻ khi Mini App chưa Live (`miniapp.live_enabled` tắt): link zalo.me/s/<id> dẫn khách tới trang lỗi, nên thẻ in trỏ về web. */
export const WEB_CLAIM_BASE = `https://${TENANT_ROOT_DOMAIN}`;

export function cardCode(prefix: string): string {
  let tail = '';
  for (let i = 0; i < CARD_CODE_LENGTH; i++) tail += CARD_CODE_ALPHABET[randomInt(CARD_CODE_ALPHABET.length)];
  return `${prefix}-${tail}`;
}

/** Khuôn nhãn `src`, `card` của link mở Mini App; khớp ENTRY_TOKEN_PATTERN của miniapp/utils/entry-source. */
export const LINK_TOKEN_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export interface ClaimLinkOptions {
  /** `scan` mở thẳng màn tích điểm đơn sàn; mặc định `home` mở trang chủ. */
  page?: 'home' | 'scan';
  src?: string;
  card?: string;
}

/** Link in vào QR: mở Mini App với `?claim=` (miniapp/hooks/use-coupon-claim). Chưa có URL gốc thì đường dẫn tương đối. */
export function claimUrl(base: string, code: string, opts: ClaimLinkOptions = {}): string {
  const params = new URLSearchParams();
  if (opts.src) params.set('src', opts.src);
  if (opts.card) params.set('card', opts.card);
  params.set('claim', code);
  const root = base.trim().replace(/\/+$/, '');
  // Gốc web: màn tích điểm đơn sàn của web là /quet-ma (route /points/scan chỉ có trong Mini App).
  const path = opts.page === 'scan' ? (root === WEB_CLAIM_BASE ? '/quet-ma' : '/points/scan') : '/';
  return `${root}${path}?${params.toString()}`;
}

/** Link lưu cùng lô: lô mới luôn có (không truyền thì mở trang chủ); lô tạo trước khi có cột không có, link của chúng là `/?claim=`. */
export function normalizeLink(link: ClaimLinkOptions | undefined): Required<Pick<ClaimLinkOptions, 'page'>> & ClaimLinkOptions {
  return { page: link?.page ?? 'home', ...(link?.src ? { src: link.src } : {}), ...(link?.card ? { card: link.card } : {}) };
}

function savedLink(raw: unknown): ClaimLinkOptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  return {
    page: o.page === 'scan' ? 'scan' : 'home',
    ...(typeof o.src === 'string' && LINK_TOKEN_RE.test(o.src) ? { src: o.src } : {}),
    ...(typeof o.card === 'string' && LINK_TOKEN_RE.test(o.card) ? { card: o.card } : {}),
  };
}

export interface CouponBatchInput {
  prefix: string;
  quantity: number;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder?: number;
  maxDiscount?: number;
  startAt: string;
  endAt: string;
  newCustomerOnly?: boolean;
  link?: ClaimLinkOptions;
}

export interface BatchCode {
  code: string;
  url: string;
  claimed: boolean;
  used: boolean;
  isActive: boolean;
}

export interface BatchSummary {
  batch: string;
  /** Xem/tải được mã của lô này: ADMIN luôn; nhân viên chỉ lô do chính mình tạo (xem `codes`). */
  mine: boolean;
  total: number;
  claimed: number;
  used: number;
  active: number;
  type: string;
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  newCustomerOnly: boolean;
  startAt: Date;
  endAt: Date;
  /** Cách dựng link QR đã lưu cùng lô; null = lô cũ, link là `/?claim=`. */
  link: ClaimLinkOptions | null;
}

/**
 * Lô mã in thẻ bỏ hộp hàng sàn (D2-03): N mã CLAIM duy nhất cùng cấu hình, mỗi mã một lượt nhận và một lượt dùng (thẻ nào
 * về tay khách nào thì của khách đó). Admin xuất CSV (mã, link nhận) để in QR, xem số đã nhận/đã dùng theo lô và tắt cả lô
 * khi thẻ bị lộ. Mã chung một mã cho cả đợt (vd theo sàn) tạo ở form voucher thường với phạm vi CLAIM.
 */
@Injectable()
export class AdminCouponBatchService {
  private readonly logger = new Logger(AdminCouponBatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async create(input: CouponBatchInput, actor: CouponActor = SYSTEM_ACTOR) {
    const batch = input.prefix.trim().toUpperCase();
    const link = normalizeLink(input.link);
    const startAt = parseCouponInstant(input.startAt, 'start');
    const endAt = parseCouponInstant(input.endAt, 'end');
    assertCouponInput({ ...input, startAt, endAt });
    const staffCaps = actor.staff ? await loadStaffCouponCaps(this.config) : null;
    if (staffCaps) assertStaffCouponCaps({ ...input, usageLimit: 1 }, staffCaps);
    const base = await this.claimUrlBase();

    const codes = await this.prisma.$transaction(
      async (tx) => {
        // Bấm "Tạo lô" hai lần cùng tiền tố: lần sau chờ ở đây rồi thấy lô đã có, không gộp thành lô gấp đôi.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${BATCH_LOCK}), hashtext(${batch}))`;
        if ((await tx.coupon.count({ where: { batch } })) > 0) {
          throw new ConflictException(`Tiền tố ${batch} đã dùng cho một lô khác. Chọn tiền tố khác (vd thêm tháng: ${batch}11).`);
        }
        if (staffCaps) {
          await assertStaffDailyBudget(tx, actor.id, new Date(), input.quantity * staffCouponPerUse(input, staffCaps), staffCaps);
        }
        const row = (code: string): Prisma.CouponCreateManyInput => ({
          code,
          type: input.type,
          value: input.value,
          minOrder: input.minOrder,
          maxDiscount: input.maxDiscount,
          startAt,
          endAt,
          usageLimit: 1,
          perUserLimit: 1,
          scope: 'CLAIM',
          newCustomerOnly: input.newCustomerOnly ?? false,
          batch,
          batchLink: { ...link },
          createdById: actorUserId(actor),
          updatedById: actorUserId(actor),
        });
        let created = 0;
        for (let round = 0; round < MAX_FILL_ROUNDS && created < input.quantity; round++) {
          const fresh = new Set<string>();
          while (fresh.size < input.quantity - created) fresh.add(cardCode(batch));
          // Mã ngẫu nhiên trùng mã đã có (rất hiếm) bị ON CONFLICT bỏ qua; vòng sau sinh bù đúng số thiếu.
          const inserted = await tx.coupon.createMany({ data: [...fresh].map(row), skipDuplicates: true });
          created += inserted.count;
        }
        if (created < input.quantity) throw new InternalServerErrorException('Không sinh đủ mã duy nhất cho lô. Bạn thử lại nhé.');
        return tx.coupon.findMany({ where: { batch }, orderBy: { code: 'asc' }, select: { code: true } });
      },
      { timeout: 60_000 },
    );
    this.logger.warn(`${actorLabel(actor)} tạo lô mã ${batch} (${codes.length} mã): ${JSON.stringify(input)}`);
    return {
      batch,
      created: codes.length,
      claimUrlBase: base || null,
      link,
      codes: codes.map((c): BatchCode => ({ code: c.code, url: claimUrl(base, c.code, link), claimed: false, used: false, isActive: true })),
    };
  }

  /** Các lô gần nhất kèm số mã, số thẻ đã có khách nhận, số đã dùng cho đơn. */
  async list(actor: CouponActor = SYSTEM_ACTOR): Promise<BatchSummary[]> {
    const rows = await this.prisma.$queryRaw<BatchSummary[]>`
      SELECT c.batch,
             COALESCE(bool_and(c."createdById" = ${actor.id}), false) AS "mine",
             COUNT(*)::int AS "total",
             COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM coupon_claims cc WHERE cc."couponId" = c.id))::int AS "claimed",
             COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM coupon_redemptions r WHERE r."couponId" = c.id))::int AS "used",
             COUNT(*) FILTER (WHERE c."isActive")::int AS "active",
             (array_agg(c.type::text))[1] AS "type",
             (array_agg(c.value))[1] AS "value",
             (array_agg(c."minOrder"))[1] AS "minOrder",
             (array_agg(c."maxDiscount"))[1] AS "maxDiscount",
             bool_or(c."newCustomerOnly") AS "newCustomerOnly",
             MIN(c."startAt") AS "startAt",
             MAX(c."endAt") AS "endAt",
             (array_agg(c."batchLink"))[1] AS "link"
        FROM coupons c
       WHERE c.batch IS NOT NULL
       GROUP BY c.batch
       ORDER BY MIN(c."startAt") DESC, c.batch
       LIMIT 200`;
    const clean = rows.map((r) => ({ ...r, link: savedLink(r.link) }));
    return actor.staff ? clean : clean.map((r) => ({ ...r, mine: true }));
  }

  /** Nhân viên chỉ xem mã lô do chính mình tạo: lộ mã lô khác là đem đi nhận bằng tài khoản khác, lách trần B19. */
  async codes(rawBatch: string, actor: CouponActor = SYSTEM_ACTOR) {
    const batch = rawBatch.trim().toUpperCase();
    const [rows, base] = await Promise.all([
      this.prisma.coupon.findMany({
        where: { batch },
        orderBy: { code: 'asc' },
        select: { code: true, isActive: true, createdById: true, batchLink: true, _count: { select: { claims: true, redemptions: true } } },
      }),
      this.claimUrlBase(),
    ]);
    if (rows.length === 0) throw new NotFoundException('Không tìm thấy lô mã.');
    if (actor.staff && rows.some((r) => r.createdById !== actor.id)) {
      throw new ForbiddenException('Lô này do người khác tạo, chỉ ADMIN xem được mã.');
    }
    const link = savedLink(rows[0]?.batchLink);
    return {
      batch,
      claimUrlBase: base || null,
      link,
      codes: rows.map(
        (r): BatchCode => ({
          code: r.code,
          url: claimUrl(base, r.code, link ?? {}),
          claimed: r._count.claims > 0,
          used: r._count.redemptions > 0,
          isActive: r.isActive,
        }),
      ),
    };
  }

  /** Tắt cả lô khi thẻ bị lộ (hoặc bật lại). Lượt đã dùng giữ nguyên. */
  async setActive(rawBatch: string, isActive: boolean, actor: CouponActor = SYSTEM_ACTOR) {
    const batch = rawBatch.trim().toUpperCase();
    let anyInactive = true;
    if (actor.staff) {
      const rows = await this.prisma.coupon.findMany({
        where: { batch },
        distinct: ['createdById', 'updatedById', 'isActive', 'type', 'value', 'maxDiscount', 'usageLimit'],
        select: { createdById: true, updatedById: true, isActive: true, type: true, value: true, maxDiscount: true, usageLimit: true },
      });
      if (rows.length === 0) throw new NotFoundException('Không tìm thấy lô mã.');
      anyInactive = rows.some((r) => !r.isActive);
      await assertStaffCreatedCoupons(this.prisma, rows.map((r) => r.createdById));
      // Chỉ lệnh bật lại bị chặn. Lệnh tắt chỉ đụng mã đang bật (where bên dưới) nên không đè `updatedById` của mã quản trị viên đã tắt: lô bị lộ vẫn tắt được dù đã có một mã bị admin tắt riêng.
      if (isActive) await assertNotDisabledByAdmin(this.prisma, rows.filter((r) => !r.isActive).map((r) => r.updatedById), 'lô');
      if (isActive) {
        const caps = await loadStaffCouponCaps(this.config);
        for (const r of rows) assertStaffCouponCaps(r, caps);
      }
    }
    const by = actorUserId(actor);
    // Nhân viên tắt lô: chỉ đụng mã đang bật, để mã quản trị viên đã tắt giữ nguyên người sửa cuối (nếu không nhân viên tắt lại rồi bật lại là ghi đè xong tự bật).
    const staffDisabling = !!actor.staff && !isActive;
    const staffEnabling = !!actor.staff && isActive;
    // Nhân viên bật lô: loại ngay trong where các mã ĐANG TẮT mà người sửa cuối là ADMIN, để quản trị viên vừa tắt một mã giữa lúc đọc và ghi không bị đè (mã đang bật thì không có gì để đè).
    // Lô đã bật hết thì nhân viên bật lại không có gì để ghi (và không được ghi đè người sửa cuối của mã đang bật): trả 0, không báo lỗi giả.
    if (staffEnabling && !anyInactive) return { batch, updated: 0 };
    const adminIds = staffEnabling ? (await this.prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } })).map((u) => u.id) : [];
    const res = await this.prisma.coupon.updateMany({
      where: {
        batch,
        ...(staffDisabling ? { isActive: true } : {}),
        // Chỉ mã ĐANG TẮT, và bỏ mã tắt do ADMIN sửa cuối. OR viết rõ vế `updatedById: null` vì `NOT IN` với NULL ra NULL trong SQL và làm rơi mã chưa ai sửa.
        ...(staffEnabling ? { isActive: false, OR: [{ updatedById: null }, { updatedById: { notIn: adminIds } }] } : {}),
      },
      data: { isActive, ...(by ? { updatedById: by } : {}) },
    });
    if (res.count === 0 && staffEnabling) throw new ConflictException('Lô vừa được quản trị viên sửa, tải lại rồi thử lại.');
    if (res.count === 0 && !staffDisabling) throw new NotFoundException('Không tìm thấy lô mã.');
    this.logger.warn(`${actorLabel(actor)} ${isActive ? 'bật' : 'tắt'} lô mã ${batch} (${res.count} mã).`);
    return { batch, updated: res.count };
  }

  async claimBase(): Promise<{ claimUrlBase: string | null; miniappLive: boolean }> {
    return { claimUrlBase: (await this.claimUrlBase()) || null, miniappLive: (await this.config.get<unknown>(MINIAPP_LIVE_KEY, false)) === true };
  }

  private async claimUrlBase(): Promise<string> {
    if ((await this.config.get<unknown>(MINIAPP_LIVE_KEY, false)) !== true) return WEB_CLAIM_BASE;
    const raw: unknown = await this.config.get<string>(MINIAPP_BASE_URL_KEY, '');
    return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  }
}
