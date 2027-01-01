import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateReviewDto, type ReviewUploadSignatureDto, type ImportExternalReviewItemDto, type PublicReviewsQuery, type ReviewSourceFilter } from './dto/review.dto';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { isUploadedImage, isUploadedMediaUrl, PUBLIC_CONTENT_IMAGE } from '../../common/uploaded-image';
import { decodeServedImage } from '../../common/served-image';
import { findTopReviews, reviewAfter, reviewCursorFor, reviewOrderBy } from './review-sort';
import { publicReviewSummary } from './review-summary.public';
import { isAppReview, returnedProductsByOrder, REVIEWABLE_ORDER, reviewRewardLockKey } from './review-eligibility';
import { reviewReturnReason, takeBackReviewReward } from './review-reward-reversal';
import { publicDisplayName } from '../../common/mask-name';
import { isSignedInUser } from '../../common/real-user';
import { KEYSET_ORDER } from '../../common/keyset-cursor';
import { endOfVnDay, startOfVnDay } from '../../common/vn-time';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { channelProductWhere } from '../catalog/miniapp-restricted';
import { GREEN_CORNER_MAX_ITEMS, GREEN_CORNER_MAX_PHOTOS, normalizeEcoTags, otherProductSlug, type GreenCornerResponse, type GuestOrderReviewResultDTO } from '@tubutree/shared-types';
// Import giá trị (không `import type`): Nest đọc kiểu tham số constructor lúc chạy để tiêm SystemConfigService.
import { SystemConfigService } from '../system-config/system-config.service';
import { buyerVariantLabel, externalReviewKey, isBoughtMarketplaceOrder, normalizeMarketplaceOrderSn } from './external-review';
import { unknownShops, type ShopRef } from './shop-names';
import {
  REVIEW_UPLOAD_SIGNED_ENABLED_KEY,
  REVIEW_UPLOAD_SIGNED_REQUIRED_KEY,
  isOwnedReviewUpload,
  readReviewUploadConfig,
  signReviewUpload,
  type ReviewUploadConfig,
  type SignedReviewUpload,
} from './review-upload';
import { REVIEW_HELPFUL_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY, SHOP_REPLY_AUTHOR } from './review-feedback';
import { assessReviewProductMatch, reviewListingOptions } from './review-product-match';
import { removedImageUrls } from './review-removed-images';
import { fullyHiddenPhotoReviews, hiddenReviewImages } from './review-image-hide';
import {
  clipComment,
  photoRewardCapLockKey,
  photoRewardReason,
  readGreenCornerConfig,
  reviewMediaKey,
  type ApproveResult,
  type GreenCornerConfig,
  type PhotoRewardSkip,
} from './review-green-corner';

type Db = PrismaService | Prisma.TransactionClient;

/** Không có SystemConfigService (spec dựng tay): Góc Sống Xanh tắt, mọi luật như trước. */
const PROGRAM_OFF: GreenCornerConfig = { enabled: false, rewardPoints: 0, dailyCap: 0 };

/** Ảnh/video thật theo cùng luật thưởng (MONEY-10): chuỗi lạ lọt qua đường khác không tính là media. */
const hasRealMedia = (images: readonly string[] | undefined, videoUrl: string | null | undefined): boolean =>
  isUploadedMediaUrl(videoUrl ?? undefined) || (images ?? []).some((img) => isUploadedImage(img, PUBLIC_CONTENT_IMAGE));

/**
 * Trạng thái duyệt sau khi khách sửa đánh giá. Hàng chờ chỉ áp khi Góc Sống Xanh bật hoặc đánh giá đang chờ duyệt; còn lại như cũ.
 * - Đổi ảnh/video thì luôn bỏ mốc duyệt cũ, kể cả khi cờ tắt: mốc duyệt chỉ đúng cho ảnh admin đã xem (bật lại cờ, dải Trang chủ không
 *   hiện ảnh chưa ai duyệt).
 * - Admin đã ẩn (không hiện, không chờ): giữ ẩn, sửa không gỡ được lệnh ẩn.
 * - Có ảnh/video và đổi media (hoặc vẫn đang chờ): về hàng chờ, chưa công khai, ghi lại lúc vào hàng chờ.
 * - Đang chờ mà bỏ hết ảnh/video: thành đánh giá chỉ chữ, hiện ngay như đánh giá chỉ chữ mới.
 * `existing.imageVersions` là cột trigger DB giữ theo `images` (cùng công thức `reviewImageVersions`).
 */
export function moderationAfterEdit(
  program: GreenCornerConfig,
  existing: { imageVersions: readonly string[]; videoUrl: string | null; isVisible: boolean; awaitingApproval?: boolean; approvedAt?: Date | null },
  dto: { images?: string[]; videoUrl?: string },
  now: Date = new Date(),
): { awaitingApproval?: boolean; isVisible?: boolean; approvedAt?: null; photoQueuedAt?: Date } {
  const awaiting = existing.awaitingApproval === true;
  const images = dto.images ?? [];
  const videoUrl = dto.videoUrl ?? null;
  const mediaChanged = videoUrl !== existing.videoUrl || JSON.stringify(reviewImageVersions(images)) !== JSON.stringify(existing.imageVersions);
  const unapprove = mediaChanged && existing.approvedAt ? { approvedAt: null } : {};
  if (!awaiting && (!program.enabled || !existing.isVisible)) return unapprove;
  if (hasRealMedia(images, videoUrl)) {
    return mediaChanged || awaiting ? { awaitingApproval: true, isVisible: false, approvedAt: null, photoQueuedAt: now } : {};
  }
  return awaiting ? { awaitingApproval: false, isVisible: true } : unapprove;
}

const MEDIA_CHANGED = 'Khách vừa đổi ảnh hoặc video của đánh giá này. Bạn tải lại danh sách để xem nội dung mới rồi duyệt.';

const errCode = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;

/** Dòng đánh giá đọc theo (khách, đơn): luôn có đơn; bỏ dòng không đơn (đánh giá nhập từ sàn) chỉ để kiểu `orderId` chắc chắn. */
const withOrder = <T extends { orderId: string | null }>(rows: T[]): (T & { orderId: string })[] =>
  rows.filter((r): r is T & { orderId: string } => r.orderId !== null);

/**
 * Ảnh đánh giá trong danh sách công khai. Ảnh base64 (khi chưa cấu hình Cloudinary) nặng tới ~700 nghìn ký tự/ảnh nên
 * không nhúng trong JSON: trả đường dẫn tương đối tới API (`/reviews/:id/images/:i`) để trình duyệt tải lười và cache;
 * `v` là mã băm nội dung để sửa đánh giá không dính ảnh cũ trong cache. Ảnh https (Cloudinary) giữ nguyên.
 *
 * Cột `imageVersions` lưu sẵn phần tử tương ứng của `images`: ảnh base64 là mã băm md5 10 ký tự hex, ảnh https là chính URL.
 * Nhờ vậy danh sách công khai dựng được đường dẫn mà không phải đọc (và băm) cột `images` của cả trăm đánh giá. Trigger DB
 * `reviews_image_versions_sync` giữ cột này theo `images` (cùng công thức `reviewImageVersions`), mã ứng dụng không ghi nó.
 */
export function reviewImageVersions(images: readonly string[]): string[] {
  return images.map((img) => (img.startsWith('data:') ? createHash('md5').update(img).digest('hex').slice(0, 10) : img));
}

const IMAGE_VERSION_RE = /^[0-9a-f]{10}$/;

export function reviewImageRefFromVersion(reviewId: string, index: number, entry: string): string {
  return IMAGE_VERSION_RE.test(entry) ? `/reviews/${reviewId}/images/${index}?v=${entry}` : entry;
}

/** Ảnh của đánh giá đã ẩn: đường dẫn công khai không phát ảnh đó, admin lấy qua route riêng (cần đăng nhập). */
export function reviewAdminImageRefFromVersion(reviewId: string, index: number, entry: string): string {
  return IMAGE_VERSION_RE.test(entry) ? `/admin/reviews/${reviewId}/images/${index}?v=${entry}` : entry;
}

export function reviewImageRef(reviewId: string, index: number, image: string): string {
  return reviewImageRefFromVersion(reviewId, index, reviewImageVersions([image])[0]!);
}

/** Số lần thử lại khi tạo/sửa thua một request đồng thời của chính người đó (tạo cùng lúc, hoặc xoá đúng lúc sửa). */
const SAVE_ATTEMPTS = 3;

/** Số dòng tối đa của danh sách đánh giá công khai (FE hiện dần 5 dòng một). */
const LIST_LIMIT = 100;

/** Số ảnh tối đa của dải "Ảnh từ khách đã mua" ở trang sản phẩm. */
export const MEDIA_GALLERY_LIMIT = 12;

/** Cột chung của dòng đánh giá công khai và dải ảnh: đủ để dựng ảnh và tên người viết (cả đánh giá nhập từ sàn). */
const PUBLIC_REVIEW_SELECT = {
  id: true,
  rating: true,
  imageVersions: true,
  source: true,
  externalAuthorName: true,
  guestAuthorName: true,
  user: { select: { fullName: true } },
} as const satisfies Prisma.ReviewSelect;

/**
 * Tên người viết hiện công khai. Đánh giá trong app: tên khách rút gọn (`publicDisplayName`); viết khi chưa đăng nhập thì tên người nhận đã rút gọn
 * lúc gửi. Đánh giá nhập từ sàn không có khách: tên sàn hiển thị (sàn đã che), trống thì "Khách hàng".
 */
export function reviewAuthorName(r: {
  source?: string;
  externalAuthorName?: string | null;
  guestAuthorName?: string | null;
  user: { fullName: string | null } | null;
}): string {
  if ((r.source != null && r.source !== 'APP') || !r.user) return r.externalAuthorName?.trim() || 'Khách hàng';
  return r.guestAuthorName || publicDisplayName(r.user.fullName, 'Khách Tubu');
}

/** Người đánh giá bằng mã đơn + khoá theo dõi: nơi gọi đã kiểm khoá và đơn còn của khách vãng lai. */
export interface GuestReviewer {
  userId: string;
  orderId: string;
  /** Tên người nhận đã rút gọn. */
  authorName: string;
}

/** Điều kiện của bộ lọc nguồn: một sàn, mọi sàn (MARKETPLACE), hay chỉ đánh giá trong app. Không gửi = mọi nguồn. */
export function reviewSourceWhere(source: ReviewSourceFilter | undefined): Prisma.ReviewWhereInput {
  if (!source) return {};
  return source === 'MARKETPLACE' ? { source: { not: 'APP' } } : { source };
}

export interface MyReviewRef {
  id: string;
  orderId: string;
  orderCode: string | null;
  rating: number;
  createdAt: Date;
  isVisible: boolean;
  /** Đánh giá có ảnh/video đang chờ admin duyệt (Góc Sống Xanh); isVisible false nhưng chưa bị ẩn. */
  awaitingApproval: boolean;
}

/** Kết quả nhập đánh giá từ sàn: số dòng tạo mới, số dòng cập nhật (nhập lại), và dòng bỏ qua kèm lý do (số thứ tự trong `items`). */
export interface ImportExternalReviewsResult {
  created: number;
  updated: number;
  skipped: { index: number; externalReviewId: string; reason: string }[];
  /** Số sản phẩm đã tính lại điểm trung bình và số đánh giá. */
  productsRecomputed: number;
  /** Số dòng (tạo mới hoặc cập nhật) có mã đơn khớp đơn sàn đã giao, tức có nhãn "Đã mua". */
  verifiedBuyers: number;
  /** Gian chưa từng nhập: có thì chưa ghi dòng nào. */
  newShops?: ShopRef[];
}

export type CanReviewResult =
  | { canReview: false; reason: 'NOT_PURCHASED' }
  | {
      canReview: boolean;
      reason: 'ALL_REVIEWED' | null;
      /** Đánh giá MỚI lúc này có được cộng Điểm Xanh không (chỉ đánh giá đầu tiên của cặp khách-sản phẩm được thưởng). */
      rewardAvailable: boolean;
      /**
       * Vì sao `rewardAvailable` là false, để FE nói đúng: ALREADY_KEPT = khách đang giữ thưởng của sản phẩm này; RETURNED =
       * mọi đơn còn lại đã có dòng trả được duyệt cho sản phẩm này (khách chưa nhận thưởng nào); NO_ORDER = hết đơn để viết mới;
       * GUEST = phiên khách chưa đăng nhập.
       */
      rewardUnavailableReason: 'GUEST' | 'ALREADY_KEPT' | 'RETURNED' | 'NO_ORDER' | null;
      /** Số lần mua đã nhận có sản phẩm này. */
      purchaseCount: number;
      /**
       * `returned`: sản phẩm đã có dòng trả được duyệt trên đơn đó (vd trả một trong hai biến thể), nên đánh giá viết cho đơn đó không được
       * thưởng dù `rewardAvailable` là true nhờ đơn khác. FE mở ô soạn cho đúng đơn (từ chi tiết đơn) phải xét cờ này trước khi hứa điểm.
       */
      reviewableOrders: { orderId: string; code: string; deliveredAt: Date | null; returned: boolean }[];
      myReviews: MyReviewRef[];
    };

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsEventsService,
    private readonly loyalty: LoyaltyService,
    // Nest luôn tiêm (SystemConfigModule là @Global, thiếu provider thì app không khởi động). Chỉ spec dựng tay mới bỏ trống: chương trình tắt.
    private readonly config?: SystemConfigService,
  ) {}

  private program(): Promise<GreenCornerConfig> {
    return this.config ? readGreenCornerConfig(this.config) : Promise.resolve(PROGRAM_OFF);
  }

  /** Dòng đơn đầu tiên (theo id) của sản phẩm trong đơn: khoá thưởng Góc Sống Xanh "một lần mỗi dòng đơn". */
  private async orderLineOf(db: Db, orderId: string, productId: string): Promise<string | null> {
    const variations = await db.variation.findMany({ where: { productId }, select: { id: true } });
    const line = await db.orderItem.findFirst({
      where: { orderId, isGift: false, variationId: { in: variations.map((v) => v.id) } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return line?.id ?? null;
  }

  /**
   * Người dùng viết được đánh giá MỚI cho sản phẩm này không, và cho đơn nào — để FE hỏi TRƯỚC khi mở ô soạn.
   * Không có endpoint này, trang sản phẩm mở ô đánh giá cho mọi user đăng nhập; khách chưa mua
   * chọn sao, upload ảnh/video (đã tải lên server) rồi bấm Gửi mới nhận lỗi và mất trắng công
   * sức (P1-2, audit mạch lạc B2C). Trả kèm `reason` để FE nói đúng lý do thay vì báo chung.
   *
   * Mỗi lần mua (đơn đã nhận) một đánh giá: `reviewableOrders` là các đơn chưa đánh giá, đơn nhận sớm nhất trước (FE viết
   * cho đơn đầu khi khách không chọn đơn). `myReviews` là các đánh giá khách đã viết cho sản phẩm này ở những đơn đó (mới
   * nhất trước) để FE gắn nút sửa đúng dòng; nội dung đầy đủ để sửa lấy ở GET /reviews/:id.
   */
  async canReview(userId: string, slug: string): Promise<CanReviewResult> {
    const product = await this.prisma.product.findUnique({ where: { slug } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');

    const purchases = await this.purchasesOf(userId, product.id);
    if (purchases.length === 0) return { canReview: false, reason: 'NOT_PURCHASED' };

    const mine = withOrder(
      await this.prisma.review.findMany({
        where: { userId, productId: product.id, orderId: { in: purchases.map((o) => o.id) } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, orderId: true, rating: true, createdAt: true, isVisible: true, awaitingApproval: true },
      }),
    );
    const reviewed = new Set(mine.map((r) => r.orderId));
    const codeOf = new Map(purchases.map((o) => [o.id, o.code]));
    const unreviewed = purchases.filter((o) => !reviewed.has(o.id));
    // Đánh giá viết cho đơn mà sản phẩm đã có dòng trả được duyệt không được thưởng (createFirst), nên đơn chưa bị trả sản phẩm
    // này đứng trước: FE mặc định viết cho đơn đầu danh sách, nếu không thì gợi ý có điểm nhưng khách nhận 0.
    const returnedBy = await returnedProductsByOrder(this.prisma, unreviewed.map((o) => o.id));
    const returned = (orderId: string) => returnedBy.get(orderId)?.has(product.id) ?? false;
    const reviewableOrders = [...unreviewed.filter((o) => !returned(o.id)), ...unreviewed.filter((o) => returned(o.id))].map((o) => ({
      orderId: o.id,
      code: o.code,
      deliveredAt: o.deliveredAt,
      returned: returned(o.id),
    }));
    // Chỉ để FE nói đúng về điểm: máy chủ vẫn quyết định thưởng lúc tạo (createFirst, cùng rewardAlreadyKept). Hết đơn để
    // viết mới, hay mọi đơn còn lại đều đã bị trả sản phẩm này, thì không có đánh giá mới nào để thưởng.
    const hasFreshOrder = reviewableOrders.some((o) => !returned(o.orderId));
    // Góc Sống Xanh bật: thưởng là một lần cho mỗi dòng đơn (lúc admin duyệt), không còn "đánh giá đầu tiên của sản phẩm". Dòng đơn đầu
    // chưa bị trả đã nhận thưởng (xoá đánh giá rồi viết lại) thì báo đã nhận. Trần theo ngày chỉ biết lúc duyệt nên không xét ở đây.
    const program = await this.program();
    const firstFresh = reviewableOrders.find((o) => !returned(o.orderId));
    const lineRewarded = async (orderId: string): Promise<boolean> => {
      const line = await this.orderLineOf(this.prisma, orderId, product.id);
      if (!line) return false;
      return !!(await this.prisma.pointsTransaction.findFirst({ where: { reason: photoRewardReason(line), refType: 'REVIEW' }, select: { id: true } }));
    };
    // Đã giữ thưởng thì câu "đã nhận" luôn đúng, nên xét trước lý do "đã trả".
    const kept =
      reviewableOrders.length > 0 &&
      (program.enabled ? !!firstFresh && (await lineRewarded(firstFresh.orderId)) : await this.rewardAlreadyKept(this.prisma, userId, product));
    const rewardUnavailableReason: 'GUEST' | 'ALREADY_KEPT' | 'RETURNED' | 'NO_ORDER' | null =
      reviewableOrders.length === 0 ? 'NO_ORDER' : (await this.isGuestSession(this.prisma, userId)) ? 'GUEST' : kept ? 'ALREADY_KEPT' : hasFreshOrder ? null : 'RETURNED';
    const rewardAvailable = rewardUnavailableReason === null;
    return {
      canReview: reviewableOrders.length > 0,
      reason: reviewableOrders.length > 0 ? null : 'ALL_REVIEWED',
      rewardAvailable,
      rewardUnavailableReason,
      purchaseCount: purchases.length,
      reviewableOrders,
      myReviews: mine.map((r) => ({ ...r, orderCode: codeOf.get(r.orderId) ?? null })),
    };
  }

  /** Các lần mua sản phẩm của khách tính để đánh giá (REVIEWABLE_ORDER), đơn nhận sớm nhất trước. */
  private async purchasesOf(userId: string, productId: string) {
    const variations = await this.prisma.variation.findMany({ where: { productId }, select: { id: true } });
    return this.prisma.order.findMany({
      // Quà tặng dùng thử 0đ không tính là lần mua: không đánh giá "Đã mua", không nhận thưởng Góc Sống Xanh.
      where: { userId, ...REVIEWABLE_ORDER, items: { some: { isGift: false, variationId: { in: variations.map((v) => v.id) } } } },
      orderBy: [{ deliveredAt: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, code: true, deliveredAt: true },
    });
  }

  /**
   * Đơn mà lần gửi này đánh giá. Khách chọn đơn thì đơn đó phải là một lần mua tính được của chính khách. Không gửi đơn
   * (bản app cũ chưa biết chọn đơn): đơn nhận sớm nhất chưa có đánh giá; mọi đơn đều đã có đánh giá thì gửi lại là sửa
   * đánh giá mới nhất, đúng như bản cũ sửa đánh giá duy nhất của khách.
   */
  private async targetOrder(
    userId: string,
    productId: string,
    purchases: { id: string }[],
    requested: string | undefined,
  ): Promise<string> {
    if (requested !== undefined) {
      if (!purchases.some((o) => o.id === requested)) {
        throw new BadRequestException('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
      }
      return requested;
    }
    const reviewed = withOrder(
      await this.prisma.review.findMany({
        where: { userId, productId, orderId: { in: purchases.map((o) => o.id) } },
        orderBy: { createdAt: 'desc' },
        select: { orderId: true },
      }),
    );
    const done = new Set(reviewed.map((r) => r.orderId));
    return purchases.find((o) => !done.has(o.id))?.id ?? reviewed[0]!.orderId;
  }

  /** Chữ ký tải ảnh/video cho khách đủ quyền đánh giá; tắt (cờ hoặc thiếu khoá) thì `{ enabled: false }` để client giữ luồng cũ. */
  async signUpload(userId: string, dto: ReviewUploadSignatureDto): Promise<({ enabled: true } & SignedReviewUpload) | { enabled: false }> {
    const cfg = this.uploadConfig();
    if (!cfg || !this.config || (await this.config.get<boolean>(REVIEW_UPLOAD_SIGNED_ENABLED_KEY, false)) !== true) return { enabled: false };
    const product = await this.prisma.product.findUnique({ where: { slug: dto.slug }, select: { id: true } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const purchases = await this.purchasesOf(userId, product.id);
    if (purchases.length === 0) throw new BadRequestException('Chỉ đánh giá sản phẩm đã mua và nhận hàng.');
    // Có chọn đơn thì đơn đó phải là một lần mua tính được của chính khách (như targetOrder): không ký cho đơn của người khác.
    if (dto.orderId !== undefined && !purchases.some((o) => o.id === dto.orderId)) {
      throw new BadRequestException('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    }
    return { enabled: true, ...signReviewUpload(cfg, { userId, orderId: dto.orderId, kind: dto.kind }) };
  }

  /** Cấu hình Cloudinary ký tải (đọc từ môi trường mỗi lần để spec đổi được); null khi thiếu khoá. */
  private uploadConfig(): ReviewUploadConfig | null {
    return readReviewUploadConfig();
  }

  /**
   * Cờ `reviews.upload_signed_required` bật VÀ đủ khoá: ảnh/video Cloudinary phải do chính khách tải lên bằng chữ ký của họ (public_id mang chủ sở hữu và đơn).
   * Ảnh/video đã nằm sẵn trong chính đánh giá đang sửa được giữ nguyên (đánh giá cũ không vỡ khi khách sửa chữ). Ảnh base64 (`data:`) là byte khách tự gửi
   * nên không xét. Cờ tắt hoặc thiếu khoá thì không kiểm gì (hành vi cũ).
   */
  private async assertOwnedMedia(userId: string, productId: string, orderId: string, dto: CreateReviewDto): Promise<void> {
    const cfg = this.uploadConfig();
    if (!cfg || !this.config || (await this.config.get<boolean>(REVIEW_UPLOAD_SIGNED_REQUIRED_KEY, false)) !== true) return;
    // "Bắt buộc" chỉ có nghĩa khi API đang cấp chữ ký: bật bắt buộc mà chưa bật cấp chữ ký thì mọi client vẫn tải kiểu cũ và mọi ảnh/video Cloudinary sẽ bị từ chối.
    if ((await this.config.get<boolean>(REVIEW_UPLOAD_SIGNED_ENABLED_KEY, false)) !== true) return;
    const urls = (dto.images ?? []).filter((img) => !img.startsWith('data:'));
    if (urls.length === 0 && !dto.videoUrl) return;
    const existing = await this.prisma.review.findFirst({ where: { userId, productId, orderId }, select: { images: true, videoUrl: true } });
    const ctx = { userId, orderId, cloudName: cfg.cloudName, secret: cfg.secret };
    const keptImages = new Set(existing?.images ?? []);
    if (urls.some((u) => !keptImages.has(u) && !isOwnedReviewUpload(u, 'image', ctx))) {
      throw new BadRequestException('Ảnh đánh giá phải do chính bạn tải lên từ ứng dụng. Hãy chọn lại ảnh từ thư viện của máy.');
    }
    if (dto.videoUrl && dto.videoUrl !== existing?.videoUrl && !isOwnedReviewUpload(dto.videoUrl, 'video', ctx)) {
      throw new BadRequestException('Video đánh giá phải do chính bạn tải lên từ ứng dụng. Hãy chọn lại video từ thư viện của máy.');
    }
  }

  async create(userId: string, slug: string, dto: CreateReviewDto) {
    const product = await this.prisma.product.findUnique({ where: { slug } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');

    // Ràng buộc: phải có đơn đã nhận (REVIEWABLE_ORDER) chứa sản phẩm này.
    const purchases = await this.purchasesOf(userId, product.id);
    if (purchases.length === 0) {
      throw new BadRequestException('Chỉ đánh giá sản phẩm đã mua và nhận hàng.');
    }
    const orderId = await this.targetOrder(userId, product.id, purchases, dto.orderId);
    await this.assertOwnedMedia(userId, product.id, orderId, dto);
    const [program, guestSession] = await Promise.all([this.program(), this.isGuestSession(this.prisma, userId)]);

    // Mỗi lần mua một đánh giá (unique một phần userId+productId+orderId, xem migration 20261201100000). Đơn đã có đánh giá thì gửi
    // lại = SỬA đánh giá đó và KHÔNG thưởng điểm. Khoá unique là chốt chặn cuối cho cùng một đơn: hai request tạo đồng thời thì request
    // thua nhận P2002 ở bước tạo (trước cả bước ghi điểm, cùng transaction) rồi đọc lại và chuyển sang sửa. Thưởng giữa các đơn khác
    // nhau của cùng sản phẩm do khoá advisory trong createFirst giữ.
    for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
      const existing = await this.prisma.review.findFirst({ where: { userId, productId: product.id, orderId } });
      if (existing && guestSession) throw new ForbiddenException('Món này đã có đánh giá.');
      // Góc Sống Xanh: đánh giá mới tối đa 3 ảnh; đánh giá cũ đã có nhiều ảnh hơn vẫn sửa được nhưng không thêm.
      const photoCap = Math.max(GREEN_CORNER_MAX_PHOTOS, existing?.images?.length ?? 0);
      if (program.enabled && (dto.images?.length ?? 0) > photoCap) {
        throw new BadRequestException(`Mỗi đánh giá tối đa ${GREEN_CORNER_MAX_PHOTOS} ảnh.`);
      }
      try {
        const review = existing
          ? await this.updateOwn(existing.id, userId, product, dto, program)
          : await this.createFirst(userId, product, orderId, dto, program, { guestSession });
        const { imageVersions: _versions, guestAuthorName: _guestName, ...publicReview } = review;
        return { ...publicReview, images: review.images.map((img, i) => reviewImageRef(review.id, i, img)), updated: !!existing };
      } catch (err) {
        const lostRace = errCode(err) === (existing ? 'P2025' : 'P2002');
        if (!lostRace) throw err;
      }
    }
    throw new ConflictException('Không lưu được đánh giá do thao tác đồng thời, bạn thử lại nhé.');
  }

  /**
   * Đánh giá của khách không đăng nhập cho một món của đơn đã giao. Cùng luật mỗi lần mua một đánh giá, khác `create` ở chỗ: chỉ đúng đơn của khoá,
   * không cộng điểm, có ảnh thì luôn chờ duyệt, và gửi lại KHÔNG sửa (ai có mã đơn + SĐT cũng mở được trang đơn, nên không cho đè lời người trước).
   */
  async createForGuestOrder(
    guest: GuestReviewer,
    slug: string,
    dto: Pick<CreateReviewDto, 'rating' | 'comment' | 'images'>,
  ): Promise<GuestOrderReviewResultDTO> {
    const product = await this.prisma.product.findUnique({ where: { slug }, select: { id: true, slug: true } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const purchases = await this.purchasesOf(guest.userId, product.id);
    if (!purchases.some((o) => o.id === guest.orderId)) {
      throw new BadRequestException('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    }
    const existing = () =>
      this.prisma.review.findFirst({
        where: { userId: guest.userId, productId: product.id, orderId: guest.orderId },
        select: { awaitingApproval: true },
      });
    const result = (r: { awaitingApproval: boolean }, already: boolean): GuestOrderReviewResultDTO => ({
      slug: product.slug,
      state: r.awaitingApproval ? 'PENDING' : 'DONE',
      already,
    });
    const before = await existing();
    if (before) return result(before, true);
    try {
      const { rating, comment, images } = dto;
      return result(await this.createFirst(guest.userId, product, guest.orderId, { rating, comment, images }, PROGRAM_OFF, { guestSession: true, guest }), false);
    } catch (err) {
      const winner = errCode(err) === 'P2002' ? await existing() : null;
      if (!winner) throw err;
      return result(winner, true);
    }
  }

  /** Dùng `isSignedInUser`, không dùng `isRealUser`: tài khoản Email chưa xác minh SĐT đã đăng nhập nên vẫn được thưởng và sửa đánh giá. */
  private async isGuestSession(db: Db, userId: string): Promise<boolean> {
    return !isSignedInUser(await db.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true } }));
  }

  /** Mọi dòng (không phải quà) của sản phẩm trên đơn đều đã có yêu cầu trả được duyệt: cùng luật theo dòng với `orderLineReviews`. */
  private async allLinesReturned(tx: Prisma.TransactionClient, orderId: string, productId: string): Promise<boolean> {
    const variations = await tx.variation.findMany({ where: { productId }, select: { id: true } });
    const lines = await tx.orderItem.findMany({
      where: { orderId, isGift: false, variationId: { in: variations.map((v) => v.id) } },
      select: { id: true },
    });
    const returned = await tx.returnRequestItem.findMany({
      where: { orderItemId: { in: lines.map((l) => l.id) }, quantity: { gt: 0 }, returnRequest: { orderId, status: 'APPROVED' } },
      select: { orderItemId: true },
    });
    return new Set(returned.map((l) => l.orderItemId)).size === lines.length;
  }

  private async createFirst(
    userId: string,
    product: { id: string; slug: string },
    orderId: string,
    dto: CreateReviewDto,
    program: GreenCornerConfig,
    /** `guestSession`: người gửi chưa đăng nhập, không thưởng và ảnh luôn chờ duyệt. `guest`: gửi bằng khoá đơn ở trang theo dõi. */
    { guestSession, guest }: { guestSession: boolean; guest?: GuestReviewer },
  ) {
    // Thưởng điểm theo độ phong phú UGC: video (§6.14.9) > ảnh > chỉ chữ.
    // Cùng luật với CreateReviewDto (MONEY-10): media lọt qua DTO bằng đường khác vẫn không được thưởng thêm.
    const hasVideo = isUploadedMediaUrl(dto.videoUrl);
    const hasImages = (dto.images ?? []).some((img) => isUploadedImage(img, PUBLIC_CONTENT_IMAGE));
    // Góc Sống Xanh bật: đánh giá có ảnh/video chờ admin duyệt (chưa công khai) và chỉ được thưởng lúc duyệt; bảng thưởng lúc gửi ngừng hẳn,
    // kể cả đánh giá chỉ chữ (nếu không, chỉ chữ 5.000 lại hơn ảnh thật được duyệt).
    const awaiting = (program.enabled || guestSession) && (hasVideo || hasImages);
    const rewardPoints = program.enabled || guestSession ? 0 : hasVideo ? 15_000 : hasImages ? 10_000 : 5_000;
    const ecoTags = normalizeEcoTags(dto.ecoTags);
    // Điểm đánh giá là Điểm Xanh thường nên có hạn như mọi điểm thưởng khác. Đọc cấu hình NGOÀI tx để không giữ
    // kết nối tx; lượt thua race P2002 ở bước tạo chỉ tốn một lần đọc cấu hình.
    const expiresAt = await this.loyalty.pointsExpiresAt(new Date());

    return this.prisma.$transaction(async (tx) => {
      // Đọc trạng thái đơn ở ngoài tx (purchasesOf) có thể cũ: đơn đang được trả cả đơn thì lần đảo (đã ghi trạng thái, giữ
      // khoá dòng đơn) đã quét thưởng đánh giá trước khi đánh giá này tồn tại. Khoá chung dòng đơn để hoặc chờ lần đảo xong
      // rồi từ chối, hoặc ghi xong trước khi lần đảo lật trạng thái và lần đảo thấy đánh giá. Lấy khoá đơn TRƯỚC khoá cặp
      // (cùng thứ tự với lần đảo: dòng đơn, rồi khoá cặp, rồi dòng user) để không deadlock. Gộp phiên khách và ẩn danh hoá
      // cũng khoá dòng đơn của khách trước dòng users nên cùng thứ tự; bỏ một trong các khoá đơn đó là deadlock trở lại
      // (p3-review-return-merge.race-spec). Đòi đơn còn đúng của người gọi: đơn vừa gộp sang tài khoản đích thì phiên khách
      // cũ không được ghi đánh giá và điểm thưởng vào dòng khách đã gộp.
      const [order] = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status"::text AS "status" FROM "orders" WHERE "id" = ${orderId} AND "userId" = ${userId} FOR SHARE`;
      if (order?.status === 'RETURNED') throw new BadRequestException('Đơn này đã trả hàng nên không đánh giá mới được.');
      if (order?.status !== REVIEWABLE_ORDER.status) {
        throw new BadRequestException('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
      }
      // pointsEarned nằm ngay trên dòng đánh giá nên phải biết trước review.create. Thưởng chỉ cho đánh giá đầu tiên của
      // cặp (khách, sản phẩm) nhưng đánh giá cho đơn khác không chạm khoá unique của đơn này: khoá theo cặp để sổ REVIEW
      // của cặp không đổi giữa lúc đọc và lúc ghi, lượt chờ khoá đọc được dòng thưởng lượt trước vừa ghi.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reviewRewardLockKey(userId, product.id)}))`;
      if (guest && (await this.allLinesReturned(tx, orderId, product.id))) {
        throw new BadRequestException('Món này đã trả hàng nên không đánh giá mới được.');
      }
      // Sản phẩm đã bị trả (dù một phần) trên chính đơn này: lần duyệt trả không còn đánh giá nào để thu hồi nên thưởng ở
      // đây sẽ không bao giờ bị lấy lại. Lần duyệt giữ cùng khoá cặp tới khi commit nên đọc ở đây thấy đủ.
      const returned = rewardPoints > 0 && ((await returnedProductsByOrder(tx, [orderId])).get(orderId)?.has(product.id) ?? false);
      const pointsEarned = rewardPoints === 0 || returned || (await this.rewardAlreadyKept(tx, userId, product)) ? 0 : rewardPoints;
      const r = await tx.review.create({
        data: {
          userId,
          productId: product.id,
          orderId,
          rating: dto.rating,
          comment: dto.comment,
          images: dto.images ?? [],
          videoUrl: dto.videoUrl ?? null,
          pointsEarned,
          ...(ecoTags.length > 0 ? { ecoTags } : {}),
          ...(awaiting ? { awaitingApproval: true, isVisible: false, photoQueuedAt: new Date() } : {}),
          ...(guest ? { guestAuthorName: guest.authorName } : {}),
        },
      });
      if (pointsEarned > 0) {
        await tx.pointsTransaction.create({
          data: { userId, delta: pointsEarned, reason: `REVIEW:${product.slug}`, refType: 'REVIEW', refId: r.id, expiresAt },
        });
        await tx.user.update({ where: { id: userId }, data: { pointsBalance: { increment: pointsEarned } } });
      }
      // Cập nhật rating denormalized cho Product (hiển thị sao trên card/PDP) — trong
      // cùng transaction để tránh lệch dữ liệu nếu bước này lỗi sau khi review đã tạo.
      await this.recomputeRating(product.id, tx);
      await this.analytics.record(tx, {
        eventName: 'engagement_action',
        userId,
        platform: guest ? 'web' : 'miniapp',
        props: { action: 'review_created', productSlug: product.slug, pointsEarned },
      });
      return r;
    });
  }

  /**
   * Khách đã nhận thưởng đánh giá của sản phẩm này và còn giữ nó chưa. Thưởng chỉ cho đánh giá đầu tiên của cặp (khách,
   * sản phẩm): mua lại rồi viết đánh giá cho đơn sau không được thưởng thêm. Xoá rồi tạo lại chỉ được thưởng lại khi lần
   * xoá đã thu hồi đủ điểm đã thưởng (tạo, xoá, tạo lại ra đúng một lần thưởng). Điểm đã tiêu
   * hết nên không thu hồi được, hay đã hết hạn và cron đã trừ, thì thưởng đó khách đã dùng rồi: tạo lại không thưởng
   * thêm, không thì vòng tạo, tiêu điểm, xoá, tạo lại cho điểm vô hạn.
   *
   * Cộng mọi dòng sổ REVIEW của cặp (khách, sản phẩm): thưởng dương `REVIEW:<slug>`, thu hồi âm `REVIEW_DELETE:<id sản
   * phẩm>` (xoá đánh giá) và `REVIEW_RETURN:<id đánh giá>` (trả hàng); còn dương nghĩa là còn phần thưởng chưa thu hồi. Dòng
   * trả hàng không mang id sản phẩm nên tra theo id đánh giá của các dòng thưởng của cặp. slug chỉ đổi theo
   * PRODUCT_SLUG_RENAMES (đồng bộ Pancake chỉ ghi slug lúc tạo), nên dòng thưởng ghi theo đường dẫn kia cũng được tính.
   */
  private async rewardAlreadyKept(tx: Db, userId: string, product: { id: string; slug: string }): Promise<boolean> {
    const other = otherProductSlug(product.slug);
    const rows = await tx.pointsTransaction.findMany({
      where: {
        userId,
        refType: 'REVIEW',
        reason: { in: [`REVIEW:${product.slug}`, ...(other ? [`REVIEW:${other}`] : []), `REVIEW_DELETE:${product.id}`] },
      },
      select: { delta: true, refId: true },
    });
    // Thu hồi thưởng Góc Sống Xanh lúc xoá cũng mang lý do REVIEW_DELETE:<id sản phẩm>; thưởng đó không thuộc bảng cũ (một đánh giá chỉ
    // nhận một trong hai), nên dòng thu hồi của đánh giá có dòng REVIEW_PHOTO bị bỏ khỏi tổng, không thì nó kéo tổng xuống và bảng cũ trả lần hai.
    const deletedIds = [...new Set(rows.filter((r) => r.delta < 0 && r.refId).map((r) => r.refId as string))];
    const photoRewarded = deletedIds.length
      ? new Set(
          (
            await tx.pointsTransaction.findMany({
              where: { userId, refType: 'REVIEW', refId: { in: deletedIds }, reason: { startsWith: 'REVIEW_PHOTO:' }, delta: { gt: 0 } },
              select: { refId: true },
            })
          ).map((r) => r.refId),
        )
      : new Set<string | null>();
    const kept = rows.filter((r) => !(r.delta < 0 && r.refId && photoRewarded.has(r.refId)));
    const rewardedReviewIds = kept.filter((r) => r.delta > 0 && r.refId).map((r) => r.refId as string);
    const returnRows = rewardedReviewIds.length
      ? await tx.pointsTransaction.findMany({
          where: { userId, refType: 'REVIEW', reason: { in: rewardedReviewIds.map(reviewReturnReason) } },
          select: { delta: true },
        })
      : [];
    return [...kept, ...returnRows].reduce((sum, r) => sum + r.delta, 0) > 0;
  }

  /**
   * Sửa đánh giá của chính người gọi cho một lần mua: `reviewId` là dòng `create` vừa tìm theo (khách, sản phẩm, đơn), và câu khoá
   * dòng còn đòi đúng userId nên không thể sửa của người khác. Thay toàn bộ sao/nội dung/ảnh/video như lúc tạo; giữ nguyên điểm đã
   * thưởng (pointsEarned còn được `remove` dùng để hoàn điểm), orderId và isVisible — sửa không gỡ được lệnh ẩn của admin.
   */
  private async updateOwn(
    reviewId: string,
    userId: string,
    product: { id: string; slug: string },
    dto: CreateReviewDto,
    program: GreenCornerConfig = PROGRAM_OFF,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Trạng thái duyệt đọc dưới khoá dòng: admin ẩn hay duyệt đúng lúc khách bấm lưu thì lần sửa tính trên trạng thái mới, không gỡ lệnh
      // ẩn. Dòng vừa bị xoá thì update dưới đây ném P2025 và vòng lưu ở `create` thử lại.
      const [current] = await tx.$queryRaw<
        { imageVersions: string[]; videoUrl: string | null; isVisible: boolean; awaitingApproval: boolean; approvedAt: Date | null; rating?: number; comment?: string | null }[]
      >`
        SELECT "imageVersions", "videoUrl", "isVisible", "awaitingApproval", "approvedAt", "rating", "comment" FROM "reviews"
        WHERE "id" = ${reviewId} AND "userId" = ${userId} FOR UPDATE`;
      const moderation = current ? moderationAfterEdit(program, current, dto) : {};
      // Sao hoặc chữ đổi thì câu trả lời của shop và lượt "Hữu ích" của bản cũ không còn đúng với bản mới (lời xin lỗi dưới đánh giá vừa thành 5 sao; đánh giá nhiều lượt bị sửa thành quảng cáo
      // vẫn đứng đầu "Hữu ích nhất"): gỡ trả lời (đánh giá về hàng chờ "Chưa trả lời") và xoá lượt. Sửa chỉ ảnh/thẻ cảm nhận thì giữ nguyên.
      const contentChanged = current?.rating !== undefined && (current.rating !== dto.rating || (current.comment ?? '').trim() !== (dto.comment ?? '').trim());
      if (contentChanged) await tx.reviewHelpful.deleteMany({ where: { reviewId } });
      // Dòng vừa bị xoá (hay đổi chủ do gộp tài khoản) thì update ném P2025 và vòng lưu ở `create` đọc lại.
      const r = await tx.review.update({
        where: { id: reviewId, userId },
        data: {
          rating: dto.rating,
          comment: dto.comment ?? null,
          images: dto.images ?? [],
          videoUrl: dto.videoUrl ?? null,
          ...(dto.ecoTags !== undefined ? { ecoTags: normalizeEcoTags(dto.ecoTags) } : {}),
          ...(contentChanged ? { shopReplyText: null, shopReplyAt: null, shopReplyById: null, helpfulCount: 0 } : {}),
          ...moderation,
        },
      });
      await this.recomputeRating(product.id, tx);
      await this.analytics.record(tx, {
        eventName: 'engagement_action',
        userId,
        platform: 'miniapp',
        props: { action: 'review_updated', productSlug: product.slug, pointsEarned: 0 },
      });
      return r;
    });
  }

  /** Tính lại ratingAvg + reviewCount cho 1 sản phẩm từ review hiển thị. */
  private async recomputeRating(productId: string, db: Db = this.prisma): Promise<void> {
    const agg = await db.review.aggregate({
      where: { productId, isVisible: true },
      _avg: { rating: true },
      _count: true,
    });
    await db.product.update({
      where: { id: productId },
      data: {
        ratingAvg: Math.round((agg._avg.rating ?? 0) * 10) / 10,
        reviewCount: agg._count,
      },
    });
  }

  /**
   * Như recomputeRating cho nhiều sản phẩm một lượt (nhập đánh giá từ sàn): một câu gom theo sản phẩm rồi ghi từng sản phẩm. Sản phẩm không
   * còn đánh giá đang hiện (đánh giá vừa chuyển sang sản phẩm khác) về 0, đúng như aggregate rỗng ở recomputeRating.
   */
  private async recomputeRatings(productIds: readonly string[], db: Db): Promise<void> {
    if (productIds.length === 0) return;
    const groups = await db.review.groupBy({
      by: ['productId'],
      where: { productId: { in: [...productIds] }, isVisible: true },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const byProduct = new Map(groups.map((g) => [g.productId, g]));
    for (const productId of [...productIds].sort()) {
      const g = byProduct.get(productId);
      await db.product.update({
        where: { id: productId },
        data: { ratingAvg: Math.round((g?._avg.rating ?? 0) * 10) / 10, reviewCount: g?._count._all ?? 0 },
      });
    }
  }

  /**
   * Danh sách công khai: đánh giá đang hiện khớp bộ lọc (số sao, có ảnh, có video qua `media=video` hoặc `hasVideo`), mới nhất
   * trước, mỗi trang tối đa LIST_LIMIT dòng.
   * Còn dòng phía sau thì `nextCursor` là con trỏ keyset (createdAt, id) của dòng cuối, gửi lại kèm cùng bộ lọc để lấy trang tiếp;
   * hết thì null. Không gửi `cursor` là trang đầu như trước (client cũ bỏ qua `nextCursor`).
   * Bộ lọc nằm trong truy vấn: lọc ở client chỉ thấy LIST_LIMIT dòng mới nhất nên sản phẩm nhiều đánh giá báo không có dòng
   * khớp dù có. Điểm trung bình, số đánh giá, phân bổ sao và số đánh giá có video luôn tính trên TẤT CẢ đánh giá đang hiện
   * (khớp ratingAvg/reviewCount của sản phẩm), không theo bộ lọc và không chỉ trên các dòng trả về. Response lọc vẫn mang thống
   * kê để mọi chip nhận cùng một dạng: tiêu đề, biểu đồ sao và chip "Có video" không đổi khi khách đổi chip.
   *
   * Đánh giá nhập từ gian hàng chính hãng trên sàn (`source` khác APP) nằm chung danh sách và chung thống kê; `source` lọc theo nguồn
   * (MARKETPLACE = mọi sàn). `sourceCounts` là số trên chip nguồn và `mediaGallery` là dải ảnh khách đã mua (tối đa
   * MEDIA_GALLERY_LIMIT ảnh mới nhất), cùng tính trên mọi đánh giá đang hiện như thống kê, không theo bộ lọc.
   */
  async listByProduct(slug: string, filterIn: PublicReviewsQuery = {}) {
    // "Hữu ích" và trả lời của shop (hai cờ, mặc định tắt): tắt thì không trả hai trường mới, và thứ tự `helpful` quay về `newest` (không 400, app cũ/mới đều chạy).
    const [helpfulOn, replyOn] = this.config
      ? await Promise.all([this.config.get<boolean>(REVIEW_HELPFUL_ENABLED_KEY, false), this.config.get<boolean>(REVIEW_SHOP_REPLY_ENABLED_KEY, false)]).then(([a, b]) => [a === true, b === true] as const)
      : ([false, false] as const);
    const filter = filterIn.sort === 'helpful' && !helpfulOn ? { ...filterIn, sort: 'newest' as const } : filterIn;
    // Con trỏ kiểm theo đúng thứ tự `sort` (mặc định = thứ tự cũ); con trỏ của thứ tự khác hay sai khuôn thì 400.
    const top = filter.sort === 'top';
    const after = filter.cursor && !top ? reviewAfter(filter.sort, filter.cursor) : null;
    const product = await this.prisma.product.findUnique({ where: { slug }, select: { id: true } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const where = { productId: product.id, isVisible: true };
    const hasVideo = { videoUrl: { not: null } };
    // Đánh giá còn ảnh trong DB mà mọi ảnh đều bị ẩn thì khách không thấy ảnh nào: không tính "Có ảnh" ở chip, bộ lọc lẫn dải ảnh.
    const allHidden = await fullyHiddenPhotoReviews(this.prisma, this.config, product.id);
    const hasPhoto: Prisma.ReviewWhereInput = { imageVersions: { isEmpty: false }, ...(allHidden.length > 0 ? { id: { notIn: allHidden } } : {}) };
    const listWhere: Prisma.ReviewWhereInput = {
      ...where,
      ...(filter.rating ? { rating: filter.rating } : {}),
      ...(filter.media === 'photo' ? hasPhoto : {}),
      ...(filter.media === 'video' || filter.hasVideo ? hasVideo : {}),
      ...reviewSourceWhere(filter.source),
    };
    const findList = (rowsWhere: Prisma.ReviewWhereInput, orderBy: Prisma.ReviewOrderByWithRelationInput[], take: number) =>
      this.prisma.review.findMany({
        where: rowsWhere,
        orderBy,
        // Không chọn `images`: base64 tới ~700 nghìn ký tự/ảnh, phải giải nén TOAST cả trăm dòng cho mỗi lượt xem trang.
        select: { ...PUBLIC_REVIEW_SELECT, comment: true, videoUrl: true, createdAt: true, ecoTags: true, sourceShopName: true, variantLabel: true, externalReviewedAt: true, helpfulCount: true, shopReplyText: true, shopReplyAt: true, isVerified: true },
        take,
      });
    const noPhoto: Prisma.ReviewWhereInput = { OR: [{ imageVersions: { isEmpty: true } }, ...(allHidden.length > 0 ? [{ id: { in: allHidden } }] : [])] };
    const [listed, byRating, videoCount, photoCount, bySource, galleryRows, aiSummary] = await Promise.all([
      // id phá hoà khi nhiều đánh giá cùng mili giây: trang sau không lặp, không sót dòng. `sort` chỉ đổi thứ tự dòng, không đổi số liệu tổng bên dưới.
      top
        ? findTopReviews(findList, listWhere, hasPhoto, noPhoto, filter.cursor, LIST_LIMIT + 1)
        : findList(after ? { AND: [listWhere, after] } : listWhere, reviewOrderBy(filter.sort), LIST_LIMIT + 1).then((rows) => ({
            rows,
            cursorOf: (r: (typeof rows)[number]) => reviewCursorFor(filter.sort, r),
          })),
      this.prisma.review.groupBy({ by: ['rating'], where, _count: { _all: true } }),
      this.prisma.review.count({ where: { ...where, ...hasVideo } }),
      // Số trên chip "Có ảnh", trên mọi đánh giá đang hiện như các chip khác (không đếm trên 100 dòng đã trả).
      this.prisma.review.count({ where: { ...where, ...hasPhoto } }),
      this.prisma.review.groupBy({ by: ['source'], where, _count: { _all: true } }),
      // Dải ảnh: mỗi đánh giá có ít nhất một ảnh, nên MEDIA_GALLERY_LIMIT đánh giá mới nhất luôn đủ MEDIA_GALLERY_LIMIT ảnh nếu có.
      this.prisma.review.findMany({
        where: { ...where, ...hasPhoto },
        orderBy: KEYSET_ORDER,
        select: { ...PUBLIC_REVIEW_SELECT, isVerified: true },
        take: MEDIA_GALLERY_LIMIT,
      }),
      publicReviewSummary(this.prisma, this.config, product.id),
    ]);
    const reviews = listed.rows;
    const hasMore = reviews.length > LIST_LIMIT;
    const page = hasMore ? reviews.slice(0, LIST_LIMIT) : reviews;
    // Phân bổ sao 5→1 (breakdown) cho UI biểu đồ.
    const distribution: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let count = 0;
    let sum = 0;
    for (const g of byRating) {
      distribution[g.rating] = (distribution[g.rating] ?? 0) + g._count._all;
      count += g._count._all;
      sum += g.rating * g._count._all;
    }
    const appCount = bySource.find((g) => g.source === 'APP')?._count._all ?? 0;
    // Ảnh bị người loại hay AI chê không phải của sản phẩm: ẩn khỏi cả dải ảnh lẫn từng đánh giá. Giữ chỉ số gốc `i` trong đường dẫn ảnh.
    const hidden = await hiddenReviewImages(this.prisma, this.config, [...page.map((r) => r.id), ...galleryRows.map((r) => r.id)]);
    const visibleImages = (r: { id: string; imageVersions: readonly string[] }) =>
      r.imageVersions.flatMap((entry, i) => (hidden.get(r.id)?.has(entry) ? [] : [{ entry, i }]));
    const mediaGallery = galleryRows
      .flatMap((r) =>
        visibleImages(r).map(({ entry, i }) => ({
          reviewId: r.id,
          url: reviewImageRefFromVersion(r.id, i, entry),
          rating: r.rating,
          authorName: reviewAuthorName(r),
          source: r.source,
          verifiedPurchase: r.source === 'APP' || r.isVerified,
        })),
      )
      .slice(0, MEDIA_GALLERY_LIMIT);
    return {
      average: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
      count,
      videoCount,
      photoCount,
      distribution,
      sourceCounts: { all: count, withPhoto: photoCount, marketplace: Math.max(0, count - appCount), app: appCount },
      mediaGallery,
      items: page.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        images: visibleImages(r).map(({ entry, i }) => reviewImageRefFromVersion(r.id, i, entry)),
        videoUrl: r.videoUrl,
        createdAt: r.createdAt,
        ecoTags: normalizeEcoTags(r.ecoTags),
        author: reviewAuthorName(r),
        // Đánh giá trong app ràng buộc đơn DELIVERED (§6.13). Đánh giá nhập từ sàn chỉ có nhãn khi lúc nhập mã đơn khớp một đơn sàn đã giao (isVerified).
        verifiedPurchase: r.source === 'APP' || r.isVerified,
        source: r.source,
        sourceShopName: r.sourceShopName,
        externalAuthorName: r.externalAuthorName,
        variantLabel: buyerVariantLabel(r.variantLabel),
        externalReviewedAt: r.externalReviewedAt,
        // Hai trường mới chỉ có khi cờ bật (bản công khai dùng chung: không có gì riêng của từng khách; "tôi đã bấm" đi qua helpful-mine).
        ...(helpfulOn ? { helpfulCount: r.helpfulCount } : {}),
        ...(replyOn && r.shopReplyText && r.shopReplyAt ? { shopReply: { text: r.shopReplyText, at: r.shopReplyAt, author: SHOP_REPLY_AUTHOR } } : {}),
      })),
      ...(helpfulOn ? { helpfulEnabled: true } : {}),
      ...(aiSummary ? { aiSummary } : {}),
      nextCursor: hasMore ? listed.cursorOf(page[page.length - 1]!) : null,
    };
  }

  /**
   * Một đánh giá của chính người gọi, nguyên nội dung (ảnh base64 không đổi thành đường dẫn) để FE điền sẵn form sửa và
   * gửi lại đúng ảnh cũ. Đánh giá của người khác trả 404 như không tồn tại.
   */
  async findOwn(userId: string, id: string) {
    const review = await this.prisma.review.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        orderId: true,
        rating: true,
        comment: true,
        images: true,
        videoUrl: true,
        isVisible: true,
        createdAt: true,
        ecoTags: true,
        awaitingApproval: true,
      },
    });
    if (!review || review.userId !== userId) throw new NotFoundException('Không tìm thấy đánh giá.');
    return {
      id: review.id,
      orderId: review.orderId,
      rating: review.rating,
      comment: review.comment,
      images: review.images,
      videoUrl: review.videoUrl,
      isVisible: review.isVisible,
      createdAt: review.createdAt,
      ecoTags: normalizeEcoTags(review.ecoTags),
      awaitingApproval: review.awaitingApproval === true,
    };
  }

  /** Byte của ảnh base64 thứ `index` trong một đánh giá đang hiện (đích của `reviewImageRef`). */
  async getImage(reviewId: string, index: number, version?: string): Promise<{ mime: string; data: Buffer }> {
    // Chỉ đọc đúng phần tử cần (mảng Postgres đánh số từ 1) thay vì đưa cả mảng ảnh về Node.
    const safeIndex = Number.isInteger(index) && index >= 0 && index < 1000 ? index : -1;
    const rows =
      safeIndex < 0
        ? []
        : await this.prisma.$queryRaw<{ isVisible: boolean; image: string | null }[]>`
            SELECT "isVisible", "images"[${safeIndex + 1}::int] AS "image" FROM "reviews" WHERE "id" = ${reviewId}`;
    const image = rows[0]?.isVisible ? rows[0].image : undefined;
    // `?v=` là dấu của ảnh lúc dựng đường dẫn: ảnh ở vị trí này đã đổi (admin gỡ ảnh phía trước làm các ảnh sau dồn lên, hoặc khách sửa) thì 404,
    // không phát ảnh khác dưới đường dẫn cũ để trình duyệt giữ cache một năm.
    if (image && version !== undefined && reviewImageVersions([image])[0] !== version) throw new NotFoundException('Không tìm thấy ảnh.');
    const decoded = decodeServedImage(image);
    if (!decoded) throw new NotFoundException('Không tìm thấy ảnh.');
    return decoded;
  }

  async remove(userId: string, role: string, id: string) {
    const review = await this.prisma.review.findUnique({ where: { id } });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
    if (review.userId !== userId && role !== 'ADMIN') {
      throw new ForbiddenException('Không có quyền xoá đánh giá này.');
    }
    const ownerId = review.userId;
    if (ownerId === null) {
      // Đánh giá nhập từ sàn (chỉ admin tới được đây): không có khách nên không có thưởng để thu hồi.
      await this.prisma.$transaction(async (tx) => {
        await tx.review.delete({ where: { id } });
        await this.recomputeRating(review.productId, tx);
      });
      return { ok: true };
    }
    // Đánh giá đã qua hàng chờ Góc Sống Xanh mà chưa có thưởng có thể vừa được duyệt (cộng thưởng) sau lần đọc trên: đọc lại điểm dưới khoá
    // dòng để thu hồi cả phần đó. Đánh giá đã có thưởng thì lần duyệt không cộng thêm (ALREADY_REWARDED), số đọc ngoài tx vẫn đúng.
    const mayGainReward = review.pointsEarned === 0 && review.photoQueuedAt != null;
    await this.prisma.$transaction(async (tx) => {
      // Cùng khoá cặp (khách, sản phẩm) với createFirst và approve, lấy trước khoá dòng đánh giá và dòng user như hai đường đó: đánh giá
      // mới viết song song với lần xoá này đọc sổ REVIEW sau khi thu hồi đã ghi xong.
      if (review.pointsEarned > 0 || mayGainReward) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reviewRewardLockKey(ownerId, review.productId)}))`;
      }
      let pointsEarned = review.pointsEarned;
      if (mayGainReward) {
        const [fresh] = await tx.$queryRaw<{ pointsEarned: number }[]>`SELECT "pointsEarned" FROM "reviews" WHERE "id" = ${id} FOR UPDATE`;
        if (!fresh) throw new NotFoundException('Không tìm thấy đánh giá.');
        pointsEarned = fresh.pointsEarned;
      }
      // Khoá dòng user TRƯỚC khi đọc hạn của dòng thưởng: cron hết hạn cũng khoá dòng này rồi mới trừ lô đã quá hạn.
      // Đọc hạn khi chưa có khoá thì lô chạm hạn đúng lúc cron đang trừ nó vẫn bị coi là còn hạn, và thu hồi ghi sau
      // đó trừ thêm lần hai. Số dư đọc cùng câu khoá để chặn thu hồi quá số dư.
      const locked =
        pointsEarned > 0
          ? await tx.$queryRaw<{ pointsBalance: number }[]>`SELECT "pointsBalance" FROM "users" WHERE "id" = ${ownerId} FOR UPDATE`
          : [];
      await tx.review.delete({ where: { id } });
      // Hoàn tác điểm đã thưởng lúc tạo review — nếu không, user có thể farm điểm vô hạn bằng cách tạo review (+điểm)
      // rồi xóa (đơn đó mở lại để viết) rồi tạo lại. Đánh giá không nhận thưởng (pointsEarned 0) không thu hồi gì. Không
      // thu hồi được gì thì không ghi dòng nào (khác đơn hàng, xoá đánh giá không cần dấu "đã xử lý": dòng đánh giá đã mất
      // nên không có lượt xoá thứ hai).
      if (pointsEarned > 0) {
        await takeBackReviewReward(tx, { ...review, userId: ownerId, pointsEarned }, locked[0]?.pointsBalance ?? 0, `REVIEW_DELETE:${review.productId}`);
      }
      await this.recomputeRating(review.productId, tx);
    });
    return { ok: true };
  }

  /**
   * Admin ẩn/hiện review vi phạm (§6.13: ẩn KHÔNG xóa) — rating tính lại loại review ẩn. Ẩn cũng rút đánh giá khỏi hàng chờ duyệt.
   * "Hiện lại" một đánh giá đang chờ duyệt, hay đã qua hàng chờ (`photoQueuedAt`) có ảnh/video mà chưa từng được duyệt (admin ẩn ngay trong
   * hàng chờ), là duyệt nó (đi qua `approve` để ghi `approvedAt` và thưởng đúng một lần), không bỏ qua bước thưởng, và cần `mediaKey` của
   * dòng admin đang xem, và trả nguyên kết quả `approve` (số điểm đã cộng hay lý do không cộng) để màn admin báo như nút Duyệt. Đã có
   * `approvedAt` thì chỉ đặt lại cờ hiện, không thưởng thêm, trả `{ ok, isVisible }`. Hiện lại đánh giá đã ẩn kèm `mediaKey` thì khách vừa
   * đổi ảnh trong lúc bị ẩn sẽ ra 409.
   */
  async setVisibility(id: string, isVisible: boolean, mediaKey?: string) {
    const review = await this.prisma.review.findUnique({ where: { id } });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
    const queuedNotApproved =
      review.photoQueuedAt != null && !review.approvedAt && (review.imageVersions.length > 0 || review.videoUrl != null);
    if (isVisible && (review.awaitingApproval || queuedNotApproved)) {
      if (mediaKey === undefined) throw new ConflictException('Đánh giá này chưa được duyệt. Bạn tải lại danh sách rồi bấm Duyệt.');
      return this.approve(id, mediaKey);
    }
    if (isVisible && mediaKey !== undefined) {
      await this.prisma.$transaction(async (tx) => {
        const [cur] = await tx.$queryRaw<{ imageVersions: string[]; videoUrl: string | null }[]>`
          SELECT "imageVersions", "videoUrl" FROM "reviews" WHERE "id" = ${id} FOR UPDATE`;
        if (!cur) throw new NotFoundException('Không tìm thấy đánh giá.');
        if (reviewMediaKey(cur.imageVersions, cur.videoUrl) !== mediaKey) throw new ConflictException(MEDIA_CHANGED);
        await tx.review.update({ where: { id }, data: { isVisible } });
        await this.recomputeRating(review.productId, tx);
      });
      return { ok: true, isVisible };
    }
    await this.prisma.review.update({ where: { id }, data: isVisible ? { isVisible } : { isVisible, awaitingApproval: false } });
    await this.recomputeRating(review.productId);
    return { ok: true, isVisible };
  }

  /**
   * Admin duyệt một đánh giá: hiện công khai, ghi mốc duyệt (đưa lên dải Góc Sống Xanh nếu có ảnh) và, với đánh giá có ảnh/video đi qua
   * hàng chờ, cộng `reviews.photo_reward_points` Điểm Xanh. Thưởng một lần cho mỗi dòng đơn (dòng sổ REVIEW_PHOTO:<id dòng đơn>, unique),
   * không cho dòng hàng đã trả, không cho đánh giá đã nhận thưởng lúc gửi (bảng cũ), và mỗi khách tối đa `reviews.photo_reward_daily_cap`
   * đánh giá được thưởng trong số các đánh giá viết cùng một ngày giờ VN (đếm theo ngày viết, nên admin duyệt dồn một lúc không làm khách
   * mất suất). Vượt trần vẫn duyệt và hiện. Bấm lại đánh giá đã duyệt không đổi gì.
   *
   * Thứ tự khoá như createFirst và lần đảo trả hàng: dòng đơn (chia sẻ), khoá cặp (khách, sản phẩm), dòng đánh giá, khoá trần theo khách,
   * rồi dòng user. Xoá đánh giá lấy khoá cặp trước dòng đánh giá nên không chéo; đánh giá được thưởng ở đây mang pointsEarned nên xoá và
   * trả hàng sau đó thu hồi như thưởng cũ (cùng lô REVIEW:<id đánh giá>).
   *
   * `mediaKey` là dấu ảnh/video của dòng admin đang xem (`reviewMediaKey`, đọc dưới khoá dòng): khách đổi ảnh sau khi admin mở danh sách
   * thì 409, ảnh chưa ai xem không lên công khai. "Đã qua hàng chờ" là `photoQueuedAt` (không xoá khi ẩn), nên lỡ tay ẩn rồi duyệt lại vẫn thưởng.
   */
  async approve(id: string, mediaKey: string): Promise<ApproveResult> {
    const found = await this.prisma.review.findUnique({ where: { id }, select: { userId: true, productId: true, orderId: true } });
    if (!found) throw new NotFoundException('Không tìm thấy đánh giá.');
    if (!isAppReview(found)) return this.approveExternal(id, mediaKey);
    const head = found;
    const [program, expiresAt, line] = await Promise.all([
      this.program(),
      this.loyalty.pointsExpiresAt(new Date()),
      // Dòng đơn không đổi sau khi đặt, đọc ngoài tx được.
      this.orderLineOf(this.prisma, head.orderId, head.productId),
    ]);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [order] = await tx.$queryRaw<{ status: string }[]>`
          SELECT "status"::text AS "status" FROM "orders" WHERE "id" = ${head.orderId} FOR SHARE`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reviewRewardLockKey(head.userId, head.productId)}))`;
        const [r] = await tx.$queryRaw<
          {
            userId: string;
            productId: string;
            isVisible: boolean;
            awaitingApproval: boolean;
            approvedAt: Date | null;
            photoQueuedAt: Date | null;
            pointsEarned: number;
            imageVersions: string[];
            videoUrl: string | null;
            createdAt: Date;
          }[]
        >`
          SELECT "userId", "productId", "isVisible", "awaitingApproval", "approvedAt", "photoQueuedAt", "pointsEarned",
                 "imageVersions", "videoUrl", "createdAt"
          FROM "reviews" WHERE "id" = ${id} FOR UPDATE`;
        if (!r) throw new NotFoundException('Không tìm thấy đánh giá.');
        // Gộp phiên khách vừa chuyển đánh giá sang tài khoản khác giữa lúc đọc và lúc khoá: khoá cặp đang giữ là của chủ cũ.
        if (r.userId !== head.userId) throw new ConflictException('Đánh giá vừa đổi chủ tài khoản, bạn bấm duyệt lại nhé.');
        if (r.isVisible && !r.awaitingApproval && r.approvedAt) {
          return { ok: true, isVisible: true, alreadyApproved: true, rewardPoints: 0, rewardSkipped: null } as const;
        }
        if (reviewMediaKey(r.imageVersions, r.videoUrl) !== mediaKey) throw new ConflictException(MEDIA_CHANGED);

        let skip: PhotoRewardSkip | null = null;
        if (await this.isGuestSession(tx, r.userId)) skip = 'GUEST';
        else if (!r.photoQueuedAt) skip = 'NOT_ENROLLED';
        else if (r.imageVersions.length === 0 && r.videoUrl === null) skip = 'NO_MEDIA';
        else if (r.pointsEarned > 0) skip = 'ALREADY_REWARDED';
        else if (
          order?.status !== REVIEWABLE_ORDER.status ||
          ((await returnedProductsByOrder(tx, [head.orderId])).get(head.orderId)?.has(r.productId) ?? false)
        ) {
          skip = 'RETURNED';
        } else if (!line) skip = 'NOT_ENROLLED';
        else if (await tx.pointsTransaction.findFirst({ where: { reason: photoRewardReason(line), refType: 'REVIEW' }, select: { id: true } })) {
          skip = 'ALREADY_REWARDED';
        } else if (program.rewardPoints <= 0) skip = 'ZERO';
        else {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${photoRewardCapLockKey(r.userId)}))`;
          const rewardedSameDay = await tx.review.count({
            where: { userId: r.userId, photoRewardPoints: { gt: 0 }, createdAt: { gte: startOfVnDay(r.createdAt), lte: endOfVnDay(r.createdAt) } },
          });
          if (rewardedSameDay >= program.dailyCap) skip = 'DAILY_CAP';
        }
        const points = skip === null ? program.rewardPoints : 0;

        await tx.review.update({
          where: { id },
          data: {
            isVisible: true,
            awaitingApproval: false,
            approvedAt: new Date(),
            ...(points > 0 ? { pointsEarned: { increment: points }, photoRewardPoints: points } : {}),
          },
        });
        if (points > 0 && line) {
          await tx.pointsTransaction.create({
            data: { userId: r.userId, delta: points, reason: photoRewardReason(line), refType: 'REVIEW', refId: id, expiresAt },
          });
          await tx.user.update({ where: { id: r.userId }, data: { pointsBalance: { increment: points } } });
        }
        await this.recomputeRating(r.productId, tx);
        return { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: points, rewardSkipped: skip } as const;
      });
    } catch (err) {
      // Lớp hai (unique theo dòng đơn): một lần duyệt khác của cùng dòng đơn vừa ghi thưởng. Không cộng lần hai; admin tải lại sẽ thấy đã duyệt.
      if (errCode(err) === 'P2002') throw new ConflictException('Đánh giá này vừa được duyệt ở nơi khác, bạn tải lại danh sách nhé.');
      throw err;
    }
  }

  /**
   * Nhập đánh giá từ gian hàng chính hãng trên sàn (admin). Nhập lại cùng `externalReviewId` (theo từng sàn, xem externalReviewKey) là
   * cập nhật dòng cũ, không tạo trùng. Dòng mới hiện ngay (isVisible, không qua hàng chờ, không thưởng điểm; isVerified chỉ khi mã đơn sàn khớp đơn đã giao); dòng cũ giữ
   * nguyên trạng thái ẩn/hiện admin đã đặt. createdAt lấy theo lúc khách viết trên sàn để xếp chung với đánh giá trong app.
   * Cả lô ghi trong một transaction rồi tính lại ratingAvg/reviewCount một lượt cho mọi sản phẩm bị chạm (kể cả sản phẩm cũ của dòng
   * vừa đổi sản phẩm).
   */
  async importExternal(items: readonly ImportExternalReviewItemDto[], now: Date = new Date(), minCommentLength = 0, opts: { askNewShop?: boolean } = {}): Promise<ImportExternalReviewsResult> {
    const skipped: ImportExternalReviewsResult['skipped'] = [];
    const slugs = [...new Set(items.flatMap((it) => (it.productSlug ? [it.productSlug] : [])))];
    const skus = [...new Set(items.flatMap((it) => (it.sku ? [it.sku] : [])))];
    const [products, variations] = await Promise.all([
      slugs.length ? this.prisma.product.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } }) : [],
      skus.length ? this.prisma.variation.findMany({ where: { sku: { in: skus } }, select: { sku: true, productId: true } }) : [],
    ]);
    const productOfSlug = new Map(products.map((p) => [p.slug, p.id]));
    const productOfSku = new Map(variations.map((v) => [v.sku, v.productId]));
    // Tên và phân loại của các sản phẩm được nhắc tới: để chặn tin sàn gộp nhiều loại hàng (không biết ảnh thuộc sản phẩm nào).
    const named = await this.prisma.product.findMany({
      where: { id: { in: [...new Set([...productOfSlug.values(), ...productOfSku.values()])] } },
      select: { id: true, name: true, variations: { select: { name: true } } },
    });
    const productInfo = new Map(named.filter((p) => typeof p.name === 'string').map((p) => [p.id, p]));

    const rows: { key: string; productId: string; item: ImportExternalReviewItemDto; reviewedAt: Date | null }[] = [];
    const seen = new Set<string>();
    items.forEach((item, index) => {
      const key = externalReviewKey(item.source, item.externalReviewId);
      const skip = (reason: string) => skipped.push({ index, externalReviewId: item.externalReviewId, reason });
      const bySlug = item.productSlug ? productOfSlug.get(item.productSlug) : undefined;
      const bySku = item.sku ? productOfSku.get(item.sku) : undefined;
      if (minCommentLength > 0 && (item.comment ?? '').trim().length < minCommentLength) return skip(`Bình luận ngắn hơn ${minCommentLength} ký tự, chưa đủ "có tâm" để đưa lên trang sản phẩm.`);
      if (!item.productSlug && !item.sku) return skip('Thiếu productSlug hoặc sku.');
      if (item.productSlug && !bySlug) return skip(`Không có sản phẩm "${item.productSlug}".`);
      if (item.sku && !bySku) return skip(`Không có phân loại mã SKU "${item.sku}".`);
      if (bySlug && bySku && bySlug !== bySku) return skip('productSlug và sku thuộc hai sản phẩm khác nhau.');
      // Kiểm khớp TRƯỚC kiểm trùng: bản bị chặn không được "chiếm" mã, bản trùng có confirmProductMatch=true phía sau vẫn nhập được.
      const productId = (bySlug ?? bySku)!;
      const info = productInfo.get(productId);
      if (info && item.confirmProductMatch !== true) {
        // Không có variantLabel thì assessReviewProductMatch không có gì để so và luôn cho qua; tin sàn gộp nhiều sản phẩm sẽ gắn ảnh sai món mà không ai biết.
        if ((item.images ?? []).length > 0 && reviewListingOptions(item.variantLabel).length === 0) {
          return skip(
            `Đánh giá có ảnh nhưng thiếu variantLabel (rỗng hoặc chỉ dấu phân cách) nên không đối chiếu được ảnh với "${info.name}". Thêm variantLabel (các lựa chọn của tin trên sàn) hoặc đối chiếu ảnh với sản phẩm rồi gửi lại với confirmProductMatch=true.`,
          );
        }
        const match = assessReviewProductMatch({ productName: info.name, variationNames: (info.variations ?? []).map((v) => v.name), variantLabel: item.variantLabel });
        if (match.level !== 'ok') {
          const why = match.level === 'multi' ? 'Tin trên sàn gộp nhiều loại hàng' : 'Tin trên sàn có cả hương/loại khác của sản phẩm này';
          return skip(
            `${why} (${match.foreignOptions.slice(0, 4).join(', ')}): ảnh có thể không phải của "${info.name}". Đối chiếu ảnh với sản phẩm rồi gửi lại với confirmProductMatch=true.`,
          );
        }
      }
      if (seen.has(key)) return skip('Trùng mã đánh giá với một dòng trước trong cùng lần nhập.');
      seen.add(key);
      // Mốc tương lai (giờ máy lệch, nhập tay sai) không được đẩy đánh giá lên đầu danh sách mãi.
      const at = item.externalReviewedAt ? new Date(item.externalReviewedAt) : null;
      rows.push({ key, productId, item, reviewedAt: at && at.getTime() < now.getTime() ? at : at ? now : null });
    });
    if (rows.length === 0) return { created: 0, updated: 0, skipped, productsRecomputed: 0, verifiedBuyers: 0 };
    if (opts.askNewShop) {
      const newShops = await unknownShops(this.prisma, rows.map((r) => ({ source: r.item.source, shopName: r.item.sourceShopName })));
      if (newShops.length > 0) return { created: 0, updated: 0, skipped, productsRecomputed: 0, verifiedBuyers: 0, newShops };
    }

    // Mã đơn sàn khớp đơn đã giao (đúng sàn) mới có nhãn "Đã mua". Chỉ truy vấn khi có dòng gửi mã đơn.
    const sns = [...new Set(rows.flatMap((r) => (normalizeMarketplaceOrderSn(r.item.externalOrderSn) ? [normalizeMarketplaceOrderSn(r.item.externalOrderSn)] : [])))];
    const orders = sns.length
      ? await this.prisma.externalOrder.findMany({ where: { marketplaceOrderSn: { in: sns } }, select: { marketplaceOrderSn: true, source: true, channel: true, status: true } })
      : [];
    const ordersBySn = new Map<string, typeof orders>();
    for (const o of orders) {
      const k = normalizeMarketplaceOrderSn(o.marketplaceOrderSn);
      ordersBySn.set(k, [...(ordersBySn.get(k) ?? []), o]);
    }
    const isBought = (item: ImportExternalReviewItemDto): boolean =>
      (ordersBySn.get(normalizeMarketplaceOrderSn(item.externalOrderSn)) ?? []).some((o) => isBoughtMarketplaceOrder(o, item.source));

    return this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.review.findMany({
          where: { externalReviewId: { in: rows.map((r) => r.key) } },
          select: { id: true, externalReviewId: true, productId: true, rating: true, comment: true, imageVersions: true },
        });
        const byKey = new Map(existing.map((e) => [e.externalReviewId, e]));
        // Ảnh admin đã gỡ (chưa khôi phục) không quay lại khi nhập lại cùng đánh giá.
        const removed = await removedImageUrls(tx, existing.map((e) => e.id));
        const touched = new Set<string>();
        let created = 0;
        let updated = 0;
        let verifiedBuyers = 0;
        // Đơn sàn không lưu SKU nên không đối chiếu được đơn có chứa sản phẩm đang đánh giá: mỗi mã đơn chỉ xác nhận MỘT đánh giá trong lô,
        // để dán một mã đơn cho nhiều đánh giá không sinh hàng loạt nhãn "Đã mua".
        const verifiedSn = new Set<string>();
        const notes: Prisma.ReviewImageAssessmentCreateManyInput[] = [];
        const note = (reviewId: string, item: ImportExternalReviewItemDto) =>
          // `imageKey` là VarChar(500): link dài hơn làm hỏng cả lô.
          notes.push(...(item.imageNotes ?? []).filter((n) => n.url.length <= 500).map((n) => ({ reviewId, imageKey: n.url, aiVerdict: n.verdict, aiReason: n.reason, assessedAt: now })));
        for (const { key, productId, item, reviewedAt } of rows) {
          const hasSn = normalizeMarketplaceOrderSn(item.externalOrderSn) !== '';
          const snKey = `${item.source}:${normalizeMarketplaceOrderSn(item.externalOrderSn)}`;
          const bought = hasSn && !verifiedSn.has(snKey) && isBought(item);
          if (bought) verifiedSn.add(snKey);
          if (bought) verifiedBuyers++;
          const content = {
            productId,
            source: item.source,
            sourceShopName: item.sourceShopName,
            externalAuthorName: item.externalAuthorName || null,
            rating: item.rating,
            comment: item.comment || null,
            images: [...new Set(item.images ?? [])],
            variantLabel: item.variantLabel || null,
            externalReviewedAt: reviewedAt,
          };
          const old = byKey.get(key);
          touched.add(productId);
          if (old) {
            touched.add(old.productId);
            const gone = removed.get(old.id);
            let images = gone ? content.images.filter((u) => !gone.has(u)) : content.images;
            // Ảnh người đã bấm "Giữ ảnh" không bị lô nhập (AI lọc) bỏ đi.
            const leaving = item.images === undefined ? [] : (old.imageVersions ?? []).filter((u) => !images.includes(u) && !gone?.has(u));
            if (leaving.length > 0) {
              const approved = await tx.reviewImageAssessment.findMany({ where: { reviewId: old.id, decision: 'APPROVED', imageKey: { in: leaving } }, select: { imageKey: true } });
              images = [...images, ...approved.map((a) => a.imageKey)];
            }
            // Nhập lại mà sao hoặc chữ đổi thì lượt "Hữu ích" của bản cũ không còn đúng (cùng luật với khách tự sửa ở updateOwn): xoá lượt, đếm về 0.
            const contentChanged = typeof old.rating === 'number' && (old.rating !== content.rating || (old.comment ?? '').trim() !== (content.comment ?? '').trim());
            if (contentChanged) await tx.reviewHelpful.deleteMany({ where: { reviewId: old.id } });
            await tx.review.update({
              where: { id: old.id },
              // Lô không gửi `images` thì không biết gì về ảnh: giữ nguyên ảnh đang có.
              data: { ...content, images: item.images === undefined ? undefined : images, ...(contentChanged ? { helpfulCount: 0 } : {}), ...(hasSn ? { isVerified: bought } : {}), ...(reviewedAt ? { createdAt: reviewedAt } : {}) },
            });
            note(old.id, item);
            updated++;
          } else {
            const row = await tx.review.create({
              data: {
                ...content,
                externalReviewId: key,
                userId: null,
                orderId: null,
                isVerified: bought,
                isVisible: true,
                awaitingApproval: false,
                pointsEarned: 0,
                createdAt: reviewedAt ?? now,
              },
            });
            if (item.imageNotes?.length) note(row.id, item);
            created++;
          }
        }
        // Dòng đã có (kể cả đã có người quyết) giữ nguyên.
        if (notes.length > 0) await tx.reviewImageAssessment.createMany({ data: notes, skipDuplicates: true });
        await this.recomputeRatings([...touched], tx);
        return { created, updated, skipped, productsRecomputed: touched.size, verifiedBuyers };
      },
      // Tối đa EXTERNAL_REVIEW_IMPORT_MAX dòng ghi nối tiếp: quá 5 giây mặc định của Prisma khi DB bận.
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  /**
   * Duyệt đánh giá nhập từ sàn: hiện công khai và ghi mốc duyệt (đưa ảnh lên dải Góc Sống Xanh), không thưởng gì vì không có khách. Cùng
   * đối chiếu `mediaKey` dưới khoá dòng như `approve`.
   */
  private async approveExternal(id: string, mediaKey: string): Promise<ApproveResult> {
    return this.prisma.$transaction(async (tx) => {
      const [r] = await tx.$queryRaw<{ productId: string; isVisible: boolean; approvedAt: Date | null; imageVersions: string[]; videoUrl: string | null }[]>`
        SELECT "productId", "isVisible", "approvedAt", "imageVersions", "videoUrl" FROM "reviews" WHERE "id" = ${id} FOR UPDATE`;
      if (!r) throw new NotFoundException('Không tìm thấy đánh giá.');
      if (r.isVisible && r.approvedAt) {
        return { ok: true, isVisible: true, alreadyApproved: true, rewardPoints: 0, rewardSkipped: null } as const;
      }
      if (reviewMediaKey(r.imageVersions, r.videoUrl) !== mediaKey) throw new ConflictException(MEDIA_CHANGED);
      await tx.review.update({ where: { id }, data: { isVisible: true, awaitingApproval: false, approvedAt: new Date() } });
      await this.recomputeRating(r.productId, tx);
      return { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 0, rewardSkipped: 'NOT_ENROLLED' } as const;
    });
  }

  /**
   * Dải "Khách hàng sống xanh cùng TubuTree" (Trang chủ Mini App và web): đánh giá đã duyệt, đang hiện, có ảnh, mới duyệt trước, mỗi sản
   * phẩm một đánh giá, tối đa GREEN_CORNER_MAX_ITEMS. Cờ tắt thì `enabled: false` và không truy vấn gì. Chỉ đọc cột nhẹ (`imageVersions`,
   * không `images`): ảnh base64 đi qua đường dẫn `/reviews/:id/images/0` như danh sách ở trang sản phẩm.
   */
  async greenCorner(): Promise<GreenCornerResponse> {
    const program = await this.program();
    if (!program.enabled) return { enabled: false, items: [] };
    const rows = await this.prisma.review.findMany({
      where: { isVisible: true, approvedAt: { not: null }, imageVersions: { isEmpty: false }, product: channelProductWhere(PUBLIC_PRODUCT_WHERE) },
      orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
      // Lấy dư để còn đủ sau khi bỏ trùng sản phẩm; bảng nhỏ và có chỉ mục approvedAt.
      take: GREEN_CORNER_MAX_ITEMS * 4,
      select: {
        id: true,
        rating: true,
        comment: true,
        imageVersions: true,
        ecoTags: true,
        source: true,
        externalAuthorName: true,
        guestAuthorName: true,
        user: { select: { fullName: true } },
        product: { select: { id: true, slug: true, name: true } },
      },
    });
    // Cùng luật ẩn ảnh với trang sản phẩm: ảnh bị loại không lên Trang chủ; đánh giá không còn ảnh nào hiện được thì nhường chỗ cho đánh giá khác của món.
    const hidden = await hiddenReviewImages(this.prisma, this.config, rows.map((r) => r.id));
    const seen = new Set<string>();
    const items: GreenCornerResponse['items'] = [];
    for (const r of rows) {
      if (seen.has(r.product.id)) continue;
      const shown = r.imageVersions.findIndex((entry) => !hidden.get(r.id)?.has(entry));
      if (shown < 0) continue;
      seen.add(r.product.id);
      items.push({
        id: r.id,
        rating: r.rating,
        comment: clipComment(r.comment),
        image: reviewImageRefFromVersion(r.id, shown, r.imageVersions[shown]!),
        author: reviewAuthorName(r),
        ecoTags: normalizeEcoTags(r.ecoTags),
        product: { slug: r.product.slug, name: r.product.name },
      });
      if (items.length >= GREEN_CORNER_MAX_ITEMS) break;
    }
    return { enabled: true, items };
  }
}
