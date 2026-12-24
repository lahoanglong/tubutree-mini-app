// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebToMiniFunnelDTO } from '@tubutree/shared-types';
import { flush, mockFetch, render } from '@/test-utils/dom';
import { WebToMiniBlock } from './web-to-mini-block';

const dto: WebToMiniFunnelDTO = {
  generatedAt: '2026-12-23T03:00:00.000Z',
  window: 'd7',
  rows: [
    { via: 'button', clicked: 40, opened: 30, ordered: 3 },
    { via: 'bar', clicked: 0, opened: 0, ordered: 0 },
    { via: 'auto', clicked: 10, opened: 5, ordered: 0 },
  ],
};

afterEach(() => vi.unstubAllGlobals());
const mount = async (routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<WebToMiniBlock win="d7" />);
  await flush();
  return { api, ...r };
};

describe('WebToMiniBlock: phễu từ web sang Mini App', () => {
  it('mỗi cách mở một dòng: bấm, mở được, có đơn và tỉ lệ', async () => {
    const { api, container } = await mount({ '/admin/analytics/web-to-mini': { body: dto } });
    expect(api.calls[0]!.url).toContain('/admin/analytics/web-to-mini?window=d7');
    const rows = Array.from(container.querySelectorAll('tbody tr')).map((r) => Array.from(r.children).map((c) => c.textContent));
    expect(rows[0]).toEqual(['Nút "Mở trong Zalo"', '40', '30', '75%', '3', '10%']);
    expect(rows[1]!.slice(1)).toEqual(['0', '0', '—', '0', '—']);
    expect(rows).toHaveLength(3);
  });

  it('lỗi: có nút thử lại', async () => {
    const { container } = await mount({ '/admin/analytics/web-to-mini': { status: 500, body: { message: 'x' } } });
    expect(container.textContent).toContain('Không tải được số liệu web sang Mini App');
  });
});
