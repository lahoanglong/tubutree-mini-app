/** Chữ khối "Tải dữ liệu của tôi" ở Tài khoản (web và Mini App dùng chung). */
export const DATA_EXPORT_COPY = {
  title: 'Dữ liệu của tôi',
  intro: 'Tải về dữ liệu cá nhân Tubu Tree đang giữ: hồ sơ, địa chỉ, đơn hàng, đánh giá, điểm và ví. Mỗi 24 giờ tải được một lần.',
  button: 'Tải dữ liệu của tôi',
  busy: 'Đang chuẩn bị dữ liệu…',
  doneWeb: 'Đã tải xong. Tệp nằm trong thư mục Tải xuống của máy.',
  doneCopied: 'Đã sao chép dữ liệu. Dán vào ghi chú hoặc tin nhắn để lưu.',
  copyFailed: 'Chưa sao chép được dữ liệu. Bấm Sao chép lại, không cần tải lại.',
  copyAgain: 'Sao chép lại',
  saveFailed: 'Chưa lưu được tệp. Bấm Lưu lại tệp, không cần tải lại.',
  saveAgain: 'Lưu lại tệp',
  tooSoon: 'Bạn đã tải dữ liệu trong 24 giờ qua. Thử lại sau nhé.',
  unavailable: 'Tính năng này chưa mở. Thử lại sau nhé.',
  failed: 'Chưa tải được dữ liệu. Kiểm tra mạng rồi thử lại nhé.',
} as const;

export const DATA_EXPORT_FILE_NAME = 'du-lieu-tubu-tree.json';

/** Câu báo theo mã lỗi HTTP của GET /me/data-export. */
export function dataExportErrorText(status: number | undefined): string {
  if (status === 429) return DATA_EXPORT_COPY.tooSoon;
  if (status === 404) return DATA_EXPORT_COPY.unavailable;
  return DATA_EXPORT_COPY.failed;
}
