import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { notifyAdmins } from '../../common/notify-admins';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { formatVndText as vnd } from '../../common/format-vnd';
import { NotificationsService } from '../notifications/notifications.service';
import { UpdateMeDto } from './dto/update-me.dto';
import { trimInvisible } from '../../common/text-trim';
import { CreateAddressDto, NO_HTML, UpdateAddressDto } from './dto/address.dto';
import { GeoService } from '../integrations/pancake/geo.service';
import { assertDeliverableAddress } from '../integrations/pancake/address-geo';
import { ORDER_ZALO_CONSENT_TEXT_VERSION } from '../integrations/mss/mss-order-event-types';
import { linkedZaloOf } from '../../common/linked-zalo';
import { ContactPhoneProbeGuard } from './contact-phone-probe';
import { SystemConfigService } from '../system-config/system-config.service';
import { ZALO_LINK_PUBLIC_KEY, ZALO_LINK_TESTER_IDS_KEY, zaloLinkOpenFor } from '../system-config/zalo-link-public';

const VN_CONTACT_MOBILE = /^0[35789]\d{8}$/;
const PHONE_SEPARATORS = /[\s.()\-\u2010-\u2015\u2212]/g;

export const INVALID_CONTACT_PHONE_MESSAGE =
  'Số điện thoại không đúng định dạng di động Việt Nam (10 số, đầu 03, 05, 07, 08 hoặc 09).';
export const GUEST_CONTACT_PHONE_MESSAGE = 'Bạn cần đăng nhập tài khoản thành viên trước khi lưu số điện thoại liên hệ.';
export const CONTACT_PHONE_ALREADY_SET_MESSAGE =
  'Tài khoản này đã gắn số điện thoại liên hệ. Bạn liên hệ CSKH Tubu Tree nếu cần cập nhật số mới nhé.';
export const CONTACT_PHONE_TAKEN_MESSAGE =
  'Số điện thoại này đã liên kết với một tài khoản khác. Bạn đăng nhập đúng tài khoản đó hoặc dùng số điện thoại nhận hàng khác nhé.';
/** Số có lời mời quyền còn mở: câu nói đúng việc cần làm mà không nhắc tới lời mời, để người gõ thử số không biết số nào là của nhân sự. */
export const CONTACT_PHONE_NEEDS_SUPPORT_MESSAGE =
  'Số này cần Tubu Tree xác nhận nên bạn chưa tự lưu được. Nếu là số của bạn, bạn nhắn Zalo Tubu Tree để được mở nhé, hoặc dùng số khác.';

export function normalizeVnContactPhone(raw: string): string | null {
  const compact = trimInvisible(raw).normalize('NFKC').replace(PHONE_SEPARATORS, '');
  let local = compact;
  if (compact.startsWith('+84')) local = `0${compact.slice(3)}`;
  else if (compact.startsWith('0084')) local = `0${compact.slice(4)}`;
  else if (compact.startsWith('84') && compact.length === 11) local = `0${compact.slice(2)}`;
  return VN_CONTACT_MOBILE.test(local) ? local : null;
}

/** Trần sổ địa chỉ mỗi khách: GET /me/addresses trả toàn bộ, và mỗi dòng đi theo đơn dưới dạng snapshot. */
export const MAX_ADDRESSES_PER_USER = 20;
export const ADDRESS_LIMIT_MESSAGE = `Bạn đã lưu đủ ${MAX_ADDRESSES_PER_USER} địa chỉ. Bạn xoá bớt địa chỉ cũ rồi thêm tiếp nhé.`;

/** Mã lỗi ổn định để FE nhận diện (message tiếng Việt có thể đổi câu chữ). */
export const ADDRESS_IN_USE_BY_SUBSCRIPTION = 'ADDRESS_IN_USE_BY_SUBSCRIPTION';

/** Mã lỗi khi Ví còn tiền mà khách chưa đồng ý bỏ số dư, hoặc số dư đã đổi so với số khách đã thấy. */
export const WALLET_FORFEIT_CONSENT = 'WALLET_FORFEIT_CONSENT';

export interface WalletForfeitConsentInput {
  /** Số dư Ví khách đã thấy trên màn hình lúc bấm gửi. */
  acknowledgedWalletBalance?: number;
  accepted?: boolean;
}

function addressInUseError(productNames: string[]): BadRequestException {
  const which = productNames.length > 0 ? ` "${[...new Set(productNames)].join('", "')}"` : '';
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: ADDRESS_IN_USE_BY_SUBSCRIPTION,
    message: `Địa chỉ đang dùng cho gói giao định kỳ${which}, hãy đổi địa chỉ của gói trước.`,
  });
}

/**
 * Mở đầu mọi giao dịch ghi sổ địa chỉ (tạo, sửa, xoá): các giao dịch của cùng một khách xếp hàng theo một khoá
 * advisory nên không đan xen việc chọn mặc định (không để lại 0 hoặc 2 mặc định) và không có hai thứ tự khoá dòng
 * khác nhau gây deadlock. Không khoá dòng users: ví, điểm, đăng nhập, cron gói đều UPDATE users và gói giao ngay
 * giữ khoá dòng địa chỉ rồi mới khoá users, nên khoá dòng users ở đây sẽ đảo thứ tự khoá với tạo gói (40P01).
 */
async function lockAddressBook(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`address-book:${userId}`}))`;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private readonly contactPhoneProbe = new ContactPhoneProbeGuard();

  constructor(
    private readonly prisma: PrismaService,
    // Optional: mirror DealerService/GameService — 18+ chỗ test dựng service trực tiếp không
    // truyền notifications. Thiếu wiring thì log cảnh báo, KHÔNG im lặng bỏ qua.
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly geo?: GeoService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  async getMe(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { tier: true },
    });
    return this.present(user);
  }

  /** Lựa chọn "nhận tin xác nhận hành trình đơn qua Zalo" (hợp đồng tubu-mss-order-events mục 7), tách khỏi tin khuyến mãi. */
  async orderZaloUpdates(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { notifyOrderZalo: true, notifyOrderZaloAt: true, notifyOrderZaloSource: true },
    });
    return { enabled: u.notifyOrderZalo, updatedAt: u.notifyOrderZaloAt?.toISOString() ?? null, source: u.notifyOrderZaloSource };
  }

  /** Bật/tắt ở trang Cài đặt thông báo; lưu mốc, nguồn và phiên bản câu chữ làm bằng chứng đồng ý. */
  async setOrderZaloUpdates(userId: string, enabled: boolean) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { notifyOrderZalo: enabled, notifyOrderZaloAt: new Date(), notifyOrderZaloSource: 'account_settings', notifyOrderZaloTextVersion: ORDER_ZALO_CONSENT_TEXT_VERSION },
    });
    return this.orderZaloUpdates(userId);
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    // dob đến dạng "YYYY-MM-DD" → ép về Date (Prisma DateTime không nhận date-only string).
    const { dob, ...rest } = dto;
    if (rest.fullName !== undefined && !NO_HTML.test(rest.fullName)) {
      const current = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
      if (trimInvisible(current?.fullName ?? '') !== trimInvisible(rest.fullName)) throw new BadRequestException('Tên không được chứa ký tự < hoặc >.');
    }
    const data: { fullName?: string; email?: string; avatarUrl?: string } = { ...rest };
    if (dob !== undefined) {
      const parsed = new Date(dob);
      // DTO chỉ khớp SHAPE "YYYY-MM-DD" bằng regex, KHÔNG kiểm tra ngày có thật tồn tại.
      // 2 kiểu input vô lý cùng khớp regex nhưng cần chặn khác nhau:
      //  - Tháng ngoài 01-12 (vd "2024-13-01") → new Date() trả Invalid Date; nếu lọt xuống
      //    Prisma, .toISOString() nội bộ throw RangeError → 500 thô.
      //  - Ngày ngoài số ngày thực của tháng (vd "2024-02-30") → new Date() KHÔNG báo lỗi mà
      //    ÂM THẦM lăn sang tháng sau (2024-02-30 → 2024-03-01) → lưu sai ngày sinh mà
      //    không ai biết (ảnh hưởng voucher sinh nhật). Round-trip qua ISO string để bắt cả 2.
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dob) {
        throw new BadRequestException('dob không phải một ngày hợp lệ.');
      }

      // A3-04 (audit 2026-09): dob trước đây sửa được tự do bất kỳ lúc nào → khách đổi dob
      // sang "ngày mai" mỗi tháng để cày voucher sinh nhật (50.000đ, KHÔNG minOrder — xem
      // vouchers.service.ts birthdayVouchers()). Khoá idempotency của cron cấp voucher chỉ
      // chặn theo `BIRTHDAY-<năm>-<tháng>-<userId>`, KHÔNG chặn theo việc dob có thật hay có
      // đứng yên đủ lâu không — mỗi tháng đổi dob là một reason mới, không bị chặn trùng.
      // Fix đơn giản và chắc: dob chỉ ĐẶT ĐƯỢC MỘT LẦN; sửa lại (đính chính) phải qua CSKH,
      // không tự phục vụ. Đây là đánh đổi chấp nhận được cho một tính năng giá trị thấp.
      // updateMany + where dob:null (thay vì findUnique rồi update riêng) để 2 request ghi
      // đồng thời không cùng đọc thấy null rồi cùng lọt qua — Postgres khoá theo dòng nên chỉ
      // request nào TỚI TRƯỚC mới khớp where, request sau đọc lại thấy dob đã khác null.
      const guarded = await this.prisma.user.updateMany({ where: { id: userId, dob: null }, data: { dob: parsed } });
      if (guarded.count === 0) {
        throw new BadRequestException(
          'Ngày sinh chỉ có thể đặt một lần và không tự sửa lại được. Bạn liên hệ CSKH nếu cần đính chính nhé.',
        );
      }
      // Đã ghi dob ở updateMany trên — KHÔNG gắn lại vào `data` (tránh update() ghi đè lần 2).
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
      include: { tier: true },
    });
    return this.present(user);
  }

  /**
   * Lưu SĐT liên hệ cho thành viên đăng nhập từ Website chưa có `user.phone` (`phone === null`).
   * Giữ `phoneVerifiedAt = null` (phân biệt với SĐT giải mã từ token Zalo), chặn hoàn toàn chiếm đoạt tài khoản khác
   * hoặc nhận nhầm lời mời nhân sự (`role_grants`), và mở ngay điều kiện Đổi rác lấy quà (`WasteAccessService`).
   */
  async setContactPhone(userId: string, rawPhone: string) {
    const normalized = normalizeVnContactPhone(rawPhone);
    if (!normalized) {
      throw new BadRequestException(INVALID_CONTACT_PHONE_MESSAGE);
    }
    // Hết lượt bị 409 trong ngày thì không tra DB nữa: câu 409 là chỗ lộ "SĐT này đã có tài khoản / là nhân sự".
    this.contactPhoneProbe.assertAllowed(userId);

    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { tier: true },
    });
    if (!current) throw new NotFoundException('Không tìm thấy tài khoản.');
    if (!current.zaloId || current.zaloId.startsWith('guest_')) {
      throw new ForbiddenException(GUEST_CONTACT_PHONE_MESSAGE);
    }
    if (current.phone === normalized) {
      return this.present(current);
    }
    if (current.phone !== null) {
      throw new ConflictException(CONTACT_PHONE_ALREADY_SET_MESSAGE);
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const [owner, grant] = await Promise.all([
          tx.user.findUnique({ where: { phone: normalized }, select: { id: true } }),
          tx.roleGrant.findFirst({ where: { phone: normalized, revokedAt: null }, select: { id: true } }),
        ]);
        const taken = !!owner && owner.id !== userId;
        if (taken || grant) {
          this.contactPhoneProbe.recordConflict(userId);
          throw new ConflictException(taken ? CONTACT_PHONE_TAKEN_MESSAGE : CONTACT_PHONE_NEEDS_SUPPORT_MESSAGE);
        }

        const guarded = await tx.user.updateMany({
          where: { id: userId, phone: null },
          data: { phone: normalized },
        });
        if (guarded.count === 0) {
          const fresh = await tx.user.findUnique({ where: { id: userId }, include: { tier: true } });
          if (fresh?.phone === normalized) return fresh;
          throw new ConflictException(CONTACT_PHONE_ALREADY_SET_MESSAGE);
        }

        await recordUserAdminEvent(tx, {
          userId,
          kind: 'CONTACT_PHONE_SET',
          from: null,
          to: normalized,
          reason: 'Lưu SĐT liên hệ từ Website',
          actorId: userId,
        });

        return tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: { tier: true },
        });
      });
      return this.present(updated);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.contactPhoneProbe.recordConflict(userId);
        throw new ConflictException(CONTACT_PHONE_TAKEN_MESSAGE);
      }
      throw err;
    }
  }

  listAddresses(userId: string) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { id: 'asc' }],
    });
  }

  async createAddress(userId: string, dto: CreateAddressDto) {
    await assertDeliverableAddress(this.geo, dto);
    return this.prisma.$transaction(
      async (tx) => {
        // Read Committed + khoá advisory theo khách: mỗi câu sau khoá đọc dữ liệu mới, 2 request tạo địa chỉ
        // đầu tiên đồng thời không thể cùng đọc count=0.
        await lockAddressBook(tx, userId);
        const count = await tx.address.count({ where: { userId } });
        if (count >= MAX_ADDRESSES_PER_USER) throw new BadRequestException(ADDRESS_LIMIT_MESSAGE);
        // Địa chỉ đầu tiên luôn là mặc định, kể cả khi client gửi isDefault=false (checkout và đổi rác dựa vào địa chỉ mặc định).
        const makeDefault = count === 0 || dto.isDefault === true;
        if (makeDefault) {
          await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
        }
        return tx.address.create({ data: { ...dto, isDefault: makeDefault, userId } });
      },
    );
  }

  async updateAddress(userId: string, id: string, dto: UpdateAddressDto) {
    const current = await this.assertOwner(userId, id);
    // Chỉ sửa SĐT/đặt mặc định thì không bắt khách sửa luôn địa giới (checkout sẽ nhắc khi đặt đơn).
    if (dto.provinceCode !== undefined || dto.wardCode !== undefined) {
      await assertDeliverableAddress(this.geo, {
        provinceCode: dto.provinceCode ?? current.provinceCode,
        wardCode: dto.wardCode ?? current.wardCode,
      });
    }
    if (dto.isDefault === false && current.isDefault) {
      throw new BadRequestException('Hãy chọn một địa chỉ khác làm địa chỉ mặc định.');
    }
    return this.prisma.$transaction(
      async (tx) => {
        // lockAddressBook tuần tự hoá 2 update isDefault:true đồng thời nên không cần Serializable.
        await lockAddressBook(tx, userId);
        if (dto.isDefault) {
          await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
        }
        return tx.address.update({ where: { id }, data: dto });
      },
    );
  }

  /**
   * Q-12 (C-014): địa chỉ đang dùng cho gói giao định kỳ ACTIVE/PAUSED thì KHÔNG cho xoá — khách đổi địa
   * chỉ của gói trước. Gói đã huỷ không còn sinh đơn nên đi theo địa chỉ như trước (FK nay là RESTRICT).
   */
  async deleteAddress(userId: string, id: string) {
    await this.assertOwner(userId, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockAddressBook(tx, userId);
        // Khoá dòng địa chỉ: tạo gói song song (INSERT có FK cần FOR KEY SHARE) phải chờ tới khi xoá xong
        // rồi thất bại vì FK, thay vì chen vào giữa lúc kiểm và lúc xoá. Không dùng Serializable ở đây:
        // snapshot lấy trước khi chờ khoá sẽ không thấy gói vừa tạo song song.
        await tx.$queryRaw`SELECT "id" FROM "addresses" WHERE "id" = ${id} FOR UPDATE`;
        const inUse = await tx.subscription.findMany({
          where: { addressId: id, status: { in: ['ACTIVE', 'PAUSED'] } },
          select: { variation: { select: { product: { select: { name: true } } } } },
          orderBy: { createdAt: 'asc' },
        });
        if (inUse.length > 0) throw addressInUseError(inUse.map((s) => s.variation.product.name));
        await tx.subscription.deleteMany({ where: { addressId: id, status: 'CANCELLED' } });
        const doomed = await tx.address.findUnique({ where: { id }, select: { isDefault: true } });
        await tx.address.delete({ where: { id } });
        if (doomed?.isDefault) {
          // Cùng thứ tự listAddresses trả cho khách: không có mặc định thì lấy id nhỏ nhất, để khách luôn còn một địa chỉ mặc định.
          const next = await tx.address.findFirst({ where: { userId }, orderBy: { id: 'asc' }, select: { id: true } });
          if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
        }
      });
    } catch (err) {
      // Lưới an toàn: có gói gắn vào địa chỉ mà bước kiểm không thấy thì FK RESTRICT chặn (P2003).
      if ((err as { code?: string })?.code === 'P2003') throw addressInUseError([]);
      throw err;
    }
    return { ok: true };
  }

  private async assertOwner(userId: string, addressId: string) {
    const addr = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!addr) throw new NotFoundException('Không tìm thấy địa chỉ.');
    if (addr.userId !== userId) throw new ForbiddenException('Địa chỉ không thuộc về bạn.');
    return addr;
  }

  /** Lưu kết quả onboarding quiz (segments) vào metadata + đánh dấu đã onboard. */
  async completeOnboarding(userId: string, segments: string[]) {
    const updated = await this.prisma.$transaction(async (tx) => {
      // Khoá dòng users rồi mới đọc metadata: duyệt hồ sơ đại lý ghi dealerTierId vào cùng cột (cũng gộp từ dòng đã khoá), ghi lại bản đọc
      // trước đó sẽ xoá mất bậc vừa cấp. NO KEY UPDATE như duyệt hồ sơ để không đợi KEY SHARE của khoá ngoại.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const metadata = { ...(user.metadata as Record<string, unknown> | null), segments, onboardedAt: new Date().toISOString() };
      return tx.user.update({
        where: { id: userId },
        data: { metadata },
        include: { tier: true },
      });
    });
    return this.present(updated);
  }

  /**
   * A1-03 (audit 2026-09): nút "Gửi yêu cầu xoá tài khoản" trước đây chỉ hiện snackbar giả, không
   * gọi API nào. Ở đây chỉ ghi nhận YÊU CẦU + báo admin qua NotificationsService
   * (common/notify-admins); việc ẩn danh thật do admin bấm "Xử lý" ở web admin
   * (AccountDeletionService.process, C-016) sau khi CSKH liên hệ khách. Idempotent-ish: đã có
   * yêu cầu PENDING thì trả lại chính yêu cầu đó, không tạo dòng mới (khách bấm nhiều lần không
   * tạo hàng đợi vô hạn cho CSKH).
   */
  async requestAccountDeletion(userId: string, reason?: string, consent: WalletForfeitConsentInput = {}) {
    // Khoá dòng user (cùng mức khoá với sổ Ví) để số dư đọc ở đây và dòng đồng ý ghi xuống cùng một thời điểm; ghi Ví đến sau
    // vẫn bị chặn ở lúc xử lý vì AccountDeletionService so lại số dư với số khách đã đồng ý.
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ walletBalance: number }[]>`
        SELECT "walletBalance" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      if (!locked[0]) throw new NotFoundException('Không tìm thấy tài khoản.');
      const balance = locked[0].walletBalance;
      const consented = balance > 0 && consent.accepted === true && consent.acknowledgedWalletBalance === balance;
      // Mini App bản đã phát hành chỉ gửi { reason }: không có trường đồng ý nào thì vẫn ghi yêu cầu như trước (không lưu đồng ý);
      // lúc xử lý admin thấy "khách chưa đồng ý bỏ số dư". Có trường mà sai/thiếu tick/lệch số thì từ chối.
      const sentConsentFields = consent.accepted !== undefined || consent.acknowledgedWalletBalance !== undefined;
      if (balance > 0 && !consented && sentConsentFields) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          code: WALLET_FORFEIT_CONSENT,
          walletBalance: balance,
          message:
            consent.accepted === true && consent.acknowledgedWalletBalance !== balance
              ? `Số dư Ví Tubu vừa đổi, hiện còn ${vnd(balance)}. Bạn xem lại và đồng ý lần nữa để gửi yêu cầu xoá.`
              : `Ví Tubu còn ${vnd(balance)}. Xoá tài khoản thì số dư này mất và không hoàn lại. Bạn cần đồng ý để gửi yêu cầu xoá.`,
        });
      }
      const consentData = consented ? { walletForfeitAmount: balance, walletForfeitConsentAt: new Date() } : {};
      const existing = await tx.accountDeletionRequest.findFirst({
        where: { userId, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        if (consented) await tx.accountDeletionRequest.update({ where: { id: existing.id }, data: consentData });
        return { existing, user: null, request: null };
      }
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const request = await tx.accountDeletionRequest.create({
        data: { userId, reason: reason?.trim() || null, ...consentData },
      });
      return { existing: null, user, request };
    });
    if (outcome.existing) {
      return {
        alreadyRequested: true,
        createdAt: outcome.existing.createdAt,
        message: 'Bạn đã gửi yêu cầu xoá tài khoản trước đó. CSKH sẽ liên hệ xử lý trong vòng 3 ngày làm việc.',
      };
    }
    const { user, request } = outcome;
    if (!user || !request) throw new NotFoundException('Không tìm thấy tài khoản.');

    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'ACCOUNT_DELETION_REQUESTED',
        subject: `yêu cầu xoá tài khoản ${user.id} (request ${request.id})`,
        data: () => ({ user: user.fullName || user.phone || user.id, phone: user.phone ?? '' }),
      },
    ).catch((e) => this.logger.warn(`Báo admin yêu cầu xoá tài khoản ${userId} lỗi: ${(e as Error).message}`));

    return {
      alreadyRequested: false,
      createdAt: request.createdAt,
      message: 'Yêu cầu đã được ghi nhận. CSKH sẽ liên hệ xử lý trong vòng 3 ngày làm việc — tài khoản CHƯA bị xoá.',
    };
  }

  /** Webhook Zalo "rút đồng ý": tìm khách theo zaloId rồi đi đúng đường yêu cầu xoá của khách (PENDING, lặp thì không tạo thêm). Không có khách khớp thì không làm gì. */
  async requestAccountDeletionByZaloId(zaloId: string, reason: string, eventAtMs?: number): Promise<{ userId: string | null; alreadyRequested: boolean }> {
    const user = await this.prisma.user.findUnique({ where: { zaloId }, select: { id: true, createdAt: true } });
    if (!user) return { userId: null, alreadyRequested: false };
    // Lớp phụ sau kho nhớ body đã xử lý (consent-replay.store). Xử lý xong thì tài khoản cũ mất zaloId, khách vào lại thường sinh tài khoản MỚI cùng zaloId:
    // sự kiện có trước ngày tạo tài khoản này không nói về nó, bỏ qua. Không bao phủ trường hợp zaloId được gắn vào tài khoản cũ hơn (gộp theo SĐT, gắn Zalo cho tài khoản email).
    if (eventAtMs !== undefined && eventAtMs < user.createdAt.getTime()) return { userId: user.id, alreadyRequested: true };
    const res = await this.requestAccountDeletion(user.id, reason);
    return { userId: user.id, alreadyRequested: res.alreadyRequested };
  }

  /**
   * Mọi đường trả hồ sơ (GET, PATCH /me, SĐT liên hệ, onboarding) đi qua đây: web ghi thẳng kết quả PATCH vào cache hồ sơ, thiếu trường
   * thì nút "Xác minh bằng Zalo" chớp tắt tới lần tải lại.
   */
  private async present(user: Parameters<UsersService['serialize']>[0]) {
    return { ...this.serialize(user), zaloLinkOpen: await this.zaloLinkOpen(user.id) };
  }

  /** Nút "Xác minh bằng Zalo" (tubu-w81-03): mọi khách khi cờ công khai bật, còn không thì chỉ tài khoản thử nghiệm. Không có cấu hình thì đóng. */
  private async zaloLinkOpen(userId: string): Promise<boolean> {
    if (!this.config) return false;
    const [publicFlag, testerIds] = await Promise.all([
      this.config.get<unknown>(ZALO_LINK_PUBLIC_KEY, false),
      this.config.get<unknown>(ZALO_LINK_TESTER_IDS_KEY, []),
    ]);
    return zaloLinkOpenFor(userId, publicFlag, testerIds);
  }

  private serialize(user: {
    id: string;
    zaloId: string | null;
    phone: string | null;
    phoneVerifiedAt?: Date | null;
    email: string | null;
    fullName: string | null;
    dob?: Date | null;
    avatarUrl: string | null;
    role: string;
    tierId: string | null;
    referralCode: string;
    pointsBalance: number;
    pointsConvertedBalance: number;
    pointsMarketplaceBalance?: number;
    walletBalance: number;
    cashbackPending: number;
    metadata?: unknown;
    tier?: { id: string; name: string } | null;
  }) {
    const meta = (user.metadata ?? null) as { segments?: string[]; onboardedAt?: string } | null;
    return {
      id: user.id,
      zaloId: user.zaloId,
      phone: user.phone,
      // Web đọc để biết SĐT là số Zalo đã xác minh hay SĐT liên hệ tự gõ (tích điểm đơn sàn vào REVIEW, W45).
      phoneVerified: user.phoneVerifiedAt != null,
      email: user.email,
      fullName: user.fullName,
      dob: user.dob ? user.dob.toISOString().slice(0, 10) : null,
      avatarUrl: user.avatarUrl,
      role: user.role,
      tierId: user.tierId,
      tierName: user.tier?.name ?? null,
      referralCode: user.referralCode,
      pointsBalance: user.pointsBalance,
      // Lô quy đổi từ xu cũ (không hết hạn); pointsTotal là con số "Điểm Xanh" khách thấy.
      pointsConvertedBalance: user.pointsConvertedBalance,
      // Lô điểm tích từ đơn sàn (W42), chỉ dùng khi mua hàng.
      pointsMarketplaceBalance: user.pointsMarketplaceBalance ?? 0,
      pointsTotal: user.pointsBalance + user.pointsConvertedBalance + (user.pointsMarketplaceBalance ?? 0),
      walletBalance: user.walletBalance,
      cashbackPending: user.cashbackPending,
      onboarded: Boolean(meta?.onboardedAt),
      segments: meta?.segments ?? [],
      // Zalo đã gắn qua web "Xác minh bằng Zalo" (tên, ảnh lưu lúc gắn); null với tài khoản Zalo gốc hay chưa gắn.
      linkedZalo: linkedZaloOf(user.metadata, user.zaloId),
    };
  }
}
