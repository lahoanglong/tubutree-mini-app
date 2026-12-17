import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import { FLOWER_BUDGETS, MEALKIT_BUDGETS, pickFlowers, suggestMealKit, writeFlowerCard } from './concierge';

describe('concierge — hợp đồng gọi API', () => {
  it('chọn hoa gửi dịp và ngân sách', async () => {
    const { http, calls } = fakeHttp();
    await pickFlowers(http, 'sinh-nhat', 500_000);
    expect(calls).toEqual([{ method: 'post', path: '/ai-advisor/flower-pick', body: { occasion: 'sinh-nhat', budget: 500_000 } }]);
  });

  it('giỏ bữa cơm gửi ngân sách', async () => {
    const { http, calls } = fakeHttp();
    await suggestMealKit(http, 199_000);
    expect(calls).toEqual([{ method: 'post', path: '/ai-advisor/meal-kit', body: { budget: 199_000 } }]);
  });

  it('viết thiệp gửi dịp, giọng, người nhận, ghi chú', async () => {
    const { http, calls } = fakeHttp();
    await writeFlowerCard(http, { occasion: 'tet', tone: 'vui', recipient: 'Mai' });
    expect(calls).toEqual([{ method: 'post', path: '/ai-advisor/flower-card', body: { occasion: 'tet', tone: 'vui', recipient: 'Mai' } }]);
  });

  it('mọi mức ngân sách chọn sẵn nằm trong khoảng máy chủ nhận', () => {
    for (const b of MEALKIT_BUDGETS) expect(b).toBeGreaterThanOrEqual(150_000), expect(b).toBeLessThanOrEqual(250_000);
    for (const b of FLOWER_BUDGETS) expect(b).toBeGreaterThanOrEqual(100_000), expect(b).toBeLessThanOrEqual(5_000_000);
  });
});
