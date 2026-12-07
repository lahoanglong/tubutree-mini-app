// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const auth = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('./auth-context', () => ({ useOptionalAuth: () => auth.value }));
import { useShowStrikePrice } from './use-show-strike-price';

const probe = () => {
  function P() {
    return <>{String(useShowStrikePrice())}</>;
  }
  return renderToStaticMarkup(<P />);
};

describe('useShowStrikePrice', () => {
  it('không có AuthProvider: giữ nguyên (hiện)', () => {
    auth.value = null;
    expect(probe()).toBe('true');
  });
  it('có AuthProvider, chưa đăng nhập: ẩn', () => {
    auth.value = { user: null, status: 'idle' };
    expect(probe()).toBe('false');
  });
  it('đã đăng nhập: hiện', () => {
    auth.value = { user: { id: 'u1' }, status: 'authenticated' };
    expect(probe()).toBe('true');
  });
});
