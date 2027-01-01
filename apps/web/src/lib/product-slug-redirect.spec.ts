import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_SLUG_RENAMES } from '@tubutree/shared-types';
import { productSlugRedirect, resetProductSlugRedirectCache } from './product-slug-redirect';

const [OLD, NEW] = Object.entries(PRODUCT_SLUG_RENAMES)[0]!;

describe('301 đường dẫn sản phẩm đã đổi', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    resetProductSlugRedirectCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('đường mới đã sống thì chuyển, và nhớ câu trả lời', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ slug: NEW }) });
    await expect(productSlugRedirect(`/san-pham/${OLD}`)).resolves.toBe(`/san-pham/${NEW}`);
    await expect(productSlugRedirect(`/san-pham/${OLD}`)).resolves.toBe(`/san-pham/${NEW}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(new RegExp(`/products/${NEW}$`));
  });

  it('chưa đổi đường dẫn trong DB hoặc API lỗi thì để nguyên trang cũ', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false });
    await expect(productSlugRedirect(`/san-pham/${OLD}`)).resolves.toBeNull();
    resetProductSlugRedirectCache();
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ slug: OLD }) });
    await expect(productSlugRedirect(`/san-pham/${OLD}`)).resolves.toBeNull();
    resetProductSlugRedirectCache();
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(productSlugRedirect(`/san-pham/${OLD}`)).resolves.toBeNull();
  });

  it('đường khác không hỏi API', async () => {
    await expect(productSlugRedirect('/san-pham/mon-khac')).resolves.toBeNull();
    await expect(productSlugRedirect(`/san-pham/${NEW}`)).resolves.toBeNull();
    await expect(productSlugRedirect('/san-pham/constructor')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
