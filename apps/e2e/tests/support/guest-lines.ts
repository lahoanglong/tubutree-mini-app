/**
 * Số lượng trong thân lệnh của khách chưa đăng nhập, cho các đồ giả chỉ bán một món. Thân lệnh có món khác hay dư dòng thì báo hỏng:
 * đồ giả chỉ đọc dòng đầu sẽ trả một tổng trông đúng trong khi trang gửi sai món.
 */
export function onlyLineQuantity(body: unknown, variationId: string): number {
  const lines = (body as { lines?: { variationId: string; quantity: number }[] }).lines ?? [];
  if (lines.length !== 1 || lines[0]!.variationId !== variationId) {
    throw new Error(`Đồ giả chỉ bán ${variationId}, trang gửi: ${JSON.stringify(lines)}`);
  }
  return lines[0]!.quantity;
}
