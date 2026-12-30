// @vitest-environment jsdom
import { act } from 'react';
import { createTestRoot as createRoot } from '@/test-utils/teardown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TetOrderBy } from './tet-order-by';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEADLINE = '2027-01-28T16:59:59.000Z';

describe('TetOrderBy (hạn đặt để kịp nhận trước Tết)', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });
  const mount = () => act(() => createRoot(host).render(<TetOrderBy orderBy={DEADLINE} />));

  it('còn hạn: ghi đúng ngày theo giờ Việt Nam', () => {
    vi.setSystemTime(Date.parse('2027-01-10T00:00:00Z'));
    mount();
    expect(host.textContent).toBe('Đặt đến hết ngày 28/01/2027 để kịp nhận trước Tết');
  });

  it('HTML dựng sẵn cũ hơn hạn: mở sau hạn thì không còn hứa kịp Tết', () => {
    vi.setSystemTime(Date.parse('2027-01-28T17:00:00Z'));
    mount();
    expect(host.textContent).toBe('');
  });

  it('trang đang mở qua nửa đêm ngày hạn: dòng tự ẩn', () => {
    vi.setSystemTime(Date.parse('2027-01-28T16:59:00Z'));
    mount();
    expect(host.textContent).not.toBe('');
    act(() => void vi.advanceTimersByTime(60_000));
    expect(host.textContent).toBe('');
  });
});
