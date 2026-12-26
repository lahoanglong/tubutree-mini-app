import type { Metadata } from 'next';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { readPublicConfigOnServer } from '@/lib/guest-checkout/server-config';
import { ServerLoginConfigProvider, type LoginConfig } from './server-login-config';

/** Trang riêng của khách: tiêu đề riêng cho tab/lịch sử, và chặn lập chỉ mục như /tai-khoan (xem app/robots.ts). */
export const metadata: Metadata = { title: 'Đăng nhập', robots: { index: false, follow: false } };

/** Cùng hạn với `/thanh-toan`: bản này chỉ dùng tới khi `/config/public` của trình duyệt về. */
const CONFIG_REVALIDATE_S = 60;

/** Chỉ đưa xuống trình duyệt đúng các trường trang đăng nhập đọc, không phải cả cấu hình công khai. */
async function serverLoginConfig(): Promise<LoginConfig | undefined> {
  const c = (await readPublicConfigOnServer(CONFIG_REVALIDATE_S)) as PublicConfig | undefined;
  if (!c) return undefined;
  const amount = c.newCustomer?.welcomeVoucher?.amount;
  return {
    emailLoginConfigured: c.emailLoginConfigured,
    googleLoginConfigured: c.googleLoginConfigured,
    phoneLoginConfigured: c.phoneLoginConfigured,
    loginZaloFirst: c.loginZaloFirst,
    miniappLiveEnabled: c.miniappLiveEnabled,
    webGuestCheckoutEnabled: c.webGuestCheckoutEnabled,
    webGuestCartEnabled: c.webGuestCartEnabled,
    turnstileSiteKey: c.turnstileSiteKey,
    newCustomer: amount === undefined ? undefined : { welcomeVoucher: { amount } },
  };
}

export default async function LoginLayout({ children }: { children: React.ReactNode }) {
  return <ServerLoginConfigProvider value={await serverLoginConfig()}>{children}</ServerLoginConfigProvider>;
}
