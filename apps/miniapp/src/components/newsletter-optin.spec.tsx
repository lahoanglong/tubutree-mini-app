import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeNested, findNestedInteractive } from './ui/nested-interactive';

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

  it('vừa đăng ký xong: câu "Bạn đang nhận tin..." xuất hiện đúng MỘT lần và chính là vùng role="status"', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Đăng ký nhận tin' }));
    await screen.findByRole('button', { name: 'Huỷ nhận tin' });
    expect(screen.getAllByText('Bạn đang nhận tin ưu đãi từ Tubu Tree.')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Bạn đang nhận tin ưu đãi từ Tubu Tree.');
  });

  it('đã đăng ký sẵn (mở lại ô): vẫn đúng một câu "đang nhận tin"', async () => {
    mocks.get.mockResolvedValue(consent({ confirmedAt: '2026-12-01T00:00:00Z' }));
    renderIt();
    await screen.findByRole('button', { name: 'Huỷ nhận tin' });
    expect(screen.getAllByText('Bạn đang nhận tin ưu đãi từ Tubu Tree.')).toHaveLength(1);
  });

  it('nút bấm bị gỡ sau khi lưu: focus về vùng thông báo (không rơi về <body>), cả khi đăng ký lẫn khi huỷ', async () => {
    renderIt();
    const subscribe = await screen.findByRole('button', { name: 'Đăng ký nhận tin' });
    subscribe.focus();
    fireEvent.click(subscribe);
    await screen.findByRole('button', { name: 'Huỷ nhận tin' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('status')));
    expect(screen.getByRole('status')).toHaveAttribute('tabindex', '-1');
    const cancel = screen.getByRole('button', { name: 'Huỷ nhận tin' });
    cancel.focus();
    fireEvent.click(cancel);
    await screen.findByRole('button', { name: 'Đăng ký nhận tin' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('status')));
    expect(screen.getByRole('status')).toHaveTextContent(/Đã huỷ/);
  });

  it('lưu lỗi: không giật focus khỏi nút đang bấm', async () => {
    mocks.patch.mockRejectedValue(new Error('boom'));
    renderIt();
    const subscribe = await screen.findByRole('button', { name: 'Đăng ký nhận tin' });
    subscribe.focus();
    fireEvent.click(subscribe);
    await screen.findByText(/Chưa lưu được/);
    expect(document.activeElement).toBe(subscribe);
  });

  it('truy cập: vùng có tên, mọi nút có tên và cao 44px, vùng role="status" luôn có mặt, không lồng phần tử tương tác', async () => {
    const { container } = renderIt();
    await screen.findByRole('button', { name: 'Đăng ký nhận tin' });
    expect(screen.getByRole('region', { name: 'Nhận tin ưu đãi từ Tubu Tree' })).toBeInTheDocument();
    for (const state of ['invite', 'on']) {
      if (state === 'on') {
        fireEvent.click(screen.getByRole('button', { name: 'Đăng ký nhận tin' }));
        await screen.findByRole('button', { name: 'Huỷ nhận tin' });
      }
      expect(screen.getByRole('status')).toBeInTheDocument();
      const buttons = screen.getAllByRole('button');
      expect(buttons.length).toBeGreaterThan(0);
      buttons.forEach((b) => {
        expect(b).toHaveAccessibleName();
        expect(parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(44);
      });
      expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
    }
  });

  it('chưa đăng nhập: không vẽ gì và không gọi máy chủ', async () => {
    mocks.status = 'guest';
    const { container } = renderIt();
    expect(container.textContent).toBe('');
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
