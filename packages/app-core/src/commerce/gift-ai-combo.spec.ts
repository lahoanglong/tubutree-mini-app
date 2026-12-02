import { describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '../api/catalog';
import type { HttpClient } from '../http';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { claimsIn } from './copy-claims-guard';
import {
  GIFT_AI_BUDGETS,
  GIFT_AI_COPY,
  GIFT_AI_COPY_MAX,
  GIFT_AI_RECIPIENTS,
  giftAiComboQuery,
  giftAiComboViews,
  giftAiCopy,
  type GiftAiComboDTO,
  type GiftAiCopyKey,
} from './gift-ai-combo';
import { GIFT_AI_ENTRY_COPY, GIFT_AI_ENTRY_COPY_MAX } from './gift-ai-entry';

const NOW = Date.parse('2026-12-02T10:00:00Z');

const product = (id: string, price: number, over: Partial<ProductCard> = {}): ProductCard =>
  ({ id, slug: `sp-${id}`, name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, inStock: true, ...over }) as ProductCard;

const combo = (over: Partial<GiftAiComboDTO> = {}): GiftAiComboDTO => ({
  id: 'partner-500k-1m-1',
  title: 'Combo Tết thanh tao',
  reason: 'Trà và mật ong ấm áp.',
  items: [
    { productId: 'a', variationId: 'v-a', quantity: 1, product: product('a', 245_000) },
    { productId: 'b', variationId: 'v-b', quantity: 2, product: product('b', 160_000) },
  ],
  total: 565_000,
  coupon: { code: 'XANH10', discount: 50_000 },
  ...over,
});

describe('giftAiComboViews', () => {
  it('dòng giỏ theo đúng số lượng, tên có "× n", câu mã giảm giá có số tiền', () => {
    const [v] = giftAiComboViews({ combos: [combo()], source: 'ai' }, NOW);
    expect(v!.lines).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-b', quantity: 2 },
    ]);
    expect(v!.items.map((i) => i.name)).toEqual(['Món a', 'Món b × 2']);
    expect(v!.items.map((i) => i.slug)).toEqual(['sp-a', 'sp-b']);
    expect(v!.total).toBe(565_000);
    expect(v!.couponText).toBe('Nhập mã XANH10 khi thanh toán để giảm thêm 50.000đ');
    expect(v!.reason).toBe('Trà và mật ong ấm áp.');
  });

  it('bỏ combo một món, số lượng sai, tổng không dương; không mã thì không câu mã', () => {
    const bad = [
      combo({ items: [combo().items[0]!] }),
      combo({ items: [combo().items[0]!, { ...combo().items[1]!, quantity: 0 }] }),
      combo({ total: 0 }),
    ];
    expect(giftAiComboViews({ combos: bad, source: 'ai' }, NOW)).toEqual([]);
    expect(giftAiComboViews({ combos: [combo({ coupon: null })], source: 'pick' }, NOW)[0]!.couponText).toBeNull();
    expect(giftAiComboViews(undefined, NOW)).toEqual([]);
  });
});

describe('giftAiComboQuery', () => {
  it('POST đúng đường, công khai, khoá có tiền tố bundles, không thử lại', async () => {
    const post = vi.fn().mockResolvedValue({ combos: [], source: 'pick' });
    const q = giftAiComboQuery({ post } as unknown as HttpClient, 'family', 'over1m');
    expect(q.queryKey).toEqual(['bundles', 'gift-ai', 'family', 'over1m']);
    expect(q.retry).toBe(false);
    await q.queryFn();
    expect(post).toHaveBeenCalledWith('/bundles/ai-gift-combo', { recipient: 'family', budget: 'over1m' }, { anonymous: true });
  });

  it('danh sách lựa chọn khớp API (GIFT_RECIPIENTS, GIFT_BUDGETS của bundles/gift-ai-combo.ts)', () => {
    expect(GIFT_AI_RECIPIENTS).toEqual(['partner', 'family', 'colleague']);
    expect(GIFT_AI_BUDGETS).toEqual(['under500k', '500k-1m', 'over1m']);
  });
});

describe('GIFT_AI_COPY', () => {
  it('không thuật ngữ cấm, không tuyên bố, không vượt ngân sách với giá trị xấu nhất', () => {
    const worst = { code: 'TETXANH2027-DOITAC-01', amount: '1.250.000đ', name: 'x'.repeat(100), n: 3 };
    for (const key of Object.keys(GIFT_AI_COPY) as GiftAiCopyKey[]) {
      const text = giftAiCopy(key, worst);
      for (const { pattern, use } of FORBIDDEN_TERMS) expect(text, `${key}: dùng "${use}"`).not.toMatch(pattern);
      expect(claimsIn(text), key).toEqual([]);
      expect(text.length, key).toBeLessThanOrEqual(GIFT_AI_COPY_MAX[key]);
    }
  });

  it('chữ dòng lối vào (mô-đun riêng của trang) cũng không thuật ngữ cấm, không tuyên bố, không vượt ngân sách', () => {
    for (const key of Object.keys(GIFT_AI_ENTRY_COPY) as (keyof typeof GIFT_AI_ENTRY_COPY)[]) {
      const text = GIFT_AI_ENTRY_COPY[key];
      for (const { pattern, use } of FORBIDDEN_TERMS) expect(text, `${key}: dùng "${use}"`).not.toMatch(pattern);
      expect(claimsIn(text), key).toEqual([]);
      expect(text.length, key).toBeLessThanOrEqual(GIFT_AI_ENTRY_COPY_MAX[key]);
    }
  });
});
