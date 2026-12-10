/**
 * Tìm tức thì trong Cẩm nang: lọc ngay danh sách bài đã tải khi khách gõ (không đợi lời gọi tìm của máy chủ), không phân biệt dấu và hoa/thường.
 * Máy chủ vẫn là nguồn kết quả đầy đủ; đây chỉ để màn hình đáp lại ngay trong lúc chờ.
 */
export function foldGuideText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export interface InstantSearchable {
  title: string;
  description?: string | null;
  topic?: { name: string } | null;
}

/** Bài khớp MỌI từ khách gõ (tách bằng khoảng trắng) ở tiêu đề, mô tả hay tên chủ đề. Ô trống: không lọc gì, trả nguyên danh sách. Giữ thứ tự gốc. */
export function instantGuideMatches<T extends InstantSearchable>(articles: readonly T[], text: string): T[] {
  const words = foldGuideText(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...articles];
  return articles.filter((a) => {
    const hay = foldGuideText(`${a.title} ${a.description ?? ''} ${a.topic?.name ?? ''}`);
    return words.every((w) => hay.includes(w));
  });
}
