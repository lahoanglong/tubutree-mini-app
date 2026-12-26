import { useNavigate } from 'zmp-ui';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { fillTileCopy } from '@tubutree/app-core/commerce/tile-copy';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { unitOfName } from '@tubutree/app-core/zone-market';
import { Badge } from './badge';
import { formatVnd } from '../../utils/format';
import { haptic } from '../../utils/haptic';
import { ProductImage } from './product-image';
import { Text } from './text';

/** Thẻ sản phẩm kiểu chợ của gian hàng khu (TB-84): ảnh vuông 1:1 hiện trọn, tên tối đa 2 dòng, giá kèm đơn vị khi tên có. Nằm trong ui/ vì thẻ sản phẩm chỉ dựng ở đây. */
export function ZoneMarketCard({ product, badge }: { product: ProductCard; badge?: string | null }) {
  const navigate = useNavigate();
  const price = product.salePrice != null && product.salePrice > 0 && product.salePrice < product.basePrice ? product.salePrice : product.basePrice;
  const unit = unitOfName(product.name);
  const priceText = formatVnd(price);
  const soldOut = product.inStock === false;
  const label = soldOut ? fillTileCopy('stock.out') : product.preorder === true ? fillTileCopy('badge.preorder') : null;
  return (
    <li style={{ minWidth: 0 }}>
      <button
        type="button"
        className="tubu-press"
        aria-label={`${label && !soldOut ? `${label} ` : ''}${unit ? fillCopy('zone.priceSpoken', { name: product.name, price: priceText, unit }) : `${product.name}, ${priceText}`}${soldOut ? `, ${label}` : ''}`}
        onClick={() => {
          haptic('light');
          navigate(`/product/${encodeURIComponent(product.slug)}`);
        }}
        style={{ width: '100%', padding: 0, border: 'none', background: 'transparent', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', display: 'block' }}
      >
        {/* Khung vuông 1:1 giữ chỗ trước khi ảnh về; ảnh hiện trọn (contain), không cắt. */}
        <div data-market-image="" style={{ position: 'relative', width: '100%', aspectRatio: '1 / 1', overflow: 'hidden', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)' }}>
          <ProductImage src={product.thumbnail} brand={product.brand} fit="contain" />
          {label && (
            <span
              data-ds-part="label"
              style={{
                position: 'absolute',
                left: 'var(--space-inline-sm)',
                top: 'var(--space-stack-sm)',
              }}
            >
              <Badge tone={soldOut ? 'neutral' : 'info'} size="sm">
                {label}
              </Badge>
            </span>
          )}
          {product.illustrative === true && (
            <span
              data-ds-part="image-caption"
              aria-hidden
              style={{
                position: 'absolute',
                left: 'var(--space-inline-sm)',
                bottom: 'var(--space-stack-sm)',
              }}
            >
              <Badge tone="neutral" size="sm">
                {fillTileCopy('image.illustrative')}
              </Badge>
            </span>
          )}
        </div>
        <Text variant="body-md" as="div" style={{ marginTop: 'calc(var(--space-stack-xs) * 1.5)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: '2.8em' }}>{product.name}</Text>
        <div data-market-price="" style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-stack-xs)', flexWrap: 'wrap' }}>
          <Text variant="price-md" as="span">{priceText}</Text>
          {unit && <Text variant="caption" tone="tertiary" as="span">/ {unit}</Text>}
        </div>
        {badge && <span className="tubu-fm-card-badge" data-partner-badge="">{badge}</span>}
      </button>
    </li>
  );
}
