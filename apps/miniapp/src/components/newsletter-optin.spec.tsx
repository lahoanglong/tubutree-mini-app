import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ status: 'authenticated', get: vi.fn(), patch: vi.fn() }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.get(...a), patch: (...a: unknown[]) => mocks.patch(...a) } }));
vi.mock('../store/auth', () => ({ useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: mocks.status }) }));
vi.mock('./policy-sheet', () => ({ PolicySheet: ({ slug }: { slug: string | null }) => (slug ? <div data-testid="policy-sheet">{slug}</div> : null) }));

import NewsletterOptIn from './newsletter-optin';

const consent = (over: Record<string, unknown> = {}) => ({ promo: true, confirmedAt: null, source: null, textVersion: null, ...over });
function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NewsletterOptIn place="post_order" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status = 'authenticated';
  mocks.get.mockResolvedValue(consent());
  mocks.patch.mockResolvedValue({ notifyPromo: true });
});

describe('NewsletterOptIn Mini (tubu-w142)', () => {
  it('chưa xác nhận: câu đồng ý rõ ràng, nút đăng ký và "Không nhận tin"; chưa gửi gì; chính sách mở ngay trong app', async () => {
    renderIt();
    expect(await screen.findByText(/Khi bấm "Đăng ký nhận tin", bạn đồng ý/)).toBeInTheDocument();
    expect(mocks.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Chính sách bảo mật' }));
    expect(screen.getByTestId('policy-sheet').textContent).toBe('bao-mat');
  });

  it('đăng ký: gửi notifyPromo=true kèm nguồn post_order + phiên bản câu chữ; hiện nút huỷ', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Đăng ký nhận tin' }));
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith('/me/notifications/prefs', { notifyPromo: true, source: 'post_order', textVersion: 'newsletter-v1-2026-12-04' }));
    expect(await screen.findByRole('button', { name: 'Huỷ nhận tin' })).toBeInTheDocument();
  });

  it('huỷ một chạm: một lần bấm gửi notifyPromo=false và báo đã huỷ', async () => {
    mocks.get.mockResolvedValue(consent({ confirmedAt: '2026-12-01T00:00:00Z' }));
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ nhận tin' }));
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledTimes(1));
    expect(mocks.patch.mock.calls[0]![1]).toMatchObject({ notifyPromo: false });
    expect(await screen.findByText(/Đã huỷ/)).toBeInTheDocument();
  });

  it('lưu lỗi: báo tiếng Việt, không chuyển sang đang nhận', async () => {
    mocks.patch.mockRejectedValue(new Error('boom'));
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Đăng ký nhận tin' }));
    expect(await screen.findByText(/Chưa lưu được/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Huỷ nhận tin' })).toBeNull();
  });

  it('chưa đăng nhập: không vẽ gì và không gọi máy chủ', async () => {
    mocks.status = 'guest';
    const { container } = renderIt();
    expect(container.textContent).toBe('');
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
