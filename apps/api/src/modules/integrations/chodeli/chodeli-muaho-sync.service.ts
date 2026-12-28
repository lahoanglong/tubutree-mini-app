import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { CHODELI_MUA_HO_SKU_PREFIX, CHODELI_SKU_PREFIX } from '@tubutree/shared-types';
import { isStorefrontImageValue } from '../../../common/uploaded-image';
import { ChodeliMenuClient } from './chodeli-client';
import {
  CHODELI_DEFAULT_STOCK_KEY,
  CHODELI_STOREFRONT_ID_KEY,
  FOOD_MUAHO_ENABLED_KEY,
  FOOD_SYNC_ENABLED_KEY,
  isOn,
  stockOf,
} from './chodeli-flags';
import {
  planMuaHoSync,
  type MuaHoExisting,
  type MuaHoFeedMark,
  type MuaHoPlan,
} from './chodeli-muaho-plan';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import {
  CHODELI_BRAND,
  ChodeliSyncError,
  PRICE_LOG_ACTION,
  PRICE_LOG_ACTOR,
  type ChodeliConfigReader,
} from './chodeli-sync.service';

/** Dấu ERP của biến thể Mua hộ (tên, mô tả, ảnh lần đồng bộ trước) và dấu giữ khi chính bộ đồng bộ tắt món. */
const FEED_KEY = 'muaHoFeed';
const HOLD_KEY = 'chodeliHold';
const STAMP_KEY = 'chodeliHoldStamp';
const BRANCH_KEY = 'chodeliBranch';
const PHOTO_LOG_ACTION = 'CHODELI_PHOTO_REMOVE';

export interface MuaHoSyncSummary {
  mode: 'dry-run' | 'apply';
  storefrontId: string;
  branchCode: string;
  stockForNew: number;
  plan: MuaHoPlan;
  written: { created: number; updated: number; deactivated: number };
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
const safeImages = (urls: readonly string[]): string[] =>
  urls.filter((u) => u.startsWith('https://') && isStorefrontImageValue(u));

function feedMarkOf(attrs: Record<string, unknown>): MuaHoFeedMark | null {
  const f = asRecord(attrs[FEED_KEY]);
  if (typeof f.name !== 'string' || typeof f.description !== 'string' || !Array.isArray(f.images))
    return null;
  return {
    name: f.name,
    description: f.description,
    images: f.images.filter((x): x is string => typeof x === 'string'),
  };
}

/**
 * Slug ứng viên theo thứ tự: `cdl-mh-<mã ERP>`, rồi đuôi băm ngắn (mã khác nhau chỉ ở hoa/thường), rồi đuôi băm dài. Ổn định theo mã ERP, nên nơi ghi
 * hỏi DB trước cho mọi ứng viên của lượt và chọn cái đầu còn trống: một slug trùng không làm hỏng cả lượt mỗi đêm.
 */
function slugCandidates(erpId: string): string[] {
  const base = `cdl-mh-${erpId.toLowerCase()}`;
  const hash = createHash('sha1').update(erpId).digest('hex');
  return [base, `${base}-${hash.slice(0, 6)}`, `${base}-${hash.slice(0, 16)}`];
}

/**
 * Danh mục B2C của ERP (chỉ dòng Mua hộ) → gian hàng Thực phẩm Tubu. Dry-run mặc định, không ghi gì; `apply` cần cờ `food.sync.enabled` (cờ ghi của
 * đồng bộ thực phẩm) VÀ cờ riêng `food.muaho.enabled` (mặc định tắt) VÀ cầu đẩy đơn ERP đang chạy, bị từ chối TRƯỚC khi đọc ERP hay ghi. ERP chỉ bị ĐỌC (GET).
 * Món tạo ra ở trạng thái đã duyệt (ERP đã có bước duyệt riêng: nhân viên bật B2C, ảnh thương mại, rào giá Mua hộ), trừ khi tên/mô tả vướng bộ chặn
 * tuyên bố: khi đó món chờ duyệt.
 */
export class ChodeliMuaHoSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: ChodeliConfigReader,
    private readonly client: ChodeliMenuClient,
    private readonly bridgeActive: () => boolean = () => readChodeliPartnerOrderEnv().active,
  ) {}

  async run(opts: { apply: boolean; branchCode: string; clearPhotos?: string }): Promise<MuaHoSyncSummary> {
    const storefrontId = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
    if (typeof storefrontId !== 'string' || storefrontId.trim() === '')
      throw new ChodeliSyncError(
        'storefront_not_set',
        `${CHODELI_STOREFRONT_ID_KEY} chưa đặt: không biết đồng bộ vào gian hàng nào`,
      );
    if (opts.apply)
      for (const key of [FOOD_SYNC_ENABLED_KEY, FOOD_MUAHO_ENABLED_KEY])
        if (!isOn(await this.config.get<unknown>(key, false)))
          throw new ChodeliSyncError('sync_disabled', `${key} đang tắt: --apply bị từ chối`);
    // Cầu tắt thì bộ quét vẫn báo KAM món Mua hộ, nhưng hàng Chợ Deli thường của cùng đơn không sang ERP: chưa mở bán thêm món khi cầu chưa chạy.
    if (opts.apply && !this.bridgeActive())
      throw new ChodeliSyncError(
        'sync_disabled',
        'cầu đẩy đơn ERP đang tắt hoặc thiếu cấu hình (PARTNER_B2C_ORDER_WEBHOOK_*): chưa tạo hay cập nhật món Mua hộ khi cầu chưa chạy, --apply bị từ chối',
      );
    const sf = await this.prisma.storefront.findUnique({
      where: { id: storefrontId },
      select: { type: true, isPartner: true },
    });
    if (!sf || sf.type !== 'MERCHANT' || !sf.isPartner)
      throw new ChodeliSyncError(
        'storefront_invalid',
        `gian hàng ${storefrontId} không có, hoặc không phải gian hàng đối tác loại MERCHANT`,
      );

    const catalog = await this.client.fetchB2cCatalog(opts.branchCode);
    const { existing, loadedAt, attrs, takenSkus, otherBranch } = await this.load(
      storefrontId,
      opts.branchCode,
    );
    if (otherBranch)
      throw new ChodeliSyncError(
        'branch_mismatch',
        `hàng Mua hộ của gian hàng này đồng bộ từ chi nhánh ${otherBranch}, không phải ${opts.branchCode}`,
      );
    const plan = planMuaHoSync(catalog, existing, {
      branchCode: opts.branchCode,
      takenSkus,
      legacySkus: takenSkus,
      clearPhotos: opts.clearPhotos,
    });
    const stock = stockOf(await this.config.get<unknown>(CHODELI_DEFAULT_STOCK_KEY, 0));
    const summary: MuaHoSyncSummary = {
      mode: opts.apply ? 'apply' : 'dry-run',
      storefrontId,
      branchCode: opts.branchCode,
      stockForNew: stock,
      plan,
      written: { created: 0, updated: 0, deactivated: 0 },
    };
    if (!opts.apply) return summary;
    summary.written = await this.prisma.$transaction(
      (tx) => this.write(tx, plan, storefrontId, opts.branchCode, stock, loadedAt, attrs),
      { timeout: 120_000 },
    );
    return summary;
  }

  private async load(storefrontId: string, branchCode: string) {
    const rows = await this.prisma.product.findMany({
      where: {
        storefrontId,
        variations: { some: { sku: { startsWith: CHODELI_MUA_HO_SKU_PREFIX } } },
      },
      select: {
        id: true,
        isActive: true,
        updatedAt: true,
        name: true,
        description: true,
        images: true,
        imageIllustrative: true,
        basePrice: true,
        salePrice: true,
        variations: {
          select: {
            id: true,
            sku: true,
            name: true,
            retailPrice: true,
            salePrice: true,
            isActive: true,
            attributes: true,
          },
        },
      },
    });
    const loadedAt = new Map<string, Date>();
    const attrs = new Map<string, Record<string, unknown>>();
    const existing: MuaHoExisting[] = [];
    let otherBranch: string | null = null;
    for (const p of rows) {
      // Chỉ món đúng một biến thể Mua hộ là của bộ đồng bộ; món người ghép thêm phân loại thì để yên.
      const v = p.variations.length === 1 ? p.variations[0] : undefined;
      if (!v || !v.sku.startsWith(CHODELI_MUA_HO_SKU_PREFIX)) continue;
      const a = asRecord(v.attributes);
      if (typeof a[BRANCH_KEY] === 'string' && a[BRANCH_KEY] !== branchCode)
        otherBranch = a[BRANCH_KEY] as string;
      // Dấu giữ chỉ còn hiệu lực khi món vẫn tắt và chưa ai đụng từ lúc tắt (mốc = updatedAt khi đó).
      const held =
        a[HOLD_KEY] === 'MISSING_FROM_FEED' &&
        !(p.isActive && v.isActive) &&
        a[STAMP_KEY] === p.updatedAt.toISOString();
      loadedAt.set(p.id, p.updatedAt);
      attrs.set(v.id, a);
      existing.push({
        productId: p.id,
        variationId: v.id,
        sku: v.sku,
        isActive: p.isActive,
        variationActive: v.isActive,
        name: p.name,
        description: p.description,
        images: p.images,
        imageIllustrative: p.imageIllustrative,
        basePrice: p.basePrice,
        salePrice: p.salePrice,
        variationName: v.name,
        retailPrice: v.retailPrice,
        variationSalePrice: v.salePrice,
        feed: feedMarkOf(a),
        held,
      });
    }
    // Cả tiền tố `CDL-`: gồm mã cũ `CDL-<8 ký tự cuối>` để không tạo món thứ hai cho món chưa nhận mã.
    const all = await this.prisma.variation.findMany({
      where: { sku: { startsWith: CHODELI_SKU_PREFIX } },
      select: { sku: true },
    });
    return { existing, loadedAt, attrs, takenSkus: new Set(all.map((x) => x.sku)), otherBranch };
  }

  private async write(
    tx: Prisma.TransactionClient,
    plan: MuaHoPlan,
    storefrontId: string,
    branchCode: string,
    stock: number,
    loadedAt: ReadonlyMap<string, Date>,
    attrs: ReadonlyMap<string, Record<string, unknown>>,
  ) {
    const written = { created: 0, updated: 0, deactivated: 0 };
    // Cờ có thể bị tắt trong lúc đọc ERP: xem lại trong giao dịch. Cùng khoá với bộ thực đơn nên hai lượt không ghi chồng nhau.
    const flags = await tx.systemConfig.findMany({
      where: { key: { in: [FOOD_SYNC_ENABLED_KEY, FOOD_MUAHO_ENABLED_KEY] } },
      select: { key: true, value: true },
    });
    for (const key of [FOOD_SYNC_ENABLED_KEY, FOOD_MUAHO_ENABLED_KEY])
      if (!isOn(flags.find((f) => f.key === key)?.value))
        throw new ChodeliSyncError(
          'sync_disabled',
          `${key} bị tắt giữa lúc chạy: huỷ, chưa ghi gì`,
        );
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
    const mustChange = (count: number, what: string) => {
      if (count !== 1)
        throw new ChodeliSyncError(
          'write_conflict',
          `${what}: dòng đã đổi hoặc không còn thuộc gian hàng, huỷ cả lượt`,
        );
    };

    const wanted = plan.create.flatMap((c) => slugCandidates(c.externalId));
    const taken = new Set(
      (await tx.product.findMany({ where: { slug: { in: wanted } }, select: { slug: true } })).map(
        (p) => p.slug,
      ),
    );
    for (const c of plan.create) {
      const slug = slugCandidates(c.externalId).find((s) => !taken.has(s));
      if (!slug)
        throw new ChodeliSyncError(
          'write_conflict',
          `không còn slug trống cho ${c.sku}, huỷ cả lượt`,
        );
      taken.add(slug);
      const images = safeImages(c.images);
      await tx.product.create({
        data: {
          storefrontId,
          fulfilment: 'MERCHANT',
          approvalStatus: c.claims.length > 0 ? 'PENDING_REVIEW' : 'APPROVED',
          brand: CHODELI_BRAND,
          slug,
          name: c.name,
          description: c.description,
          images,
          thumbnail: images[0] ?? null,
          imageIllustrative: c.illustrative && images[0] === c.images[0],
          basePrice: c.price,
          isActive: true,
          variations: {
            create: {
              sku: c.sku,
              name: c.variationName,
              retailPrice: c.price,
              stock,
              isActive: true,
              attributes: {
                unit: c.unit,
                chodeliId: c.externalId,
                category: c.category,
                [BRANCH_KEY]: branchCode,
                [FEED_KEY]: { ...c.feed },
              },
            },
          },
        },
      });
      written.created += 1;
    }

    for (const u of plan.update) {
      const productData: Prisma.ProductUpdateManyMutationInput = {};
      const nextAttrs: Record<string, unknown> = {
        ...asRecord(attrs.get(u.variationId)),
        [FEED_KEY]: { ...u.feed },
      };
      const variationData: Prisma.VariationUpdateManyMutationInput = {};
      const c = u.changes;
      if (c.name !== undefined) productData.name = c.name;
      if (c.description !== undefined) productData.description = c.description;
      // Cờ minh hoạ tả ảnh đầu: ảnh ERP bị lọc hết thì ảnh cũ vẫn hiện, cờ không được đổi theo ảnh không ghi.
      if (c.images !== undefined) {
        const imgs = safeImages(c.images);
        if (imgs.length > 0 || c.images.length === 0) {
          productData.images = imgs;
          productData.thumbnail = imgs[0] ?? null;
          if (c.illustrative !== undefined)
            productData.imageIllustrative = c.illustrative && imgs[0] === c.images[0];
        }
      } else if (c.illustrative !== undefined) productData.imageIllustrative = c.illustrative;
      if (c.price !== undefined) {
        productData.basePrice = c.price;
        variationData.retailPrice = c.price;
      }
      if (c.variationName !== undefined) variationData.name = c.variationName;
      if (c.clearSalePrice) {
        productData.salePrice = null;
        variationData.salePrice = null;
      }
      if (c.reactivate) {
        productData.isActive = true;
        variationData.isActive = true;
        delete nextAttrs[HOLD_KEY];
        delete nextAttrs[STAMP_KEY];
      }
      variationData.attributes = nextAttrs as Prisma.InputJsonValue;
      // Luôn đi qua chốt `updatedAt` của sản phẩm, kể cả khi chỉ biến thể đổi: thuộc tính ghi lại được đọc trước khoá, nên người sửa xen giữa phải làm hỏng lượt.
      if (Object.keys(productData).length === 0) productData.updatedAt = new Date();
      mustChange(
        (
          await tx.product.updateMany({
            where: {
              id: u.productId,
              storefrontId,
              fulfilment: 'MERCHANT',
              updatedAt: loadedAt.get(u.productId),
            },
            data: productData,
          })
        ).count,
        `cập nhật ${u.sku}`,
      );
      mustChange(
        (
          await tx.variation.updateMany({
            where: { id: u.variationId, productId: u.productId, sku: u.sku },
            data: variationData,
          })
        ).count,
        `cập nhật biến thể ${u.sku}`,
      );
      if (u.photoLog) {
        await tx.adminAuditLog.create({
          data: {
            actorId: PRICE_LOG_ACTOR,
            action: PHOTO_LOG_ACTION,
            targetType: 'PRODUCT',
            targetIds: [u.productId],
            payload: { sku: u.sku, from: u.photoLog.from, source: 'MUA_HO' },
          },
        });
      }
      if (u.priceLog) {
        await tx.adminAuditLog.create({
          data: {
            actorId: PRICE_LOG_ACTOR,
            action: PRICE_LOG_ACTION,
            targetType: 'PRODUCT',
            targetIds: [u.productId],
            payload: { sku: u.sku, from: u.priceLog.from, to: u.priceLog.to, source: 'MUA_HO' },
          },
        });
      }
      written.updated += 1;
    }

    for (const d of plan.deactivate) {
      mustChange(
        (
          await tx.product.updateMany({
            where: {
              id: d.productId,
              storefrontId,
              fulfilment: 'MERCHANT',
              isActive: true,
              updatedAt: loadedAt.get(d.productId),
            },
            data: { isActive: false },
          })
        ).count,
        `tắt ${d.sku}`,
      );
      const stamped = await tx.product.findUnique({
        where: { id: d.productId },
        select: { updatedAt: true },
      });
      const v = await tx.variation.findFirst({
        where: { productId: d.productId, sku: d.sku },
        select: { id: true, attributes: true },
      });
      if (!v || !stamped)
        throw new ChodeliSyncError('write_conflict', `tắt ${d.sku}: không thấy biến thể`);
      const held = {
        ...asRecord(v.attributes),
        // Chỉ dấu MISSING_FROM_FEED cho tự bật lại (`load`); món tắt vì có cồn chờ người bật tay, kể cả khi ERP đổi tên lọt bộ lọc.
        [HOLD_KEY]: d.reason === 'AGE_RESTRICTED' ? 'AGE_RESTRICTED' : 'MISSING_FROM_FEED',
        [STAMP_KEY]: stamped.updatedAt.toISOString(),
      };
      mustChange(
        (
          await tx.variation.updateMany({
            where: { id: v.id },
            data: { isActive: false, attributes: held as Prisma.InputJsonValue },
          })
        ).count,
        `tắt biến thể ${d.sku}`,
      );
      written.deactivated += 1;
    }
    return written;
  }
}
