// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { render } from '@/test-utils/dom';
import { ZoneSwitcher } from './zone-switcher';

const ALL = zoneTabsOf({ zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true });
const link = (c: HTMLElement, name: string) => [...c.querySelectorAll('a')].find((a) => a.textContent?.trim() === name);

describe('ZoneSwitcher (web)', () => {
  it('cờ tắt (không tab): không vẽ gì', () => {
    const { container } = render(<ZoneSwitcher tabs={[]} current="main" />);
    expect(container.innerHTML).toBe('');
  });
  it('ba tab đúng đường dẫn; khu đang xem có aria-current; khu Thực phẩm không có dòng gợi ý', () => {
    const { container } = render(<ZoneSwitcher tabs={ALL} current="food" />);
    expect(link(container, 'Homecare')?.getAttribute('href')).toBe('/');
    expect(link(container, 'Thực phẩm')?.getAttribute('href')).toBe('/s/cho-deli');
    expect(link(container, 'Hoa')?.getAttribute('href')).toBe('/hoa-tuoi');
    expect(link(container, 'Thực phẩm')?.getAttribute('aria-current')).toBe('page');
    expect(link(container, 'Hoa')?.hasAttribute('aria-current')).toBe(false);
    expect(container.querySelectorAll('a')).toHaveLength(3);
    expect(container.querySelector('[data-testid="zone-cross-sell"]')).toBeNull();
  });
  it('khu Thực phẩm đang mở: tab trỏ thẳng /thuc-pham, không qua chuyển tiếp /s/', () => {
    const tabs = zoneTabsOf({ zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI' } } as Parameters<typeof zoneTabsOf>[0]);
    const { container } = render(<ZoneSwitcher tabs={tabs} current="main" />);
    expect(link(container, 'Thực phẩm')?.getAttribute('href')).toBe('/thuc-pham');
  });

  it('gợi ý từ Homecare là Thực phẩm; kiểu floral đặt lớp riêng', () => {
    const { container } = render(<ZoneSwitcher tabs={ALL} current="main" tone="floral" />);
    expect(container.querySelector('[data-testid="zone-cross-sell"]')?.getAttribute('href')).toBe('/s/cho-deli');
    expect(container.querySelector('[data-testid="zone-switcher"]')?.classList.contains('zs-floral')).toBe(true);
  });
});
