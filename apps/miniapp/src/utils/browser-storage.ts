/** localStorage hoặc null (chế độ riêng tư, WebView lạ, truy cập ném): mọi đường đọc/ghi phía gọi đều không được ném. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
