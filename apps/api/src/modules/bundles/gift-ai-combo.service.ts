import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { channelCacheKey } from '../../common/client-channel';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { isAdvisorEnabled } from '../ai-advisor/advisor-config';
import { acceptsEffort, AnthropicCallError, postAnthropicMessage } from '../ai-advisor/anthropic.client';
import { DEFAULT_CLAUDE_ADVISOR_MODEL } from '../ai-advisor/llm.client';
import { CatalogService } from '../catalog/catalog.service';
import { channelProductWhere } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { LEGACY_FAKE_PANCAKE_PREFIX } from '../integrations/pancake/pancake-fulfilment';
import { applyQuantityTiers, effectiveQuantityTiers, loadDefaultQuantityTiers } from '../pricing/quantity-tiers';
import { ComboService, goodsAfterComboOf } from '../storefront/combo.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { readFlashBounds } from '../flash-sale/flash-hidden';
import { loadFlashFootprint } from './bundle-read';
import {
  bestGiftCoupon,
  buildGiftComboMessages,
  comboFits,
  comboTotal,
  GIFT_AI_SCHEMA,
  GIFT_BUDGET_RANGE,
  GIFT_PROMPT_POOL_MAX,
  giftPromptCodes,
  parseGiftComboReply,
  pickGiftCombos,
  type GiftBudget,
  type GiftCandidate,
  type GiftComboPlan,
  type GiftCouponOption,
  type GiftRecipient,
} from './gift-ai-combo';

type CardOf = Awaited<ReturnType<CatalogService['cardsByIds']>>[number];
type QuantityTiers = ReturnType<typeof effectiveQuantityTiers>;
type GiftRun = { plans: GiftComboPlan[]; source: 'ai' | 'pick' };

export interface GiftAiComboItemDTO {
  productId: string;
  variationId: string;
  quantity: number;
  /** Thẻ công khai (giá là giá phân loại đại diện = `variationId`). */
  product: CardOf;
}

export interface GiftAiComboDTO {
  /** Khoá ổn định của combo trong một lượt trả (để app quay đúng nút đang thêm). */
  id: string;
  title: string;
  reason: string | null;
  items: GiftAiComboItemDTO[];
  /** Tổng giá lẻ (giá x số lượng), cùng số giỏ tính khi thêm cả combo. */
  total: number;
  /**
   * Mã công khai giảm nhiều nhất, tính như giỏ: trên tiền hàng sau combo toàn sàn và "Mua nhiều giảm sâu" (không phải `total`), để mã có đơn tối thiểu
   * không bị giỏ từ chối. Giỏ và bước thanh toán vẫn kiểm lại điều kiện của khách.
   */
  coupon: { code: string; discount: number } | null;
}

export interface GiftAiComboReply {
  combos: GiftAiComboDTO[];
  /** `ai`: Claude lắp (có thể từ bộ đệm); `pick`: bộ chọn dự phòng theo bán chạy (AI tắt, lỗi, quá giờ hay trả combo sai luật). */
  source: 'ai' | 'pick';
}

/** Combo AI giữ lại chừng này cho cùng kênh, người nhận, ngân sách: mỗi lần mở vẫn kiểm lại giá và tồn, chỉ đỡ gọi Claude. */
export const GIFT_AI_CACHE_TTL_MS = 15 * 60_000;
/** Lượt rơi về bộ chọn dự phòng (Claude lỗi, quá giờ, tắt) giữ ngắn hơn: Claude hồi lại thì khách sớm có combo AI, mà không gọi dồn khi nó đang lỗi. */
export const GIFT_PICK_CACHE_TTL_MS = 2 * 60_000;
/** Kho ứng viên đọc lại sau chừng này (mọi lượt trong 30 giây dùng chung một lần quét catalog). */
export const GIFT_POOL_TTL_MS = 30_000;
/** Khách đang chờ (Mini App bỏ chờ sau 15 giây): Claude chậm hơn thì dùng bộ chọn dự phòng. Sonnet 5.5 effort low đo 02/12/2026: ~5 giây. */
export const GIFT_AI_TIMEOUT_MS = 11_000;
export const GIFT_AI_MAX_TOKENS = 1_500;
/** Trần lượt gọi Claude mỗi giờ của một instance API (bộ đệm 15 phút x 9 tổ hợp x 2 kênh nên bình thường dưới 80); vượt thì dùng dự phòng. */
export const GIFT_AI_CALLS_PER_HOUR = 80;
const POOL_SCAN_MAX = 150;
const COUPON_TTL_MS = 60_000;

/**
 * "AI lắp combo quà Tết 1 chạm" (`POST /bundles/ai-gift-combo`). Kho ứng viên: món bán công khai, kho Tubu giao (cùng điều kiện Hộp Xanh, để giỏ giao được và
 * được Miễn phí giao hàng), còn hàng, không đang Giờ vàng (giá thẻ = giá giỏ), lọc theo kênh: Mini App đang ẩn Mỹ phẩm / thực phẩm bảo vệ sức khoẻ thì các món
 * đó không bao giờ vào prompt hay vào combo (`channelProductWhere` ở câu quét, `cardsByIds` lọc lần nữa). Bộ đệm khoá theo `channelCacheKey()`.
 * Log chỉ mang loại lỗi, không mang prompt, lời model hay khoá.
 */
@Injectable()
export class GiftAiComboService {
  private readonly logger = new Logger(GiftAiComboService.name);
  private readonly key: string;
  private readonly model: string;
  private readonly enabled: boolean;
  private readonly plans = new Map<string, GiftRun & { expiresAt: number }>();
  private readonly inflight = new Map<string, Promise<GiftRun>>();
  private readonly pools = new Map<string, { rows: GiftCandidate[]; cards: Map<string, CardOf>; tiers: Map<string, QuantityTiers>; expiresAt: number }>();
  private coupons: { rows: GiftCouponOption[]; expiresAt: number } | null = null;
  private callWindowStart = 0;
  private callCount = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    config: ConfigService<Env, true>,
    private readonly combo: ComboService,
    private readonly systemConfig: SystemConfigService,
  ) {
    const get = (k: string) => config.get(k as keyof Env, { infer: true }) as string | undefined;
    this.key = (get('ANTHROPIC_API_KEY') ?? '').trim();
    this.model = (get('AI_ADVISOR_CLAUDE_MODEL') ?? '').trim() || DEFAULT_CLAUDE_ADVISOR_MODEL;
    this.enabled = isAdvisorEnabled(get) && this.key.length > 0;
  }

  async suggest(recipient: GiftRecipient, budget: GiftBudget, now: number = Date.now()): Promise<GiftAiComboReply> {
    const channel = channelCacheKey();
    const { rows, cards, tiers } = await this.pool(channel, now);
    const byVariation = new Map(rows.map((c) => [c.variationId, c]));
    const cacheKey = `${channel}:${recipient}:${budget}`;

    const fits = (p: GiftComboPlan) => comboFits(p.lines, byVariation, budget);

    // Bộ đệm còn hạn và mọi combo vẫn hợp kho hiện tại thì dùng; một combo hết hợp (hết hàng, đổi giá) thì lắp lại cho khách có đủ 1–2 combo.
    // Kết quả rỗng cũng được giữ (hạn ngắn): kho ít món thì mỗi lần bấm không gọi lại Claude và ăn hết trần mỗi giờ.
    const cached = this.plans.get(cacheKey);
    const live = cached && cached.expiresAt > now ? cached : null;
    let run: GiftRun;
    if (live && live.plans.every(fits)) {
      run = live;
    } else {
      let pending = this.inflight.get(cacheKey);
      if (!pending) {
        pending = this.generate(rows, recipient, budget).finally(() => this.inflight.delete(cacheKey));
        this.inflight.set(cacheKey, pending);
        const fresh = await pending;
        this.plans.set(cacheKey, { ...fresh, expiresAt: now + (fresh.source === 'ai' && fresh.plans.length > 0 ? GIFT_AI_CACHE_TTL_MS : GIFT_PICK_CACHE_TTL_MS) });
      }
      run = await pending;
    }
    // Lượt chờ chung một lần gọi Claude có thể nhận plan dựng trên kho cũ hơn kho của chính nó: kiểm lại tồn và ngân sách.
    const plans = run.plans.filter(fits);
    const source = run.source;

    const coupons = await this.publicCoupons(now);
    const combos: GiftAiComboDTO[] = [];
    for (const [i, plan] of plans.entries()) {
      const items = plan.lines.flatMap((l) => {
        const product = cards.get(l.productId);
        return product ? [{ productId: l.productId, variationId: l.variationId, quantity: l.quantity, product }] : [];
      });
      const total = comboTotal(plan.lines, (v) => byVariation.get(v)?.price);
      if (items.length !== plan.lines.length || total === null) continue;
      const base = coupons.length > 0 ? await this.couponBase(plan, byVariation, tiers) : null;
      combos.push({ id: `${recipient}-${budget}-${i + 1}`, title: plan.title, reason: plan.reason, items, total, coupon: base === null ? null : bestGiftCoupon(coupons, base) });
    }
    return { combos, source };
  }

  /**
   * Tiền hàng giỏ dùng để tính mã khi khách thêm cả combo (giỏ trống): trừ combo toàn sàn và "Mua nhiều giảm sâu", cùng hàm với `CartService.couponBaseAfterCombo`.
   * Hộp Xanh tự nhường cho mã nên không trừ. Lỗi đọc combo thì null (không gợi ý mã) thay vì hứa một mã giỏ có thể từ chối.
   */
  private async couponBase(plan: GiftComboPlan, byVariation: ReadonlyMap<string, GiftCandidate>, tiers: ReadonlyMap<string, QuantityTiers>): Promise<number | null> {
    const lines = plan.lines.map((l) => {
      const unitPrice = byVariation.get(l.variationId)!.price;
      return { variationId: l.variationId, productId: l.productId, quantity: l.quantity, unitPrice, total: unitPrice * l.quantity, isFlash: false, quantityTiers: tiers.get(l.productId) ?? [] };
    });
    try {
      const match = await this.combo.computeWithGroups(null, lines.map(({ variationId, productId, total, quantity }) => ({ variationId, productId, total, quantity })));
      return goodsAfterComboOf(lines, applyQuantityTiers(match, lines).combo).goodsAfterCombo;
    } catch (e) {
      this.logger.warn(`Combo quà AI: không tính được tiền tính mã (${e instanceof Error ? e.name : 'lỗi'}).`);
      return null;
    }
  }

  private async generate(rows: readonly GiftCandidate[], recipient: GiftRecipient, budget: GiftBudget): Promise<{ plans: GiftComboPlan[]; source: 'ai' | 'pick' }> {
    const range = GIFT_BUDGET_RANGE[budget];
    const affordable = rows.filter((c) => c.price <= range.max).slice(0, GIFT_PROMPT_POOL_MAX);
    if (affordable.length < 2) return { plans: [], source: 'pick' };
    if (this.enabled && this.reserveCall()) {
      const plans = await this.askClaude(affordable, recipient, budget);
      if (plans.length > 0) return { plans, source: 'ai' };
    }
    return { plans: pickGiftCombos(affordable, recipient, budget), source: 'pick' };
  }

  private async askClaude(pool: readonly GiftCandidate[], recipient: GiftRecipient, budget: GiftBudget): Promise<GiftComboPlan[]> {
    const codes = giftPromptCodes(pool);
    const { system, user } = buildGiftComboMessages(recipient, budget, codes);
    const modern = acceptsEffort(this.model);
    try {
      const { text, stopReason } = await postAnthropicMessage({
        key: this.key,
        model: this.model,
        system,
        messages: [{ role: 'user', content: user }],
        maxTokens: GIFT_AI_MAX_TOKENS,
        timeoutMs: GIFT_AI_TIMEOUT_MS,
        lowEffort: modern,
        // Structured outputs: model đời 5 trả đúng dạng JSON; model cũ do admin đặt thì đọc chữ như bình thường.
        ...(modern ? { jsonSchema: GIFT_AI_SCHEMA } : {}),
      });
      if (stopReason !== undefined && stopReason !== 'end_turn') {
        this.logger.warn(`Combo quà AI: Claude dừng sớm (${stopReason.slice(0, 30)}).`);
        return [];
      }
      const plans = parseGiftComboReply(text, codes, recipient, budget);
      if (plans.length === 0) this.logger.warn('Combo quà AI: không có combo hợp luật, dùng bộ chọn dự phòng.');
      return plans;
    } catch (e) {
      this.logger.warn(`Combo quà AI: Claude lỗi (${e instanceof AnthropicCallError ? e.kind : 'error'}).`);
      return [];
    }
  }

  private reserveCall(now: number = Date.now()): boolean {
    if (now - this.callWindowStart >= 3_600_000) {
      this.callWindowStart = now;
      this.callCount = 0;
    }
    if (this.callCount >= GIFT_AI_CALLS_PER_HOUR) return false;
    this.callCount += 1;
    return true;
  }

  /** Kho ứng viên của kênh đang gọi, cho bộ quà Tết lắp sẵn (`TetGiftSetsService`): dùng chung lượt quét và bộ đệm. */
  async giftPool(now: number = Date.now()): Promise<{ rows: readonly GiftCandidate[]; cards: ReadonlyMap<string, CardOf> }> {
    return this.pool(channelCacheKey(), now);
  }

  /** Kho ứng viên của kênh, bán chạy 30 ngày trước. Thẻ giữ kèm để dựng DTO mà không đọc lại catalog. */
  private async pool(channel: string, now: number): Promise<{ rows: GiftCandidate[]; cards: Map<string, CardOf>; tiers: Map<string, QuantityTiers> }> {
    const hit = this.pools.get(channel);
    if (hit && hit.expiresAt > now) return hit;
    const products = await this.prisma.product.findMany({
      where: channelProductWhere({
        ...PUBLIC_PRODUCT_WHERE,
        fulfilment: 'TUBU',
        storefrontId: null,
        variations: { some: { isActive: true, stock: { gt: 0 }, retailPrice: { gt: 0 }, pancakeId: { not: null }, NOT: { pancakeId: { startsWith: LEGACY_FAKE_PANCAKE_PREFIX } } } },
      }),
      select: { id: true, categoryIds: true, shortDesc: true, quantityTiers: true },
      orderBy: [{ soldApp30d: 'desc' }, { id: 'asc' }],
      take: POOL_SCAN_MAX,
    });
    const flash = await loadFlashFootprint(this.prisma, new Date(now), products.map((p) => p.id), await readFlashBounds(this.systemConfig));
    const ids = products.filter((p) => !flash.productIds.has(p.id)).map((p) => p.id);
    const cardList = await this.catalog.cardsByIds(ids);
    const repIds = cardList.flatMap((c) => (c.inStock !== false && c.repVariationId ? [c.repVariationId] : []));
    const categoryIds = [...new Set(products.flatMap((p) => p.categoryIds))];
    const [variations, categories] = await Promise.all([
      repIds.length > 0
        ? this.prisma.variation.findMany({
            where: { id: { in: repIds }, isActive: true, stock: { gt: 0 }, pancakeId: { not: null }, NOT: { pancakeId: { startsWith: LEGACY_FAKE_PANCAKE_PREFIX } } },
            select: { id: true, stock: true },
          })
        : Promise.resolve([] as { id: string; stock: number }[]),
      categoryIds.length > 0 ? this.prisma.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } }) : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const stockOf = new Map(variations.map((v) => [v.id, v.stock]));
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const meta = new Map(products.map((p) => [p.id, p]));
    const cards = new Map<string, CardOf>();
    const rows: GiftCandidate[] = [];
    for (const card of cardList) {
      const stock = card.repVariationId ? stockOf.get(card.repVariationId) : undefined;
      const price = card.salePrice ?? card.basePrice;
      const m = meta.get(card.id);
      if (!card.repVariationId || stock === undefined || !m || !(price > 0)) continue;
      cards.set(card.id, card);
      rows.push({
        productId: card.id,
        variationId: card.repVariationId,
        name: card.name,
        brand: card.brand ?? null,
        price,
        stock,
        categoryIds: m.categoryIds,
        categoryNames: m.categoryIds.flatMap((id) => (catName.has(id) ? [catName.get(id)!] : [])),
        shortDesc: m.shortDesc ?? null,
      });
    }
    const defaults = products.some((p) => p.quantityTiers == null) ? await loadDefaultQuantityTiers(this.systemConfig) : [];
    const tiers = new Map(products.map((p) => [p.id, effectiveQuantityTiers({ quantityTiers: p.quantityTiers, fulfilment: 'TUBU', storefrontId: null }, defaults)]));
    const entry = { rows, cards, tiers, expiresAt: now + GIFT_POOL_TTL_MS };
    this.pools.set(channel, entry);
    return entry;
  }

  /**
   * Mã PUBLIC đang chạy mà khách nào cũng gõ được: không gắn sản phẩm, không chỉ dành khách mới, còn lượt. Mã CLAIM (kho "Nhận mã") và mã lô thẻ không vào:
   * phải nhận trước mới dùng. Giỏ vẫn kiểm lại lượt dùng của từng khách.
   */
  private async publicCoupons(now: number): Promise<GiftCouponOption[]> {
    if (this.coupons && this.coupons.expiresAt > now) return this.coupons.rows;
    const at = new Date(now);
    const rows = await this.prisma.coupon.findMany({
      where: { scope: 'PUBLIC', isActive: true, newCustomerOnly: false, batch: null, startAt: { lte: at }, endAt: { gte: at }, type: { in: ['AMOUNT', 'PERCENT'] } },
      select: { code: true, type: true, value: true, minOrder: true, maxDiscount: true, applyTo: true, usageLimit: true, usedCount: true },
      orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    const usable = rows
      .filter((r) => r.applyTo === null && (r.usageLimit === null || r.usedCount < r.usageLimit))
      .map(({ code, type, value, minOrder, maxDiscount }) => ({ code, type, value, minOrder, maxDiscount }));
    this.coupons = { rows: usable, expiresAt: now + COUPON_TTL_MS };
    return usable;
  }
}
