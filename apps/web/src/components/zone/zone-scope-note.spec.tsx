// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ZoneScopeNote } from './zone-scope-note';

const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => cfg.current }));

describe('ZoneScopeNote (web)', () => {
  beforeEach(() => {
    cfg.current = {};
  });

  it('cả hai khu tắt: không vẽ gì, không lộ tên khu', () => {
    expect(renderToStaticMarkup(<ZoneScopeNote />)).toBe('');
  });

  it('Thực phẩm bật: một dòng nói rõ chỉ giao TP.HCM cũ gồm TP. Thủ Đức, cùng chữ với Mini App', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' } };
    const html = renderToStaticMarkup(<ZoneScopeNote />);
    expect(html).toContain('data-testid="zone-scope-note"');
    expect(html).toContain('Thực phẩm Chợ Deli chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).');
  });

  it('cả hai khu bật: gộp tên hai khu trong một dòng; chỉ Hoa bật thì chỉ nêu Hoa', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' }, flowerZoneEnabled: true };
    expect(renderToStaticMarkup(<ZoneScopeNote />)).toContain('Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao TP.HCM');
    cfg.current = { flowerZoneEnabled: true };
    expect(renderToStaticMarkup(<ZoneScopeNote />)).not.toContain('Thực phẩm');
  });
});
