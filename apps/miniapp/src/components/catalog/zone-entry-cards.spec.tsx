import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ZoneEntryCards } from './zone-entry-cards';

const cfg = vi.hoisted(() => ({ zoneCards: undefined as { key: 'food' | 'gifts'; slug: string }[] | undefined, navigate: vi.fn() }));
// Cùng cách các spec catalog khác: dùng `useNavigate` của zmp-ui, thay bằng hàm giả để vẽ ngoài Router.
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => cfg.navigate }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => ({ zoneCards: cfg.zoneCards }) }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

const view = (withMain?: boolean) => render(<ZoneEntryCards withMain={withMain} />);

describe('ZoneEntryCards (TB-83)', () => {
  it('không vẽ gì khi cờ tắt (API không trả zoneCards) hoặc danh sách rỗng', () => {
    for (const v of [undefined, []]) {
      cfg.zoneCards = v;
      const { container, unmount } = view(true);
      expect(container.querySelector('[data-zone-cards]')).toBeNull();
      unmount();
    }
  });

  it('chỉ vẽ khu có slug; khu thiếu slug không có thẻ', () => {
    cfg.zoneCards = [{ key: 'food', slug: '' }, { key: 'gifts', slug: 'qua-tang' }];
    view();
    expect(screen.queryByText('Đồ ăn')).toBeNull();
    expect(screen.getByText('Quà tặng')).toBeTruthy();
  });

  it('bấm thẻ dẫn tới /s/<slug>; thẻ Tubu dẫn tới /browse; hub không có thẻ Tubu', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an ngon' }, { key: 'gifts', slug: 'qua-tang' }];
    view(true);
    fireEvent.click(screen.getByLabelText('Vào khu Đồ ăn'));
    expect(cfg.navigate).toHaveBeenLastCalledWith('/s/an%20ngon');
    fireEvent.click(screen.getByLabelText('Vào khu Tubu'));
    expect(cfg.navigate).toHaveBeenLastCalledWith('/browse');
  });

  it('không withMain: không có thẻ Tubu', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an-ngon' }];
    view();
    expect(screen.queryByText('Tubu')).toBeNull();
  });
});
