import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLOWER_CARD_TEMPLATES, FLOWER_DELIVERY_SLOTS } from '@tubutree/shared-types';
import { buildPilotPlan, pilotApplyBlockers, validatePilotItems, type PilotItemInput } from './storefront-pilot-plan';

const load = (f: string): PilotItemInput[] => JSON.parse(readFileSync(join(__dirname, '../../../../scripts/pilot-pack', f), 'utf8'));
const food = load('pilot-food-10.draft.json');
const flower = load('pilot-flower-10.draft.json');

describe('gói pilot 10 Thực phẩm + 10 Hoa (dry-run, KHÔNG bật công khai)', () => {
  it('đủ 10 món mỗi mảng, qua kiểm hợp lệ và dựng được kế hoạch; gian hàng KHÔNG công khai, món chưa kích hoạt', () => {
    expect(food).toHaveLength(10);
    expect(flower).toHaveLength(10);
    expect(validatePilotItems('food', food)).toEqual([]);
    expect(validatePilotItems('flower', flower)).toEqual([]);
    for (const [zone, items] of [['food', food], ['flower', flower]] as const) {
      const plan = buildPilotPlan(zone, items);
      expect(plan.storefront.isPublished).toBe(false);
      expect(plan.storefront.warehouseCity).toBe('TP.HCM');
      expect(plan.products).toHaveLength(10);
      expect(new Set(plan.products.map((p) => p.slug)).size).toBe(10);
    }
  });

  it('chuẩn B2C: không chữ "sỉ"/thùng/giá sỉ trong tên và mô tả, không khoá giá sỉ, giá bán lẻ nguyên đồng', () => {
    for (const it of [...food, ...flower]) {
      expect(`${it.name} ${it.description}`).not.toMatch(/(^|[^\p{L}])sỉ([^\p{L}]|$)|thùng|giá sỉ|đại lý/iu);
      expect(Object.keys(it).sort()).toEqual(['description', 'images', 'name', 'retailPrice', 'sku', 'stock']);
      expect(Number.isInteger(it.retailPrice) && it.retailPrice >= 10_000).toBe(true);
    }
  });

  it('còn ảnh giữ chỗ example.com: dry-run chạy được nhưng cổng ghi DB báo từng SKU phải thay ảnh', () => {
    const blockers = pilotApplyBlockers([...food, ...flower]);
    expect(blockers).toHaveLength(20);
    expect(blockers[0]).toContain('example.com');
    expect(pilotApplyBlockers([{ ...food[0]!, images: ['https://cdn.tubutree.com/a.jpg'] }])).toEqual([]);
    expect(pilotApplyBlockers([{ ...food[0]!, images: ['https://cdn.tubutree.com/a.jpg'], name: 'Gạo giá sỉ thùng' }])).toHaveLength(1);
  });

  it('kịch bản hoa: sáu khung hoả tốc 2 giờ và bốn câu chúc nhanh đủ cho mọi món hoa (thiệp, người nhận, khung giờ)', () => {
    expect(FLOWER_DELIVERY_SLOTS).toHaveLength(6);
    expect(FLOWER_CARD_TEMPLATES).toHaveLength(4);
    expect(flower.every((f) => f.sku.startsWith('LVEB-'))).toBe(true);
    expect(food.every((f) => f.sku.startsWith('CDL-'))).toBe(true);
  });
});
