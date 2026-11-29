import type { Metadata } from 'next';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { CHANNELS_PATH, channelsCopy } from '@tubutree/app-core/channels/official-channels';
import { JsonLd } from '@/components/seo/json-ld';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { ChannelsView } from './channels-view';

// Bảng so sánh đọc cờ chat, điểm, đổi rác: chủ bật chat hay nâng điểm thì trang đổi theo trong 5 phút.
export const revalidate = 300;

const SEO = { path: CHANNELS_PATH, title: channelsCopy('title'), description: channelsCopy('metaDescription') };

export const metadata: Metadata = staticPageMetadata(SEO);

export default async function ChannelsPage() {
  // Lỗi đọc cấu hình thì vẫn dựng trang: bảng còn các dòng không cần số, link sàn và mạng xã hội không phụ thuộc API.
  const config = await getPublicConfig(createServerHttp({ revalidate })).catch(() => undefined);
  return (
    <>
      <ChannelsView config={config} />
      <JsonLd data={staticPageJsonLd(SEO)} />
    </>
  );
}
