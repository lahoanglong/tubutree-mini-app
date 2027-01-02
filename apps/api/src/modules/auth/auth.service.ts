import { safeErrorText } from '../../common/prisma-log-safe';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { ConflictException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { deriveKey } from '../../common/crypto/derived-key';
import type { AuthUser, JwtPayload, LoginResponse } from '@tubutree/shared-types';
import { Prisma, type User, type UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { Env } from '../../config/env.validation';
import { SessionStateService } from './session-state.service';
import { ZaloService, type ZaloUserInfo } from './zalo.service';
import {
  hasRealZaloId,
  isEmailLoginAccount,
  zaloLinkedElsewhere,
  zaloLinkEmailOnly,
  zaloLinkFailed,
  zaloLinkOtherZalo,
  zaloLinkRetry,
  type ZaloLinkResponse,
} from './zalo-link';
import { RbacService } from '../staff/rbac/rbac.service';
import { isAnonymized, resolveMergedUserId } from '../wallet/referral-reward';
import { roleClaims } from './session-state.service';
import { NotificationsService } from '../notifications/notifications.service';
import { sendReferralNotices, type ReferralNotice } from '../wallet/referral-notify';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { withLinkedZalo } from '../../common/linked-zalo';
import { firstTouchColumns } from '../../common/attribution';
import { VouchersService } from '../vouchers/vouchers.service';
import { ExternalChatService } from '../external-points/external-chat.service';
import { activeGrantWhere } from '../staff/rbac/active-grant';
import { phoneLinkAlreadyLinked, phoneLinkedElsewhere, phoneLinkHasOtherPhone, phoneLinkNotAllowed, phoneLinkRetry, type PhoneLinkResponse } from './phone-link';
import { maskPhone } from './web-login/phone-otp.rules';
import { hasActiveTestGrant } from '../checkout/order-test-grant';
import { guestZaloId,isHashedGuestKey, legacyGuestZaloId } from './device-id';
import { emailIdentityUnchanged, emailLoginZaloId, isForeignAliasOwner, legacyEmailLoginZaloId, separateEmailLoginZaloId } from './web-login/email-otp.rules';

import {
  GUEST_MERGE_LOCK_KEY,
  MERGE_ANCESTOR_CAP,
  MERGE_BUSY_MESSAGE,
  MERGE_TX_OPTIONS,
  isMergeBusy,
  lockMergeRows,
  lockSourceBalances,
  moveAccountRows,
  moveBalances,
  retireSource,
  rewireReferrals,
} from './account-merge-core';

export { GUEST_MERGE_LOCK_KEY, MERGE_ANCESTOR_CAP, isMergeBusy };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly zalo: ZaloService,
    private readonly rbac: RbacService,
    // Optional: test dựng tay 5 tham số vẫn chạy, chỉ không báo người mời bị thu thưởng lúc gộp.
    @Optional() private readonly notifications?: NotificationsService,
    // Optional như notifications: không có thì chỉ cron giờ cấp voucher chào mừng.
    @Optional() private readonly vouchers?: VouchersService,
    // Optional như hai cái trên: không có thì đơn chat chờ SĐT chỉ được cron 30 phút liên kết.
    @Optional() private readonly externalChat?: ExternalChatService,
    // Optional như các cái trên: có thì thu hồi phiên xoá luôn bản cache role của tiến trình này.
    @Optional() private readonly sessionState?: SessionStateService,
  ) {}

  /**
   * D2-07a: voucher chào mừng ngay khi tài khoản thật xuất hiện (tạo mới bằng Zalo, tạo mới bằng OTP số điện thoại, hoặc nâng cấp từ khách vãng lai), để lần mở
   * đầu khách đã thấy mã. Lỗi ở đây không được làm rớt đăng nhập: cron mỗi giờ của VouchersService cùng một mã tất định nên vẫn
   * cấp bù trong 24h đầu (với khách vãng lai nâng cấp muộn hơn 24h thì cron không còn thấy họ, nên đường này là đường duy nhất).
   * `personPhone` là số của khách mà tài khoản này có thể KHÔNG lưu (số Zalo trùng số đã xác minh OTP của tài khoản khác): voucher chào mừng
   * tính theo người nên cần số này để nhận ra họ đã nhận mã ở tài khoản kia (W300c).
   */
  private async grantWelcomeVoucher(userId: string, personPhone?: string | null): Promise<void> {
    if (!this.vouchers) return;
    try {
      await this.vouchers.grantWelcomeNow(userId, { becameRealNow: true, personPhone });
    } catch (err) {
      this.logger.warn(`Cấp voucher chào mừng cho ${userId} lỗi, chờ cron: ${safeErrorText(err)}`);
    }
  }

  /**
   * Đăng nhập KHÁCH (guest) theo deviceId — dùng khi Zalo login chưa khả dụng
   * (app chưa kích hoạt -1401). Tạo/lấy user ổn định theo thiết bị để app chạy đầy đủ; khoá lưu là băm của deviceId (device-id.ts).
   * Khi Zalo login khả dụng, có thể nâng cấp guest → tài khoản Zalo qua phone-merge.
   */
  async loginAsGuest(deviceId: string, referralCode?: string, firstTouch?: unknown): Promise<LoginResponse> {
    return this.issueTokens(await this.ensureGuestUser(deviceId, referralCode, firstTouch));
  }

  /** Dòng khách của deviceId (tạo khi chưa có). Đặt hàng không đăng nhập trên web (checkout/guest) dùng dòng này mà không cấp phiên. */
  async ensureGuestUser(deviceId: string, referralCode?: string, firstTouch?: unknown): Promise<User> {
    const guestKey = guestZaloId(deviceId);
    let user = await this.prisma.user.findUnique({ where: { zaloId: guestKey } });
    if (!user) user = await this.adoptLegacyGuest(deviceId, guestKey);
    if (!user) {
      try {
        user = await this.prisma.user.create({
          data: {
            zaloId: guestKey,
            fullName: 'Khách',
            referralCode: await this.generateReferralCode(),
            referredById: await this.resolveReferrerId(referralCode),
            ...firstTouchColumns(firstTouch),
          },
        });
      } catch (err) {
        // 2 request guest-login đồng thời cùng deviceId → P2002 trên zaloId; dùng lại
        // user vừa được request kia tạo thay vì làm rớt phiên đăng nhập hợp lệ.
        user = await this.recoverFromZaloIdConflict(err, guestKey);
      }
    }
    return user;
  }

  /**
   * Đơn đặt không đăng nhập trên web (checkout/guest) về tài khoản Zalo vừa đăng nhập trên cùng trình duyệt: gộp dòng khách của deviceId
   * bằng đúng mergeGuestInto (đơn, địa chỉ, và mọi thứ khác theo luật gộp sẵn có; không thêm điểm). Chỉ gộp dòng khách chưa có SĐT và có
   * đơn vãng lai. Giỏ máy chủ của khách chỉ là bản sao giỏ trên trình duyệt nên xoá trước, không thì giỏ bị cộng hai lần. Trả số đơn đã
   * chuyển; 0 khi không có gì để gộp hoặc lần gọi song song khác đã gộp.
   */
  async claimGuestOrders(targetUserId: string, deviceId: string): Promise<number> {
    const guest = await this.prisma.user.findUnique({ where: { zaloId: guestZaloId(deviceId) } });
    if (!guest || guest.phone || guest.mergedIntoId || guest.id === targetUserId) return 0;
    if ((await this.prisma.order.count({ where: { userId: guest.id, guestPhone: { not: null }, ...INCLUDE_DELETED } })) === 0) return 0;
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    const targetZaloId = target?.zaloId;
    if (!target || !targetZaloId || targetZaloId.startsWith('guest_') || target.isBlocked) return 0;
    // Hai lần gọi chồng (hai tab vừa đăng nhập) xếp hàng ở khoá này: lần sau đọc lại thấy dòng khách đã gộp nên trả 0, số đơn và sự kiện
    // không bị đếm hai lần. Lần gộp chạy tx riêng của nó trên kết nối khác; tx này chỉ giữ khoá advisory, không khoá dòng nào.
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`guest-claim:${guest.id}`}))`;
        const fresh = await tx.user.findUnique({ where: { id: guest.id }, select: { zaloId: true, phone: true, mergedIntoId: true } });
        if (!fresh || fresh.phone || fresh.mergedIntoId || fresh.zaloId !== guest.zaloId) return 0;
        const moving = await tx.order.count({ where: { userId: guest.id, guestPhone: { not: null }, ...INCLUDE_DELETED } });
        if (moving === 0) return 0;
        await this.prisma.cartItem.deleteMany({ where: { cart: { userId: guest.id } } });
        await this.mergeGuestInto(guest, target, { zaloId: targetZaloId }, null);
        const after = await this.prisma.user.findUnique({ where: { id: guest.id }, select: { mergedIntoId: true } });
        return after?.mergedIntoId === target.id ? moving : 0;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  }

  /**
   * Dòng khách tạo trước khi băm mang khoá thô `guest_<deviceId>`: đổi tại chỗ sang khoá băm để không mất tài khoản (điểm, đơn,
   * giỏ). updateMany có điều kiện trên khoá cũ nên hai request song song chỉ một bên đổi được; bên còn lại đọc lại theo khoá băm.
   */
  private async adoptLegacyGuest(deviceId: string, guestKey: string): Promise<User | null> {
    const legacyKey = legacyGuestZaloId(deviceId);
    // deviceId có `_merged_` làm khoá thô trùng khoá của một dòng khách đã gộp: dòng đó không còn là của thiết bị nào.
    if (isHashedGuestKey(legacyKey) || legacyKey.includes('_merged_')) return null;
    const legacy = await this.prisma.user.findUnique({ where: { zaloId: legacyKey } });
    if (!legacy) return null;
    try {
      await this.prisma.user.updateMany({ where: { id: legacy.id, zaloId: legacyKey }, data: { zaloId: guestKey } });
    } catch (err) {
      // Khoá băm vừa được request khác tạo: dùng dòng đó.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
    return this.prisma.user.findUnique({ where: { zaloId: guestKey } });
  }

  /** Luồng đăng nhập Mini App: verify token Zalo → upsert user (+ SĐT) → trả JWT. */
  async loginWithZaloMiniApp(
    code: string,
    accessToken: string,
    phoneToken?: string,
    referralCode?: string,
    firstTouch?: unknown,
  ): Promise<LoginResponse> {
    // code hiện chưa cần đổi token server-side cho mini app (token đã do SDK cấp);
    // giữ tham số để mở rộng OAuth web sau này.
    void code;
    const info = await this.zalo.getUserInfo(accessToken);

    // Giải mã SĐT (nếu FE gửi kèm token getPhoneNumber). Không chặn login nếu lỗi.
    const phone = phoneToken
      ? await this.zalo.resolvePhoneNumber(phoneToken, accessToken)
      : null;

    let user = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId } });

    // Merge theo SĐT (spec §6.1): user web đăng ký bằng phone, chưa có zaloId →
    // gắn zaloId vào tài khoản đó để dùng chung điểm/đơn thay vì tạo tài khoản trùng.
    if (!user && phone) {
      const byPhone = await this.prisma.user.findUnique({ where: { phone } });
      // Không gộp vào tài khoản đã xác minh SĐT bằng OTP (zaloId null + phoneVerifiedAt): số bị thu hồi/cấp lại thì chủ Zalo cũ sẽ chiếm tài khoản của người giữ SIM mới.
      // Rơi xuống nhánh tạo tài khoản Zalo riêng (phoneIfFree không gắn số đã có chủ xác minh).
      if (byPhone && !byPhone.zaloId && !byPhone.phoneVerifiedAt) {
        return this.issueTokens(
          await this.prisma.user.update({
            where: { id: byPhone.id },
            data: {
              zaloId: info.zaloId,
              fullName: byPhone.fullName ?? info.name,
              avatarUrl: byPhone.avatarUrl ?? info.avatar,
              // Zalo vừa trả đúng số của tài khoản web này.
              phoneVerifiedAt: new Date(),
            },
          }),
        );
      }
    }

    if (!user) {
      const checkedPhone = await this.phoneIfFree(phone);
      try {
        user = await this.prisma.user.create({
          data: {
            zaloId: info.zaloId,
            fullName: info.name,
            avatarUrl: info.avatar,
            phone: checkedPhone,
            ...(checkedPhone ? { phoneVerifiedAt: new Date() } : {}),
            referralCode: await this.generateReferralCode(),
            referredById: await this.resolveReferrerId(referralCode),
            ...firstTouchColumns(firstTouch),
          },
        });
      } catch (err) {
        // Phòng thủ race condition: 2 request đăng nhập đồng thời cùng SĐT → P2002. Fallback bỏ phone để không crash 409.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && checkedPhone) {
          try {
            user = await this.prisma.user.create({
              data: {
                zaloId: info.zaloId,
                fullName: info.name,
                avatarUrl: info.avatar,
                referralCode: await this.generateReferralCode(),
                referredById: await this.resolveReferrerId(referralCode),
                ...firstTouchColumns(firstTouch),
              },
            });
          } catch (retryErr) {
            // Retry vẫn đụng — lần này chỉ có thể là zaloId (đã bỏ phone) do 2 request
            // đăng nhập đồng thời cùng tài khoản Zalo mới → dùng lại user vừa được tạo.
            user = await this.recoverFromZaloIdConflict(retryErr, info.zaloId);
          }
        } else {
          // P2002 không phải do phone (hoặc không có phone) → chỉ có thể là zaloId
          // (2 request đăng nhập đồng thời cùng tài khoản Zalo mới).
          user = await this.recoverFromZaloIdConflict(err, info.zaloId);
        }
      }
      await this.grantWelcomeVoucher(user.id, phone);
      return this.issueTokens(user);
    }

    // User Zalo đã tồn tại → đồng bộ tên/avatar + SĐT Zalo vừa trả (lưu lần đầu, làm mới mốc xác minh, hoặc đổi số).
    const data: { fullName?: string; avatarUrl?: string | null; phone?: string; phoneVerifiedAt?: Date } = {};
    if (info.name && user.fullName !== info.name) {
      data.fullName = info.name;
      data.avatarUrl = info.avatar ?? user.avatarUrl;
    }
    Object.assign(data, await this.zaloPhoneFields(user, phone));
    if (Object.keys(data).length > 0) user = await this.writeZaloPhone(user, phone, data);

    return this.issueTokens(user);
  }

  /**
   * A7-01 (audit 2026-09): điểm gọi DUY NHẤT để "xin/đính SĐT" giữa một phiên ĐÃ đăng nhập
   * (kể cả khách) — checkout ensurePhone() và nâng cấp ngầm ở store/auth.ts restore(). Khác
   * loginWithZaloMiniApp(): luôn nhận `currentUserId` từ JWT của phiên ĐANG chạy (controller
   * lấy qua @CurrentUser(), không phải field client tự khai — nếu để client tự khai thì ai
   * cũng có thể "gộp" giỏ/điểm/đơn của một userId bất kỳ vào tài khoản của họ). Vì luôn biết
   * chính xác phiên hiện tại là ai, hàm này KHÔNG BAO GIỜ âm thầm trả token của một user khác
   * mà bỏ lại giỏ/địa chỉ/điểm của phiên cũ (đúng lỗi gốc của A7-01):
   *
   *  - Zalo trên máy xác nhận ĐÚNG danh tính đang có (kể cả gọi lại nhiều lần) → không có ai
   *    khác để đổi, chỉ gắn thêm SĐT nếu còn thiếu.
   *  - Phiên hiện tại là KHÁCH (`zaloId` dạng `guest_h_<băm deviceId>`) và chưa ai giữ zaloId Zalo
   *    vừa xác nhận → "nâng cấp" NGAY dòng khách hiện tại (đổi zaloId/tên/avatar, giữ nguyên
   *    id) — giỏ/địa chỉ/điểm/đơn tự động đúng vì vẫn cùng 1 id, không cần gộp, không rủi ro.
   *  - Phiên hiện tại là KHÁCH nhưng zaloId (hoặc SĐT) đó đã thuộc một user THẬT khác có từ
   *    trước → gộp dữ liệu giá trị/rủi ro cao nhất của khách (giỏ, sổ địa chỉ, số dư điểm (cả lô
   *    quy đổi không hết hạn)/ví/
   *    cashback + sổ giao dịch, lịch sử đơn) vào user đó rồi trả token của user đó.
   *  - Phiên hiện tại KHÔNG PHẢI khách (đã là Zalo thật) nhưng Zalo trên máy giờ lại là một
   *    danh tính KHÁC — gộp 2 tài khoản THẬT với nhau là quyết định nghiệp vụ lớn (số dư ví
   *    thật, đơn hàng của CẢ HAI bên); không tự quyết trong bản vá khẩn cấp này. An toàn hơn
   *    là từ chối rõ ràng, không âm thầm đổi danh tính (đúng lỗi A7-01 đang vá).
   */
  async ensurePhoneForCurrentUser(
    currentUserId: string,
    code: string,
    accessToken: string,
    phoneToken?: string,
  ): Promise<LoginResponse> {
    void code; // giữ tham số để đồng nhất với loginWithZaloMiniApp, mở rộng OAuth server-side sau này.
    const currentUser = await this.prisma.user.findUniqueOrThrow({ where: { id: currentUserId } });
    if (currentUser.mergedIntoId) throw this.sessionExpired();
    const info = await this.zalo.getUserInfo(accessToken);
    const phone = phoneToken ? await this.zalo.resolvePhoneNumber(phoneToken, accessToken) : null;

    if (currentUser.zaloId === info.zaloId) {
      // Trường hợp tầm thường: đúng danh tính đang có → không có ai khác để gộp/đổi.
      return this.issueTokens(await this.attachPhoneIfMissing(currentUser, phone));
    }

    const isGuest = (currentUser.zaloId?.startsWith('guest_') ?? false) && !currentUser.zaloId?.includes('_merged_');
    if (!isGuest) throw this.zaloMismatch(currentUser, info.zaloId);

    const existingByZalo = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId } });
    if (existingByZalo) {
      // Chính dòng khách này vừa được một request song song nâng cấp tại chỗ (currentUser đọc
      // trước đó nên còn zaloId khách) — gộp vào chính nó sẽ đổi zaloId làm hỏng tài khoản.
      if (existingByZalo.id === currentUser.id) return this.issueTokens(existingByZalo);
      return this.issueTokens(await this.mergeGuestInto(currentUser, existingByZalo, info, phone));
    }
    if (phone) {
      const existingByPhone = await this.prisma.user.findUnique({ where: { phone } });
      // Cùng luật với loginWithZaloMiniApp: tài khoản đã xác minh SĐT bằng OTP (zaloId null) không bị gộp tự động.
      if (existingByPhone && !existingByPhone.zaloId && !existingByPhone.phoneVerifiedAt) {
        return this.issueTokens(await this.mergeGuestInto(currentUser, existingByPhone, info, phone));
      }
    }

    // Không ai giữ danh tính Zalo này → nâng cấp TẠI CHỖ chính dòng khách hiện tại thay vì
    // tạo user mới rồi gộp — giỏ/địa chỉ/điểm/đơn đã đúng sẵn vì cùng 1 id.
    const checkedPhone = await this.phoneIfFree(phone, currentUser.id);
    try {
      // Có điều kiện: một request song song có thể vừa gộp chính dòng khách này (đọc ở trên trước lúc nó commit). Nâng cấp
      // vô điều kiện sẽ ghi đè zaloId của dòng đã gộp mà mergedIntoId vẫn trỏ tài khoản đích.
      const upgrade = (fromZaloId: string | null) =>
        this.prisma.user.updateMany({
          where: { id: currentUser.id, zaloId: fromZaloId, mergedIntoId: null },
          data: {
            zaloId: info.zaloId,
            fullName: info.name,
            avatarUrl: info.avatar ?? currentUser.avatarUrl,
            ...(checkedPhone ? { phone: checkedPhone, phoneVerifiedAt: new Date() } : {}),
          },
        });
      let upgraded = await upgrade(currentUser.zaloId);
      let fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: currentUser.id } });
      // Khoá khách có thể vừa đổi sang dạng băm (adoptLegacyGuest, hoặc câu backfill ở runbook 1.14) giữa lúc đọc và lúc ghi:
      // dòng vẫn là khách, thử lại một lần với khoá hiện tại thay vì bắt khách đăng xuất.
      if (
        upgraded.count === 0 &&
        fresh.zaloId?.startsWith('guest_') &&
        !fresh.zaloId.includes('_merged_') &&
        !fresh.mergedIntoId
      ) {
        upgraded = await upgrade(fresh.zaloId);
        fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: currentUser.id } });
      }
      if (upgraded.count === 1 || fresh.zaloId === info.zaloId) {
        await this.grantWelcomeVoucher(fresh.id, phone);
        return this.issueTokens(fresh);
      }
      if (fresh.mergedIntoId) throw this.sessionExpired();
      throw this.zaloMismatch(fresh, info.zaloId);
    } catch (err) {
      // Hai máy khách khác nhau cùng nâng cấp lên một tài khoản Zalo mới cùng lúc: máy thắng đã
      // giữ zaloId, máy thua gộp vào dòng đó thay vì trả 500.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      const winner = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId } });
      if (!winner || winner.id === currentUser.id) throw err;
      return this.issueTokens(await this.mergeGuestInto(currentUser, winner, info, phone));
    }
  }

  /** Giống JwtStrategy: client đi đường refresh rồi đăng nhập lại như mọi phiên hết hạn. */
  private sessionExpired(): UnauthorizedException {
    return new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', code: 'SESSION_EXPIRED', message: 'Phiên đăng nhập không còn hợp lệ.' });
  }

  private zaloMismatch(user: User, zaloId: string): ConflictException {
    this.logger.warn(
      `ensurePhone: user ${user.id} (không phải phiên khách, zaloId=${user.zaloId}) ` +
        `đổi sang zaloId khác (${zaloId}) trên máy — từ chối gộp, giữ nguyên phiên hiện tại.`,
    );
    return new ConflictException(
      'Tài khoản Zalo trên máy hiện khác với phiên đang đăng nhập. Bạn đăng xuất rồi đăng nhập lại để tiếp tục nhé.',
    );
  }

  /**
   * Trường SĐT cần ghi khi Zalo vừa trả `zaloPhone` cho `user` (rỗng = không có gì để ghi). `phoneVerifiedAt` đánh dấu lần gần nhất
   * Zalo xác nhận đúng số này: điểm đơn chat chỉ tự cộng khi mốc còn mới (số có thể bị nhà mạng cấp lại cho người khác).
   *  - Cùng số đang lưu: chỉ làm mới mốc.
   *  - Chưa có số: lưu nếu số chưa thuộc ai (hành vi cũ, kể cả việc grant theo số được áp cho tài khoản được gắn số lần đầu).
   *  - Số khác số đang lưu: đổi sang số mới CHỈ khi an toàn; mọi trường hợp không an toàn chỉ ghi log và không đổi gì (kể cả mốc):
   *    tài khoản không phải CUSTOMER, bị khoá, số cũ còn grant quyền, số mới đã thuộc người khác hay đang có grant quyền. Chặn số mới
   *    có grant vì `applyGrants` chạy ở mọi lần đăng nhập/refresh nên không thể "bỏ qua applyGrants cho lần đổi này": nếu cho đổi,
   *    một tài khoản đang có số sẽ lên STAFF/ADMIN chỉ nhờ Zalo trả số khác (trước đây chỉ tài khoản được gắn số lần đầu mới có đường này).
   */
  private async zaloPhoneFields(
    user: Pick<User, 'id' | 'phone' | 'role' | 'isBlocked'>,
    zaloPhone: string | null,
  ): Promise<{ phone?: string; phoneVerifiedAt?: Date }> {
    if (!zaloPhone) return {};
    const now = new Date();
    if (user.phone === zaloPhone) return { phoneVerifiedAt: now };
    if (user.phone && (user.role !== 'CUSTOMER' || user.isBlocked)) {
      const tail = `đuôi ${user.phone.slice(-3)} sang ${zaloPhone.slice(-3)}`;
      this.logger.warn(`Không đổi SĐT theo Zalo cho user ${user.id} (role=${user.role}, khoá=${user.isBlocked}): ${tail}, cần admin xử lý`);
      return {};
    }
    const free = await this.phoneIfFree(zaloPhone, user.id);
    if (!free) {
      this.logger.warn(`Zalo trả SĐT (đuôi ${zaloPhone.slice(-3)}) đang thuộc tài khoản khác, giữ nguyên SĐT của user ${user.id}`);
      return {};
    }
    if (!user.phone) return { phone: free, phoneVerifiedAt: now };
    const tail = `đuôi ${user.phone.slice(-3)} sang ${zaloPhone.slice(-3)}`;
    const grants = await this.prisma.roleGrant.findFirst({ where: { phone: { in: [user.phone, zaloPhone] }, ...activeGrantWhere() }, select: { phone: true } });
    if (grants) {
      this.logger.warn(`Không đổi SĐT theo Zalo cho user ${user.id}: ${tail}, một trong hai số đang có grant quyền, cần admin xử lý`);
      return {};
    }
    this.logger.warn(`user ${user.id} đổi SĐT theo Zalo (${tail})`);
    return { phone: free, phoneVerifiedAt: now };
  }

  /** Ghi SĐT/mốc xác minh Zalo vừa trả cho nhánh "đúng danh tính đang có". Số thuộc người khác hay không đổi gì thì trả nguyên user. */
  private async attachPhoneIfMissing(user: User, phone: string | null): Promise<User> {
    const fields = await this.zaloPhoneFields(user, phone);
    if (Object.keys(fields).length === 0) return user;
    return this.writeZaloPhone(user, phone, fields);
  }

  /**
   * Ghi kết quả của zaloPhoneFields (kèm các cột khác nếu có). Chỉ làm mới mốc (không đổi số) thì buộc dòng còn giữ đúng số Zalo vừa trả:
   * số có thể vừa bị người có mã lấy đi trong lúc chờ Zalo, đóng mốc lên dòng trống thì số gõ tiếp theo thành "đã xác minh".
   * Số mới vừa bị tài khoản khác lấy (P2002) hay mốc hụt (P2025): bỏ phần số, vẫn cho đăng nhập.
   */
  private async writeZaloPhone(
    user: User,
    zaloPhone: string | null,
    data: { fullName?: string; avatarUrl?: string | null; phone?: string; phoneVerifiedAt?: Date },
  ): Promise<User> {
    const stampOnly = !!data.phoneVerifiedAt && !data.phone && !!zaloPhone;
    try {
      return await this.prisma.user.update({ where: stampOnly ? { id: user.id, phone: zaloPhone! } : { id: user.id }, data });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError)) throw err;
      if (!(err.code === 'P2002' && data.phone) && !(err.code === 'P2025' && stampOnly)) throw err;
      this.logger.warn(`Bỏ qua phần SĐT của user ${user.id}: số vừa đổi chủ giữa lúc kiểm và lúc ghi`);
      const { phone: _drop, phoneVerifiedAt: _dropAt, ...rest } = data;
      void _drop;
      void _dropAt;
      if (Object.keys(rest).length > 0) return this.prisma.user.update({ where: { id: user.id }, data: rest });
      // Mốc hụt thì số trên `user` đã cũ: đọc lại. P2002 thì dòng chưa đổi gì.
      return err.code === 'P2025' ? this.prisma.user.findUniqueOrThrow({ where: { id: user.id } }) : user;
    }
  }

  /**
   * Gộp guest → target (target đã tồn tại từ trước, khác dòng với guest): giỏ hàng, sổ địa chỉ,
   * đơn + yêu cầu đổi trả, gói định kỳ, lệnh rút, số dư điểm (cả lô quy đổi)/ví/cashback + sổ giao dịch, lượt
   * dùng coupon, suất flash sale, điểm danh, đánh giá, yêu thích/nhắc/theo dõi thương hiệu và (khi
   * target chưa chơi) dữ liệu game.
   *
   * Không được "thử rồi bắt P2002" trong interactive transaction: sau lỗi đầu tiên Postgres huỷ
   * cả transaction (25P02), COMMIT thành ROLLBACK và mọi lần gộp sau lặp lại y hệt → phiên khách
   * kẹt vĩnh viễn. Vì vậy mọi bảng có unique theo userId được xử lý dòng trùng TRƯỚC bằng câu SQL
   * tập hợp (đổi khoá / cộng dồn / để lại ở khách), rồi mới chuyển phần còn lại.
   *
   * Hai request gộp cùng lúc cho một khách: khoá dòng khách (FOR UPDATE) rồi đọc lại số dư
   * TRONG transaction; request đến sau thấy zaloId khách đã đổi thì không cộng lần nữa.
   *
   * Còn để lại ở dòng khách (quan hệ 1-1 hoặc ít giá trị, chưa có quyết định "bên nào thắng"):
   * staffProfile/communityProfile/affiliate/commission/dealer/feed/... và dòng trùng khoá với
   * target ở các bảng trên. Các bảng này không giữ tiền hay luồng đang chạy của khách; dòng khách
   * không bị xoá nên vẫn tra lại được nếu cần gộp tay.
   */
  private async mergeGuestInto(
    guest: User,
    target: User,
    info: { zaloId: string; name?: string; avatar?: string },
    phone: string | null,
  ): Promise<User> {
    const targetPhone = await this.zaloPhoneFields(target, phone);
    let referralNotices: ReferralNotice[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      referralNotices = [];
      await lockMergeRows(tx, guest.id, target.id);
      const g = await lockSourceBalances(tx, guest.id);
      // Còn là khách? Khoá có thể đã đổi từ guest_<deviceId> sang dạng băm (adoptLegacyGuest) mà dòng vẫn cần được gộp.
      if (!g || !g.zaloId?.startsWith('guest_') || g.zaloId.includes('_merged_')) {
        return tx.user.findUniqueOrThrow({ where: { id: target.id } });
      }
      // Target bị khoá hoặc vừa bị xoá (ẩn danh hoá) sau lúc tra ở ngoài: không đổ tiền/đơn của khách vào tài khoản chết.
      const lockedTarget = await tx.user.findUniqueOrThrow({
        where: { id: target.id },
        select: { isBlocked: true, metadata: true, firstTouchSource: true },
      });
      if (lockedTarget.isBlocked || isAnonymized(lockedTarget.metadata)) {
        throw new ConflictException('Tài khoản Zalo này đã bị khoá hoặc đã xoá, không thể gộp phiên khách vào. Bạn liên hệ hỗ trợ nhé.');
      }
      const gid = guest.id;
      const tid = target.id;
      await moveAccountRows(tx, gid, tid);
      const merged = await moveBalances(tx, g, gid, tid, {
        lockedTarget,
        walletReason: { out: 'Gộp phiên khách vào tài khoản Zalo', in: 'Nhận số dư từ phiên khách' },
        targetProfile: {
          ...(!target.zaloId ? { zaloId: info.zaloId } : {}),
          ...(info.name && !target.fullName ? { fullName: info.name, avatarUrl: info.avatar ?? target.avatarUrl } : {}),
        },
      });
      await retireSource(tx, gid, tid, { zaloId: `${g.zaloId}_merged_${Date.now()}` });
      const rewired = await rewireReferrals(tx, gid, tid, this.logger);
      referralNotices = rewired.notices;
      return rewired.cut.length > 0 ? tx.user.findUniqueOrThrow({ where: { id: tid } }) : merged;
    }, MERGE_TX_OPTIONS).catch((err: unknown) => {
      if (isMergeBusy(err)) {
        this.logger.warn(`Gộp khách ${guest.id} vào ${target.id} thua tranh khoá (quá hạn chờ hoặc deadlock), client thử lại.`);
        throw new ServiceUnavailableException(MERGE_BUSY_MESSAGE);
      }
      throw err;
    });
    // Dòng khách mang mergedIntoId từ lúc commit: bỏ cache để JwtStrategy chặn access token cũ của khách ngay, không đợi hết TTL.
    this.sessionState?.invalidate(guest.id);
    await sendReferralNotices({ prisma: this.prisma, notifications: this.notifications, logger: this.logger }, referralNotices);
    // SĐT ghi sau khi gộp xong: số vừa đổi chủ chỉ làm bỏ qua phần số, không làm hỏng cả lần gộp (transaction đã hỏng nếu lỗi nằm trong nó).
    if (Object.keys(targetPhone).length > 0) return this.writeZaloPhone(result, phone, targetPhone);
    return result;
  }

  /**
   * Khi create() văng lỗi do đụng zaloId (2 request đăng nhập đồng thời cùng tài khoản
   * Zalo/guest mới) → lấy user vừa được request kia tạo để đăng nhập bình thường,
   * thay vì làm rớt phiên đăng nhập hợp lệ bằng 409. Nếu lỗi không phải P2002 hoặc
   * user vẫn không tồn tại (lỗi do nguyên nhân khác) → ném lại lỗi gốc.
   */
  private async recoverFromZaloIdConflict(err: unknown, zaloId: string): Promise<User> {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await this.prisma.user.findUnique({ where: { zaloId } });
      if (existing) return existing;
    }
    throw err;
  }

  /**
   * Trả phone nếu chưa bị tài khoản ĐÃ XÁC MINH khác chiếm (phone là @unique) — tránh P2002.
   * Nếu SĐT đang bị một tài khoản khác giữ ở trạng thái chưa xác minh (`phoneVerifiedAt === null`,
   * tức SĐT liên hệ tự nhập trên Web), giải phóng SĐT đó để chủ thật vừa chứng minh qua Zalo `phoneToken` nhận lại.
   */
  private async phoneIfFree(phone: string | null, selfId?: string): Promise<string | undefined> {
    if (!phone) return undefined;
    const owner = await this.prisma.user.findUnique({ where: { phone }, select: { id: true, phoneVerifiedAt: true } });
    if (!owner || owner.id === selfId) return phone;
    if (owner.phoneVerifiedAt === null) {
      await this.prisma.user.updateMany({
        where: { phone, phoneVerifiedAt: null, ...(selfId ? { id: { not: selfId } } : {}) },
        data: { phone: null },
      });
      this.logger.warn(`Giải phóng SĐT chưa xác minh (đuôi ${phone.slice(-3)}) khỏi user ${owner.id} cho chủ Zalo xác minh`);
      const after = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
      if (after && after.id !== selfId) return undefined;
      return phone;
    }
    return undefined;
  }

  /** Luồng đăng nhập web (Zalo Web Login OAuth): đổi code → access token → upsert user → JWT. */
  async loginWithZaloOAuth(
    code: string,
    codeVerifier?: string,
    referralCode?: string,
    firstTouch?: unknown,
  ): Promise<LoginResponse> {
    const accessToken = await this.zalo.exchangeOAuthCode(code, codeVerifier);
    const info = await this.zalo.getUserInfo(accessToken);

    let user = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId } });
    if (!user) {
      try {
        user = await this.prisma.user.create({
          data: {
            zaloId: info.zaloId,
            fullName: info.name,
            avatarUrl: info.avatar,
            referralCode: await this.generateReferralCode(),
            referredById: await this.resolveReferrerId(referralCode),
            ...firstTouchColumns(firstTouch),
          },
        });
      } catch (err) {
        // 2 request OAuth login đồng thời cùng tài khoản Zalo mới → P2002 trên zaloId;
        // dùng lại user vừa được request kia tạo thay vì làm rớt phiên đăng nhập hợp lệ.
        user = await this.recoverFromZaloIdConflict(err, info.zaloId);
      }
      await this.grantWelcomeVoucher(user.id);
    } else if (info.name && user.fullName !== info.name) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { fullName: info.name, avatarUrl: info.avatar ?? user.avatarUrl },
      });
    }
    return this.issueTokens(user);
  }

  /**
   * W75-01: tài khoản Email đang đăng nhập gắn Zalo của chính mình (web "Xác minh bằng Zalo"). Giữ nguyên id tài khoản (đơn, điểm, ví, giỏ
   * không phải chuyển), chỉ đổi zaloId `email_<băm>` sang Zalo ID: từ đó tài khoản là user thật theo luật Zalo (isRealUser), và đăng nhập
   * Zalo trên web hay Mini App vào đúng tài khoản này. Khoá đăng nhập Email chuyển sang một dòng bí danh mang zaloId cũ với
   * mergedIntoId = tài khoản này, nên mã email vẫn vào đúng tài khoản (userForVerifiedEmail đi theo dòng đã gộp). Không cần migration.
   *  - Zalo ID đã thuộc tài khoản khác: không tự gộp (hai tài khoản thật, có thể cả hai có đơn và điểm), ghi sổ admin ở cả hai, trả 409.
   *  - Voucher chào mừng theo luật sẵn có (grantWelcomeNow: chưa có đơn tính, mã tất định WELCOME-<id> nên không cấp hai lần).
   */
  async linkZaloToEmailAccount(currentUserId: string, code: string, codeVerifier?: string): Promise<ZaloLinkResponse> {
    const current = await this.prisma.user.findUnique({ where: { id: currentUserId } });
    if (!current || current.mergedIntoId) throw this.sessionExpired();
    if (hasRealZaloId(current.zaloId)) return this.alreadyLinked(current, await this.zaloInfoForLink(code, codeVerifier));
    const emailKey = current.zaloId;
    if (!isEmailLoginAccount(emailKey)) throw zaloLinkEmailOnly();

    const info = await this.zaloInfoForLink(code, codeVerifier);
    const owner = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId }, select: { id: true } });
    if (owner && owner.id !== current.id) return this.refuseZaloLink(current.id, owner.id);

    let linked: User | null;
    try {
      linked = await this.prisma.$transaction(async (tx) => {
        // Có điều kiện trên zaloId cũ: hai tab gắn cùng lúc thì chỉ một bên đổi được.
        const moved = await tx.user.updateMany({
          where: { id: current.id, zaloId: emailKey, mergedIntoId: null },
          data: {
            zaloId: info.zaloId,
            ...(!current.fullName && info.name ? { fullName: info.name } : {}),
            ...(!current.avatarUrl && info.avatar ? { avatarUrl: info.avatar } : {}),
          },
        });
        if (moved.count === 0) return null;
        // Dòng đã bị UPDATE ở trên khoá tới hết giao dịch, nên đọc rồi gộp metadata ở đây không đè lần ghi metadata nào khác.
        const locked = await tx.user.findUniqueOrThrow({ where: { id: current.id }, select: { metadata: true } });
        await tx.user.update({ where: { id: current.id }, data: { metadata: withLinkedZalo(locked.metadata, info, new Date()) } });
        await tx.user.create({ data: { zaloId: emailKey, mergedIntoId: current.id, referralCode: await this.generateReferralCode() } });
        await recordUserAdminEvent(tx, { userId: current.id, kind: 'ZALO_LINKED', from: 'EMAIL', to: 'ZALO', reason: 'Khách tự xác minh bằng Zalo trên web' });
        return tx.user.findUniqueOrThrow({ where: { id: current.id } });
      });
    } catch (err) {
      // Zalo ID vừa được tài khoản khác giữ (đăng nhập Zalo chen vào giữa lúc kiểm và lúc ghi).
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      const winner = await this.prisma.user.findUnique({ where: { zaloId: info.zaloId }, select: { id: true } });
      if (winner && winner.id !== current.id) return this.refuseZaloLink(current.id, winner.id);
      throw zaloLinkRetry();
    }
    if (!linked) {
      const fresh = await this.prisma.user.findUnique({ where: { id: current.id } });
      if (!fresh || fresh.mergedIntoId) throw this.sessionExpired();
      if (hasRealZaloId(fresh.zaloId)) return this.alreadyLinked(fresh, info);
      throw zaloLinkRetry();
    }
    this.logger.log(`user ${current.id} (Email) đã gắn Zalo`);
    await this.grantWelcomeVoucher(linked.id);
    return { ...(await this.issueTokens(linked)), zaloLink: 'LINKED' };
  }

  /** Mã Zalo sai hay hết hạn ở lượt gắn thành 400: 401 làm web tưởng phiên Email đã chết. Zalo bận, chưa duyệt (503) giữ nguyên. */
  /** Tài khoản đã có Zalo (tab khác vừa gắn, hay bấm lại): chỉ báo "đã gắn" khi đúng Zalo khách vừa chọn. */
  private async alreadyLinked(user: User, info: ZaloUserInfo): Promise<ZaloLinkResponse> {
    if (user.zaloId !== info.zaloId) throw zaloLinkOtherZalo();
    return { ...(await this.issueTokens(user)), zaloLink: 'ALREADY_LINKED' };
  }

  private async zaloInfoForLink(code: string, codeVerifier?: string): Promise<ZaloUserInfo> {
    try {
      return await this.zalo.getUserInfo(await this.zalo.exchangeOAuthCode(code, codeVerifier));
    } catch (err) {
      if (err instanceof UnauthorizedException) throw zaloLinkFailed();
      throw err;
    }
  }

  /** Zalo ID đã thuộc tài khoản khác: không gộp, ghi sổ admin ở cả hai tài khoản (mỗi cặp một lần trong 24 giờ) rồi báo khách. */
  private async refuseZaloLink(emailUserId: string, ownerId: string): Promise<never> {
    this.logger.warn(`Gắn Zalo bị từ chối: Zalo đã thuộc user ${ownerId}, tài khoản Email ${emailUserId} giữ nguyên`);
    try {
      const seen = await this.prisma.userAdminEvent.findFirst({
        where: { userId: emailUserId, kind: 'ZALO_LINK_CONFLICT', toValue: ownerId, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
        select: { id: true },
      });
      if (!seen) {
        await this.prisma.$transaction([
          recordUserAdminEvent(this.prisma, {
            userId: emailUserId,
            kind: 'ZALO_LINK_CONFLICT',
            to: ownerId,
            reason: `Zalo khách chọn đã thuộc tài khoản ${ownerId}. Không tự gộp; khách cần gộp thì CSKH xử lý.`,
          }),
          recordUserAdminEvent(this.prisma, {
            userId: ownerId,
            kind: 'ZALO_LINK_CONFLICT',
            to: emailUserId,
            reason: `Tài khoản Email ${emailUserId} thử gắn Zalo của tài khoản này. Không tự gộp.`,
          }),
        ]);
      }
    } catch (err) {
      this.logger.warn(`Ghi sổ admin cho lượt gắn Zalo bị từ chối lỗi: ${safeErrorText(err)}`);
    }
    throw zaloLinkedElsewhere();
  }

  /**
   * Gắn số vừa qua mã 6 số vào tài khoản đang đăng nhập (tubu-r60, sau cờ `auth.phone_link_enabled`). Mã đã chứng minh khách giữ SIM; luật gắn:
   *  - Đúng số đã xác minh của tài khoản: ALREADY_LINKED.
   *  - Phiên khách vãng lai, tài khoản chỉ-SĐT (đã có số xác minh của nó) hay bị khoá: từ chối.
   *  - Tài khoản đã có số khác: chỉ tài khoản Email với số liên hệ tự gõ (chưa xác minh) được thay bằng số vừa xác minh; còn lại khách nhắn Tubu Tree.
   *  - Số còn lời mời nhân sự: từ chối (applyGrants chạy ở mọi lần đăng nhập, gắn là lên quyền).
   *  - Số chỉ là số tự gõ của tài khoản khách khác (isTypedContactPhoneOwner): chuyển sang tài khoản này. Số của tài khoản khác ở mọi ca còn lại:
   *    không gộp, ghi sổ admin cả hai bên rồi báo khách nhắn Tubu Tree.
   * Xong thì cấp lại cặp token (issueTokens chạy liên kết điểm đơn chat theo số) và thử cấp voucher chào mừng như lúc thành user thật.
   */
  async linkVerifiedPhone(currentUserId: string, phone: string): Promise<PhoneLinkResponse> {
    const current = await this.prisma.user.findUnique({ where: { id: currentUserId } });
    if (!current || current.mergedIntoId) throw this.sessionExpired();
    if (current.phone === phone && current.phoneVerifiedAt) return { ...(await this.issueTokens(current)), phoneLink: 'ALREADY_LINKED' };
    this.assertAccountCanLinkPhone(current, phone);

    const grant = await this.prisma.roleGrant.findFirst({ where: { phone, ...activeGrantWhere() }, select: { phone: true } });
    if (grant) throw phoneLinkNotAllowed();
    const owner = await this.prisma.user.findUnique({ where: { phone }, select: { id: true, zaloId: true, phoneVerifiedAt: true, role: true, isBlocked: true } });
    // Số chỉ là số liên hệ tự gõ (chưa xác minh) của một tài khoản khách thường: người vừa qua mã giữ SIM thật nên thắng (R63).
    // Nhân sự, CTV hay tài khoản bị khoá (số có thể đang dùng để nhận ra kẻ gian) thì không gỡ, đi đường từ chối như mọi ca khác.
    const takeFrom = owner && owner.id !== current.id ? (isTypedContactPhoneOwner(owner) ? owner.id : null) : null;
    if (owner && owner.id !== current.id && !takeFrom) return this.refusePhoneLink(current.id, owner.id);

    const previous = current.phone;
    let linked: User | null;
    try {
      linked = await this.prisma.$transaction(async (tx) => {
        if (takeFrom) {
          await releaseTypedPhone(tx, takeFrom, phone);
          await recordUserAdminEvent(tx, {
            userId: takeFrom,
            kind: 'PHONE_UNLINKED',
            from: maskPhone(phone),
            to: null,
            reason: `Số liên hệ tự gõ (chưa xác minh) được gỡ vì tài khoản ${current.id} xác minh số này bằng mã.`,
          });
        }
        // Điều kiện trên số cũ: hai tab gắn hai số cùng lúc thì chỉ một bên ghi được.
        const moved = await tx.user.updateMany({
          where: { id: current.id, phone: previous, mergedIntoId: null, isBlocked: false },
          data: { phone, phoneVerifiedAt: new Date() },
        });
        // Ném chứ không trả về: số của tài khoản kia đã gỡ ở trên phải quay lại cùng lượt này.
        if (moved.count === 0) throw new CurrentAccountChanged();
        await recordUserAdminEvent(tx, {
          userId: current.id,
          kind: 'PHONE_LINKED',
          from: previous ? maskPhone(previous) : null,
          to: maskPhone(phone),
          reason:
            (previous === phone
              ? 'Khách tự xác minh số liên hệ bằng mã trên web'
              : previous
                ? 'Khách tự gắn số đã xác minh bằng mã, thay số liên hệ tự gõ'
                : 'Khách tự gắn số bằng mã trên web') + (takeFrom ? `; số được gỡ khỏi tài khoản ${takeFrom} (số tự gõ chưa xác minh)` : ''),
        });
        return tx.user.findUniqueOrThrow({ where: { id: current.id } });
      });
    } catch (err) {
      // Chủ kia vừa xác minh hay đổi số giữa lúc kiểm và lúc ghi: không gỡ gì, khách thử lại sẽ được xét theo trạng thái mới.
      if (err instanceof PhoneTakeoverLost) throw phoneLinkRetry();
      if (err instanceof CurrentAccountChanged) {
        linked = null;
      } else {
        // Số vừa được tài khoản khác giữ (đăng nhập hay gắn chen vào giữa lúc kiểm và lúc ghi).
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        const winner = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
        if (winner && winner.id !== current.id) return this.refusePhoneLink(current.id, winner.id);
        throw phoneLinkRetry();
      }
    }
    if (!linked) {
      const fresh = await this.prisma.user.findUnique({ where: { id: current.id } });
      if (!fresh || fresh.mergedIntoId) throw this.sessionExpired();
      if (fresh.phone === phone && fresh.phoneVerifiedAt) return { ...(await this.issueTokens(fresh)), phoneLink: 'ALREADY_LINKED' };
      throw phoneLinkRetry();
    }
    this.logger.log(`user ${current.id} đã gắn SĐT ${maskPhone(phone)} bằng mã${takeFrom ? `, gỡ số tự gõ khỏi user ${takeFrom}` : ''}`);
    if (takeFrom) {
      // Báo trong app cho tài khoản vừa mất số tự gõ. Lỗi gửi không làm hỏng việc gắn (notifySafe ghi log).
      await this.notifications?.notifySafe(takeFrom, 'PHONE_LINK_REMOVED', { phone: maskPhone(phone) }, { dedupeKey: `phone-link-removed:${current.id}:${takeFrom}` }, 'phone-link');
    }
    await this.grantWelcomeVoucher(linked.id, phone);
    return { ...(await this.issueTokens(linked)), phoneLink: 'LINKED' };
  }

  /**
   * Kiểm trước khi tiêu mã gắn số (R63): tài khoản không gắn được (phiên khách, bị khoá, đã có số khác) thì từ chối mà mã còn nguyên. Khác bước xin mã:
   * đúng số đã xác minh không ném ở đây, để lượt bấm lại sau khi tab kia vừa gắn nhận ALREADY_LINKED.
   */
  async assertCanVerifyPhoneLink(currentUserId: string, phone: string): Promise<void> {
    const current = await this.prisma.user.findUnique({
      where: { id: currentUserId },
      select: { id: true, mergedIntoId: true, isBlocked: true, zaloId: true, phone: true, phoneVerifiedAt: true },
    });
    if (!current || current.mergedIntoId) throw this.sessionExpired();
    if (current.phone === phone && current.phoneVerifiedAt) return;
    this.assertAccountCanLinkPhone(current, phone);
  }

  /**
   * Kiểm trước khi gửi mã gắn số (tubu-r60): chỉ xét chính tài khoản của phiên, không tra số thuộc ai (người không giữ SIM không dò được số nào đã có
   * tài khoản). Tài khoản không gắn được thì từ chối ngay, không tốn tin. Đúng số đã xác minh của tài khoản cũng từ chối: không có gì để gắn.
   */
  async assertCanRequestPhoneLink(currentUserId: string, phone: string): Promise<void> {
    const current = await this.prisma.user.findUnique({
      where: { id: currentUserId },
      select: { id: true, mergedIntoId: true, isBlocked: true, zaloId: true, phone: true, phoneVerifiedAt: true },
    });
    if (!current || current.mergedIntoId) throw this.sessionExpired();
    if (current.phone === phone && current.phoneVerifiedAt) throw phoneLinkAlreadyLinked();
    this.assertAccountCanLinkPhone(current, phone);
  }

  /** Luật theo tài khoản, dùng chung cho bước xin mã và bước gắn. */
  private assertAccountCanLinkPhone(u: Pick<User, 'isBlocked' | 'zaloId' | 'phone' | 'phoneVerifiedAt'>, phone: string): void {
    // Phiên khách vãng lai chưa có tài khoản; tài khoản chỉ-SĐT (zaloId null) đã có số xác minh của nó.
    if (u.isBlocked || !u.zaloId || u.zaloId.startsWith('guest_')) throw phoneLinkNotAllowed();
    // Số liên hệ tự gõ của tài khoản Email được thay bằng số vừa xác minh; số của tài khoản Zalo hay số đã xác minh thì không tự đổi.
    if (u.phone !== null && u.phone !== phone && !(isEmailLoginAccount(u.zaloId) && u.phoneVerifiedAt === null)) throw phoneLinkHasOtherPhone();
  }

  /** Số đã thuộc tài khoản khác: không gộp, ghi sổ admin ở cả hai tài khoản (mỗi cặp một lần trong 24 giờ) rồi báo khách. Sổ không chứa số. */
  private async refusePhoneLink(userId: string, ownerId: string): Promise<never> {
    this.logger.warn(`Gắn SĐT bị từ chối: số đã thuộc user ${ownerId}, tài khoản ${userId} giữ nguyên`);
    try {
      const seen = await this.prisma.userAdminEvent.findFirst({
        where: { userId, kind: 'PHONE_LINK_CONFLICT', toValue: ownerId, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
        select: { id: true },
      });
      if (!seen) {
        await this.prisma.$transaction([
          recordUserAdminEvent(this.prisma, {
            userId,
            kind: 'PHONE_LINK_CONFLICT',
            to: ownerId,
            reason: `Số khách xác minh bằng mã đã thuộc tài khoản ${ownerId}. Không tự gộp; khách cần gộp thì Tubu Tree xử lý.`,
          }),
          recordUserAdminEvent(this.prisma, {
            userId: ownerId,
            kind: 'PHONE_LINK_CONFLICT',
            to: userId,
            reason: `Tài khoản ${userId} xác minh được số của tài khoản này bằng mã và thử gắn. Không tự gộp.`,
          }),
        ]);
      }
    } catch (err) {
      this.logger.warn(`Ghi sổ admin cho lượt gắn SĐT bị từ chối lỗi: ${safeErrorText(err)}`);
    }
    throw phoneLinkedElsewhere();
  }

  /**
   * Đăng nhập web bằng email đã chứng minh sở hữu (mã 6 số gửi qua email, hoặc email Google đã xác minh) → cùng cặp token như Zalo.
   * Một hộp thư là một tài khoản riêng (zaloId `email_<băm hộp thư>`, xem emailLoginZaloId): lần đầu thì tạo, các lần sau vào lại đúng tài khoản
   * đó. Chưa có SĐT hay Zalo thì chưa là user thật (PO A3, `isRealUser`): mua và tích điểm đơn như thường nhưng không nhận voucher chào mừng. Không ghép theo email trong hồ sơ tài khoản Zalo: ô email
   * hồ sơ (PATCH /users/me) không được xác minh, ai cũng gõ được email của người khác vào đó, nên ghép theo nó là mở đường chiếm tài khoản.
   */
  async loginWithVerifiedEmail(
    email: string,
    opts: { name?: string; avatarUrl?: string; referralCode?: string; firstTouch?: unknown } = {},
  ): Promise<LoginResponse> {
    return this.issueTokens(await this.userForVerifiedEmail(email, opts));
  }

  private async userForVerifiedEmail(
    email: string,
    opts: { name?: string; avatarUrl?: string; referralCode?: string; firstTouch?: unknown },
  ): Promise<User> {
    // Dòng giữ zaloId có thể là dòng bí danh (gắn Zalo: zaloId email_ ở lại dòng đã gộp, cột email null); danh tính thật và cột email nằm ở dòng gốc, nên
    // mọi so sánh hộp thư dưới đây dùng dòng gốc, và kết quả đi thẳng vào dòng gốc (issueTokens chặn dòng đã gộp).
    const resolveRoot = async (u: User | null): Promise<User | null> => {
      if (!u?.mergedIntoId) return u;
      const rootId = await resolveMergedUserId(this.prisma, u.id);
      return rootId ? ((await this.prisma.user.findUnique({ where: { id: rootId } })) ?? u) : u;
    };
    let key = emailLoginZaloId(email);
    let own = await resolveRoot(await this.prisma.user.findUnique({ where: { zaloId: key } }));
    if (emailIdentityUnchanged(email)) {
      // Luật cũ gộp `a+x@` vào `a@` ở tên miền không phải Gmail: zaloId của `a@` có thể do chủ địa chỉ `a+x@` chiếm. Chủ `a@` thật không được vào
      // tài khoản đó, nên đi tiếp bằng zaloId tách riêng (cột `user.email` chỉ là nhận diện người tạo, không phải bằng chứng đăng nhập nào khác).
      if (own && isForeignAliasOwner(own.email, email)) {
        key = separateEmailLoginZaloId(email);
        own = await resolveRoot(await this.prisma.user.findUnique({ where: { zaloId: key } }));
      }
    } else if (!own) {
      // Địa chỉ `+nhãn` ở tên miền không phải Gmail: tài khoản tạo từ trước bằng đúng địa chỉ này nằm ở zaloId theo luật cũ; vẫn vào lại tài khoản đó.
      // Chỉ nhận khi cột email của dòng gốc đúng là địa chỉ này, để địa chỉ `a+x@` không mở được tài khoản của `a@`.
      const old = await resolveRoot(await this.prisma.user.findUnique({ where: { zaloId: legacyEmailLoginZaloId(email) } }));
      if (old && old.email?.trim().toLowerCase() === email) own = old;
    }
    if (own) return this.fillEmailProfile(own, opts);

    let user: User;
    try {
      user = await this.prisma.user.create({
        data: {
          zaloId: key,
          email,
          fullName: opts.name ?? null,
          avatarUrl: opts.avatarUrl ?? null,
          referralCode: await this.generateReferralCode(),
          referredById: await this.resolveReferrerId(opts.referralCode),
          ...firstTouchColumns(opts.firstTouch),
        },
      });
    } catch (err) {
      // Hai lần xác minh đồng thời cùng hộp thư → P2002 trên zaloId; dùng tài khoản lần kia vừa tạo.
      user = await this.recoverFromZaloIdConflict(err, key);
    }
    return user;
  }

  /**
   * Đăng nhập web bằng số điện thoại đã chứng minh sở hữu qua mã OTP (W300, `/auth/phone-otp/verify`) → cùng cặp token như Zalo. KHÔNG tự gộp tài khoản nào:
   *  - Số đã thuộc một tài khoản ĐÃ XÁC MINH số (`phoneVerifiedAt`): đăng nhập vào đúng tài khoản đó, chỉ làm mới mốc xác minh. Điểm/ví/voucher đứng nguyên.
   *  - Số ĐÃ XÁC MINH ở tài khoản gắn Zalo thật: từ chối (SIM có thể đã cấp lại cho người khác; phải đăng nhập bằng Zalo).
   *  - Số đang nằm ở tài khoản khách khác mà chưa xác minh (SĐT liên hệ tự gõ): người có mã thắng. Tài khoản kia chỉ mất số (đơn, điểm, dữ liệu giữ nguyên),
   *    được báo trong app; người vào bằng mã nhận một tài khoản chỉ-SĐT mới. Tài khoản kia không có zaloId (số là danh tính duy nhất) thì vẫn từ chối PHONE_IN_USE_UNVERIFIED.
   *  - Số chưa thuộc ai: tạo tài khoản mới (không zaloId, `phone` @unique chặn hai lần xác minh đồng thời tạo hai tài khoản).
   * Tài khoản không phải khách hàng, hoặc số có grant quyền (allowlist STAFF/ADMIN, áp ở mọi lần đăng nhập): từ chối. Chiếm SIM không được là đường vào quyền nhân viên.
   */
  async loginWithVerifiedPhone(phone: string, opts: { referralCode?: string; firstTouch?: unknown } = {}): Promise<LoginResponse> {
    const { user, created } = await this.userForVerifiedPhone(phone, opts);
    if (created) await this.grantWelcomeVoucher(user.id, phone);
    return this.issueTokens(user);
  }

  private phoneLoginNotAllowed(): ForbiddenException {
    return new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'PHONE_LOGIN_NOT_ALLOWED',
      message: 'Số này cần đăng nhập bằng Zalo. Bạn đăng nhập bằng Zalo, hoặc liên hệ CSKH Tubu Tree để được hỗ trợ nhé.',
    });
  }

  private phoneInUseUnverified(): ConflictException {
    return new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code: 'PHONE_IN_USE_UNVERIFIED',
      message: 'Số này đang gắn với một tài khoản khác chưa xác minh. Bạn liên hệ CSKH Tubu Tree để được hỗ trợ nhé.',
    });
  }

  private async userForVerifiedPhone(
    phone: string,
    opts: { referralCode?: string; firstTouch?: unknown },
    retried = false,
  ): Promise<{ user: User; created: boolean }> {
    const grant = await this.prisma.roleGrant.findFirst({ where: { phone, ...activeGrantWhere() }, select: { phone: true } });
    if (grant) throw this.phoneLoginNotAllowed();

    const owner = await this.prisma.user.findUnique({ where: { phone } });
    if (owner && !isTypedContactPhoneOwner(owner)) {
      if (owner.phoneVerifiedAt !== null) {
        const rootId = owner.mergedIntoId ? await resolveMergedUserId(this.prisma, owner.id) : owner.id;
        const root = rootId === owner.id ? owner : rootId ? await this.prisma.user.findUnique({ where: { id: rootId } }) : null;
        // Chỉ tài khoản chỉ-SĐT (zaloId null) vào bằng OTP: tài khoản Zalo thật có thể đã bị SIM tái cấp (chống chiếm SIM), còn tài khoản email/khách có đường đăng nhập riêng.
        // Chỉ vai trò khách vào bằng OTP: tài khoản chỉ-SĐT không được rời CUSTOMER (đăng ký CTV, duyệt đại lý, setUserRole và grant đều chặn, xem isOtpOnlyAccount), nên không ai bị khoá ngoài vì đổi vai trò, và SIM tái cấp không chạm tiền hoa hồng/công nợ đại lý.
        if (!root || root.zaloId !== null || root.role !== 'CUSTOMER') throw this.phoneLoginNotAllowed();
        // Dòng đã gộp có thể trỏ về gốc mang số khác: chỉ làm mới mốc khi chính số này là số của gốc, kẻo đóng dấu xác minh lên một số chưa ai xác minh (và mở khoá grant cho số đó).
        if (root.phone !== phone) return { user: root, created: false };
        return { user: await this.prisma.user.update({ where: { id: root.id }, data: { phoneVerifiedAt: new Date() } }), created: false };
      }
      if (owner.role !== 'CUSTOMER' || owner.isBlocked) throw this.phoneLoginNotAllowed();
      throw this.phoneInUseUnverified();
    }

    const data = {
      phone,
      phoneVerifiedAt: new Date(),
      referralCode: await this.generateReferralCode(),
      referredById: await this.resolveReferrerId(opts.referralCode),
      ...firstTouchColumns(opts.firstTouch),
    };
    let user: User;
    try {
      user = owner ? await this.createTakingPhone(owner.id, phone, data) : await this.prisma.user.create({ data });
    } catch (err) {
      // Số hay chủ số vừa đổi giữa lúc kiểm và lúc ghi (lượt xác minh song song, chủ cũ vừa xác minh): xét lại từ đầu đúng một lần.
      const raced = err instanceof PhoneTakeoverLost || (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002');
      if (!raced) throw err;
      if (retried) throw this.phoneInUseUnverified();
      return this.userForVerifiedPhone(phone, opts, true);
    }
    if (owner) {
      this.logger.log(`SĐT ${maskPhone(phone)} chuyển sang user ${user.id} qua mã, gỡ số tự gõ khỏi user ${owner.id}`);
      await this.notifications?.notifySafe(owner.id, 'PHONE_LINK_REMOVED', { phone: maskPhone(phone) }, { dedupeKey: `phone-link-removed:${user.id}:${owner.id}` }, 'phone-link');
    }
    return { user, created: true };
  }

  /** Gỡ số tự gõ khỏi `holderId` và tạo tài khoản chỉ-SĐT giữ số đó, trong một transaction: tạo hụt thì chủ cũ giữ nguyên số. */
  private createTakingPhone(holderId: string, phone: string, data: Prisma.UserUncheckedCreateInput): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      await releaseTypedPhone(tx, holderId, phone);
      const user = await tx.user.create({ data });
      await recordUserAdminEvent(tx, {
        userId: holderId,
        kind: 'PHONE_UNLINKED',
        from: maskPhone(phone),
        to: null,
        reason: `Số liên hệ tự gõ (chưa xác minh) được gỡ vì tài khoản ${user.id} đăng nhập bằng mã gửi về số này.`,
      });
      return user;
    });
  }

  /** Google cho tên/ảnh: chỉ điền chỗ còn trống của tài khoản email, không ghi đè thứ khách đã tự đặt. */
  private async fillEmailProfile(user: User, opts: { name?: string; avatarUrl?: string }): Promise<User> {
    const data: { fullName?: string; avatarUrl?: string } = {};
    if (opts.name && !user.fullName) data.fullName = opts.name;
    if (opts.avatarUrl && !user.avatarUrl) data.avatarUrl = opts.avatarUrl;
    if (Object.keys(data).length === 0) return user;
    return this.prisma.user.update({ where: { id: user.id }, data });
  }

  /**
   * Xoay refresh token: validate hash chưa revoke/expire → cấp cặp token mới.
   *
   * Khoảng ân hạn (JWT_REFRESH_REUSE_GRACE_SECONDS): web có nhiều tab dùng chung một cookie và cùng
   * refresh lúc mở trang, Mini App gửi lại khi mất phản hồi. Token vừa XOAY trong khoảng đó được dùng lại
   * để lấy một cặp token mới, không bị coi là đánh cắp. Ngoài khoảng đó, hoặc khi toàn bộ phiên đã bị
   * thu hồi sau lần xoay, dùng lại token đã xoay vẫn thu hồi cả chuỗi như P1-2.
   */
  async refresh(refreshToken: string): Promise<LoginResponse> {
    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!stored || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
    }
    // Bất biến: refresh token cấp trước mốc thu hồi là chết dù revokedAt còn null. Mốc được commit TRƯỚC khi token bị thu hồi
    // (xem revokeAllSessions), nên token con do một lượt refresh đang chạy dở sinh ra cũng bị bắt ở đây hoặc ở kiểm sau.
    if (stored.user.sessionsRevokedAt && stored.createdAt <= stored.user.sessionsRevokedAt) {
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
    }
    const markAtStart = stored.user.sessionsRevokedAt ?? null;
    // isBlocked được chặn tập trung trong issueTokens() (dùng chung cho login + refresh) —
    // không check riêng ở đây để tránh 1 user bị khoá đăng nhập lại (guest/zalo-mini-app/
    // zalo-oauth) lấy token mới, né hoàn toàn chặn refresh.
    let current = stored;
    if (!stored.revokedAt) {
      // Rotation ATOMIC: chỉ thu hồi được nếu CHƯA revoke. count=0 nghĩa là request khác vừa
      // thu hồi trước — đọc lại để biết đó là lần xoay song song hay logout/khoá.
      const now = new Date();
      const revoked = await this.prisma.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now, rotatedAt: now },
      });
      if (revoked.count === 1) return this.rotateInto(stored.user, stored.id, markAtStart);
      const fresh = await this.prisma.refreshToken.findUnique({ where: { id: stored.id }, include: { user: true } });
      if (!fresh) throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
      current = fresh;
    }
    if (!current.rotatedAt) {
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
    }
    const sessionsRevokedAt = current.user.sessionsRevokedAt;
    if (sessionsRevokedAt && sessionsRevokedAt >= current.rotatedAt) {
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
    }
    const graceMs = this.config.get('JWT_REFRESH_REUSE_GRACE_SECONDS', { infer: true }) * 1000;
    if (Date.now() - current.rotatedAt.getTime() <= graceMs) {
      return this.rotateInto(current.user, current.id, markAtStart);
    }
    // Reuse phát hiện (P1-2, docs/2026-09-08-review-progress.md): nếu kẻ trộm đã rotate 1 lần TRƯỚC KHI
    // nạn nhân refresh lại, chuỗi refresh token của kẻ trộm vẫn sống nguyên tới hết JWT_REFRESH_TTL_DAYS.
    // Thu hồi TOÀN BỘ token còn active của user — buộc cả kẻ trộm lẫn nạn nhân phải đăng nhập lại.
    await this.revokeAllSessions(current.userId);
    this.logger.warn(`Phát hiện refresh token bị dùng lại (reuse) — đã thu hồi toàn bộ phiên của user ${current.userId}.`);
    throw new UnauthorizedException('Refresh token đã được sử dụng.');
  }

  /** Khách tự bấm "Đăng xuất mọi thiết bị": refresh token và access token của mọi phiên đều chết (JwtStrategy so iat với mốc). */
  async logoutAll(userId: string): Promise<void> {
    await this.revokeAllSessions(userId, 'Khách tự đăng xuất mọi thiết bị');
  }

  /**
   * Thu hồi mọi refresh token còn hiệu lực và chốt mốc để token đã xoay trước đó mất ân hạn. Một transaction, lệnh ĐẦU khoá dòng
   * users (giữ tới commit) rồi mới lấy giờ và ghi mốc: lượt refresh song song chờ ở kiểm sau (FOR SHARE) cho tới khi mốc commit, nên
   * không thể để lại token con sống sau khi thu hồi xong.
   */
  private async revokeAllSessions(userId: string, selfServiceReason?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Khoá dòng users rồi mới lấy giờ: refresh nào cấp token sau giờ này thì câu FOR SHARE ở kiểm sau của nó phải chờ tx này
      // commit và thấy mốc mới. Lấy giờ trước khi giữ khoá thì token cấp trong khe đó có iatMs lớn hơn mốc mà vẫn qua kiểm sau.
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
      const now = new Date();
      await tx.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });
      const { count } = await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      if (selfServiceReason) {
        await recordUserAdminEvent(tx, { userId, kind: 'SESSIONS_REVOKED', to: String(count), reason: selfServiceReason, actorId: userId });
      }
    });
    this.sessionState?.invalidate(userId);
  }

  /**
   * Cấp token con từ token cha vừa xoay (hoặc đang trong ân hạn), rồi kiểm lại sau khi con đã tồn tại: nếu lúc đó phiên đã bị cắt
   * (mốc thu hồi đổi so với lúc bắt đầu refresh, hoặc không nhỏ hơn thời điểm cấp token cha) hoặc họ token đã bị logout thu hồi thì thu hồi luôn con và trả 401. Câu đọc
   * mốc dùng FOR SHARE để chờ transaction thu hồi đang chạy commit; không bọc quanh issueTokens vì issueTokens tự khoá users trong
   * transaction riêng (applyGrants).
   */
  private async rotateInto(user: User, parentId: string, markAtStart: Date | null): Promise<LoginResponse> {
    const res = await this.issueTokens(user, parentId);
    const [row] = await this.prisma.$queryRaw<{ sessionsRevokedAt: Date | null }[]>`
      SELECT "sessionsRevokedAt" FROM users WHERE id = ${user.id} FOR SHARE`;
    const parent = await this.prisma.refreshToken.findUnique({ where: { id: parentId }, select: { createdAt: true, rotatedAt: true } });
    const mark = row?.sessionsRevokedAt ?? null;
    // Mốc đổi so với lúc bắt đầu refresh nghĩa là một lượt cắt phiên vừa commit giữa chừng: chắc chắn, không phụ thuộc đồng hồ.
    const markMoved = (mark?.getTime() ?? null) !== (markAtStart?.getTime() ?? null);
    if (!parent || parent.rotatedAt === null || markMoved || (mark && parent.createdAt <= mark)) {
      await this.prisma.refreshToken
        .updateMany({ where: { tokenHash: this.hashToken(res.refreshToken), revokedAt: null }, data: { revokedAt: new Date() } })
        .catch((err) => this.logger.warn(`Thu hồi token con sau khi phiên bị cắt thất bại: ${safeErrorText(err)}`));
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
    }
    return res;
  }

  /**
   * Thu hồi token đang dùng và cả họ của nó: token cha vừa xoay trong khoảng ân hạn vẫn đổi được lấy cặp
   * mới, nên không xoá ân hạn thì một tab khác mở lại phiên vừa đăng xuất. Xoá ân hạn TRƯỚC rồi mới thu hồi
   * mọi hậu duệ, để lượt đổi song song không kịp sinh token mới giữa hai bước. Chỉ đụng họ của token này, không
   * đụng thiết bị khác của cùng user; muốn cắt mọi thiết bị dùng logoutAll.
   */
  async logout(refreshToken: string): Promise<void> {
    try {
      const tokenHash = this.hashToken(refreshToken);
      const token = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true, parentId: true, rotatedAt: true },
      });
      if (!token) return;
      const now = new Date();
      await this.prisma.refreshToken.updateMany({ where: { id: token.id, revokedAt: null }, data: { revokedAt: now } });
      const graceMs = this.config.get('JWT_REFRESH_REUSE_GRACE_SECONDS', { infer: true }) * 1000;
      // Tab giữ token đã xoay mà bấm đăng xuất: chính nó cũng còn ân hạn để đổi lấy phiên mới.
      const ancestors: string[] = token.rotatedAt && now.getTime() - token.rotatedAt.getTime() <= graceMs ? [token.id] : [];
      let cursor = token.parentId;
      while (cursor && ancestors.length < 5) {
        const parent = await this.prisma.refreshToken.findUnique({
          where: { id: cursor },
          select: { id: true, parentId: true, rotatedAt: true },
        });
        if (!parent?.rotatedAt || now.getTime() - parent.rotatedAt.getTime() > graceMs) break;
        ancestors.push(parent.id);
        cursor = parent.parentId;
      }
      if (ancestors.length === 0) return;
      await this.prisma.refreshToken.updateMany({ where: { id: { in: ancestors } }, data: { revokedAt: now, rotatedAt: null } });
      // Mọi hậu duệ (con, cháu...) chết, kể cả token đã xoay còn ân hạn: xoá rotatedAt để chúng không đổi ra token con mới.
      await this.prisma.$executeRaw`
        WITH RECURSIVE d AS (
          SELECT id FROM refresh_tokens WHERE "parentId" = ANY(${ancestors}::text[])
          UNION
          SELECT t.id FROM refresh_tokens t JOIN d ON t."parentId" = d.id
        )
        UPDATE refresh_tokens SET "revokedAt" = COALESCE("revokedAt", ${now}), "rotatedAt" = NULL
        WHERE id IN (SELECT id FROM d)`;
    } catch (err) {
      this.logger.warn(`Revoke refresh token thất bại khi logout: ${safeErrorText(err)}`);
    }
  }

  private async issueTokens(user: User, parentTokenId?: string): Promise<LoginResponse> {
    // Chặn TẬP TRUNG ở đây (dùng chung cho login guest/zalo-mini-app/zalo-oauth VÀ refresh):
    // nếu chỉ chặn ở refresh(), user bị khoá có thể đăng nhập lại để lấy token mới, bỏ qua
    // hoàn toàn việc khoá. Access token đang có bị JwtStrategy chặn qua SessionStateService.
    if (user.isBlocked) {
      throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', code: 'ACCOUNT_BLOCKED', message: 'Tài khoản đã bị khoá. Bạn liên hệ CSKH Tubu Tree để được hỗ trợ.' });
    }
    // Khách đã gộp không còn là danh tính: refresh token cũ của khách không được đổi ra phiên mới (phải đăng nhập lại để
    // nhận token của tài khoản đích).
    if (user.mergedIntoId) {
      throw new UnauthorizedException('Phiên đã hết hiệu lực, bạn đăng nhập lại nhé.');
    }
    // Áp quyền theo SĐT (allowlist) — chạy cho cả login lẫn refresh ⇒ đổi role có hiệu lực
    // ở lần refresh kế. Không có phone / không có grant → trả nguyên user.
    user = await this.rbac.applyGrants(user);
    // Điểm đơn chat/điện thoại chờ SĐT này (B9): liên kết ngay khi khách đăng nhập. Không bao giờ chặn hay làm rớt phiên.
    await this.linkChatPoints(user);

    // iatMs: JWT chỉ có iat theo giây; JwtStrategy cần mili giây để không chặn nhầm token cấp ngay sau lần thu hồi.
    const payload: JwtPayload & { iatMs: number } = {
      iatMs: Date.now(),
      sub: user.id,
      role: user.role,
      zaloId: user.zaloId ?? undefined,
      ...roleClaims(user.role),
    };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      expiresIn: this.config.get('JWT_ACCESS_TTL', { infer: true }),
    });

    // Token con của một lần XOAY được dẫn xuất từ token cha (HKDF, khoá phía máy chủ) thay vì ngẫu nhiên: nhiều tab hay một lượt gửi lại trong khoảng ân hạn
    // cùng đổi token cha nhận về CÙNG một token con, nên một token bị lộ trong 30 giây không tách ra được chuỗi phiên thứ hai sống song song (W118b).
    // Đăng nhập mới (không có token cha) vẫn ngẫu nhiên.
    let refreshToken = parentTokenId ? this.childRefreshToken(parentTokenId) : randomBytes(48).toString('base64url');
    const refreshTtlDays = this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true });
    const expiresAt = new Date(Date.now() + refreshTtlDays * 24 * 60 * 60 * 1000);
    try {
      await this.prisma.refreshToken.create({
        data: { userId: user.id, tokenHash: this.hashToken(refreshToken), expiresAt, parentId: parentTokenId ?? null, createdAt: new Date() },
      });
    } catch (err) {
      // Token con của cha này đã có (lượt đổi trước trong ân hạn, hoặc hai lượt song song): trả đúng token đó. Trạng thái phiên (cắt phiên, logout) do
      // `rotateInto` kiểm lại ngay sau đây trên token cha, nên không cấp lại cho phiên đã chết.
      if (!(parentTokenId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      refreshToken = await this.liveDescendantToken(refreshToken);
    }

    // Chỉ để web và Mini hiện nút mua; tra lỗi thì không được làm rớt phiên.
    const canTestOrder = await hasActiveTestGrant(this.prisma, user.id).catch(() => false);
    return { accessToken, refreshToken, user: { ...this.toAuthUser(user), ...(canTestOrder ? { canTestOrder } : {}) } };
  }

  private async linkChatPoints(user: User): Promise<void> {
    if (!this.externalChat || !user.phone) return;
    try {
      await this.externalChat.linkByPhone(user);
    } catch (err) {
      this.logger.warn(`Liên kết điểm đơn chat cho ${user.id} lỗi, chờ cron: ${safeErrorText(err)}`);
    }
  }

  toAuthUser(user: User): AuthUser {
    return {
      id: user.id,
      zaloId: user.zaloId,
      phone: user.phone,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      role: user.role,
      tierId: user.tierId,
      referralCode: user.referralCode,
      pointsBalance: user.pointsBalance,
      pointsConvertedBalance: user.pointsConvertedBalance,
      pointsMarketplaceBalance: user.pointsMarketplaceBalance,
      walletBalance: user.walletBalance,
    };
  }

  /**
   * Token con đã tồn tại (P2002): nếu nó đã được xoay tiếp (tab khác đổi nó rồi) thì trả token còn sống ở cuối chuỗi xác định, không trả token đã xoay
   * (khách nhận token đã xoay sẽ bị coi là dùng lại token khi quá ân hạn). Token con bị thu hồi mà không do xoay (logout, cắt phiên) thì 401.
   */
  private async liveDescendantToken(token: string): Promise<string> {
    let current = token;
    for (let hop = 0; hop < 10; hop++) {
      const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.hashToken(current) }, select: { id: true, revokedAt: true, rotatedAt: true } });
      if (!row) return current;
      if (row.rotatedAt) {
        current = this.childRefreshToken(row.id);
        continue;
      }
      if (row.revokedAt) throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn.');
      return current;
    }
    return current;
  }

  /** Token con xác định theo token cha: HKDF từ JWT_REFRESH_SECRET (dự phòng JWT_ACCESS_SECRET), mục đích riêng, 48 byte như token ngẫu nhiên. */
  private childRefreshToken(parentTokenId: string): string {
    const root = this.config.get('JWT_REFRESH_SECRET', { infer: true }) || this.config.get('JWT_ACCESS_SECRET', { infer: true });
    return deriveKey(root, `refresh-child:v1|${parentTokenId}`, 48).toString('base64url');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Map mã giới thiệu (từ deep link ?ref=) → userId người giới thiệu, khi TẠO user mới.
   * Chuẩn hoá hoa (referralCode lưu uppercase). Trả null nếu không có/không tồn tại → khách
   * vẫn đăng ký bình thường. Chỉ gọi ở nhánh create nên referrer luôn ≠ user mới.
   */
  private async resolveReferrerId(referralCode?: string): Promise<string | null> {
    if (!referralCode) return null;
    const ref = await this.prisma.user.findUnique({
      where: { referralCode: referralCode.toUpperCase() },
      select: { id: true },
    });
    return ref ? resolveMergedUserId(this.prisma, ref.id) : null;
  }

  /** Sinh referralCode duy nhất (8 ký tự base36 không lẫn ký tự dễ nhầm). */
  private async generateReferralCode(): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const code = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
      const exists = await this.prisma.user.findUnique({ where: { referralCode: code } });
      if (!exists) return code;
    }
    return randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
  }
}

/** Lượt gắn số mất quyền gỡ số tự gõ của tài khoản kia (chủ kia vừa xác minh hay đổi số): huỷ cả transaction. */
class PhoneTakeoverLost extends Error {}

/** Tài khoản đang gắn vừa đổi số, bị khoá hay bị gộp giữa lúc kiểm và lúc ghi: huỷ cả transaction rồi xét lại theo trạng thái mới. */
class CurrentAccountChanged extends Error {}

/** Gỡ số tự gõ. Điều kiện ngay trên câu ghi: chủ kia vừa xác minh số, vừa lên quyền hay vừa bị khoá thì không gỡ, cả lượt huỷ. */
async function releaseTypedPhone(tx: Prisma.TransactionClient, holderId: string, phone: string): Promise<void> {
  const freed = await tx.user.updateMany({
    where: { id: holderId, phone, phoneVerifiedAt: null, role: 'CUSTOMER', isBlocked: false },
    data: { phone: null },
  });
  if (freed.count === 0) throw new PhoneTakeoverLost();
}

/**
 * Chủ hiện tại của số chỉ giữ nó làm số liên hệ tự gõ: tài khoản khách thường còn đường đăng nhập khác (có zaloId), chưa có mốc xác minh, không bị khoá.
 * Số đã xác minh, số của nhân sự/CTV, của tài khoản bị khoá hay của tài khoản chỉ-SĐT không bao giờ bị gỡ bằng mã (R63).
 */
export function isTypedContactPhoneOwner(owner: {
  zaloId: string | null;
  phoneVerifiedAt: Date | null;
  role: UserRole;
  isBlocked: boolean;
}): boolean {
  return owner.phoneVerifiedAt === null && owner.role === 'CUSTOMER' && !owner.isBlocked && !!owner.zaloId;
}
