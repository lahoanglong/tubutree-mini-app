import type { Metadata } from 'next';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { CHANNELS_PATH, channelsCopy } from '@tubutree/app-core/channels/official-channels';
import { JsonLd } from '@/components/seo/json-ld';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { ChannelsView } from './channels-view';

// Bảng so sánh đọc cờ chat, điểm, đổi rác: chủ bật chat hay nâng điểm thì trang đổi theo trong 5 phút.
export const revalidate = 300;

const SEO = { path: CHANNELS_PATH, title: channelsCopy('seoTitle'), description: channelsCopy('metaDescription') };

export const metadata: Metadata = staticPageMetadata(SEO);

export default async function ChannelsPage() {
  // Lúc chạy, lỗi đọc cấu hình thì ném để Next giữ bản đã dựng (không lưu bản thiếu dòng 5 phút). `next build` thường chạy khi API chưa lên:
  // dựng bản không cấu hình (bảng còn các dòng không cần số, link kênh không phụ thuộc API), lần làm mới sau sẽ thay.
  const config = await getPublicConfig(createServerHttp({ revalidate })).catch((e: unknown) => {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw e;
    return undefined;
  });
  return (
    <>
      <ChannelsView config={config} />
      <JsonLd data={staticPageJsonLd(SEO)} />
    </>
  );
}
