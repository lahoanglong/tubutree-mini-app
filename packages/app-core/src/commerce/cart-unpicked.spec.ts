import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isUnpicked, markUnpicked, pickedIds, pruneUnpicked, readUnpicked, subscribeUnpicked } from './cart-unpicked';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});
beforeEach(() => store.clear());

describe('nhớ món đã bỏ chọn ở giỏ', () => {
  it('còn nhớ sau khi đọc lại; chọn lại thì quên', () => {
    markUnpicked('line-a', 2);
    expect(isUnpicked(readUnpicked(), 'line-a', 2)).toBe(true);
    markUnpicked('line-a', null);
    expect(isUnpicked(readUnpicked(), 'line-a', 2)).toBe(false);
  });

  it('thêm nhiều hơn lúc bỏ chọn thì món được chọn lại, giảm thì vẫn bỏ', () => {
    markUnpicked('line-a', 2);
    expect(isUnpicked(readUnpicked(), 'line-a', 1)).toBe(true);
    expect(isUnpicked(readUnpicked(), 'line-a', 3)).toBe(false);
    pruneUnpicked([{ token: 'line-a', quantity: 3 }]);
    expect(isUnpicked(readUnpicked(), 'line-a', 2)).toBe(false);
  });

  it('dọn không xoá dòng chưa thấy trong giỏ (giỏ đang tải hay đang gộp thì rỗng)', () => {
    markUnpicked('line-a', 2);
    pruneUnpicked([]);
    expect(isUnpicked(readUnpicked(), 'line-a', 2)).toBe(true);
  });

  it('pickedIds: không bỏ món nào là cả giỏ (undefined); bỏ hết là mảng rỗng', () => {
    const lines = [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 1 }];
    expect(pickedIds(lines, readUnpicked())).toBeUndefined();
    markUnpicked('b', 1);
    expect(pickedIds(lines, readUnpicked())).toEqual(['a']);
    markUnpicked('a', 1);
    expect(pickedIds(lines, readUnpicked())).toEqual([]);
  });

  it('cùng dữ liệu thì trả cùng một đối tượng (useSyncExternalStore), đổi thì báo', () => {
    const changed = vi.fn();
    const stop = subscribeUnpicked(changed);
    markUnpicked('a', 1);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(readUnpicked()).toBe(readUnpicked());
    stop();
  });

  it('máy không ghi được (đầy hay chặn) thì vẫn bỏ chọn được trong lượt mở này', () => {
    const real = globalThis.localStorage;
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } });
    try {
      markUnpicked('a', 1);
      expect(isUnpicked(readUnpicked(), 'a', 1)).toBe(true);
    } finally {
      markUnpicked('a', null);
      vi.stubGlobal('localStorage', real);
    }
  });

  it('dữ liệu hỏng thì coi như chưa bỏ món nào', () => {
    store.set('tubu_cart_unpicked', '["x"');
    expect(readUnpicked()).toEqual({});
  });
});
