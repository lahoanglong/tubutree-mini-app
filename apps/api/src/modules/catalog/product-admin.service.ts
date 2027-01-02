import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isStorefrontImageValue } from '../../common/uploaded-image';
import { storedThumbnailFor } from '../../common/public-image';
import { CATEGORY_MSG, CATEGORY_TREE_LOCK } from './category-tree';
import { VARIATION_ORDER_BY } from './variation-order';
import { Prisma } from '@prisma/client';
import { parseQuantityTiers, parseStoryConfig, quantityTiersProblem, youtubeVideoId, youtubeWatchUrl } from '@tubutree/shared-types';
import { ImageResizeService } from './image-resize.service';
import { stampStoryPhotos } from './story-photos';
import { returnWindowProblems } from './return-window-claim';

export const PRODUCT_IMAGES_MAX = 8;
/** Trần cứng của DTO: đồng bộ Pancake gộp ảnh của cả các phân loại nên một sản phẩm có thể có hơn 8 ảnh; admin vẫn lưu lại được (xem `update`) nhưng không thêm tới mức vô hạn. */
export const PRODUCT_IMAGES_HARD_MAX = 40;
export const PRODUCT_CATEGORIES_MAX = 10;
/** Số video YouTube tối đa cho một sản phẩm: cùng trần số ô video của thư viện ảnh (`PDP_VIDEOS_MAX` của app-core, `PANCAKE_VIDEOS_MAX`). */
export const PRODUCT_YOUTUBE_MAX = 6;

export interface ProductPatch {
  images?: string[];
  /** Chỉ ghi `images` khi sản phẩm chưa có ảnh nào: danh sách ở màn hình admin có thể đã cũ, người khác vừa thêm ảnh thì không được xoá âm thầm. */
  ifImagesEmpty?: boolean;
  description?: string;
  shortDesc?: string | null;
  isActive?: boolean;
  isFeatured?: boolean;
  categoryIds?: string[];
  /** Link YouTube (dạng nào cũng được, lưu về `youtube.com/watch?v=`). Thay toàn bộ phần YouTube của `videos`; video Pancake giữ nguyên. */
  youtubeVideos?: string[];
  /** Cấu hình câu chuyện sản phẩm; null = xoá (quay về preset/tự sinh). Kiểm bằng parseStoryConfig trước khi ghi. */
  storyConfig?: unknown;
}

const SELECT = {
  id: true,
  name: true,
  slug: true,
  brand: true,
  pancakeId: true,
  storefrontId: true,
  approvalStatus: true,
  pancakeHold: true,
  isActive: true,
  isFeatured: true,
  description: true,
  shortDesc: true,
  images: true,
  thumbnail: true,
  videos: true,
  categoryIds: true,
  basePrice: true,
  salePrice: true,
  storyConfig: true,
  quantityTiers: true,
  // Story Studio tự sinh kịch bản từ thành phần và biến thể đang bán (cùng thứ tự khách thấy).
  ingredients: true,
  certifications: true,
  variations: { where: { isActive: true }, select: { id: true, name: true }, orderBy: VARIATION_ORDER_BY },
} as const;

/** Sản phẩm kho Tubu lấy từ Pancake (mã seed- là hàng mẫu nhập tay): tên, giá, tồn kho do đồng bộ ghi đè. */
export const isPancakeManaged = (p: { pancakeId: string | null }) => p.pancakeId !== null && !p.pancakeId.startsWith('seed-');

/**
 * Có được đổi `isActive` của sản phẩm sang `want` không (luật của ProductAdminService.update, dùng chung với xem trước sửa hàng loạt): null = được.
 * `sellable` là số biến thể đang bán, chỉ cần khi bật lên.
 */
export function activeChangeProblem(
  cur: { storefrontId: string | null; pancakeHold: string | null; approvalStatus: string },
  sellable: number,
  want: boolean,
): { kind: 'bad' | 'conflict'; message: string } | null {
  // Hàng đối tác bật/tắt theo luồng của gian hàng (duyệt lại, gỡ/gắn liên kết Pancake): bật ở đây bỏ qua luồng đó và có thể
  // mở bán sản phẩm không còn biến thể nào, tắt ở đây thì gian hàng thấy trạng thái lệch với bản duyệt.
  if (cur.storefrontId !== null) return { kind: 'bad', message: 'Hàng của đối tác bật hoặc tắt qua gian hàng và luồng duyệt, không đổi ở đây.' };
  if (!want) return null;
  if (cur.pancakeHold !== null) {
    return { kind: 'conflict', message: 'Sản phẩm đang bị Pancake giữ lại (đã xoá khỏi Pancake hoặc chưa có giá), chưa bán lại được. Sửa ở Pancake rồi đợi đồng bộ.' };
  }
  if (cur.approvalStatus !== 'APPROVED') return { kind: 'bad', message: 'Sản phẩm chưa được duyệt nên chưa bật bán được.' };
  if (sellable === 0) {
    return { kind: 'bad', message: 'Sản phẩm không còn biến thể nào đang bán (có thể đã chuyển sang gian hàng đối tác), bật lên khách cũng không mua được.' };
  }
  return null;
}

/**
 * Sửa sản phẩm trong trang quản trị. Chỉ các trường đồng bộ Pancake không đè (hoặc chỉ đè khi Pancake có nội dung thật):
 * ảnh, mô tả, mô tả ngắn, ẩn/hiện, nổi bật, danh mục. Tên, giá, tồn kho KHÔNG sửa ở đây: sản phẩm Pancake bị đồng bộ ghi đè lần sau, còn
 * sản phẩm của đối tác có luồng duyệt riêng (bản sửa chờ duyệt) mà sửa chen vào sẽ phá luồng đó.
 */
@Injectable()
export class ProductAdminService {
  private readonly logger = new Logger(ProductAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly imageResize: ImageResizeService,
  ) {}

  private assertReturnWindow(label: string, text: string): void {
    const [first] = returnWindowProblems(text);
    if (first) throw new BadRequestException(`${label}: ${first}`);
  }

  async get(id: string) {
    const p = await this.prisma.product.findUnique({ where: { id }, select: SELECT });
    if (!p) throw new NotFoundException('Không tìm thấy sản phẩm.');
    // Truy vấn riêng vì `variations` trong SELECT chỉ lấy phân loại đang bán (Story Studio), còn tồn thì quản trị cần thấy cả phân loại đang tắt.
    const webStock = await this.prisma.variation.findMany({
      where: { productId: id },
      select: { id: true, name: true, sku: true, stock: true, isActive: true },
      orderBy: VARIATION_ORDER_BY,
    });
    return { ...this.view(p), webStock };
  }

  async update(adminId: string, id: string, patch: ProductPatch) {
    const current = await this.prisma.product.findUnique({ where: { id }, select: SELECT });
    if (!current) throw new NotFoundException('Không tìm thấy sản phẩm.');

    const touchesContent = patch.images !== undefined || patch.description !== undefined || patch.shortDesc !== undefined || patch.youtubeVideos !== undefined;
    if (touchesContent && current.storefrontId !== null) {
      throw new BadRequestException('Ảnh, mô tả và video của sản phẩm đối tác do đối tác tự sửa trong Cổng người bán. Ở đây chỉ ẩn/hiện, nổi bật và danh mục.');
    }

    if (patch.ifImagesEmpty && patch.images !== undefined && current.images.length > 0) {
      throw new ConflictException('Sản phẩm này vừa có ảnh (người khác thêm hoặc đã duyệt từ WordPress). Tải lại danh sách để xem ảnh hiện có rồi quyết định.');
    }

    const data: Record<string, unknown> = {};
    if (patch.images !== undefined) {
      const images = patch.images.map((i) => i.trim());
      // Sản phẩm đã có hơn 8 ảnh (đồng bộ Pancake gộp ảnh các phân loại) vẫn lưu lại được số ảnh đó, nhưng không thêm lên nữa.
      const imagesMax = Math.max(PRODUCT_IMAGES_MAX, current.images.length);
      if (images.length > imagesMax) throw new BadRequestException(`Tối đa ${imagesMax} ảnh cho một sản phẩm.`);
      if (images.some((i) => i === '' || !isStorefrontImageValue(i))) {
        throw new BadRequestException('Ảnh chỉ nhận ảnh tải lên (png, jpeg, webp, gif) hoặc link https.');
      }
      data.images = images;
      // Ảnh đầu là base64 thì thumbnail chỉ giữ đường dẫn tới ảnh đó: cùng một ảnh không nằm hai lần trong DB và JSON thẻ sản phẩm nhẹ.
      data.thumbnail = storedThumbnailFor(id, images[0]);
    }
    if (patch.description !== undefined) {
      const description = patch.description.trim();
      this.assertReturnWindow('Mô tả', description);
      data.description = description;
    }
    if (patch.shortDesc !== undefined) {
      const shortDesc = patch.shortDesc?.trim() || null;
      this.assertReturnWindow('Mô tả ngắn', shortDesc ?? '');
      data.shortDesc = shortDesc;
    }
    let videosNext: string[] | null = null;
    if (patch.youtubeVideos !== undefined) {
      const ids: string[] = [];
      for (const raw of patch.youtubeVideos) {
        const link = raw.trim();
        if (link === '') continue;
        // Link copy từ thanh địa chỉ điện thoại hay thiếu "https://".
        const vid = youtubeVideoId(/^[a-z]+:\/\//i.test(link) ? link : `https://${link}`);
        if (!vid) throw new BadRequestException(`Link "${link.slice(0, 80)}" không phải một video YouTube. Dán link dạng youtube.com/watch?v=…, youtu.be/… hoặc youtube.com/shorts/….`);
        if (!ids.includes(vid)) ids.push(vid);
      }
      if (ids.length > PRODUCT_YOUTUBE_MAX) throw new BadRequestException(`Tối đa ${PRODUCT_YOUTUBE_MAX} video YouTube cho một sản phẩm.`);
      // Video Pancake (tệp mp4) đứng trước như lúc đồng bộ ghi (`mergeAdminVideos`); phần YouTube thay bằng danh sách admin vừa lưu.
      const next = [...current.videos.filter((v) => !youtubeVideoId(v)), ...ids.map(youtubeWatchUrl)];
      if (next.join('\n') !== current.videos.join('\n')) videosNext = next;
    }
    if (patch.isFeatured !== undefined) data.isFeatured = patch.isFeatured;
    if (patch.storyConfig !== undefined) {
      if (patch.storyConfig === null) data.storyConfig = Prisma.DbNull;
      else {
        const parsed = parseStoryConfig(patch.storyConfig);
        if (!parsed.ok) throw new BadRequestException(`Cấu hình câu chuyện sản phẩm không hợp lệ: ${parsed.error}.`);
        const stamped = stampStoryPhotos(parsed.value, id, patch.images?.map((i) => i.trim()) ?? current.images);
        if (!stamped) throw new BadRequestException('Câu chuyện đang dùng một ảnh sản phẩm không còn. Chọn lại ảnh ở phần đó.');
        data.storyConfig = stamped as unknown as Prisma.InputJsonValue;
      }
    }
    if (patch.isActive !== undefined && patch.isActive !== current.isActive) {
      // Hàng đối tác bật/tắt theo luồng của gian hàng (duyệt lại, gỡ/gắn liên kết Pancake): bật ở đây bỏ qua luồng đó và có thể
      // mở bán sản phẩm không còn biến thể nào, tắt ở đây thì gian hàng thấy trạng thái lệch với bản duyệt.
      const sellable = patch.isActive && current.storefrontId === null && current.pancakeHold === null && current.approvalStatus === 'APPROVED'
        ? await this.prisma.variation.count({ where: { productId: id, isActive: true } })
        : 0;
      const blocked = activeChangeProblem(current, sellable, patch.isActive);
      if (blocked) throw blocked.kind === 'conflict' ? new ConflictException(blocked.message) : new BadRequestException(blocked.message);
      data.isActive = patch.isActive;
    }
    // Đồng bộ Pancake cũng ghi cột `videos` (phần tệp mp4) bằng lệnh có điều kiện: ghi ở đây cũng chỉ khi cột còn đúng bản vừa đọc,
    // nếu không video Pancake vừa đổi bị bản cũ đè mất.
    const writeVideos = async (tx: Prisma.TransactionClient) => {
      if (videosNext === null) return;
      const res = await tx.product.updateMany({ where: { id, videos: { equals: current.videos } }, data: { videos: videosNext } });
      if (res.count === 0) throw new ConflictException('Video của sản phẩm vừa được đồng bộ từ Pancake. Tải lại rồi lưu lại link YouTube.');
    };
    const categoryIds = patch.categoryIds;
    const changedFields = () => [...Object.keys(data).filter((k) => k !== 'thumbnail'), ...(videosNext === null ? [] : ['videos'])];
    if (categoryIds === undefined && changedFields().length === 0) return this.view(current);
    const updated = await this.prisma.$transaction(async (tx) => {
      // Kiểm danh mục và ghi mảng cùng một transaction giữ khoá cây: lệnh xoá danh mục và gán hàng loạt ADD cũng giữ khoá này, nên danh mục vừa kiểm còn sống không bị xoá trước khi ghi.
      if (categoryIds !== undefined) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CATEGORY_TREE_LOCK}))`;
      const before = await this.lockedRow(tx, id);
      await writeVideos(tx);
      if (categoryIds !== undefined) data.categoryIds = await this.resolveCategoryIds(tx, id, categoryIds);
      const saved = await tx.product.update({ where: { id }, data, select: SELECT });
      await this.logEdit(tx, adminId, 'PRODUCT_EDIT', before, saved, changedFields());
      return saved;
    });
    const fields = changedFields();
    if (data.images !== undefined) this.imageResize.invalidateRegistry();
    this.logger.warn(`Admin ${adminId} sửa sản phẩm ${id} (${current.name}): ${fields.join(', ')}`);
    return this.view(updated);
  }

  /** Cập nhật bậc "Mua nhiều giảm sâu" của một sản phẩm Tubu; `null` = quay về cấu hình mặc định, `[]` = tắt cho sản phẩm này. */
  async updateQuantityTiers(adminId: string, id: string, raw: unknown[] | null) {
    const current = await this.prisma.product.findUnique({ where: { id }, select: SELECT });
    if (!current) throw new NotFoundException('Không tìm thấy sản phẩm.');
    if (current.storefrontId !== null) {
      throw new BadRequestException('Sản phẩm của gian hàng đối tác chỉ bán giá lẻ, không cấu hình bậc giảm theo số lượng.');
    }
    let next: Prisma.InputJsonValue | typeof Prisma.DbNull;
    if (raw === null) {
      next = Prisma.DbNull;
    } else {
      const problem = quantityTiersProblem(raw);
      if (problem) throw new BadRequestException(`Bậc giảm theo số lượng không hợp lệ: ${problem}.`);
      next = parseQuantityTiers(raw) as unknown as Prisma.InputJsonValue;
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await this.lockedRow(tx, id);
      const saved = await tx.product.update({ where: { id }, data: { quantityTiers: next }, select: SELECT });
      await this.logEdit(tx, adminId, 'PRODUCT_EDIT_TIERS', before, saved, ['quantityTiers']);
      return saved;
    });
    this.logger.warn(`Admin ${adminId} cập nhật bậc mua nhiều sản phẩm ${id} (${current.name})`);
    return this.view(updated);
  }

  /** Khoá dòng rồi đọc lại: giá trị cũ trong sổ phải là bản thật sự bị thay, kể cả khi người khác vừa lưu xen giữa. */
  private async lockedRow(tx: Prisma.TransactionClient, id: string) {
    await tx.$executeRaw`SELECT 1 FROM "products" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.product.findUnique({ where: { id }, select: SELECT });
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm.');
    return row;
  }

  /** Sổ thao tác quản trị: chỉ các trường thật sự đổi, giá trị cũ và mới. Ảnh base64 thay bằng dung lượng để một dòng sổ không nặng hàng MB. */
  private async logEdit(tx: Prisma.TransactionClient, actorId: string, action: string, before: { id: string; name: string }, after: object, fields: readonly string[]): Promise<void> {
    const clean = (from: object, keys: readonly string[]): Prisma.InputJsonObject => {
      const picked = Object.fromEntries(keys.map((k) => [k, (from as Record<string, unknown>)[k] ?? null]));
      return JSON.parse(JSON.stringify(picked).replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]*/gi, (m) => `(ảnh tải lên, ${m.length} ký tự)`)) as Prisma.InputJsonObject;
    };
    const valueOf = (from: object, k: string) => JSON.stringify((from as Record<string, unknown>)[k] ?? null);
    const changed = fields.filter((k) => valueOf(before, k) !== valueOf(after, k));
    if (changed.length === 0) return;
    await tx.adminAuditLog.create({
      data: { actorId, action, targetType: 'PRODUCT', targetIds: [before.id], payload: { name: before.name, before: clean(before, changed), after: clean(after, changed) } },
    });
  }

  /**
   * Danh mục sẽ ghi, tính trên bản đang lưu (đọc dưới khoá cây). Id không còn tồn tại mà sản phẩm đã mang từ trước thì bỏ đi
   * (danh mục bị xoá khi sản phẩm vẫn gắn), nếu không sản phẩm bị 400 mãi vì drawer không vẽ chip để gỡ. Trần chỉ chặn khi số danh mục tăng:
   * sản phẩm đã quá trần thì admin vẫn bỏ bớt được.
   */
  private async resolveCategoryIds(tx: Prisma.TransactionClient, productId: string, raw: string[]): Promise<string[]> {
    const ids = [...new Set(raw)];
    const stored = await tx.product.findUnique({ where: { id: productId }, select: { categoryIds: true } });
    if (!stored) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const had = new Set(stored.categoryIds);
    const lookup = [...new Set([...ids, ...stored.categoryIds])];
    const alive = new Set(lookup.length > 0 ? (await tx.category.findMany({ where: { id: { in: lookup } }, select: { id: true } })).map((c) => c.id) : []);
    if (ids.some((c) => !alive.has(c) && !had.has(c))) throw new BadRequestException('Có danh mục không còn tồn tại, tải lại danh sách danh mục.');
    const kept = ids.filter((c) => alive.has(c));
    const liveBefore = stored.categoryIds.filter((c) => alive.has(c)).length;
    if (kept.length > PRODUCT_CATEGORIES_MAX && kept.length > liveBefore) {
      throw new BadRequestException(`Tối đa ${PRODUCT_CATEGORIES_MAX} danh mục cho một sản phẩm.`);
    }
    // Chỉ hỏi các id mới thêm: sản phẩm đã gán vào một danh mục từ trước khi nó có mục con vẫn sửa được các trường khác.
    const added = kept.filter((c) => !had.has(c));
    if (added.length > 0) {
      const parent = await tx.category.findMany({ where: { id: { in: added }, children: { some: {} } }, select: { name: true }, take: 1 });
      if (parent[0]) throw new BadRequestException(CATEGORY_MSG.notLeaf(parent[0].name));
    }
    return kept;
  }

  private view(p: {
    id: string;
    name: string;
    slug: string;
    brand: string;
    pancakeId: string | null;
    storefrontId: string | null;
    approvalStatus: string;
    pancakeHold: string | null;
    isActive: boolean;
    isFeatured: boolean;
    description: string;
    shortDesc: string | null;
    images: string[];
    thumbnail: string | null;
    videos?: string[];
    categoryIds: string[];
    basePrice: number;
    salePrice: number | null;
    storyConfig?: unknown;
    quantityTiers?: unknown;
    ingredients?: unknown;
    certifications?: string[];
    variations?: { id: string; name: string }[];
  }) {
    const managed = isPancakeManaged(p);
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      brand: p.brand,
      description: p.description,
      shortDesc: p.shortDesc,
      images: p.images,
      thumbnail: p.thumbnail,
      // Ô nhập chỉ sửa phần YouTube; số video tệp (Pancake) hiện để admin biết trang sản phẩm còn các video đó.
      youtubeVideos: (p.videos ?? []).filter((v) => youtubeVideoId(v) !== null),
      fileVideoCount: (p.videos ?? []).filter((v) => youtubeVideoId(v) === null).length,
      isActive: p.isActive,
      isFeatured: p.isFeatured,
      categoryIds: p.categoryIds,
      basePrice: p.basePrice,
      salePrice: p.salePrice,
      storyConfig: p.storyConfig ?? null,
      quantityTiers: p.quantityTiers === null || p.quantityTiers === undefined ? null : parseQuantityTiers(p.quantityTiers),
      ingredients: p.ingredients ?? null,
      certifications: p.certifications ?? [],
      variations: p.variations ?? [],
      managedByPancake: managed,
      partnerOwned: p.storefrontId !== null,
      /** Lý do chưa bật bán lại được; null = bật được. */
      cannotShowReason:
        p.pancakeHold !== null
          ? 'Đang bị Pancake giữ lại (đã xoá khỏi Pancake hoặc chưa có giá).'
          : p.approvalStatus !== 'APPROVED'
            ? 'Chưa được duyệt.'
            : null,
    };
  }
}
