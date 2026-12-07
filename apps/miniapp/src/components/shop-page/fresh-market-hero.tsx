import { fillCopy } from '@tubutree/app-core/shop-copy';
import '../../css/fresh-market.css';

/** Đầu trang khu Thực phẩm (giao diện chợ tươi): tên khu, câu giới thiệu, ba chip tươi/gói lẻ/hạn dùng và nhãn đối tác giao. `badge` lấy từ cấu hình công khai (`foodZone.badge`). */
export function FreshMarketHero({ badge }: { badge: string }) {
  return (
    <header className="tubu-fm-hero" data-fresh-market-hero="">
      <h2 className="tubu-fm-title">{fillCopy('zone.freshTitle')}</h2>
      <p className="tubu-fm-sub">{fillCopy('zone.freshSub')}</p>
      <ul className="tubu-fm-chips">
        {(['zone.freshChip1', 'zone.freshChip2', 'zone.freshChip3'] as const).map((k) => (
          <li key={k} className="tubu-fm-chip">
            {fillCopy(k)}
          </li>
        ))}
      </ul>
      <span className="tubu-fm-partner" data-partner-badge="">
        {badge}
      </span>
    </header>
  );
}
