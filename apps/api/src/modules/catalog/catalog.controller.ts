import { Controller, Get, Header, Inject, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { withProductCopyFallback, type JwtPayload } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache, markPrivateResponse } from '../../common/decorators/public-cache.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { CatalogService } from './catalog.service';
import { ProductCompareService } from './product-compare.service';
import { toPublicProductDetail } from './catalog-public';
import { BrandProductsQuery } from './dto/brand-products-query.dto';
import { ForYouQuery } from './dto/for-you-query.dto';
import { ProductQuery } from './dto/product-query.dto';
import { SuggestQuery } from './dto/suggest-query.dto';
import { SearchPopularService } from './search-popular.service';

// Không còn @Public() ở class — mỗi route public tự khai báo, để route
// /products/for-you (cá nhân hoá) bắt buộc JWT theo JwtAuthGuard mặc định.
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  // Tiêm qua thuộc tính để chữ ký constructor giữ một tham số: nhiều spec dựng controller trực tiếp chỉ với CatalogService.
  @Inject(ProductCompareService) private readonly productCompare!: ProductCompareService;
  @Inject(SearchPopularService) private readonly searchPopular!: SearchPopularService;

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
    return this.catalog.list(query);
  }

  // Đặt TRƯỚC ':slug' để không bị route param nuốt mất "facets".
  @Public()
  @PublicCache('CATALOG')
  @Get('products/facets')
  facets() {
    return this.catalog.facets();
  }

  // Cần đăng nhập — gợi ý cá nhân hoá theo lịch sử mua + nhãn theo dõi (Feed "Dành cho bạn").
  // Đặt TRƯỚC ':slug' để không bị route param nuốt mất "for-you".
  @Get('products/for-you')
  forYou(@CurrentUser('sub') userId: string, @Query() query: ForYouQuery = {}) {
    return this.catalog.getForYou(userId, query.seed ? { seed: query.seed } : {});
  }

  // Đọc người xem nếu có Bearer hợp lệ (thiếu/sai vẫn là khách): hàng khu Thực phẩm/Hoa đang đóng chỉ mở cho người thử nghiệm nội bộ, và bản đó không được cache chung.
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @PublicCache('CATALOG')
  @Get('products/:slug')
  async detail(@Param('slug') slug: string, @CurrentUser() user?: JwtPayload, @Res({ passthrough: true }) res?: Response) {
    const product = await this.catalog.getBySlug(slug, { viewer: user ?? null });
    if ('internalPreviewOnly' in product && product.internalPreviewOnly && res) markPrivateResponse(res);
    // Chữ dự phòng (mô tả/thành phần cho slug trong bảng) gắn ở máy chủ: Mini App không còn mang bảng 14 KB này trong gói (giá trị trong DB vẫn thắng).
    return withProductCopyFallback(toPublicProductDetail(product) as Parameters<typeof withProductCopyFallback>[0]) as ReturnType<typeof toPublicProductDetail>;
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

  // Cờ `catalog.search_popular_enabled` tắt thì `{ terms: [] }`: hai app không vẽ hàng chip, không cần đọc cấu hình công khai.
  @Public()
  @PublicCache('STATIC')
  @Get('search/popular')
  popular() {
    return this.searchPopular.popular();
  }
}
