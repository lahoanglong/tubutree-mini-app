import { beforeEach, describe, expect, it } from 'vitest';
import { isReadLater, READ_LATER_MAX, READ_LATER_STORAGE_KEY, readLaterList, resetReadLaterMemoryForTest, toggleReadLater, type ReadLaterStore } from './read-later';

const memStore = (init: Record<string, string> = {}): ReadLaterStore & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};
const broken: ReadLaterStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };

beforeEach(() => resetReadLaterMemoryForTest());

describe('Lưu đọc sau', () => {
  it('lưu rồi bỏ: bấm lần hai là bỏ', () => {
    const s = memStore();
    expect(toggleReadLater({ slug: 'a', title: 'Bài A' }, 10, s)).toEqual([{ slug: 'a', title: 'Bài A', savedAt: 10 }]);
    expect(isReadLater('a', s)).toBe(true);
    expect(toggleReadLater({ slug: 'a', title: 'Bài A' }, 20, s)).toEqual([]);
    expect(isReadLater('a', s)).toBe(false);
  });
  it('bài lưu sau nằm đầu; ghi ra kho đúng khoá', () => {
    const s = memStore();
    toggleReadLater({ slug: 'a', title: 'A' }, 10, s);
    toggleReadLater({ slug: 'b', title: 'B' }, 20, s);
    expect(readLaterList(s).map((e) => e.slug)).toEqual(['b', 'a']);
    expect(JSON.parse(s.data[READ_LATER_STORAGE_KEY]!)).toHaveLength(2);
  });
  it('đọc lại từ kho (phiên mới) và bỏ dòng hỏng, slug trùng giữ bản mới', () => {
    const raw = JSON.stringify([{ slug: 'a', title: 'cũ', savedAt: 1 }, { slug: 'a', title: 'mới', savedAt: 5 }, { slug: '', title: 'x', savedAt: 1 }, { slug: 'c', title: 3, savedAt: 1 }, 'rác', null]);
    expect(readLaterList(memStore({ [READ_LATER_STORAGE_KEY]: raw }))).toEqual([{ slug: 'a', title: 'mới', savedAt: 5 }]);
  });
  it.each([['không phải JSON', '{{'], ['không phải mảng', '{"a":1}']])('kho %s: đọc như rỗng, không ném', (_n, raw) => {
    expect(readLaterList(memStore({ [READ_LATER_STORAGE_KEY]: raw }))).toEqual([]);
  });
  it('tối đa READ_LATER_MAX: bài cũ nhất rời đi', () => {
    const s = memStore();
    for (let i = 0; i < READ_LATER_MAX + 3; i++) toggleReadLater({ slug: `s${i}`, title: `T${i}` }, i, s);
    const list = readLaterList(s);
    expect(list).toHaveLength(READ_LATER_MAX);
    expect(list[0]!.slug).toBe(`s${READ_LATER_MAX + 2}`);
    expect(isReadLater('s0', s)).toBe(false);
  });
  it('kho bị chặn đọc/ghi: vẫn đúng trong phiên, không ném', () => {
    expect(toggleReadLater({ slug: 'a', title: 'A' }, 1, broken)).toHaveLength(1);
    expect(isReadLater('a', broken)).toBe(true);
  });
  it('không có kho (null): vẫn đúng trong phiên', () => {
    toggleReadLater({ slug: 'a', title: 'A' }, 1, null);
    expect(isReadLater('a', null)).toBe(true);
  });
  it('tiêu đề dài bị cắt', () => {
    expect(toggleReadLater({ slug: 'a', title: 'x'.repeat(500) }, 1, null)[0]!.title).toHaveLength(160);
  });
});
