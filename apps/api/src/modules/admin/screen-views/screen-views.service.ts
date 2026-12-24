import { Injectable } from '@nestjs/common';
import { vnDateKey } from '../../../common/vn-time';
import { PrismaService } from '../../../prisma/prisma.service';

const DAY_MS = 86_400_000;

interface Viewer {
  role: string;
  staffPermissions?: readonly string[];
}

export interface ScreenViewsReport {
  days: number;
  /** Ngày đầu của khoảng đếm (giờ Việt Nam). */
  from: string;
  /** Ngày đầu tiên có số trong khoảng: ít ngày hơn `days` thì "chưa ai mở" chưa nói lên gì nhiều. */
  since: string | null;
  screens: { screen: string; views: number; lastDay: string; roles: { role: string; views: number }[] }[];
}

/** Nhân viên tách theo nhóm việc, không theo người: "KHO", "CSKH+KHO"; chưa có nhóm nào thì "STAFF". */
export function screenRole(viewer: Viewer): string {
  if (viewer.role !== 'STAFF') return viewer.role;
  return [...(viewer.staffPermissions ?? [])].sort().join('+') || 'STAFF';
}

/**
 * Đếm lượt mở mỗi màn quản trị theo ngày và vai, để biết màn nào không ai dùng. Chỉ có số đếm gộp: không lưu mã người, giờ mở hay địa chỉ.
 */
@Injectable()
export class ScreenViewsService {
  constructor(private readonly prisma: PrismaService) {}

  async record(viewer: Viewer & { sub: string }, screen: string, now: Date = new Date()): Promise<void> {
    await this.prisma.$executeRaw`INSERT INTO "admin_screen_daily" ("day", "screen", "role", "views") VALUES (${vnDateKey(now)}, ${screen}, ${screenRole(viewer)}, 1)
      ON CONFLICT ("day", "screen", "role") DO UPDATE SET "views" = "admin_screen_daily"."views" + 1`;
  }

  async report(days: number, now: Date = new Date()): Promise<ScreenViewsReport> {
    const from = vnDateKey(new Date(now.getTime() - (days - 1) * DAY_MS));
    const rows = await this.prisma.adminScreenDaily.findMany({ where: { day: { gte: from } }, orderBy: { day: 'asc' } });
    const screens = new Map<string, { views: number; lastDay: string; roles: Map<string, number> }>();
    for (const r of rows) {
      const s = screens.get(r.screen) ?? { views: 0, lastDay: r.day, roles: new Map<string, number>() };
      s.views += r.views;
      s.lastDay = r.day;
      s.roles.set(r.role, (s.roles.get(r.role) ?? 0) + r.views);
      screens.set(r.screen, s);
    }
    return {
      days,
      from,
      since: rows[0]?.day ?? null,
      screens: [...screens]
        .map(([screen, s]) => ({ screen, views: s.views, lastDay: s.lastDay, roles: [...s.roles].map(([role, views]) => ({ role, views })).sort((a, b) => b.views - a.views) }))
        .sort((a, b) => b.views - a.views || a.screen.localeCompare(b.screen)),
    };
  }
}
