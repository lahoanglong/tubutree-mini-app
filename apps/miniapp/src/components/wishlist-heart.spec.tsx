import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const login = vi.fn();
const auth = vi.hoisted(() => ({ status: 'anonymous' as 'anonymous' | 'idle' | 'loading' | 'authenticated', error: undefined as string | undefined }));
const api = vi.hoisted(() => ({ getWishlistIds: vi.fn(), addWishlist: vi.fn(), removeWishlist: vi.fn() }));
const snack = vi.hoisted(() => ({ openSnackbar: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useSnackbar: () => snack }));
vi.mock('../store/auth', () => {
  const get = () => ({ status: auth.status, error: auth.error, login });
  return { useAuthStore: Object.assign((sel?: (s: ReturnType<typeof get>) => unknown) => (sel ? sel(get()) : get()), { getState: get }) };
});
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../services/wishlist-api', () => api);

import { WishlistHeart } from './wishlist-heart';
import { HttpError } from '../services/http';

beforeEach(() => {
  auth.status = 'anonymous';
  auth.error = undefined;
  login.mockClear();
  snack.openSnackbar.mockClear();
  api.getWishlistIds.mockReset();
  api.addWishlist.mockReset();
  api.removeWishlist.mockReset();
});

function renderHeart(parentClick: () => void, floating = true, productName?: string) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <div onClick={parentClick}>
        <WishlistHeart productId="p1" floating={floating} productName={productName} />
      </div>
    </QueryClientProvider>,
  );
}

describe('WishlistHeart', () => {
  it('có tên truy cập và vùng chạm tối thiểu 44x44 kể cả khi nổi trên ảnh thẻ', () => {
    renderHeart(() => {});
    const btn = screen.getByRole('button', { name: 'Thêm yêu thích' });
    expect(btn.style.width).toBe('44px');
    expect(btn.style.height).toBe('44px');
  });

  it('chạm tim không nổi bọt lên thẻ cha (không mở trang sản phẩm)', () => {
    const parentClick = vi.fn();
    renderHeart(parentClick);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm yêu thích' }));
    expect(parentClick).not.toHaveBeenCalled();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('tài khoản bị khoá: chạm tim thì nói lời máy chủ bằng thanh thông báo, không im lặng', async () => {
    auth.status = 'idle';
    auth.error = 'Tài khoản đã bị khoá.';
    renderHeart(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Thêm yêu thích' }));
    await waitFor(() => expect(snack.openSnackbar).toHaveBeenCalledWith({ text: 'Tài khoản đã bị khoá.', type: 'error' }));
    expect(login).toHaveBeenCalledTimes(1);
    expect(api.addWishlist).not.toHaveBeenCalled();
  });
});

describe('WishlistHeart — chạm nhanh nhiều lần (R4-BUYER-8)', () => {
  const defer = () => {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<{ ok: boolean }>((res, rej) => {
      resolve = () => res({ ok: true });
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  let server: string[];
  function setup(initial: string[]) {
    auth.status = 'authenticated';
    server = [...initial];
    api.getWishlistIds.mockImplementation(async () => [...server]);
    api.addWishlist.mockImplementation(async (id: string) => {
      if (!server.includes(id)) server.push(id);
      return { ok: true };
    });
    api.removeWishlist.mockImplementation(async (id: string) => {
      server = server.filter((x) => x !== id);
      return { ok: true };
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <WishlistHeart productId="p1" />
      </QueryClientProvider>,
    );
    return { qc, ...view };
  }
  const heart = () => screen.getByRole('button', { name: /yêu thích/ });

  it('chạm đúp lúc chưa thích: thêm rồi bỏ, kết quả cuối là chưa thích, không gửi hai lần "thêm"', async () => {
    setup([]);
    await waitFor(() => expect(api.getWishlistIds).toHaveBeenCalled());
    await screen.findByRole('button', { name: 'Thêm yêu thích' });

    fireEvent.click(heart());
    fireEvent.click(heart());

    await waitFor(() => expect(api.removeWishlist).toHaveBeenCalledTimes(1));
    expect(api.addWishlist).toHaveBeenCalledTimes(1);
    expect(api.addWishlist.mock.invocationCallOrder[0]).toBeLessThan(api.removeWishlist.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'false'));
    expect(server).toEqual([]);
  });

  it('chạm đúp lúc đã thích: bỏ rồi thêm lại, kết quả cuối vẫn là đã thích', async () => {
    setup(['p1']);
    await screen.findByRole('button', { name: 'Bỏ yêu thích' });

    fireEvent.click(heart());
    fireEvent.click(heart());

    await waitFor(() => expect(api.addWishlist).toHaveBeenCalledTimes(1));
    expect(api.removeWishlist).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'true'));
    expect(server).toEqual(['p1']);
  });

  it('tim đổi ngay khi chạm (không chờ máy chủ) và các lệnh gửi lần lượt, lệnh sau chờ lệnh trước xong', async () => {
    setup([]);
    await screen.findByRole('button', { name: 'Thêm yêu thích' });
    const first = defer();
    api.addWishlist.mockReturnValueOnce(first.promise);

    fireEvent.click(heart());
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'true'));
    expect(api.addWishlist).toHaveBeenCalledTimes(1);
    fireEvent.click(heart());
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'false'));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(api.removeWishlist).not.toHaveBeenCalled();

    await act(async () => {
      first.resolve();
    });
    await waitFor(() => expect(api.removeWishlist).toHaveBeenCalledTimes(1));
  });

  it('một lệnh lỗi: tim trở về đúng trạng thái trên máy chủ, không kẹt ở trạng thái lạc quan', async () => {
    const { qc } = setup([]);
    await screen.findByRole('button', { name: 'Thêm yêu thích' });
    api.addWishlist.mockRejectedValueOnce(new Error('500'));

    fireEvent.click(heart());
    expect(qc.getQueryData(['wishlist-ids'])).toEqual(['p1']);

    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'false'));
    expect(server).toEqual([]);
    expect(snack.openSnackbar).toHaveBeenCalledTimes(1);
    expect(snack.openSnackbar.mock.calls[0]![0]).toMatchObject({ type: 'error' });
  });

  it('mất mạng: tải lại danh sách cũng hỏng thì tim vẫn về như cũ, kể cả khi chạm nhiều lần', async () => {
    setup([]);
    await screen.findByRole('button', { name: 'Thêm yêu thích' });
    api.getWishlistIds.mockRejectedValue(new HttpError('x', 'ERR_NETWORK'));
    api.addWishlist.mockRejectedValue(new HttpError('x', 'ERR_NETWORK'));
    api.removeWishlist.mockRejectedValue(new HttpError('x', 'ERR_NETWORK'));
    fireEvent.click(heart());
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'false'));
    fireEvent.click(heart());
    fireEvent.click(heart());
    fireEvent.click(heart());
    await waitFor(() => expect(api.addWishlist).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'false'));
  });

  it('máy chủ nói đã thích từ trước (409): đúng ý khách rồi, không báo lỗi', async () => {
    setup([]);
    await screen.findByRole('button', { name: 'Thêm yêu thích' });
    api.addWishlist.mockImplementationOnce(async () => {
      server.push('p1');
      throw new HttpError('x', 'ERR_BAD_REQUEST', { status: 409 });
    });
    fireEvent.click(heart());
    await waitFor(() => expect(api.getWishlistIds).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'true'));
    expect(snack.openSnackbar).not.toHaveBeenCalled();
  });

  it('chạm một lần vẫn như cũ: đúng một lệnh, rồi làm mới danh sách yêu thích', async () => {
    const { qc } = setup([]);
    await screen.findByRole('button', { name: 'Thêm yêu thích' });
    const invalidate = vi.spyOn(qc, 'invalidateQueries');

    fireEvent.click(heart());

    await waitFor(() => expect(api.addWishlist).toHaveBeenCalledTimes(1));
    expect(api.removeWishlist).not.toHaveBeenCalled();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['wishlist'] }));
    await waitFor(() => expect(heart()).toHaveAttribute('aria-pressed', 'true'));
  });
});

describe('WishlistHeart: tên theo sản phẩm (a11y A6)', () => {
  let server: string[];
  function setup(initial: string[]) {
    auth.status = 'authenticated';
    server = [...initial];
    api.getWishlistIds.mockImplementation(async () => [...server]);
    api.addWishlist.mockImplementation(async (id: string) => {
      server.push(id);
      return { ok: true };
    });
    api.removeWishlist.mockImplementation(async (id: string) => {
      server = server.filter((x) => x !== id);
      return { ok: true };
    });
  }

  it('có productName thì nhãn cố định "Yêu thích {tên}" và aria-pressed báo trạng thái', async () => {
    setup(['p1']);
    renderHeart(() => {}, true, 'Nước rửa chén');
    const btn = await screen.findByRole('button', { name: 'Yêu thích Nước rửa chén' });
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
  });

  it('nhãn không đổi khi bỏ thích (không vừa đổi nhãn vừa aria-pressed)', async () => {
    setup(['p1']);
    renderHeart(() => {}, true, 'Nước rửa chén');
    const btn = await screen.findByRole('button', { name: 'Yêu thích Nước rửa chén' });
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(btn);
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'false'));
    expect(btn).toHaveAccessibleName('Yêu thích Nước rửa chén');
  });

  it('chỉ nảy khi khách bấm chuyển sang đã thích; tải danh sách có sẵn tim đỏ thì không nảy', async () => {
    setup(['p1']);
    const first = renderHeart(() => {}, true, 'Nước rửa chén');
    const loaded = await screen.findByRole('button', { name: 'Yêu thích Nước rửa chén' });
    await waitFor(() => expect(loaded).toHaveAttribute('aria-pressed', 'true'));
    expect(loaded.querySelector('svg')!.getAttribute('class') ?? '').not.toContain('tubu-heart-pop');
    first.unmount();

    setup([]);
    renderHeart(() => {}, true, 'Nước rửa chén');
    const btn = await screen.findByRole('button', { name: 'Yêu thích Nước rửa chén' });
    fireEvent.click(btn);
    await waitFor(() => expect(btn.querySelector('svg')!.getAttribute('class') ?? '').toContain('tubu-heart-pop'));
    fireEvent.click(btn);
    await waitFor(() => expect(btn.querySelector('svg')!.getAttribute('class') ?? '').not.toContain('tubu-heart-pop'));
  });
});

describe('WishlistHeart onLike', () => {
  it('chỉ chạy khi lần chạm thật sự thêm vào yêu thích, không chạy khi bỏ thích', async () => {
    auth.status = 'authenticated';
    // Máy chủ giả nhớ trạng thái: sau lệnh thêm, lần tải lại danh sách phải thấy p1, nếu không cú chạm thứ hai lại là "thêm".
    let ids: string[] = [];
    api.getWishlistIds.mockImplementation(async () => ids);
    api.addWishlist.mockImplementation(async () => {
      ids = ['p1'];
    });
    api.removeWishlist.mockImplementation(async () => {
      ids = [];
    });
    const onLike = vi.fn();
    const qc = new QueryClient();
    qc.setQueryData(['wishlist-ids'], []);
    render(
      <QueryClientProvider client={qc}>
        <WishlistHeart productId="p1" onLike={onLike} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Thêm yêu thích' }));
    expect(onLike).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Bỏ yêu thích' }));
    expect(onLike).toHaveBeenCalledTimes(1);
  });

  it('chưa đăng nhập: chạm chỉ mở đăng nhập, không tính là thêm yêu thích', () => {
    const onLike = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WishlistHeart productId="p1" onLike={onLike} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Thêm yêu thích' }));
    expect(login).toHaveBeenCalledTimes(1);
    expect(onLike).not.toHaveBeenCalled();
  });
});
