import type { Metadata } from 'next';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageMetadata } from '@/lib/page-seo';
import { ScanView } from './scan-view';

const SEO = {
  path: '/quet-ma',
  title: 'Tích điểm đơn sàn',
  description: 'Quét mã vận đơn Shopee, TikTok, Lazada ngay trên web hoặc trong Tubu Tree trên Zalo để tích Điểm Xanh, dùng giảm giá khi mua trên Mini App và web.',
};

export const metadata: Metadata = staticPageMetadata(SEO);

/**
 * Cấu hình công khai dựng sẵn ở máy chủ (cùng hạn làm mới 1 giờ với chân trang): HTML đầu đã có hướng dẫn hoặc dòng "sắp mở", không phải chờ
 * trình duyệt tải JS rồi gọi /config/public mới vẽ (LCP Slow 4G 5,6 s → bằng FCP). Trình duyệt vẫn tải lại bản mới; lỗi API thì như trước.
 */
export default async function ScanPage() {
  const initialConfig = await publicConfigQuery(createServerHttp({ revalidate: 3600 }))
    .queryFn()
    .catch(() => undefined);
  return <ScanView initialConfig={initialConfig} />;
}
