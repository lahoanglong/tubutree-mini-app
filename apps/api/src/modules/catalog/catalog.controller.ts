import { BadRequestException, Controller, Get, Header, Inject, NotFoundException, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { VIEWED_PICKS_SLUGS_MAX, withProductCopyFallback, type JwtPayload } from '@tubutree/shared-types';
import { SwrCache, stableQueryKey } from '../../common/cache/swr-cache';
import { channelCacheKey } from '../../common/client-channel';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache, markPrivateResponse } from '../../common/decorators/public-cache.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { CatalogService } from './catalog.service';
import { MiniappHiddenService } from './miniapp-hidden.service';
import { ProductCompareService } from './product-compare.service';
import { toPublicProductDetail } from './catalog-public';
import { parseEcoQuizAnswers } from './eco-home-quiz';
import { BrandProductsQuery } from './dto/brand-products-query.dto';
import { ForYouQuery } from './dto/for-you-query.dto';
import { ProductQuery } from './dto/product-query.dto';
import { DiscoverQuery, SuggestQuery } from './dto/suggest-query.dto';
import { ViewedPicksQuery } from './dto/viewed-picks-query.dto';
import { normalizeViewedSlugs } from './viewed-picks';
import { SearchPopularService } from './search-popular.service';

// Không còn @Public() ở class — mỗi route public tự khai báo, để route
// /products/for-you (cá nhân hoá) bắt buộc JWT theo JwtAuthGuard mặc định.
type PublicDetail = ReturnType<typeof toPublicProductDetail>;

/**
 * Trang sản phẩm và danh sách sản phẩm công khai trong RAM (SwrCache): tươi 10 giây, dùng tạm tới 30 giây trong lúc dựng lại ở
 * nền, khớp `PUBLIC_CACHE.CATALOG` (15/30 giây). Giá/tồn hiển thị cũ tối đa vài chục giây; đặt hàng luôn kiểm lại giá, tồn và suất
 * Giờ vàng trong giao dịch nên bản cũ không bán được thứ đã hết. Khoá kèm kênh (`channelCacheKey`) vì Mini App có thể ẩn nhóm hàng.
 */
const PUBLIC_READ_FRESH_MS = 10_000;
const PUBLIC_READ_STALE_MS = 30_000;

/** Bản công khai của một trang sản phẩm thuộc khu chưa mở: không bao giờ vào cache chung (xem `detail`). */
class InternalPreviewOnly extends NotFoundException {}

@Controller()
export class CatalogController {
  private readonly detailCache = new SwrCache<PublicDetail>({
    name: 'pdp',
    freshMs: PUBLIC_READ_FRESH_MS,
    staleMs: PUBLIC_READ_STALE_MS,
    maxEntries: 400,
  });
  private readonly listCache = new SwrCache<Awaited<ReturnType<CatalogService['list']>>>({
    name: 'products',
    freshMs: PUBLIC_READ_FRESH_MS,
    staleMs: PUBLIC_READ_STALE_MS,
    maxEntries: 400,
  });

  /** Gợi ý theo món vừa xem: khoá là chuỗi slug nên ít lặp hơn danh sách; trần mục giữ RAM có hạn khi nhiều khách xem khác nhau. */
  private readonly viewedPicksCache = new SwrCache<Awaited<ReturnType<CatalogService['viewedPicks']>>>({
    name: 'viewed-picks',
    freshMs: PUBLIC_READ_FRESH_MS,
    staleMs: PUBLIC_READ_STALE_MS,
    maxEntries: 1000,
  });

  private readonly miniappHiddenCache = new SwrCache<Awaited<ReturnType<MiniappHiddenService['list']>>>({
    name: 'miniapp-hidden',
    freshMs: PUBLIC_READ_FRESH_MS,
    staleMs: PUBLIC_READ_STALE_MS,
    maxEntries: 1,
  });

  constructor(private readonly catalog: CatalogService) {
    // Admin lưu kệ đổi thứ tự danh sách ngay: bỏ bản đã nhớ như khối Trang chủ. Spec dựng controller với service giả không có hàm này.
    if (typeof catalog.onMerchShelvesChanged === 'function') {
      catalog.onMerchShelvesChanged(() => {
        this.listCache.invalidate();
        this.detailCache.invalidate();
        this.viewedPicksCache.invalidate();
      });
    }
  }

  // Tiêm qua thuộc tính để chữ ký constructor giữ một tham số: nhiều spec dựng controller trực tiếp chỉ với CatalogService.
  @Inject(ProductCompareService) private readonly productCompare!: ProductCompareService;
  @Inject(SearchPopularService) private readonly searchPopular!: SearchPopularService;
  @Inject(MiniappHiddenService) private readonly miniappHidden!: MiniappHiddenService;

  // Thử nghiệm nội bộ khu Thực phẩm và Hoa: bắt buộc đăng nhập (JwtAuthGuard mặc định), theo người xem nên KHÔNG cache chung.
  @Header('Cache-Control', 'private, no-store')
  @Get('zones/internal-preview')
  internalPreview(@CurrentUser() user: JwtPayload) {
    return this.catalog.internalPreviewStatus(user);
  }

  @Header('Cache-Control', 'private, no-store')
  @Get('zones/internal-preview/:zone/products')
  internalPreviewProducts(@CurrentUser() user: JwtPayload, @Param('zone') zone: string, @Query() query: ProductQuery) {
    return this.catalog.internalPreviewProducts(user, zone, query);
  }

  @Public()
  @PublicCache('CATALOG')
  @Get('products')
  list(@Query() query: ProductQuery) {
    return this.listCache.get(`${channelCacheKey()}|${stableQueryKey(query)}`, () => this.catalog.list(query));
  }

  // Đặt TRƯỚC ':slug' để không bị route param nuốt mất "facets".
  @Public()
  @PublicCache('CATALOG')
  @Get('products/facets')
  facets() {
    return this.catalog.facets();
  }

  // Giống nhau cho mọi khách và mọi kênh nên một khoá cache. Đặt TRƯỚC ':slug'.
  @Public()
  @PublicCache('CATALOG')
  @Get('products/miniapp-hidden')
  miniappHiddenProducts() {
    return this.miniappHiddenCache.get('all', () => this.miniappHidden.list());
  }

  // Cần đăng nhập — gợi ý cá nhân hoá theo lịch sử mua + nhãn theo dõi (Feed "Dành cho bạn").
  // Đặt TRƯỚC ':slug' để không bị route param nuốt mất "for-you".
  @Get('products/for-you')
  forYou(@CurrentUser('sub') userId: string, @Query() query: ForYouQuery = {}) {
    return this.catalog.getForYou(userId, query.seed ? { seed: query.seed } : {});
  }

  // Công khai: chỉ nhận slug món đã xem (lịch sử nằm trên máy khách, không mã khách) nên cache chung theo kênh + chuỗi slug. Đặt TRƯỚC ':slug'.
  @Public()
  @PublicCache('CATALOG')
  @Get('products/viewed-picks')
  viewedPicks(@Query() query: ViewedPicksQuery) {
    const key = normalizeViewedSlugs(query.slugs, VIEWED_PICKS_SLUGS_MAX).join(',');
    if (key === '') return [];
    return this.viewedPicksCache.get(`${channelCacheKey()}|${key}`, () => this.catalog.viewedPicks(key));
  }

  /** Đọc cả danh mục nên giữ lâu hơn danh sách thường; web còn nhớ thêm 15 phút. */
  private readonly merchantFeedCache = new SwrCache<Awaited<ReturnType<CatalogService['merchantFeed']>>>({
    name: 'merchant-feed',
    freshMs: 60_000,
    staleMs: 5 * 60_000,
    maxEntries: 2,
  });

  // Nguồn feed quảng cáo mua sắm (web dựng XML ở /feed/san-pham.xml). Cờ xét trước cache nên tắt là 404 ngay. Đặt TRƯỚC ':slug'.
  @Public()
  @PublicCache('CATALOG')
  @Get('products/merchant-feed')
  async merchantFeed() {
    if (!(await this.catalog.merchantFeedEnabled())) throw new NotFoundException('Không tìm thấy');
    return this.merchantFeedCache.get(channelCacheKey(), () => this.catalog.merchantFeed());
  }

  // Đọc người xem nếu có Bearer hợp lệ (thiếu/sai vẫn là khách): hàng khu Thực phẩm/Hoa đang đóng chỉ mở cho người thử nghiệm nội bộ, và bản đó không được cache chung.
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @PublicCache('CATALOG')
  @Get('products/:slug')
  async detail(@Param('slug') slug: string, @CurrentUser() user?: JwtPayload, @Res({ passthrough: true }) res?: Response) {
    // Bản công khai (người xem null) giống nhau cho mọi khách, kể cả khách đã đăng nhập, nên đi cache chung. Người xem chỉ đổi kết quả
    // ở hàng khu chưa mở: bản công khai báo 404, khi đó người đăng nhập đi tiếp đường riêng không cache để người thử nghiệm xem được.
    try {
      return await this.detailCache.get(`${channelCacheKey()}|${slug}`, async () => {
        const product = await this.catalog.getBySlug(slug, { viewer: null });
        if ('internalPreviewOnly' in product && product.internalPreviewOnly) throw new InternalPreviewOnly('Không tìm thấy sản phẩm.');
        return this.toDetail(product);
      });
    } catch (err) {
      if (!(err instanceof NotFoundException) || !user) throw err;
    }
    const product = await this.catalog.getBySlug(slug, { viewer: user });
    if ('internalPreviewOnly' in product && product.internalPreviewOnly && res) markPrivateResponse(res);
    return this.toDetail(product);
  }

  // Chữ dự phòng (mô tả/thành phần cho slug trong bảng) gắn ở máy chủ: Mini App không còn mang bảng 14 KB này trong gói (giá trị trong DB vẫn thắng).
  private toDetail(product: Awaited<ReturnType<CatalogService['getBySlug']>>): PublicDetail {
    return withProductCopyFallback(toPublicProductDetail(product) as Parameters<typeof withProductCopyFallback>[0]) as PublicDetail;
  }

  /** Bài hỏi "Chọn đồ sạch cho nhà bạn": chỉ 8 bộ câu trả lời mỗi kênh, nên trần nhỏ và không phụ thuộc người xem. */
  private readonly ecoQuizCache = new SwrCache<Awaited<ReturnType<CatalogService['ecoHomeQuiz']>>>({
    name: 'eco-home-quiz',
    freshMs: PUBLIC_READ_FRESH_MS,
    staleMs: PUBLIC_READ_STALE_MS,
    maxEntries: 32,
  });

  @Public()
  @PublicCache('CATALOG')
  @Get('eco-home-quiz')
  ecoHomeQuiz(@Query('kids') kids?: unknown, @Query('skin') skin?: unknown, @Query('cook') cook?: unknown) {
    const answers = parseEcoQuizAnswers({ kids, skin, cook });
    if (!answers) throw new BadRequestException('Cần trả lời đủ 3 câu.');
    const key = `${channelCacheKey()}|${Number(answers.kids)}${Number(answers.skin)}${Number(answers.cook)}`;
    return this.ecoQuizCache.get(key, () => this.catalog.ecoHomeQuiz(answers));
  }

  @Public()
  @PublicCache('CATALOG')
  @Get('products/:slug/related')
  related(@Param('slug') slug: string) {
    return this.catalog.related(slug);
  }

  @Public()
  @PublicCache('CATALOG')
  @Get('products/:slug/bought-together')
  boughtTogether(@Param('slug') slug: string, @Query('fill') fill?: string) {
    return this.catalog.boughtTogether(slug, fill === '1');
  }

  // Cờ `catalog.pdp_compare_enabled` tắt thì 404; hai app coi lỗi nào cũng là "không có bảng" và ẩn khối.
  @Public()
  @PublicCache('CATALOG')
  @Get('products/:slug/compare')
  compare(@Param('slug') slug: string) {
    return this.productCompare.compare(slug);
  }

  // Trang thương hiệu phân trang thật. Đặt ở đây (không ở BrandController) để dùng chung cách xếp và dựng thẻ của /products;
  // đường dẫn vẫn nằm dưới /brand.
  @Public()
  @PublicCache('CATALOG')
  @Get('brand/public/:slug/products')
  brandProducts(@Param('slug') slug: string, @Query() query: BrandProductsQuery) {
    return this.catalog.listBrandProducts(slug, query);
  }

  @Public()
  @PublicCache('STATIC')
  @Get('brands')
  brands() {
    return this.catalog.brands();
  }

  @Public()
  @PublicCache('STATIC')
  @Get('categories')
  categories(@Query('flat') flat?: string) {
    // Mặc định là cây cho trang mua sắm; `?flat=1` là danh sách phẳng cho bộ chọn danh mục (admin, gian hàng CTV),
    // nơi danh mục con phải chọn được như danh mục gốc.
    return flat === '1' || flat === 'true' ? this.catalog.categoriesFlat() : this.catalog.categories();
  }

  @Public()
  @Get('search/suggest')
  suggest(@Query() query: SuggestQuery) {
    return query.meta === '1' ? this.catalog.suggestWithMeta(query.q ?? '') : this.catalog.suggest(query.q ?? '');
  }

  // Kệ liên khu trên lưới kết quả tìm (Hoa, Thực phẩm, Hộp quà xanh). Không có PublicCache: kết quả khác nhau theo kênh (Mini ẩn nhóm hàng hạn chế),
  // service tự đệm 30 giây theo kênh + từ khoá. Cờ `catalog.discover_search_enabled` tắt thì `{ intent: null, rails: [] }`.
  @Public()
  @Get('search/discover')
  discover(@Query() query: DiscoverQuery) {
    return this.catalog.discover(query.q ?? '');
  }

  // Cờ `catalog.search_popular_enabled` tắt thì `{ terms: [] }`: hai app không vẽ hàng chip, không cần đọc cấu hình công khai.
  @Public()
  @PublicCache('STATIC')
  @Get('search/popular')
  popular() {
    return this.searchPopular.popular();
  }
}
