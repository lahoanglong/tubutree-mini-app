/** Khớp mặc định của API: lỗi đọc cấu hình hay chỗ không có cấu hình (khung lỗi gốc) thì màn lỗi và 404 vẫn còn đường liên hệ. Tệp nhỏ, không kéo thư viện nào. */
export const DEFAULT_HOTLINE = '0984 606 774';

/** Số đưa vào `tel:` là số gốc, bỏ khoảng trắng và dấu. */
export const hotlineTelHref = (hotline: string) => `tel:${hotline.replace(/[^\d+]/g, '')}`;
