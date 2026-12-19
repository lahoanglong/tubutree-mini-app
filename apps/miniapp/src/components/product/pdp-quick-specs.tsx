import { CalendarClock, Flower2, Leaf, MapPin, Package, ShoppingBasket, Thermometer, Truck, type LucideIcon } from 'lucide-react';
import type { PdpOriginView } from '@tubutree/app-core/commerce/pdp-origin';
import { pdpOriginCopy } from '@tubutree/app-core/commerce/pdp-origin-copy';
import { pdpSpecsCopy, type PdpPromiseTone, type PdpQuickSpecsView, type PdpSpecKey } from '@tubutree/app-core/commerce/pdp-quick-specs';
import '../../css/declutter.css';

// Ô của số liệu Thực phẩm/Hoa dùng lại bộ icon sẵn có của khối: thêm icon mới là thêm byte vào gói Mini cho một hình trang trí.
const SPEC_ICON: Record<PdpSpecKey, LucideIcon> = {
  origin: MapPin,
  pack: Package,
  storage: Thermometer,
  lot: CalendarClock,
  dishes: ShoppingBasket,
  mainFlowers: Flower2,
  accentFlowers: Flower2,
  tones: Flower2,
  size: Package,
  occasions: CalendarClock,
  meaning: Leaf,
  care: Thermometer,
  delivery: Truck,
};
const PROMISE_ICON: Record<PdpPromiseTone, LucideIcon> = { green: Leaf, food: ShoppingBasket, flower: Flower2 };

/**
 * Phần đầu của khối "Chi tiết sản phẩm" mở sẵn (`pdpQuickSpecs` của app-core): huy hiệu cam kết theo vùng, lưới thông số nhanh hai cột có icon
 * (ô có giá trị dài chiếm cả hàng, `data-wide`), rồi Cách dùng (nếu chủ hàng có viết). Ô Đến từ kèm lối bản đồ khi đầu trang chưa có chip xuất xứ
 * (`map`). Cùng số đo với bản web (`app/san-pham/[slug]/pdp-quick-specs.tsx`).
 */
export function PdpQuickSpecs({
  view,
  map,
  onOpenMap,
}: {
  view: PdpQuickSpecsView;
  map: PdpOriginView['map'];
  onOpenMap: (id: string) => void;
}) {
  const PromiseIcon = view.promise ? PROMISE_ICON[view.promise.tone] : null;
  return (
    <>
      {view.promise && PromiseIcon && (
        <p className="tubu-pdp-promise" data-tone={view.promise.tone} data-testid="pdp-promise">
          <PromiseIcon size={16} strokeWidth={2} aria-hidden="true" />
          <span>{view.promise.text}</span>
        </p>
      )}
      {view.specs.length > 0 && (
        <ul role="list" aria-label={pdpSpecsCopy('specsAria')} className="tubu-pdp-specs" data-testid="pdp-specs">
          {view.specs.map((s) => {
            const SpecIcon = SPEC_ICON[s.key];
            return (
              <li key={s.key} className="tubu-pdp-spec" data-testid={`pdp-spec-${s.key}`} data-wide={s.wide ? '' : undefined}>
                <span className="tubu-pdp-spec-icon" aria-hidden="true">
                  <SpecIcon size={16} strokeWidth={2} />
                </span>
                <span className="tubu-pdp-spec-text">
                  <span className="tubu-pdp-spec-label">{s.label}</span>
                  <span className="tubu-pdp-spec-value">{s.value}</span>
                  {s.key === 'origin' && map && (
                    <button type="button" className="tubu-pdp-spec-link tubu-press tubu-hit-44" data-testid="pdp-origin-map" aria-label={map.spoken} onClick={() => onOpenMap(map.id)}>
                      {pdpOriginCopy('map')}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {view.usage && (
        <div className="tubu-pdp-usage" data-testid="pdp-usage">
          <h3 className="tubu-pdp-subtitle">{pdpSpecsCopy('usage')}</h3>
          {view.usage.length > 1 ? (
            <ul className="tubu-pdp-usage-list">
              {view.usage.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="tubu-pdp-usage-line">{view.usage[0]}</p>
          )}
        </div>
      )}
    </>
  );
}
