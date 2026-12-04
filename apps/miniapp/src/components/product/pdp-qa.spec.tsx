import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductQuestionItem, ProductQuestions } from '@tubutree/app-core/api/product-questions';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn(), haptic: vi.fn() }));

vi.mock('zmp-ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));
vi.mock('../../utils/haptic', () => ({ haptic: mocks.haptic }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: mocks.get } }));

import { PdpQa } from './pdp-qa';

const question = (id: string, o: Partial<ProductQuestionItem> = {}): ProductQuestionItem => ({
  id,
  title: `Câu hỏi ${id}`,
  body: `Nội dung ${id}`,
  createdAt: '2026-12-01T03:00:00.000Z',
  answerCount: 1,
  answer: { body: `Trả lời ${id}`, badge: null, createdAt: '2026-12-01T04:00:00.000Z' },
  ...o,
});

const at = (rows: HTMLElement[], i: number): HTMLElement => {
  const el = rows[i];
  if (!el) throw new Error(`thiếu hàng ${i}`);
  return el;
};

function renderBlock(reply: ProductQuestions | Error) {
  if (reply instanceof Error) mocks.get.mockRejectedValue(reply);
  else mocks.get.mockResolvedValue(reply);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PdpQa slug="xa-phong-sa" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PdpQa: ẩn hẳn khi không có gì để đọc', () => {
  it('cờ tắt (enabled:false): không vẽ gì', async () => {
    const { container } = renderBlock({ enabled: false, total: 0, items: [] });
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('cờ bật nhưng chưa câu nào có trả lời: không vẽ gì', async () => {
    const { container } = renderBlock({ enabled: true, total: 0, items: [] });
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('cờ tắt mà API vẫn trả câu: tôn trọng cờ, không vẽ', async () => {
    const { container } = renderBlock({ enabled: false, total: 1, items: [question('q1')] });
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('API lỗi: không vẽ, không báo lỗi', async () => {
    const { container } = renderBlock(new Error('mạng'));
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PdpQa: bỏ dòng thiếu chữ (như web)', () => {
  it('câu thiếu tiêu đề hoặc thiếu chữ trả lời không được vẽ; tối đa 3 câu tính SAU khi lọc', async () => {
    renderBlock({
      enabled: true,
      total: 5,
      items: [
        question('q1', { title: '   ' }),
        question('q2', { answer: { body: '  ', badge: null, createdAt: '2026-12-01T04:00:00.000Z' } }),
        question('q3'),
        question('q4'),
        question('q5'),
        question('q6'),
      ],
    });
    const region = await screen.findByRole('region', { name: 'Hỏi đáp' });
    const rows = within(region).getAllByTestId('pdp-qa-item');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Câu hỏi q3'), expect.stringContaining('Câu hỏi q4'), expect.stringContaining('Câu hỏi q5')]);
  });

  it('mọi câu đều thiếu chữ: không vẽ khối rỗng', async () => {
    const { container } = renderBlock({ enabled: true, total: 1, items: [question('q1', { title: '' })] });
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    // Chờ dữ liệu về và vẽ xong: nếu không, "rỗng" có thể là rỗng vì chưa tải.
    await new Promise((r) => setTimeout(r, 50));
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PdpQa: có câu hỏi', () => {
  it('gọi đúng đường dẫn công khai kèm giới hạn 3', async () => {
    renderBlock({ enabled: true, total: 1, items: [question('q1')] });
    await screen.findByRole('region', { name: 'Hỏi đáp' });
    expect(mocks.get).toHaveBeenCalledWith('/products/xa-phong-sa/questions?limit=3', { anonymous: true });
  });

  it('vẽ tối đa 3 câu kèm đoạn trả lời, không có tên người hỏi', async () => {
    renderBlock({ enabled: true, total: 5, items: ['q1', 'q2', 'q3', 'q4'].map((id) => question(id)) });
    const region = await screen.findByRole('region', { name: 'Hỏi đáp' });
    const rows = within(region).getAllByTestId('pdp-qa-item');
    expect(rows).toHaveLength(3);
    expect(within(at(rows, 0)).getByText('Câu hỏi q1')).toBeInTheDocument();
    expect(within(at(rows, 0)).getByText('Trả lời q1')).toBeInTheDocument();
    expect(region.textContent).not.toContain('Nội dung q1');
    expect(region.textContent).not.toMatch(/hỏi bởi|người hỏi|@/i);
  });

  it('nhãn "Chuyên gia Tubu" chỉ ở câu có chuyên gia trả lời', async () => {
    renderBlock({
      enabled: true,
      total: 2,
      items: [question('q1', { answer: { body: 'Dùng buổi tối', badge: 'EXPERT', createdAt: '2026-12-01T04:00:00.000Z' } }), question('q2')],
    });
    const rows = await screen.findAllByTestId('pdp-qa-item');
    expect(within(at(rows, 0)).getByText('Chuyên gia Tubu')).toBeInTheDocument();
    expect(within(at(rows, 1)).queryByText('Chuyên gia Tubu')).toBeNull();
  });

  it('"N câu trả lời" chỉ khi nhiều hơn 1', async () => {
    renderBlock({ enabled: true, total: 2, items: [question('q1', { answerCount: 4 }), question('q2', { answerCount: 1 })] });
    const rows = await screen.findAllByTestId('pdp-qa-item');
    expect(within(at(rows, 0)).getByText('4 câu trả lời')).toBeInTheDocument();
    expect(within(at(rows, 1)).queryByText(/câu trả lời/)).toBeNull();
  });

  it('chạm một câu mở bài đó ở /feed/<id>', async () => {
    renderBlock({ enabled: true, total: 2, items: [question('q1'), question('q2')] });
    const rows = await screen.findAllByTestId('pdp-qa-item');
    fireEvent.click(at(rows, 1));
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/feed/q2');
  });

  it('mỗi câu là nút thật có vùng chạm 44px', async () => {
    renderBlock({ enabled: true, total: 1, items: [question('q1')] });
    const row = await screen.findByTestId('pdp-qa-item');
    expect(row.tagName).toBe('BUTTON');
    expect(row).toHaveClass('tubu-hit-44');
  });
});
