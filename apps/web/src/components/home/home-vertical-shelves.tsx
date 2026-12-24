'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchProducts, type ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { coreHttp } from '@/lib/core-http';
import { ProductCard, ProductTileSkeleton, ScrollRow, SectionHeader } from '@/components/mini';
import { RANK_SHELF_IMAGE_SIZES } from '@/lib/image-sizes';
import { HOME_SHELF_MAX, verticalShelves, type VerticalShelfSpec } from '@/lib/home-vertical-shelves';
import { useHydrated } from '@/lib/use-hydrated';
import { usePublicConfig } from '@/lib/use-public-config';
import { serverNow } from '@tubutree/app-core/server-clock';

// Cùng số đo kệ lướt ngang của kệ Bán chạy (best-seller-rail.tsx): từ lg thành lưới 5 cột, không cuộn ngang.
const SHELF_SCROLL = 'tubu-bleed-rail p-[var(--rail-pad-block)] lg:mx-0 lg:overflow-visible lg:p-0';
const SHELF_TRACK = 'm-0 flex w-max min-w-full list-none items-stretch gap-3 p-0 lg:grid lg:w-full lg:grid-cols-5 lg:gap-4';
const SHELF_CELL = 'flex w-[var(--tile-w-sm)] flex-none lg:w-auto lg:min-w-0';
const SKELETON_COUNT = 5;

/**
 * Các kệ lướt ngang theo mảng (Thực phẩm, Hoa tươi, Enzyme) đứng trước lưới Gợi ý: mỗi kệ tối đa `HOME_SHELF_MAX` món và nút "Xem tất cả" tới trang của mảng.
 * Kệ rỗng hay lỗi tải thì không vẽ gì (không để tiêu đề trên khoảng trống, không làm hỏng kệ khác). Khu tắt cờ thì kệ không có trong danh sách nên không gọi mạng.
 */
export function HomeVerticalShelves() {
  const cfg = usePublicConfig();
  const hydrated = useHydrated();
  const specs = verticalShelves(cfg, hydrated ? new Date(serverNow()) : null);
  return (
    <>
      {specs.map((s) => (
        <VerticalShelf key={s.id} spec={s} />
      ))}
    </>
  );
}

function VerticalShelf({ spec }: { spec: VerticalShelfSpec }) {
  const q = useQuery({
    queryKey: ['home-vertical-shelf', spec.id, spec.query],
    queryFn: () => fetchProducts(coreHttp, spec.query),
    staleTime: 60_000,
    retry: false,
  });
  const items: ProductCardData[] = (q.data?.data ?? []).filter((p) => p.inStock !== false).slice(0, HOME_SHELF_MAX);
  if (!q.isLoading && items.length === 0) return null;
  return (
    <section aria-label={spec.title} data-testid="home-vertical-shelf" data-shelf={spec.id} style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title={spec.title} subtitle={spec.note} action={{ to: spec.seeAll }} />
      <ScrollRow label={`${spec.title}, vuốt ngang để xem thêm`} arrows className={SHELF_SCROLL}>
        {q.isLoading ? (
          <div aria-hidden="true" className={SHELF_TRACK}>
            {Array.from({ length: SKELETON_COUNT }, (_, i) => (
              <div key={i} className={SHELF_CELL}>
                <div className="min-w-0 flex-1">
                  <ProductTileSkeleton variant="rank" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <ul role="list" className={SHELF_TRACK}>
            {items.map((p, i) => (
              <li key={p.id} className={SHELF_CELL}>
                <div className="min-w-0 flex-1">
                  <ProductCard product={p} variant="rank" imageSizes={RANK_SHELF_IMAGE_SIZES} shelf={`home.${spec.id}`} position={i + 1} note={spec.cardNote} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </ScrollRow>
    </section>
  );
}
