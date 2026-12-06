import { safeErrorText } from '../../common/prisma-log-safe';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { GameEconomyService } from '../game/game-economy.service';
import { vnDateKey } from '../../common/vn-time';
import { planCheckInSeeds, projectCheckIn } from '../game/checkin-streak';

type PointsResult = Awaited<ReturnType<LoyaltyService['dailyCheckIn']>>;
type WaterResult = Awaited<ReturnType<GameEconomyService['checkIn']>>;

/** Số ngày gần nhất (tính cả hôm nay, giờ VN) trả trong `checkInDays`: đủ cho lịch quà 12 ngày mùa lễ và còn dư. */
export const CHECK_IN_DAYS_WINDOW = 31;

export interface DailyCheckInResult {
  /** Kết quả cộng Điểm Xanh của LẦN GỌI NÀY; null = đã điểm danh từ trước (hoặc phần này vừa lỗi, xem `pending`). */
  points: PointsResult | null;
  /** Kết quả cộng giọt nước của lần gọi này; null = đã làm từ trước hoặc vừa lỗi. */
  water: WaterResult | null;
  /** true khi cả hai phần đều đã xong từ trước: lần gọi này không cộng gì. */
  alreadyDone: boolean;
  /** Phần còn thiếu do lỗi bất ngờ; client gọi lại sẽ bù đúng phần đó (cả hai phần idempotent theo ngày). */
  pending: Array<'points' | 'water'>;
}

/**
 * Một nút điểm danh cho cả Điểm Xanh và giọt nước Vườn Xanh. Mỗi bên giữ nguyên luật, mức thưởng và chốt chặn trùng ngày
 * (unique DB / CAS) của mình; lớp này chỉ gọi cả hai và coi bên đã xong hôm nay là xong, không phải lỗi.
 */
@Injectable()
export class DailyCheckInService {
  private readonly log = new Logger(DailyCheckInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly economy: GameEconomyService,
  ) {}

  private async waterToday(userId: string, today: string = vnDateKey()) {
    const p = await this.prisma.gameProfile.findUnique({
      where: { userId },
      select: { lastCheckInAt: true, totalSeeds: true, streakDays: true, streakFreezes: true },
    });
    const proj = projectCheckIn(p, today);
    return { done: proj.doneToday, totalSeeds: p?.totalSeeds ?? 0, first: !p?.lastCheckInAt, proj };
  }

  /**
   * Các ngày (giờ VN, 'YYYY-MM-DD', tăng dần) khách đã điểm danh trong `CHECK_IN_DAYS_WINDOW` ngày gần nhất, đọc từ dòng chốt chặn trùng ngày
   * (loyalty_check_ins, unique userId+dayKey). Lịch quà mùa lễ ở Trang chủ tô ô đã nhận theo danh sách này. Đọc lỗi thì rỗng: thẻ điểm danh vẫn chạy.
   */
  private async recentCheckInDays(userId: string, now: Date): Promise<string[]> {
    const from = vnDateKey(new Date(now.getTime() - (CHECK_IN_DAYS_WINDOW - 1) * 86_400_000));
    try {
      const rows = await this.prisma.loyaltyCheckIn.findMany({
        where: { userId, dayKey: { gte: from } },
        select: { dayKey: true },
        orderBy: { dayKey: 'asc' },
        take: CHECK_IN_DAYS_WINDOW + 1,
      });
      return rows.map((r) => r.dayKey);
    } catch (e) {
      this.log.warn(`Không đọc được ngày điểm danh của ${userId}: ${safeErrorText(e)}`);
      return [];
    }
  }

  private async waterDoneToday(userId: string, now: Date): Promise<boolean> {
    return (await this.waterToday(userId, vnDateKey(now))).done;
  }

  private async pointsDoneToday(userId: string, now: Date): Promise<boolean> {
    return (await this.loyalty.getDailyCheckInStatus(userId, now)).checkedInToday;
  }

  /**
   * Chạy một phần. Lỗi 400 của chính bên đó mà đọc lại thấy đã xong hôm nay = bên khác trong cùng ngày thắng race: coi là xong.
   * Mọi lỗi còn lại ném ra cho `run` quyết định.
   */
  private async part<T>(call: () => Promise<T>, isDone: () => Promise<boolean>): Promise<{ value: T | null; error: unknown }> {
    // Kiểm "đã xong" nằm trong try: lỗi DB ở bước này không được thành 500 sau khi phần kia đã cộng.
    try {
      if (await isDone()) return { value: null, error: null };
      return { value: await call(), error: null };
    } catch (error) {
      if (error instanceof BadRequestException) {
        try {
          if (await isDone()) return { value: null, error: null };
        } catch {
          /* đọc lại cũng lỗi: giữ lỗi gốc */
        }
      }
      return { value: null, error };
    }
  }

  async run(userId: string): Promise<DailyCheckInResult> {
    // Một mốc thời gian cho cả lượt: bấm sát 00:00 thì Điểm Xanh và giọt nước vẫn cùng một ngày VN, dù phần nào chạy sau nửa đêm.
    const now = new Date();
    const points = await this.part(() => this.loyalty.dailyCheckIn(userId, now), () => this.pointsDoneToday(userId, now));
    const water = await this.part(() => this.economy.checkIn(userId, now), () => this.waterDoneToday(userId, now));

    const pending: Array<'points' | 'water'> = [];
    if (points.error) pending.push('points');
    if (water.error) pending.push('water');
    if (pending.length > 0) {
      const gained = points.value !== null || water.value !== null;
      // Chưa cộng được gì thì báo lỗi thật như endpoint cũ; đã cộng một phần thì trả phần đó để khách không mất thông tin.
      if (!gained) throw points.error ?? water.error;
      this.log.warn(`Điểm danh gộp của ${userId} thiếu phần ${pending.join(',')}: ${String(points.error ?? water.error)}`);
    }
    return {
      points: points.value,
      water: water.value,
      alreadyDone: pending.length === 0 && points.value === null && water.value === null,
      pending,
    };
  }

  /**
   * Trạng thái gộp: `checkedInToday` = cả hai phần đã xong hôm nay. Dải 7 ngày (`streakDay`) và chuỗi là MỘT chuỗi chung của hồ sơ Vườn: Điểm Xanh chỉ đọc ngày của chuỗi đó.
   * Phần đã xong trả 0 ở `todayPoints`/`todayWater` để màn hình không hứa lại phần thưởng đã nhận.
   */
  async status(userId: string) {
    const now = new Date();
    const [pointsStatus, water, tankCap, checkInDays] = await Promise.all([
      this.loyalty.getDailyCheckInStatus(userId, now),
      this.waterToday(userId, vnDateKey(now)),
      this.config.get<number>('game.tank_capacity', 500),
      this.recentCheckInDays(userId, now),
    ]);
    const waterDone = water.done;
    const { seeds } = await planCheckInSeeds(this.config, {
      first: water.first,
      gapDays: water.proj.gapDays,
      streakDays: water.proj.streakDays,
    });
    const pointsDone = pointsStatus.checkedInToday;
    return {
      ...pointsStatus,
      checkedInToday: pointsDone && waterDone,
      pointsDone,
      waterDone,
      todayPoints: pointsDone ? 0 : pointsStatus.todayPoints,
      /**
       * Giọt nước khách THỰC SỰ nhận ở lần điểm danh kế tiếp: bình đầy thì phần tràn bị cắt (cùng luật với economy.checkIn).
       * Gồm thưởng mốc chuỗi 3/7 ngày, quà lần đầu và quà quay lại: cùng một nguồn với số toast sau khi bấm. 0 khi đã xong hoặc bình đầy.
       */
      tankFull: water.totalSeeds >= tankCap,
      todayWater: waterDone ? 0 : Math.max(0, Math.min(seeds, tankCap - water.totalSeeds)),
      checkInDays,
    };
  }
}
