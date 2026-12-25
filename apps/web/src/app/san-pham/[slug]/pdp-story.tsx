import { hasOwnStory, resolveStoryConfig } from '@tubutree/app-core/commerce/product-story';
import type { ProductDetail } from '@/lib/api';
import { PdpStoryBand } from './pdp-story-lazy';

export interface PdpStoryProps {
  product: ProductDetail;
  /** Mô tả ngắn đang đưa vào Điểm nổi bật (cùng đầu vào với `PdpHighlightsBlock`). */
  highlightBenefit?: string | null;
  /** Cờ `product_story.v2_enabled` (cấu hình công khai). Tắt: trang y như cũ. */
  storyV2?: boolean;
}

/**
 * Dải câu chuyện sản phẩm trên trang chi tiết: MỘT bản ở phần dưới trang (sau Thành phần), mọi khổ. Chỉ vẽ khi sản phẩm có câu chuyện riêng đang bật
 * (`hasOwnStory`: đã lưu, hoặc viết tay theo slug); kịch bản tự sinh từ thành phần hay cấp nhãn chỉ lặp lại khối Thành phần nên không vẽ.
 * Máy chủ quyết định có vẽ hay không: bộ kịch bản viết tay (khoảng 12 KB gzip) chỉ xuống trình duyệt ở món có câu chuyện.
 */
export function PdpStory({ product, storyV2 = false, highlightBenefit = null }: PdpStoryProps) {
  const full = { ...product, variations: product.variations.map((v) => ({ attributes: {}, ...v })) };
  const own = hasOwnStory(full) && resolveStoryConfig(full) !== null;
  const mayHaveV2 = storyV2 && (full as { storyConfig?: unknown }).storyConfig != null;
  if (!own && !mayHaveV2) return null;
  return <PdpStoryBand product={product} storyV2={storyV2} highlightBenefit={highlightBenefit} />;
}
