import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ cfg: { isLoaded: true, cartShareEnabled: true as true | undefined }, post: vi.fn(), share: vi.fn(), copy: vi.fn(), snack: vi.fn() }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('../../services/core-http', () => ({ coreHttp: { post: mocks.post } }));
vi.mock('../../services/zmp-bridge', () => ({ shareWebLink: mocks.share }));
vi.mock('../../utils/clipboard', () => ({ copyText: mocks.copy }));
vi.mock('zmp-ui', async (orig) => ({ ...(await orig<object>()), useSnackbar: () => ({ openSnackbar: mocks.snack }) }));

import { CartShareButton } from './cart-share-button';

const LINES = [{ variationId: 'v1', quantity: 2, unitPrice: 9 }];
const URL = 'https://tubutree.com/gio/ABCDEFGH23';
const button = () => screen.queryByRole('button', { name: 'Gửi giỏ này' });

describe('CartShareButton (Mini App)', () => {
  beforeEach(() => {
    mocks.cfg = { isLoaded: true, cartShareEnabled: true };
    mocks.post.mockReset().mockResolvedValue({ code: 'ABCDEFGH23', expiresAt: '' });
    mocks.share.mockReset().mockResolvedValue(undefined);
    mocks.copy.mockReset().mockResolvedValue(true);
    mocks.snack.mockReset();
  });

  it('cờ tắt hoặc giỏ trống thì không có nút', () => {
    const { rerender } = render(<CartShareButton lines={[]} />);
    expect(button()).toBeNull();
    mocks.cfg = { isLoaded: true, cartShareEnabled: undefined };
    rerender(<CartShareButton lines={LINES} />);
    expect(button()).toBeNull();
  });

  it('gửi link web qua Zalo, chỉ kèm mã phân loại và số lượng; bấm lại dùng link cũ', async () => {
    render(<CartShareButton lines={LINES} />);
    fireEvent.click(button()!);
    await waitFor(() => expect(mocks.share).toHaveBeenCalledWith(URL));
    expect(mocks.post).toHaveBeenCalledWith('/cart-shares', { items: [{ variationId: 'v1', quantity: 2 }] }, undefined);
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy', 'true'));
    fireEvent.click(button()!);
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2));
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('khách đóng bảng chia sẻ (-2003) thì im lặng', async () => {
    mocks.share.mockRejectedValue({ code: -2003 });
    render(<CartShareButton lines={LINES} />);
    fireEvent.click(button()!);
    await waitFor(() => expect(mocks.share).toHaveBeenCalled());
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy', 'true'));
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.snack).not.toHaveBeenCalled();
  });

  it('không mở được bảng chia sẻ thì chép link và báo', async () => {
    mocks.share.mockRejectedValue({ code: -1 });
    render(<CartShareButton lines={LINES} />);
    fireEvent.click(button()!);
    await waitFor(() => expect(mocks.snack).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã chép link. Bạn dán vào Zalo nhé.', type: 'success' })));
    expect(mocks.copy).toHaveBeenCalledWith(URL);
  });

  it('tạo link lỗi thì báo lỗi, không mở bảng chia sẻ', async () => {
    mocks.post.mockRejectedValue(new Error('x'));
    render(<CartShareButton lines={LINES} />);
    fireEvent.click(button()!);
    await waitFor(() => expect(mocks.snack).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(mocks.share).not.toHaveBeenCalled();
  });
});
