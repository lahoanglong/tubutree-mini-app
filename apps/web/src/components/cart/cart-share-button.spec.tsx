// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ cfg: { isLoaded: true, cartShareEnabled: true as true | undefined }, post: vi.fn(), copy: vi.fn(), share: vi.fn() }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: mocks.post } }));
vi.mock('@/lib/copy-text', () => ({ copyText: mocks.copy }));

import { CartHeader } from './cart-share-button';

const LINES = [{ variationId: 'v1', quantity: 2, unitPrice: 9, productName: 'Nước giặt' }];
const URL = 'https://tubutree.com/gio/ABCDEFGH23';
const LABEL = 'Gửi giỏ này';
let mounted: Rendered | null = null;
const mount = (lines: typeof LINES = LINES) => {
  mounted = render(<CartHeader lines={lines} />);
  return mounted.container;
};
const shareButton = (c: HTMLElement) => byText(c, 'button', LABEL);
const press = async (c: HTMLElement) => {
  click(shareButton(c)!);
  await flush(8);
};
const status = (c: HTMLElement) => c.querySelector('[role="status"]')?.textContent ?? '';
const named = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  mocks.cfg = { isLoaded: true, cartShareEnabled: true };
  mocks.post.mockReset().mockResolvedValue({ code: 'ABCDEFGH23', expiresAt: '2027-01-07T00:00:00.000Z' });
  mocks.copy.mockReset().mockResolvedValue(true);
  mocks.share.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share: mocks.share });
  localStorage.clear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('CartHeader: nút "Gửi giỏ này" (web)', () => {
  it('cờ tắt hoặc giỏ trống thì chỉ có tiêu đề', () => {
    mocks.cfg = { isLoaded: true, cartShareEnabled: undefined };
    expect(shareButton(mount())).toBeNull();
    mounted!.unmount();
    mocks.cfg = { isLoaded: true, cartShareEnabled: true };
    const c = mount([]);
    expect(shareButton(c)).toBeNull();
    expect(c.querySelector('h1')!.textContent).toBe('Giỏ hàng');
  });

  it('chỉ gửi mã phân loại và số lượng, mở bảng chia sẻ của máy với link ngắn', async () => {
    const c = mount();
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    await press(c);
    expect(mocks.post).toHaveBeenCalledWith('/cart-shares', { items: [{ variationId: 'v1', quantity: 2 }] }, expect.objectContaining({ anonymous: true }));
    expect(mocks.share).toHaveBeenCalledWith({ title: 'Giỏ hàng Tubu Tree', url: URL });
    expect(status(c)).toBe('');
  });

  it('khách đóng bảng chia sẻ thì im lặng, bấm lại dùng link cũ', async () => {
    mocks.share.mockRejectedValue(named('AbortError'));
    const c = mount();
    await press(c);
    await press(c);
    expect(status(c)).toBe('');
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.share).toHaveBeenCalledTimes(2);
  });

  it('máy không có bảng chia sẻ thì chép link và báo', async () => {
    vi.stubGlobal('navigator', {});
    const c = mount();
    await press(c);
    expect(mocks.copy).toHaveBeenCalledWith(URL);
    expect(status(c)).toBe('Đã chép link. Bạn dán vào Zalo nhé.');
  });

  it('trình duyệt chặn cả chia sẻ lẫn chép vì chờ lâu: mời bấm lại, lần sau gửi ngay', async () => {
    mocks.share.mockRejectedValueOnce(named('NotAllowedError'));
    mocks.copy.mockResolvedValue(false);
    const c = mount();
    await press(c);
    expect(status(c)).toBe('Link đã sẵn sàng. Bấm lại để gửi.');
    await press(c);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(status(c)).toBe('');
  });

  it('máy chủ từ chối (quá trần) thì nói lý do', async () => {
    mocks.post.mockRejectedValue(Object.assign(new Error('Hôm nay bạn đã tạo nhiều link giỏ hàng.'), { name: 'ApiError', status: 403 }));
    const c = mount();
    await press(c);
    expect(status(c)).not.toBe('');
    expect(mocks.share).not.toHaveBeenCalled();
  });
});
