'use client';

import Link from 'next/link';
import type { BrandCount } from '@tubutree/app-core/api/catalog';
import { hubBrands } from '@tubutree/app-core/browse/hub';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { hasBrandChoice } from '@tubutree/app-core/merch/brand-showcase';
import { fallBackToOriginal, sizedImage } from '@/lib/image-src';
import { Section, SectionHeader, Text } from '@/components/mini';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';

const AVATAR = 48;

/** Chip tên cho thương hiệu chưa có logo: chiếm cả ô, cao tối thiểu 44px, tên dài xuống tối đa hai dòng như nhãn dưới logo. */
const CHIP_MIN_HEIGHT = 44;
const CHIP_STYLE = {
  width: '100%', minHeight: CHIP_MIN_HEIGHT, boxSizing: 'border-box', padding: 'var(--space-stack-xs)', display: 'flex', alignItems: 'center', justifyContent: 'center',
  textAlign: 'center', borderRadius: 'var(--radius-card)', background: 'var(--color-bg-subtle)', color: 'var(--color-text-primary)',
} as const;

/** `logoUrl` do API bổ sung sau; API hiện tại chưa trả thì ô lùi về chip ghi tên thương hiệu (không dùng vòng tròn chữ cái: trông như nội dung giữ chỗ). */
export type HubBrand = BrandCount & { logoUrl?: string | null };

export interface BrandGridProps {
  brands: HubBrand[] | undefined;
  onSelect: (brand: string) => void;
}

function BrandLabel({ name }: { name: string }) {
  return (
    <Text variant="caption" data-brand-label="" style={{ fontWeight: 600, maxWidth: '100%', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere', textAlign: 'center' }}>
      {name}
    </Text>
  );
}

/**
 * Lưới logo thương hiệu ở hub (nguồn: apps/miniapp/src/components/catalog/brand-grid.tsx): 4 cột ở điện thoại, một hàng 12 ô ở lg,
 * nhiều sản phẩm trước, tối đa 12; dưới 4 nhãn thì không vẽ gì. Cửa hàng không có ít nhất hai nhãn thật (chỉ "Tubu Tree", `hasBrandChoice`) thì ẩn cả khối (W47).
 */
export function BrandGrid({ brands, onSelect }: BrandGridProps) {
  const list: HubBrand[] = hasBrandChoice(brands) ? hubBrands(brands) : [];
  if (list.length === 0) return null;
  const hrefOf = (b: HubBrand) => (b.slug ? `/brand/${encodeURIComponent(b.slug)}` : browseHref({ ...EMPTY_SEARCH_STATE, brands: [b.brand] }));
  const title = fillCopy('browse.brands');
  return (
    <Section id="browse-brands" label={title}>
      <SectionHeader title={title} />
      <div className="grid grid-cols-4 gap-2 md:grid-cols-6 lg:grid-cols-12">
        {list.map((b) => (
          // Liên kết thật để công cụ tìm kiếm đi theo được; chạm/nhấp trái thường vẫn lọc tại chỗ (không tải lại trang), còn Ctrl/Cmd/chuột giữa mở tab mới như mọi liên kết.
          <Link
            key={b.brand}
            href={hrefOf(b)}
            className="tubu-press"
            aria-label={fillCopy('browse.brandSpoken', { name: b.brand })}
            onClick={(e) => {
              if (b.slug || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onSelect(b.brand);
            }}
            style={{
              // Chip chữ cần cả bề ngang ô (84px ở 390); ô có logo giữ lề để nhãn dưới ảnh không chạm nhau.
              minHeight: 44, minWidth: 0, padding: b.logoUrl ? '8px 4px' : 'var(--space-stack-sm) 0', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center',
              gap: 6, fontFamily: 'inherit', background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit', textDecoration: 'none',
            }}
          >
            {b.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={sizedImage(b.logoUrl, AVATAR).src}
                onError={fallBackToOriginal(b.logoUrl)}
                alt=""
                width={AVATAR}
                height={AVATAR}
                loading="lazy"
                style={{ width: AVATAR, height: AVATAR, flex: '0 0 auto', borderRadius: '50%', objectFit: 'cover', background: 'var(--color-bg-media)' }}
              />
            ) : null}
            {b.logoUrl ? <BrandLabel name={b.brand} /> : <span data-testid="brand-chip" style={CHIP_STYLE}><BrandLabel name={b.brand} /></span>}
          </Link>
        ))}
      </div>
    </Section>
  );
}
