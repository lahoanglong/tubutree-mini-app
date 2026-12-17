import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { fetchMealKits, mealKitQueryKey } from './meal-kit';

describe('meal-kit api', () => {
  it('gọi GET /meal-kits kèm số người', async () => {
    const get = vi.fn().mockResolvedValue([]);
    await fetchMealKits({ get } as unknown as HttpClient, 3);
    expect(get).toHaveBeenCalledWith('/meal-kits', { query: { people: 3 } });
  });
  it('khoá query tách theo số người', () => {
    expect(mealKitQueryKey(2)).not.toEqual(mealKitQueryKey(4));
    expect(mealKitQueryKey(2)[0]).toBe('meal-kits');
  });
});
