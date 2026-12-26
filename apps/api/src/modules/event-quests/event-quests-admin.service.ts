import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { auditedWheelUpdate } from '../event-wheel/event-wheel-audit';
import type { SaveQuestDto, SaveQuestSettingsDto } from './event-quests.dto';
import { BONUS_REASON_PREFIX, DEFAULT_QUEST_SETTINGS, GAME_REASON, QUIZ_REASON, UNVERIFIED_SUFFIX } from './event-quests.rules';
import { EventQuestsService } from './event-quests.service';

/** Bộ nhiệm vụ mẫu cho một mùa mới (Noel, Tết Dương, Tết Âm): kênh của Tubu Tree, chia sẻ thẻ trúng, mời bạn. */
export const DEFAULT_QUESTS: readonly Omit<SaveQuestDto, 'id' | 'isActive'>[] = [
  { kind: 'ZALO_OA', platform: 'zalo', title: 'Quan tâm Zalo OA Tubu Tree', url: 'https://zalo.me/v/@tubutree', ticketsReward: 1, period: 'ONCE', maxPerPeriod: 1, sortOrder: 10 },
  { kind: 'SOCIAL', platform: 'facebook', title: 'Theo dõi Fanpage Facebook Tubu Tree', url: 'https://www.facebook.com/tubutree', ticketsReward: 1, period: 'ONCE', maxPerPeriod: 1, sortOrder: 20 },
  { kind: 'SOCIAL', platform: 'tiktok', title: 'Theo dõi TikTok Tubu Tree', url: 'https://www.tiktok.com/@tubutree.com', ticketsReward: 1, period: 'ONCE', maxPerPeriod: 1, sortOrder: 30 },
  { kind: 'SOCIAL', platform: 'youtube', title: 'Đăng ký kênh YouTube Tubu Tree', url: 'https://www.youtube.com/@tubu_tree', ticketsReward: 1, period: 'ONCE', maxPerPeriod: 1, sortOrder: 40 },
  { kind: 'SOCIAL', platform: 'instagram', title: 'Theo dõi Instagram Tubu Tree', url: 'https://www.instagram.com/tubutree', ticketsReward: 1, period: 'ONCE', maxPerPeriod: 1, sortOrder: 50 },
  { kind: 'SHARE_WIN', platform: 'other', title: 'Chia sẻ thẻ trúng thưởng', url: null, ticketsReward: 1, period: 'DAILY', maxPerPeriod: 1, sortOrder: 60 },
  { kind: 'INVITE', platform: 'other', title: 'Mời bạn mới vào quay cùng', url: null, ticketsReward: 1, period: 'ONCE', maxPerPeriod: 3, sortOrder: 70 },
];

const NEEDS_URL = new Set(['ZALO_OA', 'SOCIAL']);

@Injectable()
export class EventQuestsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quests: EventQuestsService,
  ) {}

  private async event(eventId: string) {
    const event = await this.prisma.seasonalEvent.findUnique({ where: { id: eventId }, select: { id: true, slug: true, title: true } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    return event;
  }

  async detail(eventId: string) {
    const event = await this.event(eventId);
    const [settings, quests, grants, quizAll, quizPassed, runs, runsPassed, oldFollow] = await Promise.all([
      this.quests.settings(eventId),
      this.prisma.seasonalEventQuest.findMany({ where: { eventId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      this.prisma.seasonalEventTicketLedger.groupBy({
        by: ['reason'],
        where: { eventId, reason: { startsWith: BONUS_REASON_PREFIX } },
        _count: { _all: true },
        _sum: { delta: true },
      }),
      this.prisma.seasonalEventQuizAttempt.count({ where: { eventId } }),
      this.prisma.seasonalEventQuizAttempt.count({ where: { eventId, passed: true } }),
      this.prisma.seasonalEventGameRun.count({ where: { eventId, finishedAt: { not: null } } }),
      this.prisma.seasonalEventGameRun.count({ where: { eventId, passed: true } }),
      // Nhiệm vụ cũ của vòng quay (FOLLOW_*, REFER_FRIEND) còn bật thì khách nhận hai lần cho cùng một kênh, cùng một bạn.
      this.prisma.seasonalEventMission.findMany({
        where: { eventId, isActive: true, OR: [{ code: { startsWith: 'FOLLOW_' } }, { code: 'REFER_FRIEND' }] },
        select: { code: true, title: true },
      }),
    ]);
    const sumOf = (pred: (reason: string) => boolean) =>
      grants.filter((g) => pred(g.reason)).reduce((s, g) => s + (g._sum.delta ?? 0), 0);
    return {
      event,
      settings,
      quests: quests.map((q) => ({
        ...q,
        ticketsGranted: sumOf((r) => r.startsWith(`${BONUS_REASON_PREFIX}Q:${q.id}:`)),
        unverifiedGranted: sumOf((r) => r.startsWith(`${BONUS_REASON_PREFIX}Q:${q.id}:`) && r.endsWith(UNVERIFIED_SUFFIX)),
      })),
      stats: {
        ticketsTotal: sumOf(() => true),
        quiz: { attempts: quizAll, passed: quizPassed, tickets: sumOf((r) => r === QUIZ_REASON) },
        game: { runs, passed: runsPassed, tickets: sumOf((r) => r === GAME_REASON) },
      },
      overlapWarnings: oldFollow.map((m) => `${m.title} (${m.code})`),
    };
  }

  async saveSettings(actorId: string, eventId: string, dto: SaveQuestSettingsDto) {
    if (dto.quizPassScore > dto.quizPerDay) throw new BadRequestException('Số câu đúng để nhận lượt không được lớn hơn số câu mỗi ngày.');
    if (dto.unverifiedDailyCap > dto.dailyBonusCap)
      throw new BadRequestException('Trần lượt chưa xác minh không được lớn hơn trần lượt thêm mỗi ngày.');
    const data = { ...dto };
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_QUESTS_SETTINGS' }, (tx) =>
      tx.seasonalEventQuestSettings.upsert({ where: { eventId }, create: { eventId, ...data }, update: data }),
    );
    return this.detail(eventId);
  }

  async saveQuest(actorId: string, eventId: string, dto: SaveQuestDto) {
    if (NEEDS_URL.has(dto.kind) && !dto.url) throw new BadRequestException('Nhiệm vụ mở kênh cần link (https://...).');
    if (dto.kind === 'INVITE' && dto.period !== 'ONCE') throw new BadRequestException('Nhiệm vụ mời bạn chỉ tính một lần cả mùa.');
    const data = {
      kind: dto.kind,
      platform: dto.platform,
      title: dto.title.trim(),
      url: NEEDS_URL.has(dto.kind) ? dto.url! : null,
      ticketsReward: dto.ticketsReward,
      period: dto.period,
      maxPerPeriod: dto.maxPerPeriod,
      sortOrder: dto.sortOrder,
      isActive: dto.isActive,
    };
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_QUESTS_SAVE' }, async (tx) => {
      if (dto.id) {
        const { count } = await tx.seasonalEventQuest.updateMany({ where: { id: dto.id, eventId }, data });
        if (count !== 1) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
      } else {
        await tx.seasonalEventQuest.create({ data: { eventId, ...data } });
      }
    });
    return this.detail(eventId);
  }

  /** Tạo bộ nhiệm vụ mẫu, chỉ khi sự kiện chưa có nhiệm vụ nào (bấm hai lần không tạo trùng). Nhiệm vụ mẫu tạo ở trạng thái tắt. */
  async presetDefault(actorId: string, eventId: string) {
    // Khoá dòng sự kiện trong auditedWheelUpdate đủ để hai lần bấm nối đuôi nhau.
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_QUESTS_PRESET' }, async (tx) => {
      if ((await tx.seasonalEventQuest.count({ where: { eventId } })) > 0)
        throw new BadRequestException('Sự kiện đã có nhiệm vụ. Sửa từng dòng thay vì tạo lại từ mẫu.');
      await tx.seasonalEventQuest.createMany({ data: DEFAULT_QUESTS.map((q) => ({ eventId, ...q, url: q.url ?? null, isActive: false })) });
    });
    return this.detail(eventId);
  }

  /** Chép nhiệm vụ và cài đặt từ mùa trước sang mùa này (dùng lại cho Tết Dương, Tết Âm). Nhiệm vụ chép sang ở trạng thái tắt. */
  async copyFrom(actorId: string, eventId: string, sourceId: string) {
    const from = await this.event(sourceId);
    if (eventId === sourceId) throw new BadRequestException('Chọn một sự kiện khác để chép.');
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_QUESTS_COPY', extra: { source: { id: from.id, title: from.title } } }, async (tx) => {
      if ((await tx.seasonalEventQuest.count({ where: { eventId } })) > 0)
        throw new BadRequestException('Sự kiện đã có nhiệm vụ. Sửa từng dòng thay vì chép lại.');
      const [source, settings] = await Promise.all([
        tx.seasonalEventQuest.findMany({ where: { eventId: sourceId } }),
        tx.seasonalEventQuestSettings.findUnique({ where: { eventId: sourceId } }),
      ]);
      await tx.seasonalEventQuest.createMany({
        data: source.map(({ id: _id, eventId: _e, createdAt: _c, updatedAt: _u, ...q }) => ({ ...q, eventId, isActive: false })),
      });
      const { eventId: _se, updatedAt: _su, ...cfg } = settings ?? { eventId, updatedAt: null, ...DEFAULT_QUEST_SETTINGS };
      await tx.seasonalEventQuestSettings.upsert({ where: { eventId }, create: { eventId, ...cfg }, update: cfg });
    });
    return this.detail(eventId);
  }
}
