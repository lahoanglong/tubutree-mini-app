// Đăng xuất (store/auth, chạy lúc mở app) chỉ cần phần xoá; đọc/ghi danh sách ở `recent-customers.ts` của màn CTV lên đơn hộ.

export const RECENT_CUSTOMERS_KEY_PREFIX = 'tubu_ctv_recent_customers';

/** Xoá khách gần đây của mọi tài khoản trên máy (đăng xuất): tên, SĐT, địa chỉ khách của CTV không được để lại cho người dùng máy sau. */
export function clearAllRecentCustomers(): void {
  try {
    const prefix = `${RECENT_CUSTOMERS_KEY_PREFIX}:`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage bị chặn: không có gì để xoá */
  }
}
