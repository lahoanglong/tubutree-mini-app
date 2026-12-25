import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiUnavailableError, DEFAULT_SUPPORT, getBrands, getFoodZonePage, getFooterBrands, getPreviewProduct, getProduct, getPublicSupport, getReturnWindowDays } from './api';

const hang = () => new Promise<never>(() => undefined);
const settled = async (work: Promise<unknown>) => {
  const seen = vi.fn();
  void work.then((value) => seen({ value }), (error: unknown) => seen({ error }));
  await vi.advanceTimersByTimeAsync(15_010);
  expect(seen).toHaveBeenCalledTimes(1);
  return seen.mock.calls[0]![0] as { value?: unknown; error?: unknown };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('API treo: lib/api.ts không chờ mãi', () => {
  it.each([
    ['không trả lời', () => vi.fn(hang)],
    ['trả đầu phản hồi rồi treo ở thân', () => vi.fn(async () => ({ ok: true, status: 200, json: hang }))],
  ])('%s: trang chi tiết và danh sách ném lỗi tạm thời, khối phụ về giá trị dự phòng', async (_name, make) => {
    vi.stubGlobal('fetch', make());
    expect((await settled(getProduct('a'))).error).toBeInstanceOf(ApiUnavailableError);
    expect((await settled(getBrands())).error).toBeInstanceOf(ApiUnavailableError);
    expect((await settled(getPreviewProduct('t'))).value).toEqual({ kind: 'unavailable' });
    expect((await settled(getFooterBrands())).value).toEqual([]);
    expect((await settled(getPublicSupport())).value).toEqual(DEFAULT_SUPPORT);
    expect((await settled(getReturnWindowDays())).value).toBeUndefined();
    expect((await settled(getFoodZonePage())).value).toBeNull();
  });

  it('không gắn `signal`: React và Next thôi gộp hai lời gọi giống nhau khi fetch có signal, một trang sẽ gọi API gấp đôi', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => [] }));
    vi.stubGlobal('fetch', fetchMock);
    await getBrands();
    expect(fetchMock.mock.calls[0]![1]).not.toHaveProperty('signal');
  });
});
