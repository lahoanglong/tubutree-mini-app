'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '@/lib/core-http';
import { footerBrandHref } from '@/lib/footer-brands';
import { BRAND_RAIL_MAX, brandRailItems, brandRailQuery, type HomeBrand, type HomeBrandRailsData } from '@/lib/home-brands';
import { BRAND_RAIL_CELL, BRAND_RAIL_IMAGE_SIZES } from '@/lib/image-sizes';
import { useHydrated } from '@/lib/use-hydrated';
import { ProductCard, ProductTileSkeleton, ScrollRow, SectionHeader } from '@/components/mini';
import { DeferUntilNear } from './defer-until-near';
import { HomeBlockError } from './home-block-error';

const SCROLL = 'tubu-bleed-rail p-[var(--rail-pad-block)] lg:mx-0 lg:overflow-visible lg:px-0 lg:pb-0 lg:pt-2';
const TRACK = 'm-0 flex w-max min-w-full list-none items-stretch gap-3 p-0 lg:grid lg:w-full lg:grid-cols-6 lg:gap-4';
const CELL = 'flex w-[var(--tile-w-sm)] flex-none lg:w-auto lg:min-w-0';

/** Khung giữ chỗ cao bằng dải thật: dưới lg ô rộng cố định nên là một số; từ lg ô ảnh vuông rộng 1/6 khung nội dung (tối đa 1152). */
const RAIL_HEIGHT = { phone: 298, lgFixed: 170 } as const;
const PLACEHOLDER = {
  ['--rail-wait' as string]: `${RAIL_HEIGHT.phone}px`,
  ['--rail-wait-lg' as string]: `calc(${BRAND_RAIL_CELL} + ${RAIL_HEIGHT.lgFixed}px)`,
};
/** Riêng hàng thẻ dưới md: chiều cao dải trừ tiêu đề (`--section-header-h` 44px). */
const ROW_WAIT = { ['--rail-row-wait' as string]: `${RAIL_HEIGHT.phone - 44}px` };
const PLACEHOLDER_CLASS = 'min-h-[var(--rail-wait)] lg:min-h-[var(--rail-wait-lg)]';

/** Dựng dải khi còn cách khung nhìn một phần tư màn: nhiều dải liền nhau, dựng sớm hơn thì màn đầu gánh hàng trăm nút khách chưa thấy. */
const NEAR = '25% 0%';

/** Số dải (kể cả dải đầu) có chỗ sẵn khi vừa mở trang; phần còn lại thêm chỗ ngay lúc khách bắt đầu cuộn, khi chỗ đó còn ở dưới màn. */
const RAILS_AT_OPEN = 3;
const NO_FLASH: ReadonlySet<string> = new Set();
const FIRST_MOVE = ['touchstart', 'wheel', 'keydown', 'scroll'] as const;

function useAllRails(): boolean {
  // Mở lại Trang chủ trong app (đã hydrate từ trước): đủ dải ngay để khôi phục đúng vị trí cuộn.
  const hydrated = useHydrated();
  const [all, setAll] = useState(hydrated);
  useEffect(() => {
    if (all) return;
    const show = () => setAll(true);
    if (window.scrollY > 0) {
      show();
      return;
    }
    for (const type of FIRST_MOVE) window.addEventListener(type, show, { passive: true, once: true });
    return () => {
      for (const type of FIRST_MOVE) window.removeEventListener(type, show);
    };
  }, [all]);
  return all;
}

export interface HomeBrandRailsProps {
  data: HomeBrandRailsData;
  /** Món đang ở dải Giá sốc phía trên. */
  flashSlugs: ReadonlySet<string>;
  /** Số thẻ đầu của dải đầu tải ảnh ngay; 0 khi phía trên đã có dải Giá sốc. */
  priorityCount: number;
  /** Chen ngay sau dải Fuwa3e (không có thì sau dải đầu). */
  after?: ReactNode;
}

/**
 * Bán chạy nhất của từng thương hiệu: mỗi thương hiệu một dải có tên và lối "Xem tất cả" tới trang của thương hiệu. Dải đầu nằm trong HTML máy chủ,
 * các dải sau là khung giữ chỗ đúng chiều cao và chỉ tải khi khách cuộn gần tới.
 */
export function HomeBrandRails({ data, flashSlugs, priorityCount, after }: HomeBrandRailsProps) {
  const all = useAllRails();
  const hydrated = useHydrated();
  const [reopened] = useState(hydrated);
  const [first, ...others] = data.brands;
  if (!first) return null;
  const afterSlug = data.brands.find((b) => b.slug === 'fuwa3e')?.slug ?? first.slug;
  return (
    <div className="grid grid-cols-1 gap-[var(--space-block)]">
      <BrandRail brand={first} initial={data.lead} flashSlugs={flashSlugs} priorityCount={priorityCount} reopened={reopened} />
      {afterSlug === first.slug && after}
      {others.map((brand, i) => (
        <Fragment key={brand.slug}>
          {/* Dải chưa có chỗ vẫn nằm trong cây (ẩn): gắn mới sau hydrate thì `DeferUntilNear` dựng ngay, tất cả các dải cùng tải một lúc. */}
          <div hidden={!all && i >= RAILS_AT_OPEN - 1} className="min-w-0 empty:hidden">
            <DeferUntilNear placeholderStyle={PLACEHOLDER} placeholderClassName={PLACEHOLDER_CLASS} rootMargin={NEAR}>
              <BrandRail brand={brand} flashSlugs={flashSlugs} reopened={reopened} />
            </DeferUntilNear>
          </div>
          {afterSlug === brand.slug && after}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * Slug các món ở mọi dải thương hiệu, để lưới Gợi ý bên dưới không lặp lại; `null` khi còn dải chưa tải xong. Dải cuối dựng muộn hơn lưới (`NEAR` hẹp
 * hơn), nên hook tự hỏi dải còn thiếu bằng đúng khoá query của dải: khách cuộn tới dải thì dải dùng lại. Chốt một lần, vì đọc lại khi dải làm mới sẽ
 * xáo lưới dưới tay khách; tính cả món sẽ quay về dải khi hết Giá sốc. Dải lỗi hẳn thì bỏ qua.
 */
export function useRailSlugs(brands: readonly HomeBrand[], flashSlugs: ReadonlySet<string>): ReadonlySet<string> | null {
  const [slugs, setSlugs] = useState<ReadonlySet<string> | null>(null);
  const rails = useQueries({ queries: brands.map((b) => ({ ...brandRailQuery(coreHttp, b.name), staleTime: Infinity, enabled: slugs === null })) });
  if (slugs === null && !rails.some((q) => q.isPending)) {
    setSlugs(new Set(rails.flatMap((q) => [flashSlugs, NO_FLASH].flatMap((flash) => brandRailItems(q.data ?? [], flash).map((p) => p.slug)))));
  }
  return slugs;
}

function BrandRail({ brand, initial, flashSlugs, priorityCount = 0, reopened }: { brand: HomeBrand; initial?: ProductCardData[]; flashSlugs: ReadonlySet<string>; priorityCount?: number; reopened: boolean }) {
  const q = useQuery({ ...brandRailQuery(coreHttp, brand.name), staleTime: 60_000, ...(initial ? { initialData: initial } : {}) });
  const items = useMemo(() => brandRailItems(q.data ?? [], flashSlugs), [q.data, flashSlugs]);
  const shelfId = `brand-${brand.slug}`.slice(0, 40);
  if (q.isError && !q.data) {
    return <HomeBlockError title={brand.name} error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  }
  if (!q.isPending && items.length === 0) return null;
  return (
    <section aria-label={brand.name} data-testid="home-brand-rail" data-brand={brand.slug} className="min-w-0">
      <SectionHeader title={brand.name} subtitle={fillCopy('rank.title')} action={{ to: footerBrandHref(brand.slug) }} />
      <OffscreenRow skipNow={reopened}>
        <ScrollRow label={`${brand.name}, vuốt ngang để xem thêm`} arrows className={SCROLL}>
          {q.isPending ? (
            <div aria-hidden="true" className={TRACK}>
              {Array.from({ length: BRAND_RAIL_MAX }, (_, i) => (
                <div key={i} className={CELL}>
                  <div className="min-w-0 flex-1">
                    <ProductTileSkeleton variant="rank" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <ul role="list" className={TRACK}>
              {items.map((p, i) => (
                <li key={p.id} className={CELL}>
                  <div className="min-w-0 flex-1">
                    <ProductCard product={p} variant="rank" priority={i < priorityCount} imageSizes={BRAND_RAIL_IMAGE_SIZES} shelf={shelfId} position={i + 1} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ScrollRow>
      </OffscreenRow>
    </section>
  );
}

/**
 * Hàng thẻ không được vẽ khi ở ngoài màn hình (`.tubu-rail-offscreen`). Mở lại Trang chủ trong app thì mọi dải dựng một lượt nên áp ngay (`skipNow`). Lần mở đầu chỉ áp
 * sau khi hàng đã vào rồi rời màn: Safari không tải ảnh lazy trong hàng đang bị bỏ qua, áp sớm thì khách cuộn tới mới bắt đầu tải ảnh; áp lúc hàng còn trên màn thì
 * hàng trống một khung hình (CLS 0,3 mỗi dải) và cú vuốt ngang đang trôi bị dừng.
 */
function OffscreenRow({ skipNow, children }: { skipNow: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [skip, setSkip] = useState(skipNow);
  useEffect(() => {
    const el = ref.current;
    if (skip || !el || typeof IntersectionObserver === 'undefined') return;
    let seen = false;
    const io = new IntersectionObserver((entries) => {
      const onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
      seen ||= entries.some((e) => e.isIntersecting);
      if (onScreen || !seen) return;
      io.disconnect();
      setSkip(true);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [skip]);
  return (
    <div ref={ref} data-rail-row className={skip ? 'tubu-rail-offscreen' : undefined} style={ROW_WAIT}>
      {children}
    </div>
  );
}
