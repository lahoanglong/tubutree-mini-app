import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { REVENUE_ORDER_SQL } from '../admin/admin-revenue';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { CONTENT_ID_RE, resolveContent } from './content-source';
import type { ContentEventDto } from './dto/content-event.dto';

const VN_UTC_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 24 * 3600_000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;
const STATS_MAX_ROWS = 200;
const PRODUCT_KINDS: ReadonlySet<string> = new Set(['PRODUCT_TAP', 'ADD_TO_CART']);

export interface ContentStatRow {
  contentType: 'ARTICLE' | 'VIDEO';
  contentId: string;
  title: string;
  /** Bài: lượt xem. Video: lượt xem đủ 3 giây. */
  views: number;
  completes: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  revenue: number;
}

export interface ContentStats {
  from: string;
  to: string;
  items: ContentStatRow[];
  totals: { views: number; completes: number; productTaps: number; addToCarts: number; orders: number; revenue: number };
}

/** Ngày YYYY-MM-DD theo giờ Việt Nam về mốc 00:00 giờ đó (UTC). Ngày không có thật (30/02) thì 400. */
function vnDayStart(day: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const [y, mo, d] = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (!m || probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) throw new BadRequestException('Ngày không có thật.');
  return new Date(probe.getTime() - VN_UTC_OFFSET_MS);
}

const vnDay = (utc: Date): string => new Date(utc.getTime() + VN_UTC_OFFSET_MS).toISOString().slice(0, 10);

/** Khoảng [start, end) theo ngày giờ Việt Nam; `to` tính cả ngày đó. Mặc định 30 ngày gần nhất tới hôm nay. */
export function statsRange(from: string | undefined, to: string | undefined, now: Date): { start: Date; end: Date; from: string; to: string } {
  const toDay = to ?? vnDay(now);
  const end = new Date(vnDayStart(toDay).getTime() + DAY_MS);
  const fromDay = from ?? vnDay(new Date(end.getTime() - DEFAULT_DAYS * DAY_MS));
  const start = vnDayStart(fromDay);
  if (start >= end) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  if (end.getTime() - start.getTime() > MAX_DAYS * DAY_MS) throw new BadRequestException('Chỉ xem được tối đa 366 ngày một lần.');
  return { start, end, from: fromDay, to: toDay };
}

/** Sự kiện chạm nội dung Cẩm nang và số liệu hiệu quả (xem bài/video → bấm sản phẩm → thêm giỏ → đơn). */
@Injectable()
export class ContentEventsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Ghi một sự kiện. Nội dung không có hoặc chưa/không còn đăng thì bỏ qua êm (không lỗi, không hàng rác): người gửi ẩn danh không dò được mã nào có thật.
   * Bấm sản phẩm / thêm giỏ chỉ ghi khi sản phẩm đó gắn trên video hoặc bài. Bài còn vẽ món chèn bằng `{{product:slug}}` và món gợi ý theo từ khoá, không nằm
   * trong `productIds`, nên với bài thì mọi món đang bán đều nhận. Mã sản phẩm lạ cũng bỏ qua êm.
   */
  async record(dto: ContentEventDto, userId: string | null, now = new Date()): Promise<void> {
    if (!CONTENT_ID_RE.test(dto.contentId)) return;
    const content = await resolveContent(this.prisma, dto.contentType, dto.contentId, now);
    if (!content) return;
    if (PRODUCT_KINDS.has(dto.kind) && !(await this.showsProduct(dto.contentType, content.productIds, dto.productId))) return;
    await this.prisma.contentEvent.create({
      data: { kind: dto.kind, contentType: dto.contentType, contentId: content.id, productId: dto.productId ?? null, userId, sessionId: dto.sessionId, platform: dto.platform },
    });
  }

  private async showsProduct(type: ContentEventDto['contentType'], attachedIds: readonly string[], productId: string | undefined): Promise<boolean> {
    if (!productId) return false;
    if (attachedIds.includes(productId)) return true;
    if (type !== 'ARTICLE' || !CONTENT_ID_RE.test(productId)) return false;
    return (await this.prisma.product.findFirst({ where: { id: productId, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } })) !== null;
  }

  /**
   * Đơn và doanh thu lấy từ dấu nguồn đã đóng lúc đặt (`Order.contentSource*`), không suy ngược bằng cách nối sự kiện với đơn. Cùng luật "Doanh thu"
   * của báo cáo admin (REVENUE_ORDER_SQL: đã thu tiền, không huỷ/trả/hoàn, không phải đơn thử), trừ phần hoàn của lần trả hàng một phần. Một lần thanh toán
   * tách nhiều đơn giao (cùng `checkoutGroup`) là một đơn.
   */
  async stats(fromDay: string | undefined, toDay: string | undefined, now = new Date()): Promise<ContentStats> {
    const { start, end, from, to } = statsRange(fromDay, toDay, now);
    const all = await this.countRows(start, end);
    // Tổng tính trên mọi dòng, không chỉ phần hiện ra: cắt danh sách không được làm tổng hụt.
    const totals = all.reduce(
      (t, r) => ({ views: t.views + r.views, completes: t.completes + r.completes, productTaps: t.productTaps + r.productTaps, addToCarts: t.addToCarts + r.addToCarts, orders: t.orders + r.orders, revenue: t.revenue + r.revenue }),
      { views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 },
    );
    const items = all.sort((a, b) => b.revenue - a.revenue || b.views - a.views || a.contentId.localeCompare(b.contentId)).slice(0, STATS_MAX_ROWS);
    await this.fillTitles(items);
    return { from, to, items, totals };
  }

  /** Bài (không gồm video) có nhiều lượt bấm sản phẩm nhất: cùng số với `stats` cùng khoảng ngày, nhưng xếp trên mọi bài thay vì `STATS_MAX_ROWS` dòng đầu. */
  async topArticlesByProductTaps(fromDay: string, toDay: string, limit: number): Promise<ContentStatRow[]> {
    const { start, end } = statsRange(fromDay, toDay, new Date());
    const items = (await this.countRows(start, end))
      .filter((r) => r.contentType === 'ARTICLE' && r.productTaps > 0)
      .sort((a, b) => b.productTaps - a.productTaps || b.orders - a.orders || a.contentId.localeCompare(b.contentId))
      .slice(0, limit);
    await this.fillTitles(items);
    return items;
  }

  /** Mọi nội dung có sự kiện hoặc đơn trong [start, end); `title` còn trống. */
  private async countRows(start: Date, end: Date): Promise<ContentStatRow[]> {
    const createdAt = { gte: start, lt: end };
    const [events, orders] = await Promise.all([
      this.prisma.contentEvent.groupBy({ by: ['contentType', 'contentId', 'kind'], where: { createdAt }, _count: { _all: true } }),
      this.prisma.$queryRaw<{ type: 'ARTICLE' | 'VIDEO'; id: string; orders: number; revenue: bigint }[]>(Prisma.sql`
        SELECT o."contentSourceType"::text AS type,
               o."contentSourceId" AS id,
               COUNT(DISTINCT COALESCE(o."checkoutGroup", o.code))::int AS orders,
               COALESCE(SUM(o.total - COALESCE(pr.refund, 0)), 0)::bigint AS revenue
        FROM orders o
        LEFT JOIN LATERAL (
          SELECT SUM(r."refundAmount" + r."shippingRefund") AS refund
          FROM return_requests r
          WHERE r."orderId" = o.id AND r.status = 'APPROVED'
        ) pr ON true
        WHERE o."createdAt" >= ${start} AND o."createdAt" < ${end}
          AND o."contentSourceType" IS NOT NULL AND o."contentSourceId" IS NOT NULL
          AND ${REVENUE_ORDER_SQL}
        GROUP BY 1, 2`),
    ]);

    const rows = new Map<string, ContentStatRow>();
    const rowOf = (contentType: 'ARTICLE' | 'VIDEO', contentId: string): ContentStatRow => {
      const key = `${contentType}:${contentId}`;
      let r = rows.get(key);
      if (!r) rows.set(key, (r = { contentType, contentId, title: '', views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 }));
      return r;
    };
    for (const e of events) {
      const r = rowOf(e.contentType, e.contentId);
      const n = e._count._all;
      if (e.kind === 'ARTICLE_VIEW' || e.kind === 'VIDEO_VIEW_3S') r.views += n;
      else if (e.kind === 'VIDEO_COMPLETE') r.completes += n;
      else if (e.kind === 'PRODUCT_TAP') r.productTaps += n;
      else r.addToCarts += n;
    }
    for (const o of orders) {
      const r = rowOf(o.type, o.id);
      r.orders += o.orders;
      r.revenue += Number(o.revenue);
    }

    return [...rows.values()];
  }

  private async fillTitles(items: ContentStatRow[]): Promise<void> {
    const ids = (type: 'ARTICLE' | 'VIDEO') => items.filter((r) => r.contentType === type).map((r) => r.contentId);
    const [videos, articles] = await Promise.all([
      ids('VIDEO').length ? this.prisma.shortVideo.findMany({ where: { id: { in: ids('VIDEO') } }, select: { id: true, title: true } }) : [],
      ids('ARTICLE').length ? this.prisma.article.findMany({ where: { id: { in: ids('ARTICLE') } }, select: { id: true, title: true } }) : [],
    ]);
    const titles = new Map<string, string>([...videos.map((v): [string, string] => [`VIDEO:${v.id}`, v.title]), ...articles.map((a): [string, string] => [`ARTICLE:${a.id}`, a.title])]);
    for (const r of items) r.title = titles.get(`${r.contentType}:${r.contentId}`) ?? r.contentId;
  }
}
