import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CART_KEY_HOLD_MS, forgetCartAddKey, resetCartAddKeys, withCartAddKey } from '../api/cart-add-key';
import {
  accountBuyNow,
  forgetAccountBuyNow,
  linesBeforeAccountBuyNow,
  rememberAccountBuyNow,
  restoreAccountBuyNow,
  type AccountCartApi,
} from './account-buy-now';

type Line = { id: string; variationId: string; quantity: number };
type Cart = { items: Line[] };

const stored = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
});

/** Giỏ máy chủ giả: thêm thì cộng dồn, khoá đã gặp thì trả giỏ hiện tại như API thật. `lose` = máy chủ đã nhận nhưng khách không thấy trả lời. */
function server(quantity: number) {
  let items: Line[] = quantity ? [{ id: 'l1', variationId: 'v1', quantity }] : [];
  let nextId = 2;
  const seen = new Set<string>();
  const state = { lose: false };
  const cart = (): Cart => ({ items: items.map((l) => ({ ...l })) });
  const answer = () => {
    if (!state.lose) return cart();
    state.lose = false;
    throw new Error('timeout');
  };
  const api: AccountCartApi<Cart> = {
    getCart: async () => cart(),
    addToCart: (variationId, q) =>
      withCartAddKey([{ variationId, quantity: q }], async (h) => {
        const key = h['Idempotency-Key']!;
        if (!seen.has(key)) {
          seen.add(key);
          const line = items.find((l) => l.variationId === variationId);
          items = line ? items.map((l) => (l === line ? { ...l, quantity: l.quantity + q } : l)) : [...items, { id: `l${nextId++}`, variationId, quantity: q }];
        }
        return answer();
      }),
    updateCartItem: async (id, q) => {
      items = items.map((l) => (l.id === id ? { ...l, quantity: q } : l));
      return answer();
    },
  };
  return { api, state, cart, qty: () => items[0]?.quantity ?? 0, remove: () => (items = []) };
}
const own = (cart: Cart) => (linesBeforeAccountBuyNow(cart.items, ['v1']) ?? []).map((l) => l.quantity);

beforeEach(() => {
  stored.clear();
  resetCartAddKeys();
});

describe('"Mua ngay" bấm lại', () => {
  it('giỏ trống: hai lần vẫn 1; khách có 2 từ trước: hai lần ra 3', async () => {
    for (const [had, want] of [[0, 1], [2, 3]] as const) {
      stored.clear();
      const s = server(had);
      await accountBuyNow(s.api, 'v1', 1);
      await accountBuyNow(s.api, 'v1', 1);
      expect(s.qty()).toBe(want);
    }
  });

  it('khách tự thêm sau đó: phần đó là của khách', async () => {
    const s = server(0);
    await accountBuyNow(s.api, 'v1', 1);
    forgetAccountBuyNow('v1');
    await accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(2);
  });
});

describe('giỏ có 2, "Mua ngay" 1 hết giờ chờ nhưng máy chủ đã cộng', () => {
  it('bấm lại: ra 3 chứ không 4, và bấm thêm nữa vẫn 3', async () => {
    const s = server(2);
    s.state.lose = true;
    await expect(accountBuyNow(s.api, 'v1', 1)).rejects.toThrow('timeout');
    await accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(3);
    await accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(3);
  });

  it('khách tự sửa giỏ còn 1 rồi "Mua ngay" 1: ra 2', async () => {
    const s = server(2);
    s.state.lose = true;
    await expect(accountBuyNow(s.api, 'v1', 1)).rejects.toThrow('timeout');
    await s.api.updateCartItem('l1', 1);
    forgetCartAddKey('v1');
    await accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(2);
  });
});

describe('xoá món rồi Hoàn tác', () => {
  it('món trở lại mang id dòng mới: "Mua ngay" 1 vẫn ra 1', async () => {
    const s = server(0);
    await accountBuyNow(s.api, 'v1', 1);
    const removed = s.cart().items[0]!;
    s.remove();
    await restoreAccountBuyNow(removed, () => s.api.addToCart('v1', 1));
    await accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(1);
  });

  it('dòng xoá không phải dòng đã nhớ, hoặc món trở lại với số khác: không nhận là phần "Mua ngay"', async () => {
    rememberAccountBuyNow({ id: 'l1', variationId: 'v1', quantity: 1 }, 0);
    const back = (quantity: number): Cart => ({ items: [{ id: 'l2', variationId: 'v1', quantity }] });
    await restoreAccountBuyNow({ id: 'khac', variationId: 'v1', quantity: 1 }, async () => back(1));
    expect(own(back(1))).toEqual([1]);
    await restoreAccountBuyNow({ id: 'l1', variationId: 'v1', quantity: 1 }, async () => back(2));
    expect(own(back(2))).toEqual([2]);
  });

  /** "Mua ngay" rồi xoá, rồi Hoàn tác: máy chủ đã thêm lại món, trả lời chỉ về khi gọi `answer`. */
  async function undoInFlight(had = 0) {
    const s = server(had);
    await accountBuyNow(s.api, 'v1', 1);
    const removed = s.cart().items[0]!;
    s.remove();
    let answer = () => {};
    const answered = new Promise<void>((r) => (answer = r));
    const undo = restoreAccountBuyNow(removed, async () => {
      const cart = await s.api.addToCart('v1', removed.quantity);
      await answered;
      return cart;
    });
    await vi.waitFor(() => expect(s.qty()).toBe(removed.quantity));
    return { s, undo, answer };
  }

  it('"Mua ngay" khi Hoàn tác chưa trả lời: chờ rồi vẫn ra 1; khách có 2 từ trước thì vẫn 3', async () => {
    for (const [had, want] of [[0, 1], [2, 3]] as const) {
      stored.clear();
      const { s, undo, answer } = await undoInFlight(had);
      const buy = accountBuyNow(s.api, 'v1', 1);
      answer();
      await Promise.all([undo, buy]);
      expect(s.qty()).toBe(want);
    }
  });

  it('tải lại trang khi Hoàn tác chưa trả lời: "Mua ngay" sau đó vẫn ra 1, bấm thêm nữa vẫn 1', async () => {
    const { s, undo, answer } = await undoInFlight();
    vi.resetModules();
    const reloaded = await import('./account-buy-now');
    await reloaded.accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(1);
    await reloaded.accountBuyNow(s.api, 'v1', 1);
    expect(s.qty()).toBe(1);
    answer();
    await undo;
  });

  it('mất trả lời Hoàn tác, lâu sau khách mua lại đúng số cũ bằng lối khác: "Mua ngay" 1 cộng thêm, không ghi đè', async () => {
    const s = server(0);
    await accountBuyNow(s.api, 'v1', 3);
    const removed = s.cart().items[0]!;
    s.remove();
    await expect(restoreAccountBuyNow(removed, () => Promise.reject(new Error('timeout')))).rejects.toThrow('timeout');
    await s.api.addToCart('v1', 3);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + CART_KEY_HOLD_MS + 1);
    try {
      expect(own(s.cart())).toEqual([3]);
      await accountBuyNow(s.api, 'v1', 1);
      expect(s.qty()).toBe(4);
    } finally {
      clock.mockRestore();
    }
  });

  it('khách tự thêm món khi Hoàn tác chưa trả lời: món là của khách', async () => {
    const { s, undo, answer } = await undoInFlight();
    forgetAccountBuyNow('v1');
    answer();
    await undo;
    expect(own(s.cart())).toEqual([1]);
  });

  it('máy chủ từ chối Hoàn tác: lỗi về tới nơi gọi, món khách thêm sau đó là của khách', async () => {
    rememberAccountBuyNow({ id: 'l1', variationId: 'v1', quantity: 1 }, 0);
    const refused = Object.assign(new Error('hết hàng'), { status: 409 });
    await expect(restoreAccountBuyNow({ id: 'l1', variationId: 'v1', quantity: 1 }, () => Promise.reject(refused))).rejects.toBe(refused);
    expect(own({ items: [{ id: 'l2', variationId: 'v1', quantity: 1 }] })).toEqual([1]);
  });
});

describe('forgetCartAddKey', () => {
  it('chỉ bỏ khoá của đúng phân loại đó, giữ khoá của phân loại khác và của lần thêm cả bộ', async () => {
    const keys: string[] = [];
    const add = (lines: { variationId: string; quantity: number }[], fail = false) =>
      withCartAddKey(lines, async (h) => {
        keys.push(h['Idempotency-Key']!);
        if (fail) throw new Error('timeout');
        return { items: lines };
      });
    const one = [{ variationId: 'v1', quantity: 1 }];
    const other = [{ variationId: 'v10', quantity: 1 }];
    const set = [...one, ...other];
    for (const lines of [one, other, set]) await expect(add(lines, true)).rejects.toThrow();
    forgetCartAddKey('v1');
    for (const lines of [one, other, set]) await add(lines);
    expect(keys[3]).not.toBe(keys[0]);
    expect(keys[4]).toBe(keys[1]);
    expect(keys[5]).toBe(keys[2]);
  });
});
