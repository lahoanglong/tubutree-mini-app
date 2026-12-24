import { FEATURE_FLAGS, type FeatureFlag } from './admin-feature-flags';

/** Khu hiển thị, theo thứ tự trong thẻ. Khu đầu là các khu hàng sắp mở. */
export const PENDING_ZONES = [
  'Thực phẩm',
  'Hoa & Quà',
  'Mini App',
  'Đánh giá',
  'Refill & mua lại',
  'Tích điểm đơn sàn & Pancake',
  'Đổi rác',
  'Đăng nhập',
  'Giỏ hàng & thanh toán',
  'Trang sản phẩm & tìm kiếm',
  'Thông báo & ưu đãi',
  'Vận hành & MSS',
  'Khác',
] as const;
export type PendingZone = (typeof PENDING_ZONES)[number];

/** Khu theo khoá cờ: luật đầu tiên khớp thắng. Khoá chưa khớp luật nào vào "Khác" (spec kiểm không có cờ nào rơi vào đó). */
const ZONE_RULES: readonly (readonly [RegExp, PendingZone])[] = [
  [/^(zones\.enabled|zones\.food_enabled|food\.)/, 'Thực phẩm'],
  [/^(zones\.flower_enabled|zones\.ai_concierge_enabled|checkout\.gift_wrap_enabled|catalog\.green_starter_quiz_enabled|b2b\.)/, 'Hoa & Quà'],
  [/^(miniapp\.|app\.mobile_miniapp_)/, 'Mini App'],
  [/^(reviews\.|admin\.review_funnel_enabled)/, 'Đánh giá'],
  [/refill|^retention\./, 'Refill & mua lại'],
  [/^(loyalty\.|pancake\.|packing\.|mss\.external_points)/, 'Tích điểm đơn sàn & Pancake'],
  [/^waste\./, 'Đổi rác'],
  [/^auth\./, 'Đăng nhập'],
  [/^(web\.guest_|checkout\.|cart\.|commerce\.|orders\.|shipping\.|subscriptions\.)/, 'Giỏ hàng & thanh toán'],
  [/^(catalog\.|seo\.|eco\.|wishlist\.|home\.)/, 'Trang sản phẩm & tìm kiếm'],
  [/^(notify\.|remarketing\.|coupons\.|vouchers\.|brands\.|referral\.|event_wheel\.|event_quests\.)/, 'Thông báo & ưu đãi'],
  [/^(admin\.|mss\.|config\.|ops\.|perf\.|web\.|chat\.|storefront\.|community\.|legal\.|me\.|articles\.)/, 'Vận hành & MSS'],
];

export function zoneOf(key: string): PendingZone {
  return ZONE_RULES.find(([re]) => re.test(key))?.[1] ?? 'Khác';
}

/**
 * Điều kiện còn thiếu mà chữ mô tả cờ không nói hết (dữ liệu, ảnh, khoá, người làm). Chỉ ghi điều có thật trong mã hoặc cấu hình; không đoán.
 * Điều kiện nằm sẵn trong mô tả ("Chỉ có tác dụng khi ...") được tách tự động, không lặp ở đây.
 */
export const EXTRA_NEEDS: Readonly<Record<string, readonly string[]>> = {
  'zones.enabled': ['Khai báo gian hàng khu ở khoá catalog.zone_storefronts', 'Cờ khu cụ thể (Thực phẩm, Hoa & Quà) bật riêng sau đó'],
  'zones.food_enabled': ['Món ăn của khu đã duyệt và có ảnh', 'Đối tác giao (Chợ Deli) xác nhận phường phục vụ và giờ chốt đơn'],
  'food.sync.schedule_enabled': ['Chỉ bật sau khi chạy tay vài lần và xem kết quả; cần cả food.sync.enabled'],
  'food.sync.enabled': ['Chạy chodeli:sync --apply do kỹ thuật làm; món mới chờ duyệt trước khi khách thấy'],
  'zones.flower_enabled': ['Sản phẩm hoa của La Vie Est Belle đã duyệt và có ảnh', 'Phường loại trừ và giờ chốt đơn trong ngày đã chốt với đối tác'],
  'miniapp.live_enabled': ['Zalo duyệt Mini App'],
  'app.mobile_miniapp_open_button_enabled': ['Zalo duyệt Mini App và bản Mini App nhận giỏ từ web đã phát hành'],
  'app.mobile_miniapp_redirect_enabled': ['Zalo duyệt Mini App và chủ đồng ý bật'],
  'auth.zalo_link_public': ['Zalo duyệt ứng dụng'],
};

export interface PendingItem {
  flag: FeatureFlag;
  zone: PendingZone;
  /** Câu đầu của mô tả: việc khách sẽ thấy khi bật. */
  customerSees: string;
  /** Điều kiện còn thiếu: câu "chỉ có tác dụng khi..." trong mô tả, cờ phụ thuộc đang tắt, và EXTRA_NEEDS. */
  needs: string[];
}

const CONDITION_START = /^(?:Chỉ (?:có tác dụng|chạy|hiện|bật được|bật) khi|Cần)\b/;

export function firstSentence(text: string): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(text.trim());
  return (m ? m[0] : text).trim();
}

export function conditionSentences(description: string): string[] {
  return description
    .split(/(?<=[.!?])\s+/)
    .map((t) => t.trim())
    .filter((t) => CONDITION_START.test(t));
}

/** Cờ khác được nhắc nguyên nhãn trong dấu nháy kép và đang tắt: ghi thành điều kiện "Bật trước: …". */
function offDependencies(flag: FeatureFlag, isOn: (f: FeatureFlag) => boolean): string[] {
  const quoted = [...flag.description.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');
  const deps: string[] = [];
  for (const q of quoted) {
    const dep = FEATURE_FLAGS.find((f) => f.key !== flag.key && (f.label === q || f.label.startsWith(`${q} `) || f.label.startsWith(`${q} (`)));
    if (dep && !isOn(dep)) deps.push(`Bật trước: ${dep.label}`);
  }
  return deps;
}

/** Cờ đang tắt, nhóm theo khu, không rỗng, đúng thứ tự PENDING_ZONES. Chỉ đọc: không có đường nào bật cờ từ đây. */
export function pendingFeatureGroups(isOn: (f: FeatureFlag) => boolean): { zone: PendingZone; items: PendingItem[] }[] {
  const byZone = new Map<PendingZone, PendingItem[]>();
  for (const flag of FEATURE_FLAGS) {
    if (isOn(flag)) continue;
    const zone = zoneOf(flag.key);
    const needs = [...offDependencies(flag, isOn), ...conditionSentences(flag.description), ...(EXTRA_NEEDS[flag.key] ?? [])];
    const list = byZone.get(zone) ?? [];
    list.push({ flag, zone, customerSees: firstSentence(flag.description), needs: [...new Set(needs)] });
    byZone.set(zone, list);
  }
  return PENDING_ZONES.filter((z) => byZone.has(z)).map((zone) => ({ zone, items: byZone.get(zone) ?? [] }));
}
