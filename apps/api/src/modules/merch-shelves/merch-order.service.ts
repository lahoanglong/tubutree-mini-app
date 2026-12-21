import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CAMPAIGN_SLIDES_MAX } from '@tubutree/shared-types';
import { isLockBusy, isLockContention, throwIfLockBusy } from '../../common/lock-busy';
import { publicImage, publicProductThumb } from '../../common/public-image';
import { PrismaService } from '../../prisma/prisma.service';
import { BANNER_ORDER_BY } from '../campaigns/campaign-public';
import { CatalogService } from '../catalog/catalog.service';
import { HOME_COMBOS_LIMIT } from '../catalog/home.service';
import type { SaveMerchOrderDto } from './dto/merch-shelf.dto';
import { MERCH_ORDER_MAX, type MerchOrderKind, orderVersion, planReorder } from './merch-order';
import { MERCH_SHELF_EVENT_KIND } from './merch-shelves.service';

export interface MerchOrderItem {
  id: string;
  title: string;
  /** Banner: phụ đề; combo: "Giảm x% mỗi món · n món". */
  detail: string | null;
  /** Ảnh nhỏ để admin nhận ra mục: ảnh banner, hoặc tối đa 3 ảnh món của combo. */
  images: string[];
  startAt: string;
  endAt: string;
  /** Đã tới giờ chạy; false = sắp chạy, tới giờ sẽ đứng đúng chỗ đã xếp. */
  live: boolean;
  /** Chỉ banner: nhóm khách thấy banner. */
  audience: 'ALL' | 'NEW' | 'RETURNING' | null;
}

export interface MerchOrderView {
  kind: MerchOrderKind;
  version: string;
  /** Trang chủ chỉ hiện ngần này mục đầu (đang chạy; combo còn đủ hàng). */
  homeLimit: number;
  /** Có hơn MERCH_ORDER_MAX mục: chỉ xếp được ngần ấy mục đầu. */
  truncated: boolean;
  items: MerchOrderItem[];
}

/** Hạn chờ khoá, dưới hạn giao dịch: tranh khoá lâu thì báo 409 "đang có người lưu" thay vì treo tới khi Prisma huỷ giao dịch. */
const ORDER_LOCK_TIMEOUT = '3s';
const BUSY_MESSAGE = 'Thứ tự này đang được người khác lưu, thử lại sau giây lát.';
const CHANGED_MESSAGE = 'Danh sách vừa đổi (có người xếp lại, thêm, sửa hoặc tắt một mục). Tải lại để xem bản mới rồi xếp lại.';

/** Như thứ tự combo của khách (`sortOrder`, mới tạo trước) thêm `id` để hai lần đọc luôn cùng thứ tự. */
const BUNDLE_ORDER_BY = [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }] satisfies Prisma.BundleOrderByWithRelationInput[];
const VERSION_SELECT = { id: true, sortOrder: true, startAt: true, endAt: true, isActive: true, updatedAt: true } as const;

/** Banner Trang chủ còn chạy hoặc sắp chạy. Banner đã hết hạn hay đang tắt không hiện cho khách nên không cần xếp. */
export const bannerOrderWhere = (now: Date) => ({ placement: 'HOME_TOP', isActive: true, endAt: { gt: now } }) satisfies Prisma.CampaignWhereInput;
/** Combo (BUNDLE_PCT) còn chạy hoặc sắp chạy; mua kèm (ADDON) không lên kệ combo Trang chủ. */
export const comboOrderWhere = (now: Date) => ({ kind: 'BUNDLE_PCT', isActive: true, endAt: { gt: now } }) satisfies Prisma.BundleWhereInput;

function changed(): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', code: 'ORDER_CHANGED', message: CHANGED_MESSAGE });
}

/**
 * Xếp banner và combo Trang chủ (tab "Xếp kệ"): đọc danh sách đúng thứ tự khách thấy, lưu thứ tự mới vào cột `sortOrder` có sẵn. Lưu cả danh sách một lần
 * dưới khoá tư vấn theo loại và khoá dòng, so dấu phiên bản: ai vừa đổi danh sách thì người lưu bản cũ nhận 409, không ghi đè.
 */
@Injectable()
export class MerchOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {}

  async get(kind: MerchOrderKind, now: Date = new Date()): Promise<MerchOrderView> {
    const { items, version, truncated } = kind === 'home_banners' ? await this.banners(now) : await this.combos(now);
    return { kind, version, homeLimit: kind === 'home_banners' ? CAMPAIGN_SLIDES_MAX : HOME_COMBOS_LIMIT, truncated, items };
  }

  async save(dto: SaveMerchOrderDto, adminId: string): Promise<MerchOrderView> {
    const kind = dto.kind;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('lock_timeout', ${ORDER_LOCK_TIMEOUT}, true)`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`merch-order:${kind}`}))`;
          const now = new Date();
          // Khoá dòng trước khi đọc: lệnh sửa một banner/combo ở tab riêng (cũng khoá dòng đó) không chen vào giữa lúc so phiên bản và lúc ghi.
          if (kind === 'home_banners') {
            await tx.$queryRaw`SELECT "id" FROM "campaigns" WHERE "placement" = 'HOME_TOP' AND "isActive" AND "endAt" > ${now} ORDER BY "id" FOR UPDATE`;
          } else {
            await tx.$queryRaw`SELECT "id" FROM "bundles" WHERE "kind" = 'BUNDLE_PCT' AND "isActive" AND "endAt" > ${now} ORDER BY "id" FOR UPDATE`;
          }
          const rows =
            kind === 'home_banners'
              ? await tx.campaign.findMany({ where: bannerOrderWhere(now), orderBy: BANNER_ORDER_BY, take: MERCH_ORDER_MAX, select: VERSION_SELECT })
              : await tx.bundle.findMany({ where: comboOrderWhere(now), orderBy: BUNDLE_ORDER_BY, take: MERCH_ORDER_MAX, select: VERSION_SELECT });
          if (orderVersion(rows) !== dto.version) throw changed();
          const plan = planReorder(rows, dto.ids);
          if (!plan.ok) {
            if (plan.reason === 'DUPLICATE') throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'ORDER_DUPLICATE', message: 'Mỗi mục chỉ có một chỗ trong danh sách.' });
            throw changed();
          }
          if (plan.updates.length > 0) {
            const ids = plan.updates.map((u) => u.id);
            const orders = plan.updates.map((u) => u.sortOrder);
            // Một câu UPDATE cho cả danh sách. Ghi `updatedAt` tay vì Prisma chỉ tự ghi khi đi qua client.
            if (kind === 'home_banners') {
              await tx.$executeRaw`UPDATE "campaigns" AS c SET "sortOrder" = v.ord, "updatedAt" = ${now} FROM unnest(${ids}::text[], ${orders}::int[]) AS v(id, ord) WHERE c."id" = v.id`;
            } else {
              await tx.$executeRaw`UPDATE "bundles" AS b SET "sortOrder" = v.ord, "updatedAt" = ${now} FROM unnest(${ids}::text[], ${orders}::int[]) AS v(id, ord) WHERE b."id" = v.id`;
            }
          }
          if (rows.length >= MERCH_ORDER_MAX) {
            // Danh sách bị cắt ở 40: mục ngoài danh sách có thể giữ số nhỏ (mặc định 0) và chen lên trên mục admin vừa xếp. Đẩy chúng xuống sau.
            const listed = rows.map((r) => r.id);
            if (kind === 'home_banners') {
              await tx.$executeRaw`UPDATE "campaigns" SET "sortOrder" = GREATEST("sortOrder", ${MERCH_ORDER_MAX}), "updatedAt" = ${now} WHERE "placement" = 'HOME_TOP' AND "isActive" AND "endAt" > ${now} AND "sortOrder" < ${MERCH_ORDER_MAX} AND "id" <> ALL(${listed}::text[])`;
            } else {
              await tx.$executeRaw`UPDATE "bundles" SET "sortOrder" = GREATEST("sortOrder", ${MERCH_ORDER_MAX}), "updatedAt" = ${now} WHERE "kind" = 'BUNDLE_PCT' AND "isActive" AND "endAt" > ${now} AND "sortOrder" < ${MERCH_ORDER_MAX} AND "id" <> ALL(${listed}::text[])`;
            }
          }
          await tx.userAdminEvent.create({
            data: {
              userId: adminId,
              kind: MERCH_SHELF_EVENT_KIND,
              fromValue: rows.map((r) => r.id).join(','),
              toValue: dto.ids.join(','),
              reason: `order:${kind}`,
              actorId: adminId,
            },
          });
        },
        { timeout: 15_000 },
      );
    } catch (e) {
      if (isLockContention(e)) throw new ConflictException({ statusCode: 409, error: 'Conflict', code: 'ORDER_BUSY', message: BUSY_MESSAGE });
      if (isLockBusy(e)) throwIfLockBusy(e);
      throw e;
    }
    // Khối Trang chủ (banner, combo) có bộ nhớ đệm RAM: xoá để thứ tự mới hiện ngay trên instance nhận lệnh.
    this.catalog.invalidateMerchShelves();
    return this.get(kind);
  }

  private async banners(now: Date) {
    const rows = await this.prisma.campaign.findMany({
      where: bannerOrderWhere(now),
      orderBy: BANNER_ORDER_BY,
      take: MERCH_ORDER_MAX + 1,
      select: { ...VERSION_SELECT, title: true, subtitle: true, image: true, audience: true },
    });
    const shown = rows.slice(0, MERCH_ORDER_MAX);
    return {
      version: orderVersion(shown),
      truncated: rows.length > MERCH_ORDER_MAX,
      items: shown.map(
        (r): MerchOrderItem => ({
          id: r.id,
          title: r.title,
          detail: r.subtitle?.trim() ? r.subtitle.trim() : null,
          images: [publicImage('campaign', r.id, 'cover', r.image)].filter((x): x is string => x !== null),
          startAt: r.startAt.toISOString(),
          endAt: r.endAt.toISOString(),
          live: r.startAt.getTime() <= now.getTime(),
          audience: r.audience,
        }),
      ),
    };
  }

  private async combos(now: Date) {
    const rows = await this.prisma.bundle.findMany({
      where: comboOrderWhere(now),
      orderBy: BUNDLE_ORDER_BY,
      take: MERCH_ORDER_MAX + 1,
      select: {
        ...VERSION_SELECT,
        title: true,
        pct: true,
        _count: { select: { items: true } },
        items: { orderBy: [{ sortOrder: 'asc' }, { productId: 'asc' }], take: 3, select: { product: { select: { id: true, thumbnail: true, images: true } } } },
      },
    });
    const shown = rows.slice(0, MERCH_ORDER_MAX);
    return {
      version: orderVersion(shown),
      truncated: rows.length > MERCH_ORDER_MAX,
      items: shown.map(
        (r): MerchOrderItem => ({
          id: r.id,
          title: r.title,
          detail: [r.pct ? `Giảm ${r.pct}% mỗi món` : null, `${r._count.items} món`].filter(Boolean).join(' · '),
          images: r.items.map((it) => publicProductThumb(it.product)).filter((x): x is string => x !== null),
          startAt: r.startAt.toISOString(),
          endAt: r.endAt.toISOString(),
          live: r.startAt.getTime() <= now.getTime(),
          audience: null,
        }),
      ),
    };
  }
}
