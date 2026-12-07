import { describe, expect, it, vi } from 'vitest';
import type { RefillOfferDTO } from './refill-api';
import { REFILL_SAVING_COPY, REFILL_SAVING_COPY_MAX, fetchRefillPair, pdpRefillOffer, refillCardView, refillFlashLine, refillFlashPrice, refillPairQuery, refillSavingBadge, refillSavingCopy, type RefillSavingCopyKey } from './refill-saving';
import { refillConfirmText, refillSwapOffers } from './refill-swap';

const offer = (over: Partial<RefillOfferDTO> = {}): RefillOfferDTO => ({
  productId: 'p-refill',
  slug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244',
  name: 'Refill Nước rửa chén Fuwa3e 10L',
  thumbnail: null,
  variationId: 'v-refill',
  price: 890_000,
  compareAt: null,
  sizeLabel: '10L',
  inStock: true,
  tubu: true,
  ...over,
});

describe('pdpRefillOffer (thẻ so túi/can Refill ở trang chi tiết chai, mọi khách)', () => {
  const bottle = { name: 'Nước rửa chén Fuwa3e 500ml', price: 68_000 };

  it('chai 500ml 68.000đ → Refill 10L 890.000đ: tiết kiệm đúng số đồng (~%), thay 20 chai, giá gói, phân loại để thêm giỏ một chạm', () => {
    expect(pdpRefillOffer(bottle, offer())).toEqual({
      slug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244',
      productId: 'p-refill',
      variationId: 'v-refill',
      name: 'Refill Nước rửa chén Fuwa3e 10L',
      price: 890_000,
      title: 'Chọn can Refill 10L tiết kiệm 470.000đ (~34%)',
      meta: 'Thay thế 20 chai nhựa · 890.000đ',
      addAria: 'Thêm Refill Nước rửa chén Fuwa3e 10L vào giỏ, 890.000đ',
      comparison: { savedVnd: 470_000, savedPct: 34, bottlesReplaced: 20 },
      pack: 'can',
      plainTitle: 'Chọn can Refill 10L',
    });
  });

  it('gói từ 3 lít trở lên là can dù tên không có chữ "can" ("Refill Nước rửa chén Fuwa3e 10L")', () => {
    const o = pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 10L', sizeLabel: '10L' }));
    expect(o?.pack).toBe('can');
    expect(o?.title).toBe('Chọn can Refill 10L tiết kiệm 470.000đ (~34%)');
    expect(o?.plainTitle).toBe('Chọn can Refill 10L');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 3L', sizeLabel: '3L', price: 250_000 }))?.pack).toBe('can');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 3000ml', sizeLabel: '3000ml', price: 250_000 }))?.pack).toBe('can');
  });
  it('tên món nói rõ "Túi" thì giữ túi dù từ 3 lít; "Can" thắng; chỉ khi tên không nói mới theo dung tích', () => {
    const bag = pdpRefillOffer(bottle, offer({ name: 'Túi Refill nước rửa chén 10L', sizeLabel: '10L' }));
    expect(bag?.pack).toBe('túi');
    expect(bag?.title).toBe('Chọn túi Refill 10L tiết kiệm 470.000đ (~34%)');
    expect(bag?.plainTitle).toBe('Chọn túi Refill 10L');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill nước rửa chén túi 5L', sizeLabel: '5L', price: 400_000 }))?.pack).toBe('túi');
    expect(pdpRefillOffer(bottle, offer({ name: 'Can Refill túi lọc 10L', sizeLabel: '10L' }))?.pack).toBe('can');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 10L', sizeLabel: '10L' }))?.pack).toBe('can');
    // "túi" nằm trong từ khác ("Túi" đứng riêng mới tính): không phải túi.
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Tuilen 10L', sizeLabel: '10L' }))?.pack).toBe('can');
  });
  it('gói dưới 3 lít vẫn là túi; không đọc được dung tích thì theo chữ "can" trong tên', () => {
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 2L', sizeLabel: '2L', price: 150_000 }))?.pack).toBe('túi');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e 500ml', sizeLabel: '500ml', price: 40_000 }))?.pack).toBe('túi');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill Nước rửa chén Fuwa3e', sizeLabel: null }))?.pack).toBe('túi');
    expect(pdpRefillOffer(bottle, offer({ name: 'Can Refill Nước rửa chén Fuwa3e', sizeLabel: null }))?.pack).toBe('can');
  });
  it('gói nặng tính theo gam (không phải thể tích) không tự thành can', () => {
    expect(pdpRefillOffer({ name: 'Bột giặt 500g', price: 40_000 }, offer({ name: 'Refill Bột giặt 5kg', sizeLabel: '5kg', price: 300_000 }))?.pack).toBe('túi');
  });
  it('gói tên "Can": nói can, không nói túi', () => {
    expect(pdpRefillOffer(bottle, offer({ name: 'Can Refill Nước rửa chén Fuwa3e 10L' }))?.title).toBe('Chọn can Refill 10L tiết kiệm 470.000đ (~34%)');
    expect(pdpRefillOffer(bottle, offer({ name: 'Can Refill Nước rửa chén Fuwa3e 10L' }))?.pack).toBe('can');
    expect(pdpRefillOffer(bottle, offer({ name: 'Refill nước rửa chén Candy 2L', sizeLabel: '2L', price: 150_000 }))?.title).toMatch(/^Chọn túi Refill/);
  });

  it('gói Refill nhỏ hơn một chai: chỉ mời chọn và giá gói, không so tiết kiệm với nửa chai', () => {
    const o = pdpRefillOffer({ name: 'Nước giặt 1L', price: 100_000 }, offer({ name: 'Refill Nước giặt 500ml', sizeLabel: '500ml', price: 40_000 }));
    expect(o).toEqual(expect.objectContaining({ title: 'Chọn túi Refill 500ml', meta: '40.000đ', comparison: null }));
  });

  it('gói Refill đang Giờ vàng: thẻ giữ giá thường, giá Giờ vàng nằm ở atFlash (chỉ dùng khi dòng giỏ còn trong suất)', () => {
    const o = pdpRefillOffer(bottle, offer(), { packFlashPrice: 690_000 });
    expect(o).toEqual(expect.objectContaining({ title: 'Chọn can Refill 10L tiết kiệm 470.000đ (~34%)', meta: 'Thay thế 20 chai nhựa · 890.000đ', price: 890_000 }));
    expect(o?.atFlash).toEqual({ price: 690_000, title: 'Chọn can Refill 10L', meta: '690.000đ', comparison: null, addAria: 'Thêm Refill Nước rửa chén Fuwa3e 10L vào giỏ, 690.000đ' });
    for (const bad of [0, -1, Number.NaN, null, undefined]) expect(pdpRefillOffer(bottle, offer(), { packFlashPrice: bad })?.atFlash).toBeUndefined();
  });

  it('refillCardView: có giá Giờ vàng còn vừa suất → thẻ ghi đúng giá đó (kể cả khác giá lúc dựng trang); null → giữ giá thường', () => {
    const o = pdpRefillOffer(bottle, offer(), { packFlashPrice: 690_000 })!;
    expect(refillCardView(o, 690_000)).toEqual(expect.objectContaining({ price: 690_000, meta: '690.000đ', title: 'Chọn can Refill 10L', comparison: null }));
    const cheaper = refillCardView(o, 650_000);
    expect(cheaper).toEqual(expect.objectContaining({ price: 650_000, meta: '650.000đ', title: 'Chọn can Refill 10L' }));
    expect(cheaper.addAria).toBe('Thêm Refill Nước rửa chén Fuwa3e 10L vào giỏ, 650.000đ');
    expect(refillCardView(o, null)).toBe(o);
    const plain = pdpRefillOffer(bottle, offer())!;
    expect(refillCardView(plain, 690_000)).toBe(plain);
  });

  it('refillFlashPrice: giá Giờ vàng của danh sách hiện tại chỉ khi thêm 1 vẫn trong suất của khách, không thì null', () => {
    const f = (extra: object = {}) => [{ productSlug: 's', variationId: 'v-refill', flashPrice: 650_000, retailPrice: 890_000, perUserLimit: 1, ...extra }];
    const v = { variationId: 'v-refill', price: 890_000 };
    expect(refillFlashPrice(v, f(), 0)).toBe(650_000);
    expect(refillFlashPrice(v, f(), 1)).toBeNull();
    expect(refillFlashPrice(v, f({ perUserLeft: 0 }), 0)).toBeNull();
    expect(refillFlashPrice(v, f({ perUserLimit: null }), 5)).toBe(650_000);
    expect(refillFlashPrice(v, [], 0)).toBeNull();
  });

  it('refillFlashLine: giỏ đã có gói bằng suất → thêm 1 làm cả dòng mất giá, trả số tiền thật và câu nhắc; thẻ ghi số đó, bỏ tiêu đề tiết kiệm', () => {
    const f = (extra: object = {}) => [{ productSlug: 's', variationId: 'v-refill', flashPrice: 690_000, retailPrice: 890_000, perUserLimit: 1, ...extra }];
    const v = { variationId: 'v-refill', price: 890_000 };
    expect(refillFlashLine(v, f(), 0)).toEqual({ price: 690_000, over: null });
    const one = refillFlashLine(v, f(), 1);
    expect(one.price).toBeNull();
    expect(one.over).toEqual({ total: 1_090_000, note: 'Giỏ đã có 1. Thêm 1 thì cả 2 sản phẩm tính giá thường.' });
    expect(refillFlashLine(v, f(), 2)).toEqual({ price: null, over: null });
    expect(refillFlashLine(v, f({ perUserLeft: 0 }), 0)).toEqual({ price: null, over: null });
    expect(refillFlashLine(v, [], 1)).toEqual({ price: null, over: null });
    const o = pdpRefillOffer(bottle, offer(), { packFlashPrice: 690_000 })!;
    const card = refillCardView(o, null, one.over);
    expect(card).toEqual(expect.objectContaining({ price: 1_090_000, meta: '1.090.000đ', title: 'Chọn can Refill 10L', comparison: null, note: one.over!.note }));
    expect(card.addAria).toBe('Thêm Refill Nước rửa chén Fuwa3e 10L vào giỏ, 1.090.000đ');
    expect(refillCardView(pdpRefillOffer(bottle, offer())!, null, one.over).meta).toBe('1.090.000đ');
  });

  it('refillCardView over: thẻ dựng tay không có plainTitle vẫn bỏ số tiết kiệm; giỏ có suất nhưng danh sách có giới hạn cho ra over như nhau', () => {
    const o = { ...pdpRefillOffer(bottle, offer())!, plainTitle: undefined };
    expect(refillCardView(o, null, { total: 1_090_000, note: 'n' }).title).toBe('Chọn can Refill 10L');
    const v = { variationId: 'v-refill', price: 890_000 };
    const list = [{ productSlug: 's', variationId: 'v-refill', flashPrice: 690_000, retailPrice: 890_000, perUserLimit: 3 }];
    expect(refillFlashLine(v, list, 3).over?.total).toBe(890_000 * 4 - 690_000 * 3);
    expect(refillFlashLine(v, list, 2).over).toBeNull();
    expect(refillFlashLine(v, [{ ...list[0]!, quota: 5, soldCount: 4 }], 1).over?.total).toBe(890_000 * 2 - 690_000);
  });

  it('refillFlashLine suất chưa biết: giỏ có gói đang giá Giờ vàng thì ghi trường hợp xấu nhất (cả dòng giá thường), giỏ trống thì không có over', () => {
    const v = { variationId: 'v-refill', price: 890_000 };
    const list = [{ productSlug: 's', variationId: 'v-refill', flashPrice: 690_000, retailPrice: 890_000, perUserLimit: 3 }];
    const worst = refillFlashLine(v, list, 1, false);
    expect(worst.price).toBeNull();
    expect(worst.over).toEqual({ total: 890_000 * 2 - 690_000, note: 'Giỏ đã có 1. Thêm 1 thì cả 2 sản phẩm tính giá thường.' });
    expect(refillFlashLine(v, list, 0, false)).toEqual({ price: 690_000, over: null });
    expect(refillFlashLine(v, [], 2, false)).toEqual({ price: null, over: null });
    expect(refillFlashLine(v, list, 1, true)).toEqual({ price: 690_000, over: null });
  });

  it('chai đang Giờ vàng: vẫn mời chọn Refill nhưng không nêu số tiết kiệm hay số chai (giá khách thấy thấp hơn giá dùng để tính)', () => {
    const o = pdpRefillOffer(bottle, offer(), { flash: true });
    expect(o).toEqual(expect.objectContaining({ title: 'Chọn can Refill 10L', meta: '890.000đ', comparison: null }));
  });

  it('không có cặp hay gói Refill hết hàng: không có thẻ', () => {
    expect(pdpRefillOffer(bottle, undefined)).toBeNull();
    expect(pdpRefillOffer(bottle, null)).toBeNull();
    expect(pdpRefillOffer(bottle, offer({ inStock: false }))).toBeNull();
  });

  it('không đọc được lượng, khác chiều (ml với g), hay Refill không rẻ hơn: chỉ mời chọn, không hứa tiết kiệm, không bịa số chai', () => {
    for (const o of [
      pdpRefillOffer({ name: 'Nước rửa chén Fuwa3e', price: 68_000 }, offer()),
      pdpRefillOffer({ name: 'Nước rửa chén Fuwa3e 500ml', price: 30_000 }, offer()),
      pdpRefillOffer({ name: 'Bột giặt 500g', price: 68_000 }, offer()),
    ]) {
      expect(o).toEqual(expect.objectContaining({ title: 'Chọn can Refill 10L', meta: '890.000đ', comparison: null }));
    }
    expect(pdpRefillOffer(bottle, offer({ sizeLabel: null, name: 'Refill Nước rửa chén Fuwa3e' }))).toEqual(
      expect.objectContaining({ title: 'Chọn túi Refill', comparison: null }),
    );
  });
});

describe('refillSavingBadge (liên kết đổi ở giỏ)', () => {
  it('số đồng chính xác so với mua chai cùng lượng, cùng số với thẻ trang chi tiết chai', () => {
    // 300ml 87.000đ → 10L = 2.900.000đ theo chai; gói 1.385.000đ → tiết kiệm 1.515.000đ.
    expect(refillSavingBadge({ name: 'Nước rửa tay dạng Bọt Fuwa3e 300ml', price: 87_000 }, offer({ price: 1_385_000 }))).toBe('Tiết kiệm 1.515.000đ');
    const bottle = { name: 'Nước rửa chén Fuwa3e 500ml', price: 68_000 };
    expect(refillSavingBadge(bottle, offer())).toBe('Tiết kiệm 470.000đ');
    expect(pdpRefillOffer(bottle, offer())?.title).toContain('tiết kiệm 470.000đ');
  });

  it('gói nhỏ hơn một chai: không có số đồng để so, còn phần trăm mỗi 100ml; không đọc được lượng, khác chiều hay không rẻ hơn thì null', () => {
    expect(refillSavingBadge({ name: 'Nước giặt Fuwa3e 1L', price: 100_000 }, offer({ name: 'Refill Nước giặt Fuwa3e 500ml', sizeLabel: '500ml', price: 40_000 }))).toBe('Rẻ hơn 20%/100ml');
    expect(refillSavingBadge({ name: 'Nước rửa tay', price: 87_000 }, offer())).toBeNull();
    expect(refillSavingBadge({ name: 'Bột giặt 500g', price: 68_000 }, offer())).toBeNull();
    expect(refillSavingBadge({ name: 'Nước rửa chén Fuwa3e 500ml', price: 30_000 }, offer())).toBeNull();
  });

  it('refillSwapOffers gắn huy hiệu khi được truyền hàm tính và dòng giỏ có tên, đơn giá; thiếu một trong hai thì không có', () => {
    const base = { variationId: 'v-b', productId: 'p-b', quantity: 1, stock: 5, total: 68_000 };
    const pairs = { 'p-b': offer() };
    const milestones = { freeship: null, giftTrial: null, greenBox: null };
    const named = [{ ...base, id: 'l1', productName: 'Nước rửa chén Fuwa3e 500ml', unitPrice: 68_000 }];
    const withName = refillSwapOffers({ lines: named, pairs, comboGroups: [], milestones, saving: refillSavingBadge });
    expect(withName.get('l1')?.saving).toBe('Tiết kiệm 470.000đ');
    const bare = refillSwapOffers({ lines: [{ ...base, id: 'l1' }], pairs, comboGroups: [], milestones, saving: refillSavingBadge });
    expect(bare.get('l1')?.saving).toBeNull();
    expect(refillSwapOffers({ lines: named, pairs, comboGroups: [], milestones }).get('l1')?.saving).toBeNull();
    expect(refillConfirmText(withName.get('l1')!).body).toBe(
      'Refill Nước rửa chén Fuwa3e 10L · 890.000đ, dùng lại chai bạn đang có. Dòng này tăng 822.000đ. Tiết kiệm 470.000đ so với mua chai cùng lượng.',
    );
    expect(refillConfirmText(bare.get('l1')!).body).not.toContain('Tiết kiệm');
  });
});

describe('cặp công khai của một sản phẩm', () => {
  it('gọi /catalog/refill-pairs?ids=<id>; khoá truy vấn tách khỏi bản theo khách', async () => {
    const get = vi.fn(async () => ({}));
    await fetchRefillPair({ get } as never, 'p-1');
    expect(get).toHaveBeenCalledWith('/catalog/refill-pairs', { query: { ids: 'p-1' } });
    expect(refillPairQuery({ get } as never, 'p-1').queryKey).toEqual(['refill-pairs', 'public', 'p-1']);
  });
});

describe('chữ', () => {
  it('trần độ dài sau khi điền số xấu nhất (một dòng ở khổ 360)', () => {
    const vars = { pct: 99, per: '100ml', pack: 'túi', Pack: 'Túi', size: ' 10,5L', amount: '12.345.678đ', n: 99, price: '1.234.567đ' };
    for (const key of Object.keys(REFILL_SAVING_COPY) as RefillSavingCopyKey[]) {
      expect(refillSavingCopy(key, vars).length, key).toBeLessThanOrEqual(REFILL_SAVING_COPY_MAX[key]);
    }
  });
});
