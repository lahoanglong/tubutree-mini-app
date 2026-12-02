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
  /** Mã công khai giảm nhiều nhất cho tổng này; giỏ và bước thanh toán vẫn kiểm lại điều kiện của khách. */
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
  private readonly plans = new Map<string, { plans: GiftComboPlan[]; source: 'ai' | 'pick'; expiresAt: number }>();
  private readonly inflight = new Map<string, Promise<{ plans: GiftComboPlan[]; source: 'ai' | 'pick' }>>();
  private readonly pools = new Map<string, { rows: GiftCandidate[]; cards: Map<string, CardOf>; expiresAt: number }>();
  private coupons: { rows: GiftCouponOption[]; expiresAt: number } | null = null;
  private callWindowStart = 0;
  private callCount = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    config: ConfigService<Env, true>,
  ) {
    const get = (k: string) => config.get(k as keyof Env, { infer: true }) as string | undefined;
    this.key = (get('ANTHROPIC_API_KEY') ?? '').trim();
    this.model = (get('AI_ADVISOR_CLAUDE_MODEL') ?? '').trim() || DEFAULT_CLAUDE_ADVISOR_MODEL;
    this.enabled = isAdvisorEnabled(get) && this.key.length > 0;
  }

  async suggest(recipient: GiftRecipient, budget: GiftBudget, now: number = Date.now()): Promise<GiftAiComboReply> {
    const channel = channelCacheKey();
    const { rows, cards } = await this.pool(channel, now);
    const byVariation = new Map(rows.map((c) => [c.variationId, c]));
    const cacheKey = `${channel}:${recipient}:${budget}`;

    const cached = this.plans.get(cacheKey);
    const stillFit = cached && cached.expiresAt > now ? cached.plans.filter((p) => comboFits(p.lines, byVariation, budget)) : [];
    let plans: GiftComboPlan[];
    let source: 'ai' | 'pick';
    if (cached && stillFit.length > 0) {
      plans = stillFit;
      source = cached.source;
    } else {
      let run = this.inflight.get(cacheKey);
      if (!run) {
        run = this.generate(rows, recipient, budget).finally(() => this.inflight.delete(cacheKey));
        this.inflight.set(cacheKey, run);
      }
      ({ plans, source } = await run);
      if (plans.length > 0) this.plans.set(cacheKey, { plans, source, expiresAt: now + (source === 'ai' ? GIFT_AI_CACHE_TTL_MS : GIFT_PICK_CACHE_TTL_MS) });
    }

    const coupons = await this.publicCoupons(now);
    const combos = plans.flatMap((plan, i) => {
      const items = plan.lines.flatMap((l) => {
        const product = cards.get(l.productId);
        return product ? [{ productId: l.productId, variationId: l.variationId, quantity: l.quantity, product }] : [];
      });
      const total = comboTotal(plan.lines, (v) => byVariation.get(v)?.price);
      if (items.length !== plan.lines.length || total === null) return [];
      return [{ id: `${recipient}-${budget}-${i + 1}`, title: plan.title, reason: plan.reason, items, total, coupon: bestGiftCoupon(coupons, total) }];
    });
    return { combos, source };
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

  /** Kho ứng viên của kênh, bán chạy 30 ngày trước. Thẻ giữ kèm để dựng DTO mà không đọc lại catalog. */
  private async pool(channel: string, now: number): Promise<{ rows: GiftCandidate[]; cards: Map<string, CardOf> }> {
    const hit = this.pools.get(channel);
    if (hit && hit.expiresAt > now) return hit;
    const products = await this.prisma.product.findMany({
      where: channelProductWhere({
        ...PUBLIC_PRODUCT_WHERE,
        fulfilment: 'TUBU',
        storefrontId: null,
        variations: { some: { isActive: true, stock: { gt: 0 }, retailPrice: { gt: 0 }, pancakeId: { not: null }, NOT: { pancakeId: { startsWith: LEGACY_FAKE_PANCAKE_PREFIX } } } },
      }),
      select: { id: true, categoryIds: true, shortDesc: true },
      orderBy: [{ soldApp30d: 'desc' }, { id: 'asc' }],
      take: POOL_SCAN_MAX,
    });
    const flash = await loadFlashFootprint(this.prisma, new Date(now), products.map((p) => p.id));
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
    const entry = { rows, cards, expiresAt: now + GIFT_POOL_TTL_MS };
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
