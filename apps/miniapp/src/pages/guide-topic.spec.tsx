import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useParams: () => ({ slug: 'me-va-be' }),
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import GuideTopicPage from './guide-topic';

const TOPIC = { slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Chọn đồ dịu nhẹ cho bé.', coverImage: null, articleCount: 1 };
const summary = { slug: 'tam-cho-be', title: 'Tắm cho bé', description: 'Mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-11-30T03:00:00.000Z', updatedAt: '2026-11-30T03:00:00.000Z' };
const httpError = (status: number) => Object.assign(new Error(String(status)), { isHttpError: true, response: { status } });

function route(over: { topic?: unknown; items?: unknown[] } = {}) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/articles/topics/me-va-be') {
      const t = 'topic' in over ? over.topic : TOPIC;
      if (t instanceof Error) throw t;
      return t;
    }
    if (path === '/articles') return { data: over.items ?? [summary], meta: { page: 1, limit: 12, total: (over.items ?? [summary]).length } };
    throw new Error(`không mock ${path}`);
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <GuideTopicPage />
    </QueryClientProvider>,
  );
}

describe('Cẩm nang (Mini): một chủ đề', () => {
  beforeEach(() => vi.clearAllMocks());

  it('tên chủ đề là h1, có lời giới thiệu và chỉ hỏi bài của chủ đề đó', async () => {
    route();
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Mẹ & bé' })).toBeInTheDocument();
    expect(screen.getByText('Chọn đồ dịu nhẹ cho bé.')).toBeInTheDocument();
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(1);
    expect(mocks.get).toHaveBeenCalledWith('/articles', expect.objectContaining({ query: expect.objectContaining({ topic: 'me-va-be' }) }));
  });

  it('chủ đề không có (404): màn không tìm thấy, bấm về Cẩm nang', async () => {
    route({ topic: httpError(404) });
    renderPage();
    expect(await screen.findByText('Không tìm thấy chủ đề này')).toBeInTheDocument();
    expect(screen.getByText(/Chủ đề có thể đã đổi hoặc không còn/)).toBeInTheDocument();
    expect(screen.queryByText(/Bài có thể đã được gỡ/)).toBeNull();
    expect(mocks.get).not.toHaveBeenCalledWith('/articles', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Về Cẩm nang' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/guides', { replace: true });
  });

  it('lỗi mạng khi tải chủ đề: báo lỗi chứ không nói "không tìm thấy"', async () => {
    route({ topic: httpError(500) });
    renderPage();
    expect(await screen.findByRole('button', { name: /thử lại/i })).toBeInTheDocument();
    expect(screen.queryByText('Không tìm thấy chủ đề này')).toBeNull();
  });

  it('chủ đề chưa có bài: màn rỗng của chủ đề', async () => {
    route({ items: [] });
    renderPage();
    expect(await screen.findByText('Chủ đề này chưa có bài nào')).toBeInTheDocument();
  });
});
