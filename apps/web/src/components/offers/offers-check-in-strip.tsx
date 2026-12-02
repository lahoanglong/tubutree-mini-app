'use client';

// Nguồn: apps/miniapp/src/components/offers/offers-check-in-strip.tsx
import { useQuery } from '@tanstack/react-query';
import { Sprout } from 'lucide-react';
import { checkInView } from '@tubutree/app-core/loyalty-copy';
import { checkInQuery } from '@tubutree/app-core/queries/loyalty';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Card, ListRow } from '@/components/mini';
import { coreHttp } from '@/lib/core-http';
import { OffersIconTile } from './offers-icon-tile';

/**
 * Dòng Vườn Xanh ở tab Săn mã của Ưu đãi (ngay sau banner chiến dịch) và ở trang Điểm Xanh. Đã đăng nhập: ghi hôm nay "đã" hay "chưa" điểm danh và
 * mở Vườn Xanh; điểm danh chỉ làm ở Vườn Xanh (một chỗ duy nhất) nên không bao giờ có nút điểm danh. Dùng chung khoá ['loyalty-checkin'] với chấm của
 * thẻ Vườn Xanh ở Trang chủ nên không tốn thêm request.
 * `showGuest` (Ưu đãi): khách chưa đăng nhập, hay trạng thái điểm danh đang tải hoặc lỗi, vẫn thấy dòng "Vườn Xanh" cùng chiều cao (lối vào nổi
 * thay tab giữa cũ, W42), không làm trang nhảy khi trạng thái về. Không truyền thì như trước: chỉ vẽ khi đã có trạng thái.
 * Trang Điểm Xanh truyền `variant="raised"` để dòng cùng mặt thẻ với các khối khác, `className` để đặt dòng vào cột của lưới.
 * `reserve` (Điểm Xanh, đã đăng nhập): chưa có trạng thái (đang tải hay lỗi) thì vẫn vẽ dòng "Vườn Xanh" / "Mở Vườn Xanh" cùng chiều cao với dòng
 * thật. Dòng chèn muộn đẩy mọi khối bên dưới xuống 84px (CLS 0,0544), và dòng giữ chỗ mà gỡ đi khi lỗi thì kéo chúng lên chừng ấy. Tiêu đề
 * luôn cao bằng câu dài nhất: ở 320px hay chữ lớn "Hôm nay bạn chưa điểm danh" hai dòng, chỗ giữ "Vườn Xanh" một dòng thì vẫn nhảy 22px.
 */
export function OffersCheckInStrip({
  authed,
  onOpenGarden,
  showGuest = false,
  reserve = false,
  variant = 'outline',
  className,
}: {
  authed: boolean;
  onOpenGarden: () => void;
  showGuest?: boolean;
  reserve?: boolean;
  variant?: 'outline' | 'raised';
  className?: string;
}) {
  const q = useQuery({ ...checkInQuery(coreHttp), enabled: authed, staleTime: 60_000, retry: false });
  const status = authed ? q.data : undefined;
  const holding = reserve && authed && !status;
  if (!status && !showGuest && !holding) return null;
  const title = status ? fillCopy(checkInView(status).canCheckIn ? 'offers.checkInTodo' : 'offers.checkInDone') : fillCopy('offers.gardenTitle');
  // `reserve`: ô tiêu đề luôn cao bằng câu dài nhất (member-polish.css `.tubu-full-length`), nên đổi chữ khi trạng thái về không đổi số dòng.
  const titleNode = reserve ? (
    <span className="tubu-full-length" data-ghost-a={fillCopy('offers.checkInTodo')} data-ghost-b={fillCopy('offers.checkInDone')}>
      <span>{title}</span>
    </span>
  ) : (
    title
  );
  return (
    <section aria-label={title} data-testid="offers-garden-row" className={className}>
      <Card variant={variant} padding={0} style={{ overflow: 'hidden' }}>
        <ListRow
          icon={<OffersIconTile icon={Sprout} />}
          title={titleNode}
          subtitle={fillCopy(status || holding ? 'offers.openGarden' : 'offers.gardenSub')}
          trailing="chevron"
          onPress={onOpenGarden}
          style={{ padding: 'var(--space-inset-card)' }}
        />
      </Card>
    </section>
  );
}
