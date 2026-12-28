// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-check-in', () => ({
  useCheckIn: () => ({ status: undefined, statusQ: { isError: false }, pending: false, checkIn: vi.fn(), message: null }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import TetHome from './tet-home';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const rowHref = (tetPageOpen?: boolean) => {
  mounted = render(<TetHome tetPageOpen={tetPageOpen} />);
  return mounted.container.querySelector('[data-testid="tet-season-row"]')?.getAttribute('href');
};

describe('hàng "Xem quà Tết" ở thẻ Tết Trang chủ', () => {
  it('trang Tết mở: dẫn tới /tet', () => {
    expect(rowHref(true)).toBe('/tet');
  });

  it.each([false, undefined])('trang Tết tắt hay chưa biết (%s): giữ /bo-qua-tang, không dẫn vào trang 404', (open) => {
    expect(rowHref(open)).toBe('/bo-qua-tang');
  });
});
