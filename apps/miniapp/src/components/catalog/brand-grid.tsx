import { hubBrands } from '@tubutree/app-core/browse/hub';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { BrandCount } from '@tubutree/app-core/api/catalog';
import { hasBrandChoice } from '@tubutree/app-core/merch/brand-showcase';
import { haptic } from '../../utils/haptic';
import { InitialsAvatar } from '../ui/initials-avatar';
import { Section } from '../ui/section';
import { SectionHeader } from '../ui/section-header';
import { Text } from '../ui/text';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { sizedImage } from '../../utils/image-src';

const AVATAR = 48;

/** Thiếu `logoUrl` (nhãn chưa có logo hoặc API cũ) thì ô lùi về chữ cái đầu. */
export type HubBrand = BrandCount;

export interface BrandGridProps {
  brands: HubBrand[] | undefined;
  onSelect: (brand: string) => void;
}

/**
 * Lưới logo thương hiệu ở hub: 4 cột, nhiều sản phẩm trước, tối đa 12 (3 hàng); dưới 4 nhãn thì không vẽ gì. Cửa hàng không có ít nhất hai nhãn thật
 * (chỉ "Tubu Tree", `hasBrandChoice`) thì ẩn cả khối (W47): không vẽ một lựa chọn duy nhất hay nhãn dựng tạm.
 */
export function BrandGrid({ brands, onSelect }: BrandGridProps) {
  const list: HubBrand[] = hasBrandChoice(brands) ? hubBrands(brands) : [];
  if (list.length === 0) return null;
  const title = fillCopy('browse.brands');
  return (
    <Section id="browse-brands" label={title}>
      <div style={{ padding: '0 16px' }}>
        <SectionHeader title={title} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
          {list.map((b) => (
            <button
              key={b.brand}
              type="button"
              className="tubu-press"
              aria-label={fillCopy('browse.brandSpoken', { name: b.brand })}
              onClick={() => {
                haptic('light');
                onSelect(b.brand);
              }}
              style={{
                minHeight: 44,
                minWidth: 0,
                padding: '8px 4px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                fontFamily: 'inherit',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {b.logoUrl ? (
                <img
                  src={sizedImage(b.logoUrl, AVATAR).src}
                  alt=""
                  width={AVATAR}
                  height={AVATAR}
                  loading="lazy"
                  style={{ width: AVATAR, height: AVATAR, flex: '0 0 auto', borderRadius: '50%', objectFit: 'cover', background: 'var(--color-bg-media)' }}
                  onError={hideBrokenImage}
                />
              ) : (
                <InitialsAvatar name={b.brand} size={AVATAR} />
              )}
              <Text
                variant="caption"
                data-brand-label=""
                style={{ fontWeight: 600, maxWidth: '100%', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere', textAlign: 'center' }}
              >
                {b.brand}
              </Text>
            </button>
          ))}
        </div>
      </div>
    </Section>
  );
}
