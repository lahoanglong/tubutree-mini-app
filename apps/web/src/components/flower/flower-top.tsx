import type { PublicConfig } from '@tubutree/app-core/api/config';
import { FLOWER_BADGE_TEXT, FLOWER_STOREFRONT_SLUG } from '@tubutree/app-core/flower-zone';
import { ZoneDeliveryNotes } from '@/components/zone/zone-delivery-notes';
import { ZoneSearch } from '@/components/zone/zone-search';
import { ZoneTop } from '@/components/zone/zone-top';
import './flower-zone.css';

/**
 * Đầu trang của khu hoa và trang theo dịp: tiêu đề một dòng kèm số mẫu, phạm vi và giờ giao, ô tìm. Giữ thấp để thẻ hoa đầu nằm trong 300 px (điện thoại)
 * và 320 px (máy tính); phần giới thiệu nằm sau lưới. `solemn`: trang chia buồn, chỉ ghi phạm vi giao, không có đếm ngược hoả tốc và ô tìm gợi ý dịp vui.
 */
export function FlowerTop({ title, count, config, solemn = false }: { title: string; count: string; config?: PublicConfig; solemn?: boolean }) {
  return (
    <ZoneTop
      className="fz-top"
      title={title}
      count={count}
      delivery={<ZoneDeliveryNotes lines={[{ flowerLine: true }]} labelOnly={solemn} initialConfig={config} lead={FLOWER_BADGE_TEXT} plain />}
      search={solemn ? undefined : <ZoneSearch storefront={FLOWER_STOREFRONT_SLUG} zone="flower" compact />}
    />
  );
}
