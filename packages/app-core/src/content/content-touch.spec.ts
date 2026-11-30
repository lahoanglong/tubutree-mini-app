import { describe, expect, it, vi } from 'vitest';
import { clearContentTouch, contentSourceField, CONTENT_TOUCH_KEY, CONTENT_TOUCH_MAX_AGE_MS, localTouchStorage, readContentTouch, recordContentTouch, type TouchStorage } from './content-touch';

const NOW = new Date('2026-12-01T03:00:00.000Z');
const DAY = 24 * 3600_000;

function memory(): TouchStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

describe('recordContentTouch / readContentTouch', () => {
  it('ghi rồi đọc lại đúng loại, mã và giờ chạm', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, new Date(NOW.getTime() - 2 * DAY));
    expect(readContentTouch(s, NOW)).toEqual({ type: 'VIDEO', id: 'v1', at: new Date(NOW.getTime() - 2 * DAY).toISOString() });
  });

  it('lần chạm sau ghi đè lần trước', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, new Date(NOW.getTime() - DAY));
    recordContentTouch(s, { type: 'ARTICLE', id: 'a1' }, NOW);
    expect(readContentTouch(s, NOW)).toMatchObject({ type: 'ARTICLE', id: 'a1' });
  });

  it('chạm 8 ngày trước: null; đúng 7 ngày vẫn còn', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, new Date(NOW.getTime() - 8 * DAY));
    expect(readContentTouch(s, NOW)).toBeNull();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, new Date(NOW.getTime() - CONTENT_TOUCH_MAX_AGE_MS));
    expect(readContentTouch(s, NOW)).not.toBeNull();
  });

  it('giờ ghi ở tương lai xa (đồng hồ chỉnh lùi): null', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, new Date(NOW.getTime() + DAY));
    expect(readContentTouch(s, NOW)).toBeNull();
  });

  it.each([
    ['không phải JSON', '{hỏng'],
    ['không phải object', '"v1"'],
    ['loại lạ', JSON.stringify({ type: 'PRODUCT', id: 'v1', at: NOW.toISOString() })],
    ['thiếu mã', JSON.stringify({ type: 'VIDEO', at: NOW.toISOString() })],
    ['giờ không đọc được', JSON.stringify({ type: 'VIDEO', id: 'v1', at: 'hôm qua' })],
  ])('dữ liệu hỏng (%s): null, không ném', (_n, raw) => {
    const s = memory();
    s.map.set(CONTENT_TOUCH_KEY, raw);
    expect(readContentTouch(s, NOW)).toBeNull();
  });

  it('không có chỗ nhớ hoặc chỗ nhớ ném lỗi: không ném, trả null', () => {
    expect(() => recordContentTouch(null, { type: 'VIDEO', id: 'v1' }, NOW)).not.toThrow();
    expect(readContentTouch(null, NOW)).toBeNull();
    const broken: TouchStorage = { get: () => { throw new Error('x'); }, set: () => { throw new Error('x'); }, remove: () => { throw new Error('x'); } };
    expect(() => recordContentTouch(broken, { type: 'VIDEO', id: 'v1' }, NOW)).not.toThrow();
    expect(readContentTouch(broken, NOW)).toBeNull();
  });

  it('bỏ qua mã rỗng hoặc dài quá 64 ký tự', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: '' }, NOW);
    recordContentTouch(s, { type: 'VIDEO', id: 'x'.repeat(65) }, NOW);
    expect(s.map.size).toBe(0);
  });
});

describe('localTouchStorage', () => {
  it('có localStorage thì đọc ghi qua nó', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    const s = localTouchStorage();
    s?.set('k', 'v');
    expect(s?.get('k')).toBe('v');
    vi.unstubAllGlobals();
  });

  it('không có localStorage hoặc truy cập ném: null', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(localTouchStorage()).toBeNull();
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('denied'); } });
    expect(localTouchStorage()).toBeNull();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});

describe('contentSourceField', () => {
  it('có lần chạm còn hạn thì trả contentSource, không thì trả đối tượng rỗng (không thêm khoá nào vào body)', () => {
    const s = memory();
    expect(contentSourceField(s, NOW)).toEqual({});
    recordContentTouch(s, { type: 'ARTICLE', id: 'a1' }, new Date(NOW.getTime() - DAY));
    expect(contentSourceField(s, NOW)).toEqual({ contentSource: { type: 'ARTICLE', id: 'a1', at: new Date(NOW.getTime() - DAY).toISOString() } });
    expect(contentSourceField(s, new Date(NOW.getTime() + 8 * DAY))).toEqual({});
    expect(contentSourceField(null, NOW)).toEqual({});
  });
});

describe('clearContentTouch', () => {
  it('xoá lần chạm đã ghi: đọc lại null, đơn kế không mang contentSource', () => {
    const s = memory();
    recordContentTouch(s, { type: 'VIDEO', id: 'v1' }, NOW);
    expect(readContentTouch(s, NOW)).not.toBeNull();
    clearContentTouch(s);
    expect(readContentTouch(s, NOW)).toBeNull();
    expect(s.map.has(CONTENT_TOUCH_KEY)).toBe(false);
    expect(contentSourceField(s, NOW)).toEqual({});
  });

  it('không có chỗ nhớ hoặc xoá ném lỗi: bỏ qua, không ném', () => {
    expect(() => clearContentTouch(null)).not.toThrow();
    const broken: TouchStorage = { get: () => null, set: () => undefined, remove: () => { throw new Error('denied'); } };
    expect(() => clearContentTouch(broken)).not.toThrow();
  });
});
