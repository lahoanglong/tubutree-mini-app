// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ERROR_GENERIC } from '@tubutree/app-core/error-generic';
import { click, render } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('@/lib/error-report', () => ({ reportError: vi.fn() }));
vi.mock('@/components/support-hotline', () => ({ SupportHotline: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import SharedCartError from './error';

describe('khung lỗi link giỏ', () => {
  it('Thử lại xin lại dữ liệu ở máy chủ, không chỉ dựng lại lỗi cũ ở trình duyệt', () => {
    const reset = vi.fn();
    const view = render(<SharedCartError error={new Error('API 503')} reset={reset} />);
    expect(view.container.textContent).toContain(ERROR_GENERIC);
    click([...view.container.querySelectorAll('button')].find((b) => b.textContent === 'Thử lại')!);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});
