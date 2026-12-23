import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { SearchStat, SearchStatImport } from '@prisma/client';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { row as csvRow } from '../admin/admin-export';
import { DEFAULT_HEALTH_THRESHOLDS, HEALTH_CONFIG_KEYS } from '../articles/article-health.rules';
import { SystemConfigService } from '../system-config/system-config.service';
import { parseSearchConsoleCsv, SearchCsvError } from './search-console-csv';
import { pageUrl, type SearchStatBatch, type SearchStatKind } from './search-stat-rows';

const DAY_MS = 86_400_000;
/** Search Console giữ 16 tháng. */
const PERIOD_MAX_DAYS = 500;
/** "3 tháng qua" của Google dài 90 đến 92 ngày tuỳ tháng: kỳ dài lệch chừng này vẫn so được với nhau, kỳ ngắn hơn thì phải bằng đúng độ dài. */
const PERIOD_SLACK_DAYS = 3;
const SLACK_FROM_DAYS = 80;
const TOP = 20;

export interface SearchPeriod {
  from: string;
  to: string;
}
interface Numbers {
  impressions: number;
  clicks: number;
  ctr: number;
}
export interface SearchStatLine extends Numbers {
  /** Địa chỉ trang hoặc câu truy vấn. */
  label: string;
  position: number;
  /** Cùng trang hoặc truy vấn ở kỳ trước; null khi kỳ trước không có. */
  previous: (Numbers & { position: number }) | null;
}
export interface SearchStatTable {
  importedAt: Date;
  truncated: boolean;
  totals: Numbers;
  previous: (SearchPeriod & { totals: Numbers }) | null;
  items: SearchStatLine[];
}
export interface SearchStatsOverview {
  periods: SearchPeriod[];
  period: SearchPeriod | null;
  lowCtrPct: number;
  pages: SearchStatTable | null;
  queries: SearchStatTable | null;
}

const day = (key: string): Date => new Date(`${key}T00:00:00Z`);
const keyOf = (d: Date): string => d.toISOString().slice(0, 10);
const daysIn = (p: { fromDate: Date; toDate: Date }): number => (p.toDate.getTime() - p.fromDate.getTime()) / DAY_MS + 1;
const rate = (clicks: number, impressions: number): number => (impressions > 0 ? clicks / impressions : 0);

/** Số liệu tìm kiếm Google theo kỳ. `save` nhận `SearchStatBatch` từ bất kỳ nguồn nào, không biết gì về tệp CSV. */
@Injectable()
export class SearchStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async importCsv(period: SearchPeriod, files: readonly { name: string; text: string }[], adminId: string | null) {
    const batches = files.map(({ name, text }) => {
      try {
        return parseSearchConsoleCsv(text);
      } catch (csvError) {
        if (csvError instanceof SearchCsvError) throw new BadRequestException(`${name}: ${csvError.message}`);
        throw csvError;
      }
    });
    if (new Set(batches.map((b) => b.kind)).size < batches.length) throw new BadRequestException('Hai tệp cùng một bảng. Hãy chọn một tệp Trang và một tệp Truy vấn.');
    await this.save(period, batches, adminId);
    return { imported: batches.map((b) => ({ kind: b.kind, rows: b.rows.length, truncated: b.truncated })) };
  }

  /** Thay trọn số liệu của kỳ, mọi bảng trong một giao dịch: hỏng giữa chừng thì số cũ còn nguyên. */
  async save(period: SearchPeriod, batches: readonly SearchStatBatch[], adminId: string | null, now = new Date()): Promise<void> {
    const { fromDate, toDate } = this.dates(period, now);
    // Cùng thứ tự khoá ở mọi lượt nhập, để hai lượt song song không khoá chéo nhau.
    const ordered = [...batches].sort((a, b) => (a.kind < b.kind ? -1 : 1));
    await this.prisma.$transaction(
      async (tx) => {
        for (const { kind, source, truncated, rows } of ordered) {
          const head = { source, truncated, importedById: adminId, importedAt: now };
          // upsert giữ khoá dòng kỳ tới hết giao dịch, nên hai lượt nhập cùng kỳ chạy lần lượt.
          const { id: importId } = await tx.searchStatImport.upsert({
            where: { kind_toDate_fromDate: { kind, toDate, fromDate } },
            create: { kind, fromDate, toDate, ...head },
            update: head,
          });
          await tx.searchStat.deleteMany({ where: { importId } });
          await tx.searchStat.createMany({ data: rows.map((r) => ({ importId, ...r, ctr: rate(r.clicks, r.impressions) })) });
        }
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  async remove(period: SearchPeriod): Promise<{ removed: number }> {
    const { count } = await this.prisma.searchStatImport.deleteMany({ where: { fromDate: day(period.from), toDate: day(period.to) } });
    if (count === 0) throw new NotFoundException('Không có số liệu của kỳ này.');
    return { removed: count };
  }

  async overview(wanted?: SearchPeriod): Promise<SearchStatsOverview> {
    const [imports, lowCtrPct] = await Promise.all([
      // Chỉ dòng đầu kỳ, mỗi lần nhập tay thêm nhiều nhất hai dòng: lấy hết để kỳ cũ vẫn xem và xoá được.
      this.prisma.searchStatImport.findMany({ orderBy: [{ toDate: 'desc' }, { fromDate: 'desc' }] }),
      this.config.get<number>(HEALTH_CONFIG_KEYS.lowCtrPct, DEFAULT_HEALTH_THRESHOLDS.lowCtrPct),
    ]);
    const periods = [...new Map(imports.map((i) => [`${keyOf(i.fromDate)} ${keyOf(i.toDate)}`, { from: keyOf(i.fromDate), to: keyOf(i.toDate) }])).values()];
    const period = (wanted ? periods.find((p) => p.from === wanted.from && p.to === wanted.to) : periods[0]) ?? null;
    if (wanted && !period) throw new NotFoundException('Không có số liệu của kỳ này.');
    const [pages, queries] = await Promise.all([this.table(imports, period, 'PAGE', lowCtrPct), this.table(imports, period, 'QUERY', lowCtrPct)]);
    return { periods, period, lowCtrPct, pages, queries };
  }

  /** CSV của một bảng, đủ mọi dòng. Ô chữ đi qua `csvCell` nên truy vấn mở đầu bằng = + - @ mở trong Excel vẫn là chữ. */
  async exportCsv(period: SearchPeriod, kind: SearchStatKind): Promise<string> {
    const found = await this.prisma.searchStatImport.findUnique({
      where: { kind_toDate_fromDate: { kind, fromDate: day(period.from), toDate: day(period.to) } },
      include: { rows: { orderBy: [{ impressions: 'desc' }, { page: 'asc' }, { query: 'asc' }] } },
    });
    if (!found) throw new NotFoundException('Không có số liệu của kỳ này.');
    const lines = found.rows.map((r) => csvRow([kind === 'PAGE' ? pageUrl(r.page) : r.query, r.clicks, r.impressions, `${(r.ctr * 100).toFixed(2)}%`, Number(r.position.toFixed(2))]));
    return String.fromCharCode(0xfeff) + csvRow([kind === 'PAGE' ? 'Trang' : 'Truy vấn', 'Lượt nhấp', 'Lượt hiển thị', 'CTR', 'Vị trí']) + lines.join('');
  }

  private dates({ from, to }: SearchPeriod, now: Date): { fromDate: Date; toDate: Date } {
    const fromDate = day(from);
    const toDate = day(to);
    if (fromDate > toDate) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    if (to > vnDateKey(now)) throw new BadRequestException('Ngày kết thúc không được sau hôm nay.');
    if (daysIn({ fromDate, toDate }) > PERIOD_MAX_DAYS) throw new BadRequestException('Kỳ dài nhất là 16 tháng.');
    return { fromDate, toDate };
  }

  private async table(imports: readonly SearchStatImport[], period: SearchPeriod | null, kind: SearchStatKind, lowCtrPct: number): Promise<SearchStatTable | null> {
    const current = imports.find((i) => i.kind === kind && keyOf(i.fromDate) === period?.from && keyOf(i.toDate) === period.to);
    if (!current) return null;
    // Danh sách xếp kỳ mới trước, nên kỳ khớp đầu tiên là kỳ liền trước. Kỳ chồng ngày hay dài ngắn khác nhau thì so sẽ sai.
    const slack = daysIn(current) >= SLACK_FROM_DAYS ? PERIOD_SLACK_DAYS : 0;
    const before = imports.find((i) => i.kind === kind && i.toDate < current.fromDate && Math.abs(daysIn(i) - daysIn(current)) <= slack);
    const field = kind === 'PAGE' ? 'page' : 'query';
    const [rows, totals, oldTotals] = await Promise.all([
      this.prisma.searchStat.findMany({
        where: { importId: current.id, impressions: { gt: 0 }, ...(kind === 'QUERY' && { ctr: { lt: lowCtrPct / 100 } }) },
        orderBy: [{ impressions: 'desc' }, { [field]: 'asc' }],
        take: TOP,
      }),
      this.totals(current.id),
      before ? this.totals(before.id) : null,
    ]);
    const old = before ? await this.prisma.searchStat.findMany({ where: { importId: before.id, [field]: { in: rows.map((r) => r[field]) } } }) : [];
    const oldBy = new Map(old.map((r) => [r[field], r]));
    const numbers = ({ impressions, clicks, ctr, position }: SearchStat) => ({ impressions, clicks, ctr, position });
    return {
      importedAt: current.importedAt,
      truncated: current.truncated,
      totals,
      previous: before && oldTotals ? { from: keyOf(before.fromDate), to: keyOf(before.toDate), totals: oldTotals } : null,
      items: rows.map((r) => {
        const prev = oldBy.get(r[field]);
        return { label: r[field], ...numbers(r), previous: prev ? numbers(prev) : null };
      }),
    };
  }

  private async totals(importId: string): Promise<Numbers> {
    const { _sum } = await this.prisma.searchStat.aggregate({ where: { importId }, _sum: { impressions: true, clicks: true } });
    const impressions = _sum.impressions ?? 0;
    const clicks = _sum.clicks ?? 0;
    return { impressions, clicks, ctr: rate(clicks, impressions) };
  }
}
