'use client';

import Link from 'next/link';
import type { BrandCount } from '@tubutree/app-core/api/catalog';
import { hubBrands } from '@tubutree/app-core/browse/hub';
import { avatarInitial, avatarTone } from '@tubutree/app-core/initials-avatar';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { hasBrandChoice } from '@tubutree/app-core/merch/brand-showcase';
import { fallBackToOriginal, sizedImage } from '@/lib/image-src';
import { Section, SectionHeader, Text } from '@/components/mini';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';

const AVATAR = 48;

/** `logoUrl` do API bổ sung sau; API hiện tại chưa trả thì ô lùi về chữ cái đầu. */
export type HubBrand = BrandCount & { logoUrl?: string | null };

export interface BrandGridProps {
  brands: HubBrand[] | undefined;
  onSelect: (brand: string) => void;
}

function InitialsAvatar({ name }: { name: string }) {
  const tone = avatarTone(name);
  return (
    <div
      data-testid="initials-avatar"
      data-initial={avatarInitial(name)}
      className="tubu-initial"
      aria-hidden="true"
      style={{
        width: AVATAR, height: AVATAR, flex: '0 0 auto', borderRadius: '50%', background: tone.background, color: tone.color,
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: Math.round(AVATAR * 0.44), lineHeight: 1,
        fontFamily: 'var(--font-ui)', userSelect: 'none',
      }}
    />
  );
}

/**
 * Lưới logo thương hiệu ở hub (nguồn: apps/miniapp/src/components/catalog/brand-grid.tsx): 4 cột ở điện thoại, một hàng 12 ô ở lg,
 * nhiều sản phẩm trước, tối đa 12; dưới 4 nhãn thì không vẽ gì. Cửa hàng không có ít nhất hai nhãn thật (chỉ "Tubu Tree", `hasBrandChoice`) thì ẩn cả khối (W47).
 */
export function BrandGrid({ brands, onSelect }: BrandGridProps) {
  const list: HubBrand[] = hasBrandChoice(brands) ? hubBrands(brands) : [];
  if (list.length === 0) return null;
  const hrefOf = (b: HubBrand) => browseHref({ ...EMPTY_SEARCH_STATE, brands: [b.brand] });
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
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onSelect(b.brand);
            }}
            style={{
              minHeight: 44, minWidth: 0, padding: '8px 4px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center',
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
            ) : (
              <InitialsAvatar name={b.brand} />
            )}
            <Text variant="caption" data-brand-label="" style={{ fontWeight: 600, maxWidth: '100%', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere', textAlign: 'center' }}>
              {b.brand}
            </Text>
          </Link>
        ))}
      </div>
    </Section>
  );
}
