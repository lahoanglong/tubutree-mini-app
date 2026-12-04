import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { activeChangeProblem } from '../../catalog/product-admin.service';
import { FlashSaleService } from '../../flash-sale/flash-sale.service';
import { isSellableVariation } from '../../cart/sellable';
import { variationPriceAnomalies } from '@tubutree/shared-types';
import {
  BULK_FLASH_DISCOUNT_MAX,
  BULK_FLASH_DISCOUNT_MIN,
  BULK_TAGS_PER_OP,
  PRODUCT_BULK_MAX_PRODUCTS,
  PRODUCT_TAGS_MAX,
  flashPriceFor,
  realDiscountPct,
  normalizeTag,
  planHashOf,
  tagKey,
  type BulkLine,
  type BulkPlan,
  type ProductBulkOp,
} from './product-bulk';

export const PRODUCT_BULK_AUDIT_PREFIX = 'PRODUCT_BULK_';
const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;

/**
 * Sửa hàng loạt sản phẩm, chỉ ADMIN: xem trước mọi dòng (không ghi gì), rồi áp dụng đúng kế hoạch đã xem.
 * - VISIBILITY: ẩn/hiện, cùng luật với nút từng sản phẩm (`activeChangeProblem`).
 * - TAGS: gắn/gỡ nhãn (vd "12.12"); đồng bộ Pancake không ghi cột này nên nhãn không bị đè.
 * - FLASH: giá khuyến mãi theo khung giờ bằng ĐỢT GIỜ VÀNG (không sửa giá gốc: đồng bộ Pancake ghi lại giá mỗi lần chạy nên giá sửa tay sẽ bị đè),
 *   qua đúng luật của `FlashSaleService.addItem` (giá thấp hơn giá bán, mức giảm tối thiểu/tối đa, tồn kho, trùng khung giờ).
 * Áp dụng yêu cầu `planHash` của lần xem trước: dữ liệu đã đổi thì 409, xem lại. Mỗi lần áp dụng ghi một dòng AdminAuditLog (trước/sau từng dòng).
 */
@Injectable()
export class ProductBulkService {
  private readonly logger = new Logger(ProductBulkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flash: FlashSaleService,
  ) {}

  private cleanIds(ids: readonly string[]): string[] {
    const out = [...new Set(ids.map((i) => i.trim()).filter(Boolean))];
    if (out.length === 0) throw new BadRequestException('Chọn ít nhất một sản phẩm.');
    if (out.length > PRODUCT_BULK_MAX_PRODUCTS) throw new BadRequestException(`Mỗi lượt tối đa ${PRODUCT_BULK_MAX_PRODUCTS} sản phẩm.`);
    return out;
  }

  /** Xem trước: dựng kế hoạch, không ghi gì. */
  async preview(op: ProductBulkOp): Promise<BulkPlan> {
    const ids = this.cleanIds(op.productIds);
    const lines = op.kind === 'VISIBILITY' ? await this.planVisibility(ids, op) : op.kind === 'TAGS' ? await this.planTags(ids, op) : await this.planFlash(ids, op);
    const apply = lines.filter((l) => l.skip === null).length;
    return { kind: op.kind, lines, counts: { total: lines.length, apply, skipped: lines.length - apply }, planHash: planHashOf(op.kind, { ...op, productIds: ids }, lines) };
  }

  async apply(adminId: string, op: ProductBulkOp, planHash: string): Promise<{ kind: string; applied: number; skipped: number; saleId?: string; failed?: { variationId: string; message: string }[] }> {
    const plan = await this.preview(op);
    if (plan.planHash !== planHash) throw new ConflictException('Dữ liệu đã đổi từ lúc xem trước. Bấm xem trước lại rồi áp dụng.');
    const todo = plan.lines.filter((l) => l.skip === null);
    if (todo.length === 0) throw new BadRequestException('Không có dòng nào để áp dụng.');
    if (op.kind === 'FLASH') return this.applyFlash(adminId, op, plan, todo);
    await this.prisma.$transaction(async (tx) => {
      for (const l of todo) {
        const w = l.write!;
        if (op.kind === 'VISIBILITY') {
          // Xem trước đọc ngoài giao dịch: Pancake có thể vừa giữ sản phẩm lại (`pancakeHold`), hay luồng duyệt vừa đổi, sau lúc dựng kế hoạch. Đọc lại
          // trong giao dịch, xét lại cùng luật với nút từng sản phẩm, và đưa đúng các trường vừa đọc vào điều kiện ghi để không lọt giữa đọc và ghi.
          const cur = await tx.product.findUnique({
            where: { id: l.productId },
            select: { storefrontId: true, pancakeHold: true, approvalStatus: true, _count: { select: { variations: { where: { isActive: true } } } } },
          });
          if (!cur) throw new ConflictException(`Sản phẩm "${l.productName}" không còn nữa. Xem trước lại rồi áp dụng.`);
          const blocked = activeChangeProblem(cur, cur._count.variations, w.isActive!);
          if (blocked) throw new ConflictException(`Sản phẩm "${l.productName}" vừa đổi: ${blocked.message} Xem trước lại rồi áp dụng.`);
          const res = await tx.product.updateMany({
            where: {
              id: l.productId,
              isActive: !w.isActive,
              storefrontId: cur.storefrontId,
              pancakeHold: cur.pancakeHold,
              approvalStatus: cur.approvalStatus,
              // Bật hiện: Pancake có thể vừa tắt phân loại đang bán cuối cùng giữa lúc đọc và lúc ghi (sản phẩm lên kệ mà không mua được).
              ...(w.isActive ? { variations: { some: { isActive: true } } } : {}),
            },
            data: { isActive: w.isActive },
          });
          if (res.count === 0) throw new ConflictException(`Sản phẩm "${l.productName}" vừa được sửa ở nơi khác. Xem trước lại rồi áp dụng.`);
        } else {
          const res = await tx.product.updateMany({ where: { id: l.productId, tags: { equals: w.tagsBefore! } }, data: { tags: w.tagsAfter! } });
          if (res.count === 0) throw new ConflictException(`Nhãn của "${l.productName}" vừa được sửa ở nơi khác. Xem trước lại rồi áp dụng.`);
        }
      }
      await tx.adminAuditLog.create({
        data: {
          actorId: adminId,
          action: `${PRODUCT_BULK_AUDIT_PREFIX}${op.kind}`,
          targetType: 'PRODUCT',
          targetIds: todo.map((l) => l.productId),
          payload: { planHash, op: this.opForAudit(op), lines: todo.map((l) => ({ productId: l.productId, name: l.productName, before: l.before, after: l.after })) } as unknown as Prisma.InputJsonValue,
        },
      });
    });
    this.logger.warn(`Admin ${adminId} sửa hàng loạt ${op.kind}: ${todo.length} sản phẩm`);
    return { kind: op.kind, applied: todo.length, skipped: plan.counts.skipped };
  }

  private opForAudit(op: ProductBulkOp) {
    const { productIds: _ids, ...rest } = op;
    return rest;
  }

  // ───────────────────────── VISIBILITY
  private async planVisibility(ids: string[], op: ProductBulkOp): Promise<BulkLine[]> {
    if (typeof op.isActive !== 'boolean') throw new BadRequestException('Chọn ẩn hay hiện.');
    const want = op.isActive;
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, isActive: true, storefrontId: true, pancakeHold: true, approvalStatus: true, _count: { select: { variations: { where: { isActive: true } } } } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id): BulkLine => {
      const p = byId.get(id);
      if (!p) return this.line(id, '(không tìm thấy)', null, '', '', 'Không tìm thấy sản phẩm.', null);
      const label = (a: boolean) => (a ? 'Đang hiện' : 'Đang ẩn');
      if (p.isActive === want) return this.line(id, p.name, null, label(p.isActive), label(want), `Đã ${want ? 'hiện' : 'ẩn'} rồi.`, null);
      const blocked = activeChangeProblem(p, p._count.variations, want);
      if (blocked) return this.line(id, p.name, null, label(p.isActive), label(want), blocked.message, null);
      return this.line(id, p.name, null, label(p.isActive), label(want), null, { isActive: want });
    });
  }

  // ───────────────────────── TAGS
  private async planTags(ids: string[], op: ProductBulkOp): Promise<BulkLine[]> {
    const add = (op.add ?? []).map((t) => normalizeTag(t));
    const remove = (op.remove ?? []).map((t) => normalizeTag(t));
    if (add.some((t) => t === null) || remove.some((t) => t === null)) {
      throw new BadRequestException('Nhãn chỉ gồm chữ, số, dấu cách và . - _ / :, tối đa 30 ký tự.');
    }
    const addTags = [...new Map((add as string[]).map((t) => [tagKey(t), t])).values()];
    const removeKeys = new Set((remove as string[]).map(tagKey));
    if (addTags.length === 0 && removeKeys.size === 0) throw new BadRequestException('Nhập nhãn cần gắn hoặc gỡ.');
    if (addTags.length > BULK_TAGS_PER_OP || removeKeys.size > BULK_TAGS_PER_OP) throw new BadRequestException(`Mỗi lượt tối đa ${BULK_TAGS_PER_OP} nhãn gắn và ${BULK_TAGS_PER_OP} nhãn gỡ.`);
    if (addTags.some((t) => removeKeys.has(tagKey(t)))) throw new BadRequestException('Một nhãn không thể vừa gắn vừa gỡ.');
    const rows = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, tags: true } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id): BulkLine => {
      const p = byId.get(id);
      if (!p) return this.line(id, '(không tìm thấy)', null, '', '', 'Không tìm thấy sản phẩm.', null);
      const keep = p.tags.filter((t) => !removeKeys.has(tagKey(t)));
      const have = new Set(keep.map(tagKey));
      const next = [...keep, ...addTags.filter((t) => !have.has(tagKey(t)))];
      const show = (a: string[]) => (a.length ? a.join(', ') : '(không có nhãn)');
      if (next.length === p.tags.length && next.every((t, i) => t === p.tags[i])) return this.line(id, p.name, null, show(p.tags), show(next), 'Không có gì đổi.', null);
      if (next.length > PRODUCT_TAGS_MAX) return this.line(id, p.name, null, show(p.tags), show(next), `Sản phẩm sẽ có hơn ${PRODUCT_TAGS_MAX} nhãn.`, null);
      return this.line(id, p.name, null, show(p.tags), show(next), null, { tagsBefore: p.tags, tagsAfter: next });
    });
  }

  // ───────────────────────── FLASH (giá khuyến mãi theo khung giờ)
  private flashParams(op: ProductBulkOp): { title: string; start: Date; end: Date; pct: number; quota: number; perUserLimit: number | undefined } {
    const title = (op.title ?? '').trim();
    if (title.length < 3 || title.length > 120) throw new BadRequestException('Tên đợt Giờ vàng dài từ 3 tới 120 ký tự.');
    const pct = op.discountPct;
    if (!Number.isInteger(pct) || pct! < BULK_FLASH_DISCOUNT_MIN || pct! > BULK_FLASH_DISCOUNT_MAX) {
      throw new BadRequestException(`Mức giảm phải là số nguyên từ ${BULK_FLASH_DISCOUNT_MIN} tới ${BULK_FLASH_DISCOUNT_MAX}%.`);
    }
    if (!Number.isInteger(op.quota) || op.quota! < 1) throw new BadRequestException('Số suất mỗi phân loại phải từ 1 trở lên.');
    // Suất mỗi khách: để trống = mặc định của cấu hình (flashsale.default_per_user_limit); có giá trị thì ÁP THẬT cho mọi dòng của đợt (trước đây nhận rồi bỏ qua).
    const perUserLimit = op.perUserLimit;
    if (perUserLimit !== undefined && (!Number.isInteger(perUserLimit) || perUserLimit < 1 || perUserLimit > 1000)) {
      throw new BadRequestException('Số suất mỗi khách phải là số nguyên từ 1 tới 1000.');
    }
    const start = new Date(op.startAt ?? '');
    const end = new Date(op.endAt ?? '');
    return { title, start, end, pct: pct!, quota: op.quota!, perUserLimit };
  }

  private async planFlash(ids: string[], op: ProductBulkOp): Promise<BulkLine[]> {
    const { start, end, pct, quota, perUserLimit } = this.flashParams(op);
    await this.flash.assertWindow(start, end);
    const bounds = await this.flash.discountBounds();
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        isActive: true,
        approvalStatus: true,
        storefrontId: true,
        fulfilment: true,
        variations: { where: { isActive: true }, orderBy: { id: 'asc' }, select: { id: true, name: true, retailPrice: true, salePrice: true, stock: true, isActive: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const clashes = await this.flash.clashingVariationIds(
      rows.flatMap((r) => r.variations.map((v) => v.id)),
      start,
      end,
    );
    const lines: BulkLine[] = [];
    for (const id of ids) {
      const p = byId.get(id);
      if (!p) {
        lines.push(this.line(id, '(không tìm thấy)', null, '', '', 'Không tìm thấy sản phẩm.', null));
        continue;
      }
      if (p.storefrontId !== null || p.fulfilment !== 'TUBU') {
        lines.push(this.line(id, p.name, null, '', '', 'Hàng gian hàng đối tác tự giao không đưa vào Giờ vàng ở đây.', null));
        continue;
      }
      if (!p.isActive || p.approvalStatus !== 'APPROVED') {
        lines.push(this.line(id, p.name, null, '', '', 'Sản phẩm đang ẩn hoặc chưa duyệt.', null));
        continue;
      }
      if (p.variations.length === 0) {
        lines.push(this.line(id, p.name, null, '', '', 'Không có phân loại nào đang bán.', null));
        continue;
      }
      for (const v of p.variations) {
        const standing = v.salePrice ?? v.retailPrice;
        const before = vnd(standing);
        if (!isSellableVariation({ isActive: v.isActive, retailPrice: v.retailPrice, salePrice: v.salePrice, product: { isActive: p.isActive, approvalStatus: p.approvalStatus } })) {
          lines.push(this.line(id, p.name, v, before, '', 'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.', null));
          continue;
        }
        if (variationPriceAnomalies({ retailPrice: v.retailPrice, salePrice: v.salePrice }).length > 0) {
          lines.push(this.line(id, p.name, v, before, '', 'Giá khuyến mãi đang cao hơn hoặc bằng giá niêm yết, kiểm giá ở Pancake rồi đồng bộ lại.', null));
          continue;
        }
        const flashPrice = flashPriceFor(standing, pct, bounds);
        if (flashPrice === null) {
          const lo = Math.round(bounds.minPct * 100);
          const hi = Math.round(bounds.maxPct * 100);
          lines.push(this.line(id, p.name, v, before, '', `Không có giá nào vừa luật giảm của đợt Giờ vàng (giảm từ ${lo}% đến ${hi}%).`, null));
          continue;
        }
        const q = Math.min(quota, v.stock);
        const after = `${vnd(flashPrice)} (giảm thật ${realDiscountPct(standing, flashPrice)}%) · ${q} suất${perUserLimit !== undefined ? ` · tối đa ${perUserLimit}/khách` : ''}`;
        if (v.stock < 1) {
          lines.push(this.line(id, p.name, v, before, after, 'Hết hàng.', null));
          continue;
        }
        if (clashes.has(v.id)) {
          lines.push(this.line(id, p.name, v, before, after, 'Đã nằm trong đợt Giờ vàng khác trùng khung giờ.', null));
          continue;
        }
        const problem = await this.flash.itemProblem(v, flashPrice, q);
        lines.push(this.line(id, p.name, v, before, after, problem, problem ? null : { flashPrice, quota: q, ...(perUserLimit !== undefined ? { perUserLimit } : {}) }));
      }
    }
    return lines;
  }

  /**
   * Ghi đợt Giờ vàng: một giao dịch dưới khoá `flash.item_clash` (`createSaleWithItems`) gồm đợt, mọi dòng và AdminAuditLog, nên
   * (1) hai tab áp cùng lúc: bên sau thấy dòng của bên trước và bị từ chối cả đợt, không để lại đợt rỗng đang bật;
   * (2) số truy vấn không tăng theo số dòng (trước đây addItem từng dòng, 400+ dòng quá 20 giây của web trong khi máy chủ vẫn ghi);
   * (3) audit ghi đúng thứ thực sự đã ghi (suất mỗi khách thực dùng, kể cả mặc định cấu hình). Một dòng sai ở lúc ghi thì cả đợt bị từ chối.
   */
  private async applyFlash(adminId: string, op: ProductBulkOp, plan: BulkPlan, todo: BulkLine[]) {
    const { title, perUserLimit } = this.flashParams(op);
    const items = todo.map((l) => ({ variationId: l.variationId!, flashPrice: l.write!.flashPrice!, quota: l.write!.quota!, ...(perUserLimit !== undefined ? { perUserLimit } : {}) }));
    const sale = await this.flash.createSaleWithItems(
      adminId,
      { title, startAt: new Date(op.startAt!).toISOString(), endAt: new Date(op.endAt!).toISOString() },
      items,
      async (tx, created, effective) => {
        const limitOf = new Map(effective.map((e) => [e.variationId, e.perUserLimit]));
        await tx.adminAuditLog.create({
          data: {
            actorId: adminId,
            action: `${PRODUCT_BULK_AUDIT_PREFIX}FLASH`,
            targetType: 'PRODUCT',
            targetIds: [...new Set(todo.map((l) => l.productId))],
            payload: {
              planHash: plan.planHash,
              saleId: created.id,
              op: { ...this.opForAudit(op), perUserLimit: perUserLimit ?? null },
              lines: todo.map((l) => ({
                productId: l.productId,
                variationId: l.variationId,
                name: `${l.productName}${l.variationName ? ` · ${l.variationName}` : ''}`,
                before: l.before,
                after: l.after,
                perUserLimit: limitOf.get(l.variationId!),
              })),
              failed: [],
            } as unknown as Prisma.InputJsonValue,
          },
        });
      },
    );
    this.logger.warn(`Admin ${adminId} tạo đợt Giờ vàng hàng loạt ${sale.id}: ${todo.length} dòng`);
    return { kind: 'FLASH', applied: todo.length, skipped: plan.counts.skipped, saleId: sale.id, failed: [] as { variationId: string; message: string }[] };
  }

  private line(productId: string, productName: string, v: { id: string; name: string } | null, before: string, after: string, skip: string | null, write: BulkLine['write']): BulkLine {
    return { productId, productName, variationId: v?.id ?? null, variationName: v?.name ?? null, before, after, skip, write };
  }
}
