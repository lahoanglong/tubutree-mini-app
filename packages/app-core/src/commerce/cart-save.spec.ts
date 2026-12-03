import { describe, expect, it, vi } from 'vitest';
import { CART_SAVE_COPY, canSaveRemovedLine, saveRemovedLine } from './cart-save';


describe('canSaveRemovedLine', () => {
  it('chỉ khi đã đăng nhập và dòng có mã sản phẩm (API cũ chưa trả productId thì không có nút)', () => {
    expect(canSaveRemovedLine({ productId: 'p1' }, true)).toBe(true);
    expect(canSaveRemovedLine({ productId: 'p1' }, false)).toBe(false);
    expect(canSaveRemovedLine({}, true)).toBe(false);
    expect(canSaveRemovedLine({ productId: '' }, true)).toBe(false);
    expect(canSaveRemovedLine(null, true)).toBe(false);
  });
});

describe('saveRemovedLine', () => {
  it('thêm đúng sản phẩm vào yêu thích, báo đã lưu', async () => {
    const add = vi.fn().mockResolvedValue({ ok: true });
    expect(await saveRemovedLine(add, { productId: 'p1' })).toBe(true);
    expect(add).toHaveBeenCalledWith('p1');
  });

  it('đã có trong yêu thích (409) vẫn là đã lưu', async () => {
    const add = vi.fn().mockRejectedValue(Object.assign(new Error('đã có'), { status: 409 }));
    expect(await saveRemovedLine(add, { productId: 'p1' })).toBe(true);
  });

  it('lỗi khác: báo không lưu được, không ném', async () => {
    const add = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { status: 500 }));
    expect(await saveRemovedLine(add, { productId: 'p1' })).toBe(false);
    const net = vi.fn().mockRejectedValue(new Error('mạng'));
    expect(await saveRemovedLine(net, { productId: 'p1' })).toBe(false);
  });

  it('thiếu mã sản phẩm: không gọi máy chủ', async () => {
    const add = vi.fn();
    expect(await saveRemovedLine(add, {})).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
});

describe('CART_SAVE_COPY', () => {
  it('chữ ngắn, vừa thanh hoàn tác ở 375px', () => {
    expect(CART_SAVE_COPY.action.length).toBeLessThanOrEqual(16);
    expect(CART_SAVE_COPY.saved.length).toBeLessThanOrEqual(28);
    expect(CART_SAVE_COPY.failed.length).toBeLessThanOrEqual(40);
  });
});
