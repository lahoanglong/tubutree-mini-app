// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderHook } from '@/test-utils/render-hook';
import { useDeselected } from './use-deselected';

const ITEMS = [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 3 }];

describe('useDeselected: đổi số lượng món đang bỏ chọn', () => {
  beforeEach(() => localStorage.clear());

  it('bấm "−" mà máy chủ chưa trả lời hay báo lỗi (giỏ còn số cũ): món vẫn bỏ chọn', () => {
    const hook = renderHook(() => useDeselected(ITEMS));
    act(() => hook.result.current.setDeselected(new Set(['b'])));
    act(() => hook.result.current.keepUnpicked('b', 2));
    expect([...hook.result.current.deselected]).toEqual(['b']);
    hook.unmount();
  });
});
