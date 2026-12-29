// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ usePathname: () => '/cam-nang/chu-de/khong-co', useRouter: () => ({ push: vi.fn() }) }));

import GuideTopicNotFound from './not-found';

describe('chủ đề không tìm thấy', () => {
  it('nói về chủ đề, không nói "Bài có thể đã được gỡ"', () => {
    const html = renderToStaticMarkup(<GuideTopicNotFound />);
    expect(html).toContain('Chủ đề có thể đã đổi hoặc không còn.');
    expect(html).not.toContain('Bài có thể đã được gỡ');
  });
});
