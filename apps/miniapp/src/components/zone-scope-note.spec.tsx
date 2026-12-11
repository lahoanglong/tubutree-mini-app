import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoneScopeNote } from './zone-scope-note';

const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => cfg.current }));

describe('ZoneScopeNote (Mini)', () => {
  beforeEach(() => {
    cfg.current = {};
  });

  it('cả hai khu tắt: không vẽ gì, không lộ tên khu', () => {
    const { container } = render(<ZoneScopeNote />);
    expect(container).toBeEmptyDOMElement();
  });

  it('Thực phẩm bật: một dòng nói rõ chỉ giao TP.HCM cũ gồm TP. Thủ Đức', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' } };
    render(<ZoneScopeNote />);
    expect(screen.getByTestId('zone-scope-note').textContent).toBe('Thực phẩm Chợ Deli chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).');
  });

  it('cả hai khu bật: gộp tên hai khu trong một dòng; chỉ Hoa bật thì chỉ nêu Hoa', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' }, flowerZoneEnabled: true };
    const { unmount } = render(<ZoneScopeNote />);
    expect(screen.getByTestId('zone-scope-note').textContent).toContain('Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao TP.HCM');
    unmount();
    cfg.current = { flowerZoneEnabled: true };
    render(<ZoneScopeNote />);
    expect(screen.getByTestId('zone-scope-note').textContent).not.toContain('Thực phẩm');
  });
});
