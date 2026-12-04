export interface DeliveredItemRow {
  id: string;
  variationId: string;
  quantity: number;
  deliveredAt: Date | null;
}

/**
 * Số lượng đã được duyệt trả một phần, gộp theo biến thể, để trừ khỏi "đã bán" (đơn vẫn DELIVERED nên không rơi khỏi tổng).
 * Mỗi dòng bị kẹp ở số lượng của chính nó: yêu cầu trả bị ghi lặp không được kéo số bán xuống dưới thực tế.
 * `recent` chỉ gồm dòng của đơn giao trong cửa sổ `since` (cùng điều kiện với `soldApp30d`).
 */
export function returnedByVariation(items: readonly DeliveredItemRow[], returnedQty: ReadonlyMap<string, number>, since: Date) {
  const total = new Map<string, number>();
  const recent = new Map<string, number>();
  for (const it of items) {
    const raw = returnedQty.get(it.id) ?? 0;
    const qty = Number.isFinite(raw) ? Math.min(Math.floor(raw), it.quantity) : 0;
    if (qty <= 0) continue;
    total.set(it.variationId, (total.get(it.variationId) ?? 0) + qty);
    if (it.deliveredAt && it.deliveredAt.getTime() >= since.getTime()) recent.set(it.variationId, (recent.get(it.variationId) ?? 0) + qty);
  }
  return { total, recent };
}
