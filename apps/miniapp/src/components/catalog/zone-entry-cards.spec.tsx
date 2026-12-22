import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ZoneEntryCards } from './zone-entry-cards';

const cfg = vi.hoisted(() => ({ zoneCards: undefined as { key: 'food' | 'gifts'; slug: string }[] | undefined, settled: true, navigate: vi.fn() }));
// Cùng cách các spec catalog khác: dùng `useNavigate` của zmp-ui, thay bằng hàm giả để vẽ ngoài Router.
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => cfg.navigate }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => ({ zoneCards: cfg.zoneCards, freeshipThreshold: 199_000, isSettled: cfg.settled }) }));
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
    expect(screen.queryByText('Thực phẩm')).toBeNull();
    expect(screen.getByText('Quà tặng')).toBeTruthy();
  });

  it('bấm thẻ dẫn tới /s/<slug>; thẻ Tubu dẫn tới /browse; hub không có thẻ Tubu', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an ngon' }, { key: 'gifts', slug: 'qua-tang' }];
    view(true);
    fireEvent.click(screen.getByLabelText('Vào khu Thực phẩm'));
    expect(cfg.navigate).toHaveBeenLastCalledWith('/s/an%20ngon');
    fireEvent.click(screen.getByLabelText('Vào khu Tubu Tree'));
    expect(cfg.navigate).toHaveBeenLastCalledWith('/browse', { replace: true });
  });

  it('không withMain: không có thẻ Tubu', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an-ngon' }];
    view();
    expect(screen.queryByText('Tubu Tree')).toBeNull();
  });

  it('thanh khu chỉ có các tab, không lặp dòng miễn phí giao (khối quà khách mới và thanh giỏ đã nói ngưỡng)', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an' }];
    const { container } = view(true);
    expect(container.querySelector('[data-zone-freeship]')).toBeNull();
    expect(container.textContent).not.toContain('miễn phí giao');
  });

  it('cấu hình chưa về, máy nhớ lần trước có thanh: Trang chủ giữ chỗ (không nhảy trang), hub thì không vẽ gì', () => {
    localStorage.setItem('tubu_zone_bar', '1');
    cfg.zoneCards = undefined;
    cfg.settled = false;
    const home = view(true);
    expect(home.container.querySelector('[data-zone-cards-pending]')).not.toBeNull();
    home.unmount();
    const hub = view();
    expect(hub.container.firstChild).toBeNull();
    cfg.settled = true;
    localStorage.removeItem('tubu_zone_bar');
  });

  it('cấu hình chưa về, máy chưa nhớ hay nhớ là không có thanh: không giữ chỗ (khung trống rồi biến mất cũng làm nhảy trang)', () => {
    cfg.zoneCards = undefined;
    cfg.settled = false;
    for (const hint of [null, '0']) {
      if (hint) localStorage.setItem('tubu_zone_bar', hint);
      const home = view(true);
      expect(home.container.firstChild).toBeNull();
      home.unmount();
    }
    cfg.settled = true;
    localStorage.removeItem('tubu_zone_bar');
  });

  it('cấu hình về: ghi nhớ có thanh hay không cho lần mở sau (chỉ Trang chủ ghi)', () => {
    cfg.zoneCards = [{ key: 'food', slug: 'an-ngon' }];
    view(true).unmount();
    expect(localStorage.getItem('tubu_zone_bar')).toBe('1');
    cfg.zoneCards = undefined;
    view(true).unmount();
    expect(localStorage.getItem('tubu_zone_bar')).toBe('0');
    localStorage.removeItem('tubu_zone_bar');
    cfg.zoneCards = [{ key: 'food', slug: 'an-ngon' }];
    view().unmount();
    expect(localStorage.getItem('tubu_zone_bar')).toBeNull();
  });
});
