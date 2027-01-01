'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { PublicConfig } from '@tubutree/app-core/api/config';

/** Các trường cấu hình công khai quyết định bố cục của `/dang-nhap` (nút nào đứng đầu, Email mở sẵn hay thu gọn, có dòng lợi ích không). */
export type LoginConfig = Partial<
  Pick<
    PublicConfig,
    'emailLoginConfigured' | 'googleLoginConfigured' | 'phoneLoginConfigured' | 'loginZaloFirst' | 'miniappLiveEnabled' | 'webGuestCheckoutEnabled' | 'webGuestCartEnabled' | 'turnstileSiteKey' | 'orderingPaused'
  >
> & { newCustomer?: { welcomeVoucher: { amount: number } } };

const ServerLoginConfigContext = createContext<LoginConfig | undefined>(undefined);

/**
 * Bản cấu hình máy chủ đã đọc ở layout. Không có nó thì trang vẽ bố cục Email mở sẵn trước, `/config/public` về mới đổi sang bố cục thật và các nút dời
 * khoảng 100px đúng lúc khách sắp bấm. Bản của trình duyệt về thì luôn theo bản đó.
 */
export function ServerLoginConfigProvider({ value, children }: { value: LoginConfig | undefined; children: ReactNode }) {
  return <ServerLoginConfigContext.Provider value={value}>{children}</ServerLoginConfigContext.Provider>;
}

/** undefined: máy chủ không đọc được cấu hình, trang chờ bản của trình duyệt. */
export function useServerLoginConfig(): LoginConfig | undefined {
  return useContext(ServerLoginConfigContext);
}
