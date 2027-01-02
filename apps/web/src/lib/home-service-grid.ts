import type { PublicConfig } from '@tubutree/app-core/api/config';
import { HOME_ECOSYSTEM_PILLARS } from '@tubutree/app-core/home-layout';
import { liveRoute } from '@tubutree/app-core/merch/route-fallback';
import { REFILL_LANDING_PATH } from '@tubutree/app-core/refill/refill-landing';
import { FLOWER_LEAD_HOURS } from '@tubutree/shared-types';

export const SERVICE_GRID_CELLS = 8;

export type ServiceCellId = 'food' | 'flower' | 'enzyme' | 'guides' | 'garden' | 'refill' | 'combo' | 'voucher' | 'flash' | 'groupBuy' | 'subscription';
export type ServiceTint = 'rose' | 'sky' | 'amber' | 'sage' | 'forest';

export interface ServiceCell {
  id: ServiceCellId;
  label: string;
  ariaLabel: string;
  href: string;
  tint: ServiceTint;
  /** Chấm "có việc hôm nay" (chỉ Vườn Xanh). */
  dot?: boolean;
}

/**
 * Lưới 8 icon dịch vụ nhanh 2x4 của Trang chủ web (kiểu sàn): Thực phẩm, Hoa tươi, Enzyme, Cẩm nang, Vườn Xanh (game), Đổi vỏ Refill, Combo, Mã giảm giá.
 * Luôn đủ 8 ô và không ô chết: khu Thực phẩm hay Hoa chưa bật cờ thì ô đó nhường chỗ cho Giờ vàng hay Mua chung (lối vào đang chạy thật).
 */
export function serviceGridCells(cfg: Pick<PublicConfig, 'foodZone' | 'flowerZoneEnabled' | 'zoneDaysOff' | 'orderingPaused'>, opts: { gardenDot?: boolean; /** `false` = đã biết không có suất Giờ vàng nào có món: ô Giờ vàng nhường chỗ cho Giao định kỳ. */ flashLive?: boolean } = {}): ServiceCell[] {
  // Cùng điều kiện với trang /thuc-pham (cần `foodZone`: khu bật, gian hàng Chợ Deli công khai và cờ Thực phẩm bật); nếu không bấm ô sẽ ra 404.
  const food = !!cfg.foodZone;
  const flower = cfg.flowerZoneEnabled === true;
  const cells: ServiceCell[] = [
    food
      ? { id: 'food', label: 'Thực phẩm', ariaLabel: `Thực phẩm giao bởi Chợ Deli, chỉ giao TP.HCM${cfg.zoneDaysOff?.food ? '' : ', nay đặt mai giao'}`, href: '/thuc-pham', tint: 'sage' }
      : opts.flashLive === false
        ? { id: 'subscription', label: 'Định kỳ', ariaLabel: 'Định kỳ: giao định kỳ tiết kiệm', href: HOME_ECOSYSTEM_PILLARS.find((p) => p.id === 'subscription')!.webHref, tint: 'sage' }
        : { id: 'flash', label: 'Giờ vàng', ariaLabel: 'Giờ vàng giá tốt theo giờ', href: '/gio-vang', tint: 'amber' },
    flower
      ? { id: 'flower', label: 'Hoa tươi', ariaLabel: `Hoa tươi và quà tặng, chỉ giao TP.HCM${cfg.zoneDaysOff?.flower ? '' : `, hoả tốc từ ${FLOWER_LEAD_HOURS} giờ`}`, href: '/hoa-tuoi', tint: 'rose' }
      : { id: 'groupBuy', label: 'Mua chung', ariaLabel: 'Mua chung rủ bạn giảm sâu', href: '/mua-chung', tint: 'sky' },
    { id: 'enzyme', label: 'Enzyme', ariaLabel: 'Enzyme: sản phẩm làm sạch từ enzyme', href: '/san-pham?q=enzyme', tint: 'forest' },
    { id: 'guides', label: 'Cẩm nang', ariaLabel: 'Cẩm nang sống xanh', href: '/cam-nang', tint: 'sage' },
    { id: 'garden', label: 'Vườn Xanh', ariaLabel: opts.gardenDot ? 'Vườn Xanh, có việc hôm nay. Tưới cây nhận quà' : 'Vườn Xanh. Tưới cây nhận quà', href: '/vuon-xanh', tint: 'forest', ...(opts.gardenDot ? { dot: true } : {}) },
    { id: 'refill', label: 'Đổi vỏ', ariaLabel: 'Đổi vỏ Refill tiết kiệm', href: REFILL_LANDING_PATH.web, tint: 'sky' },
    { id: 'combo', label: 'Combo', ariaLabel: 'Combo: bộ quà tặng và combo khởi đầu', href: liveRoute('/gift-combos', 'web') ?? '/bo-qua-tang', tint: 'rose' },
    { id: 'voucher', label: 'Mã giảm giá', ariaLabel: 'Mã giảm giá của tôi và mã đang phát', href: liveRoute('/vouchers', 'web') ?? '/uu-dai?codes=all', tint: 'amber' },
  ];
  // Không đặt được thì bỏ hẳn ô, không thế ô khác: lưới ngắn hơn còn hơn một lối cụt.
  return cfg.orderingPaused ? cells.filter((c) => c.id !== 'subscription' && c.id !== 'groupBuy') : cells;
}
