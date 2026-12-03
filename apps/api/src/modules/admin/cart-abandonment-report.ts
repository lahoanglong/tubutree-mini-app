/**
 * Báo cáo tỉ lệ bỏ giỏ (chỉ đọc, không dữ liệu cá nhân): phễu sự kiện trong khoảng ngày, giỏ đang nằm trong khung nhắc, và hiệu quả lượt nhắc.
 * "Người" ở phễu là `userId` (đã đăng nhập) hoặc `anonymousId`; một người đếm một lần dù bấm nhiều lần. Tỉ lệ là xấp xỉ theo sự kiện:
 * người thêm giỏ nhưng không có `order_placed` trong cùng khoảng ngày coi như chưa mua (có thể mua ngay sau khoảng ngày).
 */
export const CART_FUNNEL_EVENTS = ['add_to_cart', 'checkout_started', 'order_placed'] as const;
export type CartFunnelEvent = (typeof CART_FUNNEL_EVENTS)[number];

/** Lượt nhắc được tính là "có đặt đơn sau nhắc" khi khách có đơn trong chừng này giờ kể từ lúc nhắc. */
export const REMINDER_CONVERSION_HOURS = 48;

export interface FunnelRow {
  eventName: string;
  actors: number;
  events: number;
}

export interface AbandonStepRow {
  step: string | null;
  events: number;
}

export interface CartAbandonmentReport {
  funnel: Record<CartFunnelEvent, { actors: number; events: number }>;
  /** Người thêm giỏ mà chưa có đơn trong khoảng ngày; null khi chưa ai thêm giỏ (chưa có mẫu số). */
  addedNotOrderedActors: number;
  /** addedNotOrderedActors / người thêm giỏ, làm tròn 1 chữ số %; null khi không có mẫu số. */
  cartAbandonRatePct: number | null;
  /** Người vào thanh toán mà không đặt: 1 - order_placed / checkout_started (null khi chưa ai vào thanh toán). */
  checkoutAbandonRatePct: number | null;
  /** Sự kiện `checkout_abandoned` theo bước khách bỏ (shipping, payment...). */
  checkoutAbandonedByStep: { step: string; events: number }[];
  reminders: {
    /** Khách được nhắc (giỏ có `abandonRemindedAt` trong khoảng ngày). */
    reminded: number;
    /** Trong số đó có đơn trong REMINDER_CONVERSION_HOURS giờ sau lúc nhắc. */
    orderedAfterReminder: number;
    conversionPct: number | null;
  };
  /** Giỏ còn món bán được, đang nằm trong khung chờ nhắc ngay lúc này (ảnh chụp, không theo khoảng ngày). */
  openCartsInWindow: number;
}

const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

export function foldCartAbandonment(input: {
  funnel: readonly FunnelRow[];
  addedNotOrderedActors: number;
  abandonedSteps: readonly AbandonStepRow[];
  reminded: number;
  orderedAfterReminder: number;
  openCartsInWindow: number;
}): CartAbandonmentReport {
  const funnel = Object.fromEntries(CART_FUNNEL_EVENTS.map((e) => [e, { actors: 0, events: 0 }])) as CartAbandonmentReport['funnel'];
  for (const r of input.funnel) {
    if ((CART_FUNNEL_EVENTS as readonly string[]).includes(r.eventName)) funnel[r.eventName as CartFunnelEvent] = { actors: Number(r.actors), events: Number(r.events) };
  }
  const added = funnel.add_to_cart.actors;
  const started = funnel.checkout_started.actors;
  const placed = funnel.order_placed.actors;
  const steps = new Map<string, number>();
  for (const s of input.abandonedSteps) steps.set(s.step ?? 'unknown', (steps.get(s.step ?? 'unknown') ?? 0) + Number(s.events));
  return {
    funnel,
    addedNotOrderedActors: Math.min(input.addedNotOrderedActors, added),
    cartAbandonRatePct: pct(Math.min(input.addedNotOrderedActors, added), added),
    checkoutAbandonRatePct: started > 0 ? pct(Math.max(0, started - placed), started) : null,
    checkoutAbandonedByStep: [...steps].map(([step, events]) => ({ step, events })).sort((a, b) => b.events - a.events || a.step.localeCompare(b.step)),
    reminders: {
      reminded: input.reminded,
      orderedAfterReminder: Math.min(input.orderedAfterReminder, input.reminded),
      conversionPct: pct(Math.min(input.orderedAfterReminder, input.reminded), input.reminded),
    },
    openCartsInWindow: input.openCartsInWindow,
  };
}
