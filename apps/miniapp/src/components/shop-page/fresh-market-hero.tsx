import { fillCopy } from '@tubutree/app-core/shop-copy';
import '../../css/fresh-market.css';

/** Đầu trang khu Thực phẩm (giao diện chợ tươi): tên khu, câu giới thiệu, ba chip chữ trung tính (chưa hứa gói lẻ hay độ tươi tới khi gói lẻ được nối thật) và nhãn đối tác giao. `badge` lấy từ cấu hình công khai (`foodZone.badge`). */
export function FreshMarketHero({ badge }: { badge: string }) {
  return (
    <header className="tubu-fm-hero" data-fresh-market-hero="">
      <h2 className="tubu-fm-title">{fillCopy('zone.freshTitle')}</h2>
      <p className="tubu-fm-sub">{fillCopy('zone.freshSub')}</p>
      <ul className="tubu-fm-chips">
        <li className="tubu-fm-chip">{fillCopy('zone.freshChip1')}</li>
        <li className="tubu-fm-chip">{fillCopy('zone.freshChip2')}</li>
        <li className="tubu-fm-chip">{fillCopy('zone.freshChip3')}</li>
      </ul>
      <span className="tubu-fm-partner" data-partner-badge="">
        {badge}
      </span>
    </header>
  );
}
