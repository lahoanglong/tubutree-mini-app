// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  location: { pathname: '/orders', search: '', state: null as unknown },
}));
vi.mock('zmp-ui', () => ({ useNavigate: () => mocks.navigate, useLocation: () => mocks.location }));

import { useTabParam } from './use-tab-param';

const KEYS = ['all', 'shipping', 'done'] as const;

beforeEach(() => {
  mocks.navigate.mockReset();
  mocks.location = { pathname: '/orders', search: '', state: null };
});

describe('useTabParam: tab trong trang nằm ở query, đổi bằng replace', () => {
  it('URL trần: tab mặc định; chọn tab khác thì đổi ngay và replace kèm ?tab=, giữ location.state', () => {
    mocks.location = { pathname: '/orders', search: '', state: { from: 'profile' } };
    const { result } = renderHook(() => useTabParam(KEYS, 'all'));
    expect(result.current[0]).toBe('all');
    act(() => result.current[1]('shipping'));
    expect(result.current[0]).toBe('shipping');
    expect(mocks.navigate.mock.calls).toEqual([['/orders?tab=shipping', { replace: true, state: { from: 'profile' } }]]);
  });

  it('về tab mặc định: bỏ tham số khỏi URL, giữ query khác', () => {
    mocks.location = { pathname: '/rewards', search: '?src=home&kind=done', state: null };
    const { result } = renderHook(() => useTabParam(KEYS, 'all', 'kind'));
    expect(result.current[0]).toBe('done');
    act(() => result.current[1]('all'));
    expect(mocks.navigate).toHaveBeenCalledWith('/rewards?src=home', { replace: true, state: null });
  });

  it('URL đổi từ bên ngoài (liên kết sâu, lùi): tab theo URL; giá trị lạ thì về mặc định', () => {
    const { result, rerender } = renderHook(() => useTabParam(KEYS, 'all'));
    mocks.location = { pathname: '/orders', search: '?tab=done', state: null };
    rerender();
    expect(result.current[0]).toBe('done');
    mocks.location = { pathname: '/orders', search: '?tab=xyz', state: null };
    rerender();
    expect(result.current[0]).toBe('all');
  });
});
