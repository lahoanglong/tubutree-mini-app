import { getPublicConfig } from '@tubutree/app-core/api/config';
import { createServerHttp } from '@/lib/core-http-server';

/** Khoá `checkout.ordering_paused` đọc ở máy chủ cho thẻ meta và chữ dựng sẵn. Không đọc được thì coi như đang mở bán. */
export async function serverOrderingPaused(revalidate?: number): Promise<boolean> {
  try {
    const config = await getPublicConfig(createServerHttp(revalidate === undefined ? undefined : { revalidate }));
    return config?.orderingPaused === true;
  } catch {
    return false;
  }
}
