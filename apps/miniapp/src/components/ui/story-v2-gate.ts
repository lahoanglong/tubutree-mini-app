/**
 * Cổng của cảnh câu chuyện v2 ở trang chi tiết (cờ `product_story.v2_enabled`). Hàm nhỏ, nằm ngoài chunk lười để trang chỉ quyết định có tải chunk hay không:
 * cờ tắt (hoặc API cũ không trả khoá) thì không dựng gì và không tải gì.
 */
export function wantsStoryV2(storyV2Enabled: unknown, storyConfig: unknown): boolean {
  if (storyV2Enabled !== true) return false;
  return typeof storyConfig === 'object' && storyConfig !== null && (storyConfig as { version?: unknown }).version === 2;
}
