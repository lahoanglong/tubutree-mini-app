import { ZONE_HCM_ONLY_LABEL, type DaysOff } from '@tubutree/shared-types';
import { ZoneCutoffStrip } from './zone-market-grid';
import '../../css/fresh-market.css';

/** Một dòng giao hàng ở đầu khu Thực phẩm: ai giao, giao ở đâu, giờ chốt (như web `/thuc-pham`). Tên khu đã là tiêu đề gian hàng. `badge` lấy từ cấu hình công khai (`foodZone.badge`). */
export function FreshMarketHero({ badge, cutoff, daysOff }: { badge: string; cutoff: string | null | undefined; daysOff?: DaysOff }) {
  return (
    <p className="tubu-fm-hero" data-fresh-market-hero="">
      <span className="tubu-fm-partner" data-partner-badge="">
        {badge}
      </span>
      {` · ${ZONE_HCM_ONLY_LABEL}`}
      <ZoneCutoffStrip cutoff={cutoff} daysOff={daysOff} before=" · " />
    </p>
  );
}
