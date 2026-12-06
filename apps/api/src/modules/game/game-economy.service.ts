import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { logAndSwallow } from '../../common/log-and-swallow';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { SeasonPassService } from './season-pass.service';
import { clampTankKeepingOverflow, ensureGameProfile } from './game-profile';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { vnDateKey } from '../../common/vn-time';
import { parseTreeBuyKey } from './tree-purchase-key';
import { DEW_SEEDS_DEFAULT, configInt, GAME_TANK_CAPACITY_DEFAULT, GAME_STREAK_FREEZE_COST_DEFAULT, GAME_STREAK_REPAIR_COST_DEFAULT } from './game.constants';
import { canRepairStreak, planCheckInSeeds, projectCheckIn } from './checkin-streak';

@Injectable()
export class GameEconomyService {
  private readonly logger = new Logger(GameEconomyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly seasonPass: SeasonPassService,
    private readonly analytics: AnalyticsEventsService,
  ) {}

  /** UTC+7 start-of-today as a Date (for idempotent DB writes) */
  private startOfDay(d: Date): Date {
    const key = vnDateKey(d); // "YYYY-MM-DD" in UTC+7
    // Parse as UTC midnight then subtract the +7h offset to get the true UTC instant
    return new Date(Date.parse(key) - 7 * 3600 * 1000);
  }

  private ensure(userId: string) {
    return ensureGameProfile(this.prisma, this.config, userId);
  }

  /** Số lần đọc lại hồ sơ khi thao tác song song (mua vé, hồi sinh) đổi chuỗi giữa lúc đọc và lúc ghi. */
  private static readonly STREAK_CAS_ATTEMPTS = 4;

  /** Mốc `now` do người gọi chốt cũ hơn mức này thì coi là lượt bấm đã nguội, không ghi theo mốc đó. */
  private static readonly MAX_NOW_SKEW_MS = 5 * 60_000;

  /**
   * `now` là mốc thời gian người gọi chốt một lần cho cả lượt điểm danh gộp: ngày VN, điều kiện CAS và `lastCheckInAt` đều theo mốc
   * này. Khách bấm 23:59:59 mà phần nước chạy sau 00:00 vẫn được ghi đúng ngày đã bấm, cùng ngày với phần Điểm Xanh; tính theo
   * ngày mới sẽ coi như lỡ một ngày và đứt chuỗi.
   */
  async checkIn(userId: string, now: Date = new Date()) {
    for (let attempt = 0; attempt < GameEconomyService.STREAK_CAS_ATTEMPTS; attempt++) {
      const done = await this.tryCheckIn(userId, now);
      if (done) {
        const { p, seeds, streakDays, streakFrozeUsed, bonusNote, bonuses } = done;
        // Task 9: sự kiện engagement — best-effort (không transaction bao quanh checkIn).
        await this.analytics.recordBestEffort({
          eventName: 'engagement_action',
          userId,
          platform: 'miniapp',
          props: { action: 'garden_checkin', streakDays },
        });
        const tankCap = await this.config.get<number>('game.tank_capacity', GAME_TANK_CAPACITY_DEFAULT);
        await clampTankKeepingOverflow(this.prisma, userId, tankCap, seeds);

        // Hook Season Pass: cộng XP chặng mùa (side-effect an toàn, không ảnh hưởng streak math).
        await logAndSwallow(this.logger, 'Cộng XP Season Pass khi điểm danh', `user=${userId}`, this.seasonPass.addXp(userId, await this.config.get<number>('seasonpass.checkin_xp', 10)));

        const after = await this.prisma.gameProfile.findUnique({ where: { userId }, select: { totalSeeds: true } });
        const totalSeeds = after?.totalSeeds ?? Math.min(tankCap, p.totalSeeds + seeds);
        // Số 💧 thật vào bình (bình đầy thì phần tràn bị cắt), không phải số định cộng.
        const seedsEarned = Math.max(0, Math.min(seeds, totalSeeds - p.totalSeeds));
        // Bình đầy cắt phần tràn: chỉ khi toàn bộ số định cộng vào bình mới được khoe thưởng, kẻo báo "+5 💧" mà bình không tăng.
        const credited = seedsEarned >= seeds;
        return { seedsEarned, pointsEarned: 0, streakDays, totalSeeds, streakFrozeUsed, bonusNote: credited ? bonusNote : '', bonuses: credited ? bonuses : [] };
      }
    }
    throw new BadRequestException('Điểm danh chưa xong, bạn thử lại nhé 🌿');
  }

  /**
   * Một lượt đọc-tính-ghi. Trả null khi ghi hụt vì hồ sơ vừa đổi (streakDays/streakFreezes/brokenStreakAt) — người gọi
   * đọc lại và tính lại; đã điểm danh hôm nay thì ném lỗi ngay ở lần đọc sau.
   */
  private async tryCheckIn(userId: string, now: Date) {
    if (Date.now() - now.getTime() > GameEconomyService.MAX_NOW_SKEW_MS) {
      throw new BadRequestException('Điểm danh chưa xong, bạn thử lại nhé 🌿');
    }
    const p = await this.ensure(userId);
    const today = vnDateKey(now);
    if (p.lastCheckInAt && vnDateKey(p.lastCheckInAt) === today) {
      throw new BadRequestException('Hôm nay bạn đã điểm danh rồi 🌿');
    }

    const proj = projectCheckIn(p, today);
    const { gapDays, streakDays, usesFreeze: streakFrozeUsed } = proj;
    const streakFreezes = streakFrozeUsed ? p.streakFreezes - 1 : p.streakFreezes;

    // §streak-repair: ghi nhận chuỗi vừa mất (để cho phép hồi sinh), hoặc xoá record cũ khi chuỗi được giữ.
    let brokenStreakDays = p.brokenStreakDays;
    let brokenStreakAt = p.brokenStreakAt;
    if (gapDays === 1) {
      brokenStreakDays = 0;
      brokenStreakAt = null; // chuỗi tiếp tục → xoá record cũ (nếu có)
    } else if (streakFrozeUsed) {
      // Vé giữ lửa chỉ nối chuỗi ngắn đang chạy: chuỗi dài vừa đứt vẫn còn cửa hồi sinh trong cửa sổ, đừng xoá khi khách điểm
      // danh trước hồi sinh (hồi sinh trước hay sau cũng không làm khách mất cơ hội đó).
      const windowH = await this.config.get<number>('game.streak_repair_window_hours', 48);
      const stale = !p.brokenStreakAt || now.getTime() - p.brokenStreakAt.getTime() > windowH * 3600 * 1000;
      if (stale) {
        brokenStreakDays = 0;
        brokenStreakAt = null;
      }
    } else if (p.streakDays > 1) {
      // reset: vừa mất một chuỗi thực sự (>1) thì ghi lại để cho hồi sinh
      brokenStreakDays = p.streakDays;
      brokenStreakAt = now;
    }

    const plan = await planCheckInSeeds(this.config, { first: p.lastCheckInAt === null, gapDays, streakDays });
    const { seeds, notes, bonuses } = plan;
    const bonusNote = notes.join(' ');
    // Idempotent write: only one concurrent call wins (race-safe backstop).
    // totalSeeds ghi ATOMIC bằng increment (không phải absolute value đọc-ngoài-tx) — chống
    // lost-update khi checkIn đụng độ với spin/buySeeds/quiz/gift khác đang đổi totalSeeds cùng
    // lúc; clamp cap bằng updateMany guard riêng ở checkIn (không unconditional-overwrite giá trị
    // vừa được thao tác khác cộng thêm).
    // streakDays/streakFreezes/brokenStreakAt là giá trị tuyệt đối suy ra từ lần đọc, nên điều kiện WHERE phải khớp
    // đúng lần đọc đó: mua vé giữ lửa hoặc hồi sinh chuỗi chen vào giữa thì không ghi đè mất kết quả của chúng.
    const res = await this.prisma.gameProfile.updateMany({
      where: {
        userId,
        OR: [{ lastCheckInAt: null }, { lastCheckInAt: { lt: this.startOfDay(now) } }],
        streakDays: p.streakDays,
        streakFreezes: p.streakFreezes,
        brokenStreakAt: p.brokenStreakAt,
      },
      data: {
        totalSeeds: { increment: seeds },
        streakDays,
        streakFreezes,
        longestStreak: Math.max(p.longestStreak, streakDays),
        lastCheckInAt: now,
        brokenStreakDays,
        brokenStreakAt,
        ...(streakFrozeUsed ? { lastStreakFreezeAt: now } : {}),
      },
    });
    if (res.count === 0) return null;
    return { p, seeds, streakDays, streakFrozeUsed, bonusNote, bonuses };
  }

  async collectDew(userId: string) {
    const p = await this.ensure(userId);
    if (p.lastDewAt && vnDateKey(p.lastDewAt) === vnDateKey()) {
      throw new BadRequestException('Hôm nay bạn đã hứng giọt sương rồi 🌿');
    }
    const dew = await configInt(this.config, 'game.dew_seeds', DEW_SEEDS_DEFAULT);
    const tankCap = await this.config.get<number>('game.tank_capacity', GAME_TANK_CAPACITY_DEFAULT);

    // Idempotent write: only one concurrent call wins (race-safe backstop).
    // totalSeeds ghi ATOMIC bằng increment (không phải absolute value đọc-ngoài-tx) — chống
    // lost-update khi collectDew đụng độ với spin/checkin/quiz/gift khác đang đổi totalSeeds.
    const res = await this.prisma.gameProfile.updateMany({
      where: {
        userId,
        OR: [{ lastDewAt: null }, { lastDewAt: { lt: this.startOfDay(new Date()) } }],
      },
      data: { totalSeeds: { increment: dew }, lastDewAt: new Date() },
    });
    if (res.count === 0) throw new BadRequestException('Hôm nay bạn đã hứng giọt sương rồi 🌿');
    await clampTankKeepingOverflow(this.prisma, userId, tankCap, dew);

    const after = await this.prisma.gameProfile.findUnique({ where: { userId }, select: { totalSeeds: true } });
    const totalSeeds = after?.totalSeeds ?? Math.min(tankCap, p.totalSeeds + dew);
    const seedsEarned = Math.max(0, Math.min(dew, totalSeeds - p.totalSeeds));
    return { seedsEarned, totalSeeds };
  }

  /** §streak-repair: hồi sinh chuỗi vừa mất bằng 💧, trong cửa sổ 48h, tối đa 1 lần/30 ngày. */
  async repairStreak(userId: string) {
    const windowH = await this.config.get<number>('game.streak_repair_window_hours', 48);
    const cooldownD = await this.config.get<number>('game.streak_repair_cooldown_days', 30);
    const cost = await this.config.get<number>('game.streak_repair_cost', GAME_STREAK_REPAIR_COST_DEFAULT);
    for (let attempt = 0; attempt < GameEconomyService.STREAK_CAS_ATTEMPTS; attempt++) {
      const p = await this.ensure(userId);
      if (!p.brokenStreakAt || p.brokenStreakDays <= 0) {
        throw new BadRequestException('Không có chuỗi nào để hồi sinh.');
      }
      if (Date.now() - p.brokenStreakAt.getTime() > windowH * 3600 * 1000) {
        throw new BadRequestException('Đã quá hạn hồi sinh chuỗi 🔥');
      }
      if (p.lastStreakRepairAt && Date.now() - p.lastStreakRepairAt.getTime() < cooldownD * 86400 * 1000) {
        throw new BadRequestException('Bạn đã hồi sinh chuỗi gần đây, hãy thử lại sau 🌿');
      }
      if (!canRepairStreak(p)) {
        throw new BadRequestException('Chuỗi đã lỡ thêm một ngày nên không hồi sinh được nữa. Điểm danh để bắt đầu chuỗi mới 🌿');
      }
      const newStreak = p.brokenStreakDays + 1;
      // newStreak và longestStreak suy ra từ lần đọc: điểm danh chen vào (đổi streakDays/brokenStreakAt) thì ghi hụt
      // và đọc lại, không ghi đè chuỗi mới bằng số tính từ hồ sơ cũ.
      const res = await this.prisma.gameProfile.updateMany({
        where: {
          userId,
          totalSeeds: { gte: cost },
          streakDays: p.streakDays,
          brokenStreakAt: p.brokenStreakAt,
          brokenStreakDays: p.brokenStreakDays,
        },
        data: {
          totalSeeds: { decrement: cost },
          streakDays: newStreak,
          longestStreak: Math.max(p.longestStreak, newStreak),
          brokenStreakDays: 0,
          brokenStreakAt: null,
          lastStreakRepairAt: new Date(),
        },
      });
      if (res.count === 1) {
        const after = await this.prisma.gameProfile.findUnique({ where: { userId } });
        return { repaired: true, streakDays: newStreak, totalSeeds: after?.totalSeeds ?? 0 };
      }
      // Hồ sơ không đổi chuỗi mà vẫn hụt → thiếu 💧; còn đổi thì đọc lại.
      const fresh = await this.prisma.gameProfile.findUnique({ where: { userId } });
      const unchanged =
        fresh &&
        fresh.streakDays === p.streakDays &&
        fresh.brokenStreakDays === p.brokenStreakDays &&
        fresh.brokenStreakAt?.getTime() === p.brokenStreakAt.getTime();
      if (unchanged) break;
    }
    throw new BadRequestException(`Cần ${cost} 💧 để hồi sinh chuỗi.`);
  }

  async buyStreakFreeze(userId: string, idempotencyKey?: string) {
    const key = parseTreeBuyKey(idempotencyKey);
    // Tra khoá đã dùng TRƯỚC ensure/config như spin: lượt đã ghi nhận phải trả lại kết quả cũ dù cấu hình giá vừa đổi hay hồ sơ chưa tạo lại.
    if (key) {
      const done = await this.prisma.gameActionKey.findUnique({ where: { userId_action_key: { userId, action: 'streak-freeze', key } }, select: { result: true } });
      if (done) return { ...(done.result as unknown as { streakFreezes: number; totalSeeds: number }), replayed: true as const };
    }
    await this.ensure(userId);
    const cost = await this.config.get<number>('game.streak_freeze_cost', GAME_STREAK_FREEZE_COST_DEFAULT);
    const buy = async (db: Pick<PrismaService, 'gameProfile'>) => {
      const dec = await db.gameProfile.updateMany({
        where: { userId, totalSeeds: { gte: cost } },
        data: { totalSeeds: { decrement: cost }, streakFreezes: { increment: 1 } },
      });
      if (dec.count === 0) throw new BadRequestException(`Cần ${cost} 💧 để mua vé giữ lửa.`);
      const p = await db.gameProfile.findUnique({ where: { userId } });
      return { streakFreezes: p?.streakFreezes ?? 1, totalSeeds: p?.totalSeeds ?? 0 };
    };
    // Idempotency-Key TUỲ CHỌN: không gửi thì như cũ. Có khoá: khoá advisory theo người chơi xếp hàng các lượt cùng khoá, đọc khoá dưới khoá, rồi trừ và ghi khoá cùng giao dịch.
    if (!key) return buy(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`game-freeze:${userId}`}))`;
      const prior = await tx.gameActionKey.findUnique({ where: { userId_action_key: { userId, action: 'streak-freeze', key } }, select: { result: true } });
      if (prior) return { ...(prior.result as unknown as { streakFreezes: number; totalSeeds: number }), replayed: true as const };
      const out = await buy(tx);
      await tx.gameActionKey.create({ data: { userId, action: 'streak-freeze', key, result: out } });
      return out;
    });
  }
}
