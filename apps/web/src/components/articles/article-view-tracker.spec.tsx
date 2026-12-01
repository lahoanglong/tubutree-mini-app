// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/content-tracker', () => ({ trackContent: mocks.track }));

import { ArticleViewTracker } from './article-view-tracker';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.clearAllMocks();
});

describe('ArticleViewTracker', () => {
  it('không vẽ gì và ghi một lượt xem bài theo slug khi vào trang', () => {
    const r = render(<ArticleViewTracker slug="rua-rau" />);
    mounted.push(r);
    expect(r.container.innerHTML).toBe('');
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
  });
});
