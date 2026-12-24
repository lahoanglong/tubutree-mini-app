import Link from 'next/link';
import { CalendarClock, Flower2, Leaf, MapPin, Package, ShoppingBasket, Thermometer, Truck, type LucideIcon } from 'lucide-react';
import type { PdpOriginView } from '@tubutree/app-core/commerce/pdp-origin';
import { pdpOriginCopy } from '@tubutree/app-core/commerce/pdp-origin-copy';
import { pdpSpecsCopy, type PdpPromiseTone, type PdpQuickSpecsView, type PdpSpecKey } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { PdpFoodDeliveryText, type PdpFoodSchedule } from './pdp-food-delivery';

// Cùng bảng icon với Mini App: ô của số liệu Thực phẩm/Hoa dùng lại bộ icon sẵn có.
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
 * Phần đầu của khối "Chi tiết sản phẩm" mở sẵn (`pdpQuickSpecs` của app-core), cùng số đo với `PdpQuickSpecs` của Mini App: huy hiệu cam kết theo vùng,
 * lưới thông số nhanh hai cột có icon, rồi Cách dùng. Ô Đến từ kèm lối bản đồ khi đầu trang chưa có chip xuất xứ (`map`). Thành phần máy chủ: chữ nằm sẵn
 * trong HTML. `foodSchedule`: khu Thực phẩm có ngày nghỉ, hai câu hứa ngày giao phải theo giờ thật ở trình duyệt.
 */
export function PdpQuickSpecs({ view, map, foodSchedule }: { view: PdpQuickSpecsView; map: PdpOriginView['map']; foodSchedule?: PdpFoodSchedule }) {
  const PromiseIcon = view.promise ? PROMISE_ICON[view.promise.tone] : null;
  // Không có huy hiệu mà vẫn có ô Khung giao: hàng không phải đồ ăn của Chợ Deli, cùng lịch giao với Thực phẩm.
  const live = !view.promise || view.promise.tone === 'food' ? foodSchedule : undefined;
  return (
    <>
      {view.promise && PromiseIcon && (
        <p className="tubu-pdp-promise" data-tone={view.promise.tone} data-testid="pdp-promise">
          <PromiseIcon size={16} strokeWidth={2} aria-hidden="true" />
          <span>{live ? <PdpFoodDeliveryText part="promise" initial={view.promise.text} schedule={live} /> : view.promise.text}</span>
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
                  <span className="tubu-pdp-spec-value">
                    {live && s.key === 'delivery' ? <PdpFoodDeliveryText part="delivery" initial={s.value} schedule={live} /> : s.value}
                  </span>
                  {s.key === 'origin' && map && (
                    <Link
                      href={`/cau-chuyen?brand=${encodeURIComponent(map.id)}`}
                      data-testid="pdp-origin-map"
                      aria-label={map.spoken}
                      className="tubu-pdp-spec-link tubu-press tubu-hit-44"
                    >
                      {pdpOriginCopy('map')}
                    </Link>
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
