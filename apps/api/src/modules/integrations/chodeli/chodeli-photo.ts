/**
 * Ảnh món Chợ Deli trên Tubu là của nguồn khi mọi ảnh nằm ở máy chủ của nguồn. Ảnh người đăng trên Tubu (tệp tải lên, máy chủ khác) không bao giờ do
 * bộ đồng bộ gỡ.
 */
const SOURCE_IMAGE_HOSTS: ReadonlySet<string> = new Set(['erp.chodeli.com', 'mmpro.vn']);

export const isSourcePhoto = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && SOURCE_IMAGE_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
};

export const allSourcePhotos = (urls: readonly string[]): boolean => urls.length > 0 && urls.every(isSourcePhoto);

const blank = (u: unknown): boolean => u === null || u === '';

/**
 * ERP nói rõ là không có ảnh (`imageUrl: null`, `images: []`). Dòng thiếu trường ảnh, trường ảnh sai kiểu, hay có ảnh mà Tubu không đọc được (không phải
 * https, quá dài) thì không phải ERP rút ảnh.
 *
 * ERP gửi ảnh rỗng cả khi ảnh bị đánh trượt lẫn khi chưa ai kiểm ảnh, nên ảnh rỗng chưa chắc là ảnh sai. Vì vậy không bộ đồng bộ nào tự gỡ ảnh: chỉ gỡ
 * đúng các món người đã xem tên và đồng ý.
 */
export const photoWithdrawn = (row: { imageUrl?: string | null; images?: readonly unknown[] }): boolean => blank(row.imageUrl) && row.images !== undefined && row.images.every(blank);
