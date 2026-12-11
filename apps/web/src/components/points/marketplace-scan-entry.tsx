import Link from 'next/link';
import { ChevronRight, ScanLine } from 'lucide-react';
import { miniCard } from '@/components/loyalty/mini-surface';
import { OffersIconTile } from '@/components/offers/offers-icon-tile';

export const MARKETPLACE_SCAN_ENTRY_COPY = {
  title: 'Tích điểm đơn sàn',
  sub: 'Quét mã vận đơn Shopee, Lazada, TikTok để nhận Điểm Xanh',
} as const;

/**
 * Một dòng dẫn thẳng sang `/quet-ma` từ trang Tài khoản và Điểm Xanh. Nơi gọi chỉ vẽ khi `loyalty.marketplaceClaimEnabled` bật: cờ tắt thì
 * `/quet-ma` chỉ báo "sắp mở", không nên mời khách bấm vào.
 */
export function MarketplaceScanEntry({ className = '' }: { className?: string }) {
  return (
    <Link
      href="/quet-ma"
      data-testid="marketplace-scan-entry"
      className={`tubu-press flex min-h-11 items-center gap-3 p-3 hover:bg-stone-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest-600 ${miniCard} ${className}`}
    >
      <OffersIconTile icon={ScanLine} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-stone-900">{MARKETPLACE_SCAN_ENTRY_COPY.title}</span>
        <span className="block break-words text-caption text-stone-600">{MARKETPLACE_SCAN_ENTRY_COPY.sub}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
    </Link>
  );
}
