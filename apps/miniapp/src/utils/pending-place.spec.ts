import { beforeEach, describe, expect, it } from 'vitest';
import { PENDING_PLACE_TTL_MS, clearPendingPlace, loadPendingPlace, savePendingPlace } from './pending-place';
import type { StorageLike } from './browser-storage';

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe('pending-place (lần đặt chưa rõ kết quả giữ qua lần dựng lại màn)', () => {
  let s: ReturnType<typeof memory>;
  beforeEach(() => {
    s = memory();
  });

  it('lưu rồi đọc lại đúng body và key của đúng người dùng', () => {
    savePendingPlace(s, 'u1', { body: { addressId: 'a1', total: 5 }, key: 'k1' }, 1000);
    expect(loadPendingPlace(s, 'u1', 2000)).toEqual({ body: { addressId: 'a1', total: 5 }, key: 'k1' });
  });

  it('người dùng khác không đọc được và bản lưu của người kia được giữ', () => {
    savePendingPlace(s, 'u1', { body: {}, key: 'k1' }, 1000);
    expect(loadPendingPlace(s, 'u2', 2000)).toBeNull();
    expect(loadPendingPlace(s, 'u1', 2000)).not.toBeNull();
  });

  it('quá hạn thì bỏ và xoá', () => {
    savePendingPlace(s, 'u1', { body: {}, key: 'k1' }, 1000);
    expect(loadPendingPlace(s, 'u1', 1000 + PENDING_PLACE_TTL_MS)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it('dữ liệu hỏng hoặc thiếu trường: null, không ném', () => {
    s.setItem('tubu.pending-place.v1', '{oops');
    expect(loadPendingPlace(s, 'u1')).toBeNull();
    s.setItem('tubu.pending-place.v1', JSON.stringify({ userId: 'u1', at: Date.now(), key: '', body: {} }));
    expect(loadPendingPlace(s, 'u1')).toBeNull();
  });

  it('không có bộ nhớ hoặc chưa biết người dùng: null, không ném', () => {
    expect(loadPendingPlace(null, 'u1')).toBeNull();
    expect(loadPendingPlace(s, undefined)).toBeNull();
    expect(() => savePendingPlace(null, 'u1', { body: {}, key: 'k' })).not.toThrow();
    expect(() => clearPendingPlace(null)).not.toThrow();
  });

  it('clearPendingPlace xoá bản lưu', () => {
    savePendingPlace(s, 'u1', { body: {}, key: 'k1' });
    clearPendingPlace(s);
    expect(loadPendingPlace(s, 'u1')).toBeNull();
  });
});
