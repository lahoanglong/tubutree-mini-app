import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { activeChangeProblem } from '../../catalog/product-admin.service';
import { FlashSaleService } from '../../flash-sale/flash-sale.service';
import { isSellableVariation } from '../../cart/sellable';
import {
  BULK_FLASH_DISCOUNT_MAX,
  BULK_FLASH_DISCOUNT_MIN,
  BULK_TAGS_PER_OP,
  PRODUCT_BULK_MAX_PRODUCTS,
  PRODUCT_TAGS_MAX,
  flashPriceFor,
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
          const res = await tx.product.updateMany({ where: { id: l.productId, isActive: !w.isActive }, data: { isActive: w.isActive } });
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
  private flashParams(op: ProductBulkOp): { title: string; start: Date; end: Date; pct: number; quota: number } {
    const title = (op.title ?? '').trim();
    if (title.length < 3 || title.length > 120) throw new BadRequestException('Tên đợt Giờ vàng dài từ 3 tới 120 ký tự.');
    const pct = op.discountPct;
    if (!Number.isInteger(pct) || pct! < BULK_FLASH_DISCOUNT_MIN || pct! > BULK_FLASH_DISCOUNT_MAX) {
      throw new BadRequestException(`Mức giảm phải là số nguyên từ ${BULK_FLASH_DISCOUNT_MIN} tới ${BULK_FLASH_DISCOUNT_MAX}%.`);
    }
    if (!Number.isInteger(op.quota) || op.quota! < 1) throw new BadRequestException('Số suất mỗi phân loại phải từ 1 trở lên.');
    const start = new Date(op.startAt ?? '');
    const end = new Date(op.endAt ?? '');
    return { title, start, end, pct: pct!, quota: op.quota! };
  }

  private async planFlash(ids: string[], op: ProductBulkOp): Promise<BulkLine[]> {
    const { start, end, pct, quota } = this.flashParams(op);
    await this.flash.assertWindow(start, end);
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
        const flashPrice = flashPriceFor(standing, pct);
        const q = Math.min(quota, v.stock);
        const after = `${vnd(flashPrice)} · ${q} suất`;
        if (v.stock < 1) {
          lines.push(this.line(id, p.name, v, before, after, 'Hết hàng.', null));
          continue;
        }
        if (clashes.has(v.id)) {
          lines.push(this.line(id, p.name, v, before, after, 'Đã nằm trong đợt Giờ vàng khác trùng khung giờ.', null));
          continue;
        }
        const problem = await this.flash.itemProblem(v, flashPrice, q);
        lines.push(this.line(id, p.name, v, before, after, problem, problem ? null : { flashPrice, quota: q }));
      }
    }
    return lines;
  }

  private async applyFlash(adminId: string, op: ProductBulkOp, plan: BulkPlan, todo: BulkLine[]) {
    const { title } = this.flashParams(op);
    const sale = await this.flash.createSale(adminId, { title, startAt: new Date(op.startAt!).toISOString(), endAt: new Date(op.endAt!).toISOString() });
    const failed: { variationId: string; message: string }[] = [];
    const added: BulkLine[] = [];
    for (const l of todo) {
      try {
        await this.flash.addItem(sale.id, { variationId: l.variationId!, flashPrice: l.write!.flashPrice!, quota: l.write!.quota! }, { id: adminId, staff: false });
        added.push(l);
      } catch (err) {
        failed.push({ variationId: l.variationId!, message: err instanceof Error ? err.message : String(err) });
      }
    }
    await this.prisma.adminAuditLog.create({
      data: {
        actorId: adminId,
        action: `${PRODUCT_BULK_AUDIT_PREFIX}FLASH`,
        targetType: 'PRODUCT',
        targetIds: [...new Set(added.map((l) => l.productId))],
        payload: {
          planHash: plan.planHash,
          saleId: sale.id,
          op: this.opForAudit(op),
          lines: added.map((l) => ({ productId: l.productId, variationId: l.variationId, name: `${l.productName}${l.variationName ? ` · ${l.variationName}` : ''}`, before: l.before, after: l.after })),
          failed,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    this.logger.warn(`Admin ${adminId} tạo đợt Giờ vàng hàng loạt ${sale.id}: ${added.length} dòng, ${failed.length} lỗi`);
    return { kind: 'FLASH', applied: added.length, skipped: plan.counts.skipped, saleId: sale.id, failed };
  }

  private line(productId: string, productName: string, v: { id: string; name: string } | null, before: string, after: string, skip: string | null, write: BulkLine['write']): BulkLine {
    return { productId, productName, variationId: v?.id ?? null, variationName: v?.name ?? null, before, after, skip, write };
  }
}
