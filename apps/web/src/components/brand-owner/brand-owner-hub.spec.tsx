// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BrandOwnerHub } from './brand-owner-hub';

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'loading' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/chu-thuong-hieu', useSearchParams: () => new URLSearchParams() }));

describe('/chu-thuong-hieu', () => {
  it('rộng bằng các trang cùng cụm đối tác ở máy tính', () => {
    expect(renderToStaticMarkup(<BrandOwnerHub />)).toContain('lg:max-w-frame');
  });
});
