/**
 * Đổi ảnh, ẩn món, đổi đường dẫn cho một danh sách sản phẩm, có tệp lùi.
 *
 * Ảnh đi qua ProductAdminService (đúng ảnh đại diện, có nhật ký). Ẩn món đối tác đi qua MerchantService vì quản trị không tắt được
 * hàng đối tác; hai lớp này không đổi được đường dẫn nên đường dẫn ghi thẳng, kèm một dòng nhật ký.
 */
import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { renamedProductSlug } from '@tubutree/shared-types';
import { safeErrorText } from '../../common/prisma-log-safe';
import { isStorefrontImageValue } from '../../common/uploaded-image';
import { CHODELI_SKU_PREFIX } from '../integrations/chodeli/chodeli-plan';
import { PRODUCT_IMAGES_MAX } from './product-admin.service';

export interface SwapItem {
  id: string;
  label?: string;
  /** Nguyên văn hoặc `sha256:<hex>`; phải khớp đúng danh sách ảnh đang dùng, cùng thứ tự. */
  oldImages: string[];
  /** Để trống = gỡ hết ảnh. `sha256:<hex>` = giữ lại một ảnh đang có. */
  newImages: string[];
  hide?: boolean;
  newSlug?: string;
}

export interface ProductState {
  images: string[];
  thumbnail: string | null;
  isActive: boolean;
  variationActive: boolean | null;
  slug: string;
}

export interface PlanRow {
  item: SwapItem;
  name: string;
  skip: string | null;
  partnerOwnerId: string | null;
  before: ProductState | null;
  after: ProductState | null;
}

export interface SwapWriters {
  setImages(adminId: string, row: { productId: string; partnerOwnerId: string | null }, images: string[]): Promise<void>;
  setActive(adminId: string, row: { productId: string; partnerOwnerId: string | null }, isActive: boolean): Promise<void>;
}

export interface BackupEntry {
  id: string;
  name: string;
  partnerOwnerId: string | null;
  before: ProductState;
  after: ProductState;
}

export const imageHash = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`;

const matches = (given: string, actual: string): boolean => given === actual || given === imageHash(actual);

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

export function describeImage(value: string): string {
  return value.startsWith('data:') ? `ảnh tải lên ${Math.round(value.length / 1024)} KB ${imageHash(value).slice(0, 19)}` : value;
}

async function readState(db: PrismaClient, id: string) {
  return db.product.findUnique({
    where: { id },
    select: {
      name: true,
      slug: true,
      images: true,
      thumbnail: true,
      isActive: true,
      fulfilment: true,
      pancakeImages: true,
      editDraft: { select: { id: true } },
      approvalStatus: true,
      storefrontId: true,
      storefront: { select: { ownerUserId: true, owner: { select: { role: true } } } },
      basePrice: true,
      salePrice: true,
      variations: { orderBy: { id: 'asc' }, select: { sku: true, isActive: true, retailPrice: true, salePrice: true } },
    },
  });
}

type Row = NonNullable<Awaited<ReturnType<typeof readState>>>;

const stateOf = (p: Row): ProductState => ({
  images: p.images,
  thumbnail: p.thumbnail,
  isActive: p.isActive,
  variationActive: p.variations[0]?.isActive ?? null,
  slug: p.slug,
});

export async function planSwap(db: PrismaClient, items: SwapItem[]): Promise<PlanRow[]> {
  const rows: PlanRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const product = await readState(db, item.id);
    const skipped = (skip: string): PlanRow => ({ item, name: product?.name ?? item.label ?? item.id, skip, partnerOwnerId: null, before: null, after: null });
    if (seen.has(item.id)) {
      rows.push(skipped('món lặp trong danh sách'));
      continue;
    }
    seen.add(item.id);
    if (!product) {
      rows.push(skipped('không tìm thấy món'));
      continue;
    }
    const current = product.images;
    if (item.oldImages.length !== current.length || !item.oldImages.every((v, i) => matches(v, current[i]!))) {
      rows.push(skipped(`ảnh đang dùng (${current.length}) khác "ảnh cũ" trong tệp (${item.oldImages.length})`));
      continue;
    }
    if (current.length > PRODUCT_IMAGES_MAX) {
      rows.push(skipped(`đang có hơn ${PRODUCT_IMAGES_MAX} ảnh, lùi lại qua lớp quản trị sẽ không được`));
      continue;
    }
    const next = item.newImages.map((v) => (v.startsWith('sha256:') ? (current.find((c) => imageHash(c) === v) ?? '') : v.trim()));
    if (next.some((v) => !v || !isStorefrontImageValue(v)) || next.length > PRODUCT_IMAGES_MAX) {
      rows.push(skipped('"ảnh mới" không hợp lệ (chỉ https, ảnh tải lên, hoặc sha256 của ảnh đang có; tối đa 8)'));
      continue;
    }
    if (product.editDraft) {
      rows.push(skipped('món đang có bản sửa chờ duyệt, duyệt nó sẽ đè lại ảnh'));
      continue;
    }
    const partner = product.storefrontId !== null;
    // Lớp đối tác chép giá của sản phẩm đè lên biến thể đầu khi lưu: đang lệch thì đổi ảnh sẽ đổi luôn giá bán, và không lùi được.
    const first = product.variations[0];
    if (partner && product.fulfilment !== 'TUBU' && first && (first.retailPrice !== product.basePrice || first.salePrice !== product.salePrice)) {
      rows.push(skipped('giá biến thể đang lệch giá sản phẩm, lưu qua đường đối tác sẽ đổi giá bán'));
      continue;
    }
    const partnerOwnerId = partner ? (product.storefront?.ownerUserId ?? null) : null;
    const hide = !!item.hide;
    if (next.length === 0 && !hide) {
      if (product.pancakeImages.length > 0) {
        rows.push(skipped('gỡ hết ảnh mà không ẩn: lượt đồng bộ Pancake sẽ lấy lại ảnh Pancake'));
        continue;
      }
      if (partner && product.variations.some((v) => v.sku.startsWith(CHODELI_SKU_PREFIX))) {
        rows.push(skipped('gỡ hết ảnh mà không ẩn: đồng bộ đối tác 19:50 sẽ lấp lại ảnh ERP'));
        continue;
      }
    }
    const ownerCanSell = ['AFFILIATE', 'DEALER', 'ADMIN'].includes(product.storefront?.owner?.role ?? '');
    if (partner && (!partnerOwnerId || !ownerCanSell || product.approvalStatus !== 'APPROVED')) {
      rows.push(skipped('món đối tác phải đã duyệt và chủ gian hàng còn quyền bán mới đổi được qua đường của đối tác'));
      continue;
    }
    let slug = product.slug;
    if (item.newSlug && item.newSlug !== product.slug) {
      if (renamedProductSlug(product.slug) !== item.newSlug) {
        rows.push(skipped('đường dẫn mới không có trong PRODUCT_SLUG_RENAMES nên đường cũ sẽ chết'));
        continue;
      }
      if (await db.product.findUnique({ where: { slug: item.newSlug }, select: { id: true } })) {
        rows.push(skipped('đường dẫn mới đã có món khác dùng'));
        continue;
      }
      slug = item.newSlug;
    }
    const before = stateOf(product);
    const after: ProductState = {
      images: next,
      thumbnail: before.thumbnail,
      isActive: hide ? false : before.isActive,
      variationActive: hide && partner && before.isActive && before.variationActive !== null ? false : before.variationActive,
      slug,
    };
    const unchanged = sameList(current, next) && after.isActive === before.isActive && slug === before.slug;
    rows.push({ item, name: product.name, skip: unchanged ? 'không có gì để đổi' : null, partnerOwnerId, before, after: unchanged ? null : after });
  }
  return rows;
}

export function backupOf(rows: PlanRow[]): BackupEntry[] {
  return rows.flatMap((r) => (r.skip || !r.before || !r.after ? [] : [{ id: r.item.id, name: r.name, partnerOwnerId: r.partnerOwnerId, before: r.before, after: r.after }]));
}

async function writeSlug(db: PrismaClient, actorId: string, productId: string, from: string, to: string): Promise<void> {
  await db.$transaction([
    db.product.update({ where: { id: productId }, data: { slug: to } }),
    db.adminAuditLog.create({ data: { actorId, action: 'PRODUCT_SLUG_RENAME', targetType: 'PRODUCT', targetIds: [productId], payload: { from, to } } }),
  ]);
}

export interface Outcome {
  id: string;
  name: string;
  done: string[];
  error: string | null;
}

/** Đường của đối tác không ghi nhật ký quản trị, nên mỗi món đã đụng tới có một dòng ở đây. */
async function logSwap(db: PrismaClient, actorId: string, action: string, result: Outcome): Promise<void> {
  if (result.done.length === 0) return;
  try {
    await db.adminAuditLog.create({ data: { actorId, action, targetType: 'PRODUCT', targetIds: [result.id], payload: { done: result.done, error: result.error } } });
  } catch (err) {
    // Món đã đổi rồi: ghi hụt nhật ký chỉ báo ở dòng của món, không dừng các món sau.
    result.error = result.error ?? `đã đổi nhưng không ghi được nhật ký: ${safeErrorText(err)}`;
  }
}

/** Chỉ gọi sau khi tệp lùi (`backupOf`) đã nằm trên đĩa. Một món lỗi không chặn các món sau. */
export async function applySwap(db: PrismaClient, writers: SwapWriters, adminId: string, entries: BackupEntry[]): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const e of entries) {
    const result: Outcome = { id: e.id, name: e.name, done: [], error: null };
    try {
      const now = await readState(db, e.id);
      if (!now || !sameList(now.images, e.before.images)) throw new Error('ảnh vừa đổi ở nơi khác sau lúc lập kế hoạch');
      if (now.editDraft) throw new Error('món vừa có bản sửa chờ duyệt, xử lý bản đó trước');
      // Ẩn trước: hỏng giữa chừng thì món đang ẩn, không phải đang bán với trạng thái nửa vời.
      if (e.before.isActive && !e.after.isActive) {
        await writers.setActive(adminId, { productId: e.id, partnerOwnerId: e.partnerOwnerId }, false);
        result.done.push('ẩn');
      }
      if (!sameList(e.before.images, e.after.images)) {
        await writers.setImages(adminId, { productId: e.id, partnerOwnerId: e.partnerOwnerId }, e.after.images);
        result.done.push('ảnh');
      }
      if (e.before.slug !== e.after.slug) {
        await writeSlug(db, adminId, e.id, e.before.slug, e.after.slug);
        result.done.push('đường dẫn');
      }
    } catch (err) {
      result.error = safeErrorText(err);
    }
    await logSwap(db, adminId, 'PRODUCT_IMAGE_SWAP', result);
    out.push(result);
  }
  return out;
}

/** Trả về trạng thái trong tệp lùi. Trường nào không còn là giá trị trước hay sau lượt ghi (người khác đã sửa) thì bỏ qua cả món. */
export async function restoreSwap(db: PrismaClient, writers: SwapWriters, adminId: string, entries: BackupEntry[], apply: boolean): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const e of entries) {
    const result: Outcome = { id: e.id, name: e.name, done: [], error: null };
    out.push(result);
    try {
      const product = await readState(db, e.id);
      if (!product) throw new Error('không tìm thấy món');
      const now = stateOf(product);
      const foreign = [
        sameList(now.images, e.before.images) || sameList(now.images, e.after.images) ? null : 'ảnh',
        now.slug === e.before.slug || now.slug === e.after.slug ? null : 'đường dẫn',
      ].filter(Boolean);
      if (foreign.length > 0) throw new Error(`đã đổi ở nơi khác (${foreign.join(', ')}), không lùi`);
      if (product.editDraft) throw new Error('món đang có bản sửa chờ duyệt, xử lý bản đó trước rồi lùi');
      if (now.slug !== e.before.slug) {
        if (apply) await writeSlug(db, adminId, e.id, now.slug, e.before.slug);
        result.done.push('đường dẫn');
      }
      if (!sameList(now.images, e.before.images)) {
        if (apply) await writers.setImages(adminId, { productId: e.id, partnerOwnerId: e.partnerOwnerId }, e.before.images);
        result.done.push('ảnh');
      }
      if (apply) {
        const saved = await db.product.findUniqueOrThrow({ where: { id: e.id }, select: { thumbnail: true, images: true } });
        if (saved.thumbnail !== e.before.thumbnail && sameList(saved.images, e.before.images)) {
          await db.product.update({ where: { id: e.id }, data: { thumbnail: e.before.thumbnail } });
          result.done.push('ảnh đại diện');
        }
      }
      // Bật bán sau cùng, khi ảnh đã về đúng.
      if (e.before.isActive && !e.after.isActive && !now.isActive) {
        if (apply) {
          await writers.setActive(adminId, { productId: e.id, partnerOwnerId: e.partnerOwnerId }, true);
          if (e.before.variationActive === false) {
            const first = await db.variation.findFirst({ where: { productId: e.id }, orderBy: { id: 'asc' }, select: { id: true } });
            if (first) await db.variation.update({ where: { id: first.id }, data: { isActive: false } });
          }
        }
        result.done.push('mở bán');
      }
    } catch (err) {
      result.error = safeErrorText(err);
    }
    if (apply) await logSwap(db, adminId, 'PRODUCT_IMAGE_SWAP_RESTORE', result);
  }
  return out;
}
