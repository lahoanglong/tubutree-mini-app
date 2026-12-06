import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MISSION_GOAL_MAX, isDailyTemplate, missionKindOf, type MissionKind } from '../../common/mission-kinds';

export interface MissionPatch {
  title?: string;
  description?: string;
  rewardPoints?: number;
  disabled?: boolean;
}

export interface NewMission {
  title: string;
  description: string;
  kind: MissionKind;
  goal: number;
  rewardPoints: number;
}

const MISSION_TWIN_LOCK = 'mission.twin';
export const MISSION_UPDATE_AUDIT_ACTION = 'MISSION_UPDATE';

type MissionAuditFields = { title: string; description: string; rewardPoints: number; disabledAt: Date | null };

/** Chỉ các trường thật sự đổi; `null` khi không đổi gì để khỏi ghi dòng trống. */
function missionAuditDiff(found: MissionAuditFields, data: Partial<MissionAuditFields>) {
  const before: Record<string, string | number | null> = {};
  const after: Record<string, string | number | null> = {};
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  for (const key of ['title', 'description', 'rewardPoints'] as const) {
    if (data[key] !== undefined && data[key] !== found[key]) {
      before[key] = found[key];
      after[key] = data[key];
    }
  }
  if (data.disabledAt !== undefined && iso(data.disabledAt) !== iso(found.disabledAt)) {
    before.disabledAt = iso(found.disabledAt);
    after.disabledAt = iso(data.disabledAt);
  }
  return Object.keys(after).length ? { before, after } : null;
}

/**
 * Màn admin "Nhiệm vụ & quà đổi điểm" (ENGAGE-22). Cách tính tiến độ gắn với loại nhiệm vụ (GameService.missionRawProgress) và `goal`
 * quyết định chu kỳ nhận lại của nhiệm vụ lặp lại, nên nhiệm vụ có sẵn chỉ sửa được chữ hiển thị, điểm thưởng và bật/tắt. Nhiệm vụ mới
 * chỉ chọn trong các loại hệ thống đã biết chấm, mục tiêu đặt một lần lúc tạo.
 */
@Injectable()
export class AdminEngagementService {
  private readonly logger = new Logger(AdminEngagementService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Dòng mẫu của nhiệm vụ hằng ngày (`kind` DAILY_*) không nằm trong màn này: bật/tắt bằng cờ engagement.daily_missions_enabled, và bật
   * một dòng mẫu ở đây sẽ làm nó hiện thành nhiệm vụ một lần không chấm được.
   */
  async listMissions() {
    const [all, claims] = await Promise.all([
      this.prisma.mission.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.missionProgress.groupBy({ by: ['missionId'], _count: { _all: true } }),
    ]);
    const missions = all.filter((m) => !isDailyTemplate(m));
    const claimed = new Map(claims.map((c) => [c.missionId, c._count._all]));
    return missions.map((m) => ({
      ...m,
      kind: missionKindOf(m),
      disabled: Boolean(m.disabledAt),
      claimedCount: claimed.get(m.id) ?? 0,
    }));
  }

  async createMission(adminId: string, input: NewMission) {
    const max = MISSION_GOAL_MAX[input.kind];
    if (!Number.isInteger(input.goal) || input.goal < 1 || input.goal > max) {
      throw new BadRequestException(`Mục tiêu phải là số nguyên từ 1 đến ${max}.`);
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNoActiveTwin(tx, input.kind, input.goal, null);
      return tx.mission.create({
        data: {
          id: randomUUID(),
          code: `CUSTOM_${randomBytes(4).toString('hex').toUpperCase()}`,
          title: input.title,
          description: input.description,
          kind: input.kind,
          goal: input.goal,
          rewardPoints: input.rewardPoints,
          isRepeatable: false,
          startsAt: new Date(),
        },
      });
    });
    this.logger.warn(`Admin ${adminId} thêm nhiệm vụ ${created.code} (${input.kind}, mục tiêu ${input.goal}, thưởng ${input.rewardPoints} điểm).`);
    return created;
  }

  /**
   * Nhiệm vụ đang bật cùng loại và cùng mục tiêu (kể cả 4 nhiệm vụ seed) thì khách đã làm xong sẽ thấy hai thẻ cho một việc.
   * Chạy trong giao dịch có khoá chung cho mọi lần tạo/bật lại: hai lần cùng lúc không cùng thấy "chưa có" rồi cùng ghi.
   */
  private async assertNoActiveTwin(tx: Prisma.TransactionClient, kind: MissionKind, goal: number, exceptId: string | null) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MISSION_TWIN_LOCK}))`;
    const active = await tx.mission.findMany({ where: { disabledAt: null }, select: { id: true, code: true, kind: true, goal: true, title: true } });
    const same = active.find((m) => m.id !== exceptId && missionKindOf(m) === kind && m.goal === goal);
    if (same) throw new ConflictException(`Đã có nhiệm vụ đang bật cùng loại và cùng mục tiêu: "${same.title}". Tạm dừng nhiệm vụ đó trước hoặc đổi mục tiêu.`);
  }

  async updateMission(adminId: string, id: string, patch: MissionPatch) {
    return this.prisma.$transaction(async (tx) => {
      // Khoá dòng trước khi đọc: hai quản trị sửa cùng nhiệm vụ thì lần sau đọc đúng giá trị lần trước đã ghi.
      await tx.$queryRaw`SELECT "id" FROM "missions" WHERE "id" = ${id} FOR UPDATE`;
      const found = await tx.mission.findUnique({ where: { id } });
      if (!found || isDailyTemplate(found)) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
      const data: { title?: string; description?: string; rewardPoints?: number; disabledAt?: Date | null } = {};
      if (patch.title !== undefined) data.title = patch.title;
      if (patch.description !== undefined) data.description = patch.description;
      if (patch.rewardPoints !== undefined) data.rewardPoints = patch.rewardPoints;
      if (patch.disabled !== undefined) data.disabledAt = patch.disabled ? (found.disabledAt ?? new Date()) : null;
      const kind = missionKindOf(found);
      if (patch.disabled === false && found.disabledAt && kind) await this.assertNoActiveTwin(tx, kind, found.goal, found.id);
      const updated = await tx.mission.update({ where: { id }, data });
      const diff = missionAuditDiff(found, data);
      if (diff) {
        await tx.adminAuditLog.create({
          data: { actorId: adminId, action: MISSION_UPDATE_AUDIT_ACTION, targetType: 'MISSION', targetIds: [id], payload: { code: found.code, ...diff } },
        });
      }
      return updated;
    });
  }
}
