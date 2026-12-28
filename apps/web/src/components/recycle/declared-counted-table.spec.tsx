// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from '@/test-utils/dom';
import { DeclaredCountedTable } from './declared-counted-table';

describe('DeclaredCountedTable', () => {
  it('yêu cầu không có món: một câu thay cho bảng chỉ có đầu cột', () => {
    const r = render(<DeclaredCountedTable lines={[]} />);
    expect(r.container.textContent).toBe('Yêu cầu này chưa có món nào');
    expect(r.container.querySelector('table')).toBeNull();
    r.unmount();
  });
});
