// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ usePathname: () => '/cam-nang/chu-de/khong-co', useRouter: () => ({ push: vi.fn() }) }));

import GuideTopicNotFound from './not-found';

describe('chủ đề không tìm thấy', () => {
  it('có câu dẫn và lối về Cẩm nang', () => {
    const html = renderToStaticMarkup(<GuideTopicNotFound />);
    expect(html).toContain('Bài có thể đã được gỡ.');
    expect(html).toContain('href="/cam-nang"');
  });
});
