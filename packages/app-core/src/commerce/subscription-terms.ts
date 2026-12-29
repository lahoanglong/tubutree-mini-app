/** Chu kỳ giao khách chọn được, cùng danh sách máy chủ nhận khi tạo gói. */
export const SUBSCRIPTION_WEEKS = [4, 6, 8, 10] as const;

/** Nói trước khi đăng nhập: bao lâu giao một lần và dừng được. Mức giảm lấy từ cấu hình nên nằm ở dòng khác. */
export function subscriptionTermsLine(): string {
  return `Giao mỗi ${SUBSCRIPTION_WEEKS.slice(0, -1).join(', ')} hoặc ${SUBSCRIPTION_WEEKS.at(-1)} tuần. Tạm dừng hoặc huỷ lúc nào cũng được.`;
}
