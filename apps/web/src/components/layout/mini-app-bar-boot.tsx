import { miniAppBarBootScript } from '@/lib/mini-app-auto-open';
import { readServerPublicConfig } from '@/lib/server-public-config';

/** Trang dựng sẵn đang ở mức chỉ một nút "Mở trong Zalo" hay không (cùng luật với `MiniAppAutoOpen`). */
export function isOpenButtonLevel(config: unknown): boolean {
  const c = (config ?? {}) as { miniappLiveEnabled?: unknown; mobileMiniappRedirectEnabled?: unknown; mobileMiniappOpenButtonEnabled?: unknown };
  return c.miniappLiveEnabled === true && c.mobileMiniappOpenButtonEnabled === true && c.mobileMiniappRedirectEnabled !== true;
}

/** Script ở `<head>` giữ chỗ cho dải mời hoặc nút trước khi vẽ. Thành phần máy chủ: đọc cờ để biết giữ chỗ cho cái nào. */
export async function MiniAppBarBoot({ siteHost }: { siteHost: string | null }) {
  const button = isOpenButtonLevel(await readServerPublicConfig());
  return <script dangerouslySetInnerHTML={{ __html: miniAppBarBootScript(siteHost, button) }} />;
}
