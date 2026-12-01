import { clipProductCard, type ClipProduct } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ProductCard } from '../ui/product-card';
import '../../css/clips.css';

export interface ClipProductBarProps {
  products: readonly ClipProduct[];
  /** Khách bấm ảnh/tên để mở trang sản phẩm (ProductCard tự điều hướng; đây chỉ để đo). */
  onOpen?: (product: ClipProduct) => void;
  onAdd: (product: ClipProduct) => void;
}

/**
 * Thanh sản phẩm ở đáy video: mỗi sản phẩm là một thẻ `ProductCard` dạng dòng (ảnh, tên, giá) với đúng MỘT nút "Thêm giỏ"; bấm ảnh/tên mở trang sản phẩm.
 * 2–3 sản phẩm thì các thẻ vuốt ngang. Không có sản phẩm thì không vẽ gì (video gắn bài Cẩm nang, không gắn món).
 */
export function ClipProductBar({ products, onOpen, onAdd }: ClipProductBarProps) {
  if (products.length === 0) return null;
  return (
    <ul className="tubu-clip-products" data-testid="clip-product-bar" data-count={Math.min(products.length, 3)}>
      {products.map((p, i) => (
        <li key={p.id} className="tubu-clip-product">
          <ProductCard
            product={clipProductCard(p)}
            variant="line"
            showWishlist={false}
            listSource="clip"
            position={i + 1}
            addLabel={fillCopy('clip.add')}
            onAdd={() => onAdd(p)}
            onOpen={() => onOpen?.(p)}
          />
        </li>
      ))}
    </ul>
  );
}
