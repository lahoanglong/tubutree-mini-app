import { resolveStoryConfig } from '@tubutree/app-core/commerce/product-story';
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
 * Khối câu chuyện trên trang chi tiết: MỘT bản ở phần dưới trang (sau Thành phần), mọi khổ. Chỉ vẽ khi câu chuyện đủ 5 phần (`resolveStoryConfig`),
 * thiếu phần nào thì không có khối. Máy chủ quyết định và chỉ gửi câu chuyện của đúng món này, không gửi cả kho câu chuyện xuống trình duyệt.
 */
export function PdpStory({ product, storyV2 = false, highlightBenefit = null }: PdpStoryProps) {
  const config = resolveStoryConfig(product);
  const mayHaveV2 = storyV2 && (product as { storyConfig?: unknown }).storyConfig != null;
  if (!config && !mayHaveV2) return null;
  return <PdpStoryBand product={product} config={config} storyV2={storyV2} highlightBenefit={highlightBenefit} />;
}
