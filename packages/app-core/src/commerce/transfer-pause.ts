/**
 * Các cách trả tiền còn mời khách khi cờ `checkout.bank_transfer_paused` bật (`bankTransferPaused` trong cấu hình công khai): bỏ hẳn chuyển khoản.
 * `keep`: cách đang được chọn (gói định kỳ, hay trang thanh toán vừa tự chọn), vẫn phải hiện để khách thấy và đổi. Máy chủ mới là nơi từ chối; cấu hình chưa về thì danh sách giữ nguyên.
 */
export function withoutPausedTransfer<M extends string>(methods: readonly M[], config: { bankTransferPaused?: boolean } | undefined, keep?: string | null): readonly M[] {
  if (config?.bankTransferPaused !== true) return methods;
  return methods.filter((m) => m !== 'BANK_TRANSFER' || m === keep);
}
