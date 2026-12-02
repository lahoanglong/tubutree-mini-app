import type { ProductCard } from '../api/catalog';
import { fillTemplate } from '../copy-template';
import type { HttpClient } from '../http';
import { vnd } from './money';
import { productCardView, type ProductCardView } from './product-card-view';

/**
 * "AI lắp combo quà Tết" ở trang Bộ quà tặng (web `/bo-qua-tang`, Mini App `/gift-combos`), tubu-w87-01. Khách chọn người nhận và ngân sách; máy chủ lắp
 * 1–2 combo từ hàng còn trong kho của kênh (Mini App không bao giờ nhận Mỹ phẩm hay thực phẩm bảo vệ sức khoẻ khi cờ W83-02 bật), tự tính tổng bằng giá
 * thật và gợi một mã giảm giá công khai. Mô-đun chỉ tấm chọn nạp lười dùng: hàm gọi API, khoá truy vấn và chữ đều ở đây, không ở `api/bundle.ts` hay
 * `queries/bundle.ts` (hai mô-đun đó thuộc gói đầu Mini App qua Combo Trang chủ, thêm export vào đó là thêm byte vào gói đầu).
 */

export const GIFT_AI_RECIPIENTS = ['partner', 'family', 'colleague'] as const;
export type GiftAiRecipient = (typeof GIFT_AI_RECIPIENTS)[number];

export const GIFT_AI_BUDGETS = ['under500k', '500k-1m', 'over1m'] as const;
export type GiftAiBudget = (typeof GIFT_AI_BUDGETS)[number];

export interface GiftAiComboItemDTO {
  productId: string;
  variationId: string;
  quantity: number;
  /** Thẻ công khai; giá là giá của `variationId`. */
  product: ProductCard;
}

export interface GiftAiComboDTO {
  id: string;
  title: string;
  /** Một câu vì sao hợp người nhận; null khi combo do bộ chọn dự phòng lắp. */
  reason: string | null;
  items: GiftAiComboItemDTO[];
  /** Tổng giá lẻ (giá x số lượng), đúng số giỏ tính khi thêm cả combo. */
  total: number;
  /** Mã công khai giảm nhiều nhất cho tổng này; bước thanh toán vẫn kiểm điều kiện của khách. */
  coupon: { code: string; discount: number } | null;
}

/** `POST /bundles/ai-gift-combo`. `source: 'pick'`: AI tắt, bận hay trả combo sai luật, máy chủ chọn theo món bán chạy. */
export interface GiftAiComboReply {
  combos: GiftAiComboDTO[];
  source: 'ai' | 'pick';
}

// Công khai, không theo người: trên web `anonymous` gửi không kèm phiên nên khỏi chờ làm mới phiên. Mini App bỏ qua cờ này (POST vẫn chờ phiên đang làm mới,
// tối đa 15 giây; thêm đường vào danh sách bỏ chờ sẽ đổi gói đầu) và luôn gắn `X-Client-Platform`, nên máy chủ lọc theo kênh.
export const postGiftAiCombo = (http: HttpClient, recipient: GiftAiRecipient, budget: GiftAiBudget) =>
  http.post<GiftAiComboReply>('/bundles/ai-gift-combo', { recipient, budget }, { anonymous: true });

/**
 * Tiền tố `bundles` để "Thêm cả combo" bị từ chối vì tồn kho làm mới cả kết quả này (`BUNDLE_STOCK_KEYS` của Mini App). Không thử lại: máy chủ đã có bộ
 * chọn dự phòng, lỗi còn lại là mạng hay quá tải, khách bấm "Thử lại".
 */
export const giftAiComboQuery = (http: HttpClient, recipient: GiftAiRecipient, budget: GiftAiBudget) => ({
  queryKey: ['bundles', 'gift-ai', recipient, budget] as const,
  queryFn: () => postGiftAiCombo(http, recipient, budget),
  staleTime: 5 * 60_000,
  retry: false,
});

export const GIFT_AI_COPY = {
  entryTitle: 'AI lắp combo quà Tết',
  entrySub: 'Chọn người nhận và ngân sách, AI lắp từ hàng còn trong kho',
  sheetTitle: 'AI lắp combo quà Tết',
  recipientLabel: 'Tặng ai?',
  budgetLabel: 'Ngân sách',
  'recipient.partner': 'Đối tác',
  'recipient.family': 'Gia đình',
  'recipient.colleague': 'Đồng nghiệp',
  'budget.under500k': 'Dưới 500k',
  'budget.500k-1m': '500k – 1 triệu',
  'budget.over1m': 'Trên 1 triệu',
  hint: 'Chọn người nhận và ngân sách, AI lắp combo ngay.',
  loading: 'AI đang chọn món còn hàng…',
  pickNote: 'AI đang bận, Tubu gợi ý theo món bán chạy.',
  coupon: 'Nhập mã {code} khi thanh toán để giảm thêm {amount}',
  empty: 'Chưa lắp được combo hợp mức này. Bạn thử mức khác nhé.',
  itemQty: '{name} × {n}',
  listLabel: '{n} combo gợi ý',
} as const;

export type GiftAiCopyKey = keyof typeof GIFT_AI_COPY;

/** Số ký tự tối đa khi điền giá trị xấu nhất (mã 20 ký tự, số tiền "1.250.000đ"). Chip ngân sách cả ba vừa một hàng ở khổ 375. */
export const GIFT_AI_COPY_MAX: Record<GiftAiCopyKey, number> = {
  entryTitle: 28,
  entrySub: 64,
  sheetTitle: 28,
  recipientLabel: 16,
  budgetLabel: 16,
  'recipient.partner': 12,
  'recipient.family': 12,
  'recipient.colleague': 12,
  'budget.under500k': 14,
  'budget.500k-1m': 14,
  'budget.over1m': 14,
  hint: 64,
  loading: 40,
  pickNote: 64,
  coupon: 80,
  empty: 64,
  itemQty: 120,
  listLabel: 24,
};

export function giftAiCopy(key: GiftAiCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(GIFT_AI_COPY[key], vars, key);
}

export interface GiftAiComboView {
  id: string;
  title: string;
  reason: string | null;
  /** Thẻ món theo `ComboCard`; món mua 2–3 đơn vị mang "× n" trong tên. */
  items: ProductCardView[];
  /** Đúng thứ "Thêm cả combo" gửi lên giỏ, cùng thứ tự `items`. */
  lines: { variationId: string; quantity: number }[];
  total: number;
  /** Câu mã giảm giá dưới thẻ; null khi không có mã hợp. */
  couponText: string | null;
}

/** Dạng vẽ của kết quả. Combo thiếu món, số lượng sai hay tổng không dương thì bỏ (không quảng cáo thứ giỏ không thêm được). */
export function giftAiComboViews(reply: GiftAiComboReply | null | undefined, now: number): GiftAiComboView[] {
  if (!reply) return [];
  return reply.combos.flatMap((c) => {
    if (c.items.length < 2 || !(c.total > 0) || c.items.some((it) => !it.variationId || !Number.isInteger(it.quantity) || it.quantity < 1)) return [];
    const items = c.items.map((it) => {
      const view = productCardView({ product: it.product, flash: null, variant: 'line', now, showBrand: false });
      return it.quantity > 1 ? { ...view, name: giftAiCopy('itemQty', { name: view.name, n: it.quantity }) } : view;
    });
    return [
      {
        id: c.id,
        title: c.title,
        reason: c.reason,
        items,
        lines: c.items.map((it) => ({ variationId: it.variationId, quantity: it.quantity })),
        total: c.total,
        couponText: c.coupon && c.coupon.discount > 0 ? giftAiCopy('coupon', { code: c.coupon.code, amount: vnd(c.coupon.discount) }) : null,
      },
    ];
  });
}
