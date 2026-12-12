// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaParams } from './meta-track-core';
import { sendMeta } from './meta-track-impl';

const setUrl = (path: string) => window.history.replaceState(null, '', path);

describe('meta-track', () => {
  beforeEach(() => {
    delete window.fbq;
    delete window.__tubuMetaOn;
    delete window.__tubuMetaQ;
    setUrl('/san-pham/kem');
  });
  afterEach(() => setUrl('/'));

  it('metaParams: chỉ SKU, số tiền, số lượng, VND; không trường nào khác', () => {
    const p = metaParams([
      { sku: 'TB-01', unitPrice: 100_000, quantity: 2 },
      { sku: null, unitPrice: 50_000, quantity: 1 },
    ]);
    expect(p).toEqual({
      content_type: 'product',
      content_ids: ['TB-01'],
      contents: [{ id: 'TB-01', quantity: 2, item_price: 100_000 }],
      num_items: 3,
      value: 250_000,
      currency: 'VND',
    });
    expect(metaParams([{ sku: 'A', unitPrice: 1, quantity: 1 }], 777).value).toBe(777);
  });

  it('giỏ khách chưa có SKU/giá: chỉ số lượng và tổng tiền truyền vào', () => {
    expect(metaParams([{ quantity: 2 }, { quantity: 1 }], 90_000)).toMatchObject({ content_ids: [], num_items: 3, value: 90_000, currency: 'VND' });
  });

  it('chưa rõ khách có đồng ý (undefined): xếp hàng tối đa 10, không gọi fbq', () => {
    const fbq = vi.fn();
    window.fbq = fbq;
    for (let i = 0; i < 12; i++) sendMeta('AddToCart', [{ sku: `S${i}`, quantity: 1 }]);
    expect(fbq).not.toHaveBeenCalled();
    expect(window.__tubuMetaQ).toHaveLength(10);
  });

  it('pixel đang chạy: gửi sự kiện; tắt: không gửi, không xếp hàng', () => {
    const fbq = vi.fn();
    window.fbq = fbq;
    window.__tubuMetaOn = true;
    sendMeta('Purchase', [], 1);
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', expect.objectContaining({ value: 1, currency: 'VND' }));
    fbq.mockClear();
    window.__tubuMetaOn = false;
    sendMeta('Purchase', [], 1);
    expect(fbq).not.toHaveBeenCalled();
    expect(window.__tubuMetaQ).toBeUndefined();
  });

  it('trang riêng tư hay có tham số lạ: không gửi dù pixel đang chạy', () => {
    const fbq = vi.fn();
    window.fbq = fbq;
    window.__tubuMetaOn = true;
    setUrl('/don/ABC123');
    sendMeta('ViewContent', []);
    setUrl('/san-pham/kem?ref=CTV1');
    sendMeta('ViewContent', []);
    expect(fbq).not.toHaveBeenCalled();
    setUrl('/san-pham/kem?utm_source=fb');
    sendMeta('ViewContent', []);
    expect(fbq).toHaveBeenCalledTimes(1);
  });
});
