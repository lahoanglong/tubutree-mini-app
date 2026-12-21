import {
  FREESHIP_UPSELL_MAX_PRICE,
  type FreeshipUpsellZone,
  type GiftTrialSummaryDTO,
} from '@tubutree/shared-types';
import type { LineFulfiller } from '../api/cart';
import { FREESHIP_ADDON_WINDOW, type FreeshipAddonCandidate } from '../commerce/freeship-progress';
import { vnd } from '../commerce/money';
import { fillCopy } from '../shop-copy';

/**
 * Dải "mua thêm món nhỏ" ở đầu Giỏ (tubu-w7-02), dùng chung cho Mini App và web: mốc kế tiếp khách đang nhắm, dòng nói số còn thiếu, và các món gợi ý.
 * Hai mốc đọc từ dữ liệu máy chủ, không ghi cứng: Miễn phí giao hàng theo `freeshipThreshold` của giỏ (mặc định 199.000đ), quà dùng thử 0đ theo
 * `giftTrial.minOrder` (khoá `commerce.gift_trial_min_order`, mặc định 299.000đ). Dải chỉ đổi thứ tự khách nhìn thấy món; tiền, quà và điểm vẫn do máy chủ tính.
 */

/** Số món tối đa trên dải: một hàng ba ô gọn (cùng hàng "Mua kèm" của trang chi tiết), không cuộn ngang, chỉ cao một hàng ở khổ 375. */
export const AOV_ADDON_MAX = 3;
/** Dưới số này thì ẩn cả dải (PO duyệt sàn 2 ở tubu-w7-02): một thẻ trơ dưới dòng chữ trông như lỗi, và khách vẫn còn nút "Mua thêm" của thanh Miễn phí giao hàng. */
export const AOV_ADDON_MIN = 2;
/** Trần giá một món nhỏ (đồng), cùng số máy chủ dùng khi xếp `GET /upsell/freeship`. */
export const AOV_ADDON_MAX_PRICE = FREESHIP_UPSELL_MAX_PRICE;

/**
 * Khoảng thiếu mà một hai món nhỏ còn bù nổi (đồng). Kiện Thực phẩm/Hoa chỉ được nhắm khi còn thiếu tới mức này. Phần Tubu Tree giao còn thiếu hơn mức này mà
 * có kiện khu gần mốc thì dải nhắm kiện khu (bù được thật); không có kiện khu thì vẫn nhắm Tubu Tree như trước.
 */
export const AOV_BOOSTER_MAX_GAP = 80_000;

export type AovStage = 'freeship' | 'gift' | 'zone';

export interface AovUpsellGoal {
  /** `freeship`: chưa được Miễn phí giao hàng. `gift`: đã được, còn thiếu để mở quà dùng thử 0đ đầu tiên. `zone`: kiện Thực phẩm/Hoa còn thiếu tới mốc miễn phí giao của gian hàng. */
  stage: AovStage;
  /** Chỉ ở `zone`: khu của kiện, gửi kèm `GET /upsell/freeship?zone=` để chỉ gợi ý hàng cùng gian hàng. */
  zone?: FreeshipUpsellZone;
  /** Chỉ ở `zone`: gian hàng của kiện (`ZoneFreeshipTarget.storefrontId`). */
  storefrontId?: string;
  /** Số còn thiếu tới mốc (đồng, > 0): cũng là `gap` gửi cho `GET /upsell/freeship`. */
  shortfall: number;
  /** Mốc đang nhắm (đồng). */
  target: number;
  /**
   * Dòng đầu dải. Mốc giao hàng: tiêu đề không số, vì thanh tiến độ ngay trên dải đã nói "Mua thêm {số} để được Miễn phí giao hàng" (`freeship.progress`)
   * và một màn không nói một tin hai lần. Mốc quà: câu có số còn thiếu tới quà, vì ở đầu Giỏ chỉ dải này nói số đó (dải ngay trên chỉ báo đã Miễn phí giao hàng).
   */
  headline: string;
}

/** Kiện Thực phẩm/Hoa đang nhắm: khu, gian hàng, số còn thiếu (đồng nguyên, > 0) và mốc miễn phí giao của gian hàng. */
export interface ZoneFreeshipTarget {
  zone: FreeshipUpsellZone;
  /** Gian hàng của kiện: dòng tạm của món vừa thêm được tính vào đúng kiện này, không vào phần Tubu Tree giao. */
  storefrontId: string;
  shortfall: number;
  target: number;
}

/** Dòng giỏ đủ để tính kiện Thực phẩm/Hoa: giỏ máy chủ (`CartLine`) cùng dạng này. */
export interface ZoneCartLine {
  total: number;
  stock: number;
  fulfiller?: { kind: string; storefrontId?: string | null } | null;
  foodLine?: boolean;
  flowerLine?: boolean;
  zoneFreeShipFrom?: number;
}

/**
 * Kiện Thực phẩm/Hoa gần mốc miễn phí giao nhất trong các dòng ĐANG CHỌN, hoặc null. Mỗi gian hàng tự giao là một kiện riêng (checkout tách đơn theo gian hàng)
 * với mốc riêng do máy chủ gắn vào dòng (`zoneFreeShipFrom`, chỉ có khi kiện có mất phí). Dòng hết hàng không cộng, như thanh Miễn phí giao hàng. Chỉ nhắm kiện
 * còn thiếu từ 1 đồng tới `AOV_BOOSTER_MAX_GAP`; nhiều kiện thì kiện thiếu ít nhất (bù được bằng ít tiền nhất). Hàng đã đạt mốc hay không có mốc: null.
 */
export function zoneFreeshipTarget(
  lines: readonly ZoneCartLine[] | null | undefined,
): ZoneFreeshipTarget | null {
  // Kiện cộng MỌI dòng của gian hàng như checkout, không chỉ dòng mang cờ khu: hàng gian hàng tự đăng (không mã CDL-) không có cờ `foodLine` nhưng vẫn cùng kiện.
  // Khu lấy từ bất kỳ dòng nào của kiện có cờ; kiện không dòng nào có cờ không thuộc khu nào nên bỏ qua.
  const parcels = new Map<
    string,
    { zone: FreeshipUpsellZone | null; storefrontId: string; target: number; base: number }
  >();
  for (const l of lines ?? []) {
    const target = l.zoneFreeShipFrom;
    const store = l.fulfiller?.kind === 'MERCHANT' ? l.fulfiller.storefrontId : null;
    if (!store || typeof target !== 'number' || !(target > 0) || !(l.stock > 0)) continue;
    const parcel = parcels.get(store) ?? { zone: null, storefrontId: store, target, base: 0 };
    parcel.zone ??= l.foodLine ? 'food' : l.flowerLine ? 'flower' : null;
    parcel.base += Number.isFinite(l.total) && l.total > 0 ? l.total : 0;
    parcels.set(store, parcel);
  }
  let best: ZoneFreeshipTarget | null = null;
  for (const p of parcels.values()) {
    const shortfall = Math.ceil(p.target - p.base);
    if (
      p.zone &&
      shortfall > 0 &&
      shortfall <= AOV_BOOSTER_MAX_GAP &&
      (!best || shortfall < best.shortfall)
    )
      best = { zone: p.zone, storefrontId: p.storefrontId, shortfall, target: p.target };
  }
  return best;
}

/** Khoá của một mốc kiện khu (gian hàng + số còn thiếu): dải báo khoá này khi nguồn về mà không đủ món, giỏ nhớ để lùi về mốc Tubu Tree hay quà. */
export const aovZoneKey = (t: { storefrontId?: string; shortfall: number }): string =>
  `${t.storefrontId ?? ''}:${t.shortfall}`;

/**
 * Kiện khu đưa vào `aovUpsellGoal`, hoặc null. Chỉ khi cờ `commerce.freeship_booster_enabled` bật: kiện khu không có nguồn dự phòng (kệ Bán chạy là hàng Tubu
 * Tree giao), nhắm nó lúc cờ tắt là mất dải Tubu/quà vẫn hiện được. Mốc kiện mà dải vừa báo không đủ món (`emptyKey`) cũng bỏ, giỏ quay về mốc kế tiếp.
 */
export function aovZoneInput(
  target: ZoneFreeshipTarget | null,
  opts: { boosterOn: boolean; emptyKey?: string | null },
): ZoneFreeshipTarget | null {
  if (!target || !opts.boosterOn) return null;
  return opts.emptyKey === aovZoneKey(target) ? null : target;
}

/** Phần nơi giao của dòng tạm khi khách thêm món từ dải (giỏ optimistic), cùng dạng `CartLine`. */
export interface AddonParcelFields {
  fulfiller?: LineFulfiller;
  foodLine?: true;
  flowerLine?: true;
  zoneFreeShipFrom?: number;
}

/**
 * Dòng tạm của món vừa thêm từ dải mốc kiện khu thuộc đúng kiện đang nhắm (gian hàng, khu, mốc), để thanh Miễn phí giao hàng của Tubu Tree không cộng nhầm
 * món đó và dải tính lại số còn thiếu của kiện ngay, trước khi giỏ đọc lại về. Mốc khác thì rỗng: dòng tạm là hàng Tubu Tree giao như trước.
 */
export function zoneAddonLineFields(goal: AovUpsellGoal | null | undefined): AddonParcelFields {
  if (goal?.stage !== 'zone' || !goal.zone || !goal.storefrontId) return {};
  return {
    fulfiller: { kind: 'MERCHANT', storefrontId: goal.storefrontId, name: '' },
    ...(goal.zone === 'food' ? { foodLine: true as const } : { flowerLine: true as const }),
    zoneFreeShipFrom: goal.target,
  };
}

export interface AovUpsellGoalInput {
  /** Tiền hàng đang chọn tính mốc: phần Tubu Tree giao, không gồm dòng hết hàng (cùng số với thanh Miễn phí giao hàng và với `giftTrialBase` của máy chủ). */
  base: number;
  /** Thanh Miễn phí giao hàng đang vẽ; null khi giỏ không có phần Tubu Tree giao (không mốc nào áp dụng). */
  freeship: { reached: boolean; remaining: number; threshold: number } | null;
  /** Khối quà của giỏ hoặc của phần đang chọn; thiếu khi cờ tắt, hết quà, hay giá phần chọn chưa về. */
  giftTrial?: GiftTrialSummaryDTO | null;
  /** Giỏ có hàng gian hàng tự giao: dòng chữ nói rõ chỉ hàng Tubu Tree giao được tính. */
  tubuOnly?: boolean;
  /** Kiện Thực phẩm/Hoa gần mốc miễn phí giao nhất (`zoneFreeshipTarget`); null khi không kiện nào đủ gần. */
  zone?: ZoneFreeshipTarget | null;
}

/**
 * Mốc kế tiếp của giỏ, hoặc null khi không còn gì để nhắm (đã Miễn phí giao hàng và quà đã mở, khách đã chọn không nhận quà, hay không có quà).
 * Thứ tự: Miễn phí giao hàng của Tubu Tree (còn thiếu tới `AOV_BOOSTER_MAX_GAP`, hoặc bao nhiêu cũng được khi không có kiện khu gần mốc); rồi kiện Thực phẩm/Hoa
 * gần mốc (khách đỡ thật một khoản phí giao); rồi quà dùng thử 0đ khi đã Miễn phí giao hàng. Chưa đạt Miễn phí giao hàng thì không bao giờ nói chuyện quà.
 * Mốc quà xét theo `base` của app, không theo cờ `unlocked` của máy chủ, để dải đổi ngay khi khách vừa thêm món (giỏ tạm), không chờ giỏ đọc lại.
 */
export function aovUpsellGoal(input: AovUpsellGoalInput): AovUpsellGoal | null {
  const { freeship, giftTrial } = input;
  if (
    freeship &&
    !freeship.reached &&
    freeship.remaining > 0 &&
    (freeship.remaining <= AOV_BOOSTER_MAX_GAP || !input.zone)
  ) {
    return {
      stage: 'freeship',
      shortfall: Math.ceil(freeship.remaining),
      target: freeship.threshold,
      headline: fillCopy('freeship.addonsTitle'),
    };
  }
  if (input.zone) {
    const { zone, storefrontId, shortfall, target } = input.zone;
    return {
      stage: 'zone',
      zone,
      storefrontId,
      shortfall,
      target,
      headline: fillCopy(zone === 'food' ? 'aov.zoneLineFood' : 'aov.zoneLineFlower', {
        amount: vnd(shortfall),
      }),
    };
  }
  if (!freeship?.reached) return null;
  if (!giftTrial || giftTrial.declined || giftTrial.options.length === 0) return null;
  const base = Math.max(0, Number.isFinite(input.base) ? input.base : 0);
  const target = giftTrial.minOrder;
  if (!(target > base)) return null;
  const shortfall = Math.ceil(target - base);
  return {
    stage: 'gift',
    shortfall,
    target,
    headline: fillCopy(input.tubuOnly === true ? 'aov.giftLineTubu' : 'aov.giftLine', {
      amount: vnd(shortfall),
    }),
  };
}

export interface AovGiftRowInput {
  goal: AovUpsellGoal | null;
  /** Dải mua thêm báo về (`onShownChange`): true đang hiện, false không hiện, null còn chờ nguồn món. */
  railShown: boolean | null;
  /** Cùng `base` đã đưa vào `aovUpsellGoal` (tiền hàng app đang thấy, gồm giỏ tạm). */
  base: number;
  giftTrial: GiftTrialSummaryDTO | null | undefined;
}

/**
 * Ô quà khoá dưới danh sách Giỏ ("🎁 Thêm {số} để nhận quà dùng thử 0đ") có được hiện không. Không hiện khi:
 * - dải mốc quà đang hiện hay còn chờ nguồn món: dải nói số còn thiếu ở đầu Giỏ, ô không nói lại, và không hiện rồi biến mất lúc dải tải xong;
 * - tiền hàng app đang thấy đã đủ mốc mà khối quà của máy chủ chưa mở (giỏ tạm vừa thêm món, giỏ chưa đọc lại): ô không được nói "Thêm …" lúc khách đã đủ.
 * Dải không hiện (dưới 2 món, nguồn lỗi) thì ô nói số còn thiếu như cũ. Ô đã mở quà (tên quà, nút "Đổi") không qua hàm này.
 */
export function aovGiftLockedRowShown(input: AovGiftRowInput): boolean {
  if (input.goal?.stage === 'gift' && input.railShown !== false) return false;
  const gift = input.giftTrial;
  if (!gift || gift.options.length === 0 || gift.options.some((o) => o.unlocked)) return true;
  return input.base < gift.minOrder;
}

/** Món là quà dùng thử 0đ của đợt đang chạy: không gợi ý khách trả tiền cho món mà đơn đủ mốc được tặng. */
export function aovGiftExclusions(giftTrial: GiftTrialSummaryDTO | null | undefined): {
  slugs: Set<string>;
  variationIds: Set<string>;
} {
  const slugs = new Set<string>();
  const variationIds = new Set<string>();
  for (const o of giftTrial?.options ?? []) {
    if (o.slug) slugs.add(o.slug);
    variationIds.add(o.variationId);
  }
  return { slugs, variationIds };
}

export interface AovPickOptions {
  shortfall: number;
  /** Món đã trong giỏ (theo slug hoặc phân loại): không gợi ý lại. */
  inCartSlugs?: ReadonlySet<string>;
  inCartVariationIds?: ReadonlySet<string>;
  /** Món không được gợi ý (quà dùng thử 0đ, `aovGiftExclusions`). */
  excludeSlugs?: ReadonlySet<string>;
  excludeVariationIds?: ReadonlySet<string>;
  /** Món được đắt hơn số còn thiếu tối đa chừng này; mặc định `FREESHIP_ADDON_WINDOW`. Nguồn `GET /upsell/freeship` truyền `FREESHIP_BOOSTER_WINDOW`. */
  window?: number;
  /** Nguồn đã xếp ở máy chủ (bán chạy trước): giữ thứ tự nguồn trong nhóm món bù đủ. */
  ranked?: boolean;
}

/**
 * Món nhỏ gợi ý mua thêm: đang bán và còn hàng, có phân loại để thêm một chạm, giá dương không quá `AOV_ADDON_MAX_PRICE` và không quá số còn thiếu + cửa sổ,
 * chưa có trong giỏ, không phải quà 0đ, mỗi sản phẩm một thẻ. Thứ tự: món bù đủ khoảng thiếu một mình trước (nguồn đã xếp thì giữ thứ tự nguồn, không thì rẻ
 * trước để khách vượt mốc ít tiền nhất), rồi món gần đủ (đắt trước: gần số còn thiếu nhất). Tối đa `AOV_ADDON_MAX` (3); dưới `AOV_ADDON_MIN` thì rỗng.
 * Giá là giá thẻ app đang hiện (gồm Giờ vàng), nên món máy chủ trả vẫn được xét lại theo giá và giỏ mới nhất.
 */
export function pickAovAddons<T extends FreeshipAddonCandidate>(
  candidates: readonly T[] | null | undefined,
  opts: AovPickOptions,
): T[] {
  const { shortfall } = opts;
  if (!(shortfall > 0)) return [];
  const maxPrice = Math.min(
    AOV_ADDON_MAX_PRICE,
    shortfall + (opts.window ?? FREESHIP_ADDON_WINDOW),
  );
  const seen = new Set<string>();
  const eligible: T[] = [];
  for (const c of candidates ?? []) {
    if (!c.inStock || !c.variationId || !(c.price > 0) || c.price > maxPrice || seen.has(c.slug))
      continue;
    if (opts.inCartSlugs?.has(c.slug) || opts.inCartVariationIds?.has(c.variationId)) continue;
    if (opts.excludeSlugs?.has(c.slug) || opts.excludeVariationIds?.has(c.variationId)) continue;
    seen.add(c.slug);
    eligible.push(c);
  }
  const closers = eligible.filter((c) => c.price >= shortfall);
  if (!opts.ranked) closers.sort((a, b) => a.price - b.price);
  const partial = eligible.filter((c) => c.price < shortfall).sort((a, b) => b.price - a.price);
  const picked = [...closers, ...partial].slice(0, AOV_ADDON_MAX);
  return picked.length >= AOV_ADDON_MIN ? picked : [];
}
