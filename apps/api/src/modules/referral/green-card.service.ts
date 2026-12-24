import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { GameAlbumService } from '../game/album/album.service';
import { canEarnAsReferrer, referrerFirstOrderCount } from './first-order-reward';
import { friendFirstOrderSpinOffer } from '../event-wheel/friend-first-order';
import { invitedAsGuest, phoneVerified } from './guest-invite';
import { readViralRules } from './viral-config';

/** `GET /me/green-card`: thẻ thành tích Sổ tay Xanh kèm mã mời (cùng dạng `GreenCard` ở packages/app-core/src/referral/green-card.ts). */
export interface GreenCard {
  referralCode: string;
  /** Thẻ đã mở / tổng thẻ của Sổ tay Xanh; null khi sổ tắt (game.album_enabled hoặc game.mini.enabled). */
  album: { seen: number; total: number } | null;
  /** Số món (vỏ chai, túi, hũ...) đã đổi qua Đổi rác đã hoàn tất. */
  wasteItems: number;
  /** Thưởng đơn đầu cho mỗi bên; points 0 = Admin tắt thưởng (thẻ vẫn hiện). */
  firstOrderReward: { points: number; minOrderAmount: number };
  /** Tài khoản này nhận được thưởng đơn đầu lúc này (không phải CTV, khách chưa xác thực, bị khoá, gian hàng mẫu; chưa chạm trần tháng). */
  earnsPoints: boolean;
  /**
   * Lượt quay vòng quay sự kiện người mời nhận thêm cho mỗi bạn đặt đơn đầu (nhiệm vụ FRIEND_FIRST_ORDER); null khi không hứa được (vòng quay
   * tắt, không có sự kiện mở có nhiệm vụ này, đã nhận đủ lần, hoặc tài khoản không nhận thưởng đơn đầu).
   */
  wheelSpins: number | null;
}

/** Thẻ của chính khách đang đăng nhập. Cờ growth.referral_viral_enabled tắt: 404 như route không có. */
@Injectable()
export class GreenCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly album: GameAlbumService,
  ) {}

  async card(userId: string): Promise<GreenCard> {
    const rules = await readViralRules(this.config);
    if (!rules.enabled) throw new NotFoundException('Không tìm thấy.');
    const now = new Date();
    const [user, album, waste, monthCount, wheelSpins] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { referralCode: true, role: true, isBlocked: true, metadata: true, phone: true, phoneVerifiedAt: true, zaloId: true },
      }),
      // Sổ tắt hoặc đọc lỗi: thẻ vẫn hiện số vỏ và link mời, không hiện số thẻ.
      this.album.album(userId, { summary: true }).then(
        (r) => ({ seen: r.seen, total: r.total }),
        () => null,
      ),
      this.prisma.wasteRequestLine.aggregate({ where: { request: { userId, status: 'COMPLETED' } }, _sum: { receivedQty: true } }),
      referrerFirstOrderCount(this.prisma, userId, now),
      // Lời hứa lượt quay là phần thêm: đọc lỗi thì thẻ vẫn hiện, chỉ không hứa lượt.
      friendFirstOrderSpinOffer(this.prisma, this.config, userId, now).catch(() => null),
    ]);
    // Từng mời khi là khách vãng lai mà chưa xác minh SĐT thì thưởng còn bị giữ (guest-invite.ts): thẻ chưa hứa.
    const earnsPoints =
      canEarnAsReferrer(user) && monthCount < rules.monthlyCap && (phoneVerified(user) || !(await invitedAsGuest(this.prisma, userId)));
    return {
      referralCode: user.referralCode,
      album,
      wasteItems: Math.max(0, waste._sum.receivedQty ?? 0),
      firstOrderReward: { points: rules.points, minOrderAmount: rules.minOrder },
      earnsPoints,
      // Lượt chỉ đến khi thưởng đơn đầu được ghi: không nhận thưởng thì cũng không hứa lượt. Vòng quay chỉ cho tài khoản có SĐT nhận lượt.
      wheelSpins: earnsPoints && user.phone ? wheelSpins : null,
    };
  }
}
