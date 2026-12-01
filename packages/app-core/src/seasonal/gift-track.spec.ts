import { describe, expect, it } from 'vitest';
import { checkEventProps, CLIENT_EVENT_RULES, GIFT_OPEN_SEASONS as API_SEASONS, GIFT_OPEN_SURFACES as API_SURFACES } from '../../../../apps/api/src/modules/analytics/event-props';
import { SEASONAL_THEMES } from './seasonal-theme';
import { GIFT_OPEN_SEASONS, GIFT_OPEN_SURFACES, giftOpenProps } from './gift-track';

describe('gift-track', () => {
  it('mùa và nơi mở trùng luật nhận sự kiện của API', () => {
    expect([...GIFT_OPEN_SEASONS]).toEqual([...API_SEASONS]);
    expect([...GIFT_OPEN_SURFACES]).toEqual([...API_SURFACES]);
    expect(CLIENT_EVENT_RULES.gift_open.required).toEqual(['season', 'surface']);
  });

  it('mỗi mùa có quà là một giao diện theo mùa admin chọn được', () => {
    for (const s of GIFT_OPEN_SEASONS) expect(SEASONAL_THEMES).toContain(s);
  });

  it('API nhận đúng props app gửi cho Noel và Tết, bỏ giá trị lạ', () => {
    expect(giftOpenProps('christmas')).toEqual({ season: 'christmas', surface: 'home' });
    expect(checkEventProps('gift_open', giftOpenProps('christmas'))).toBe('ok');
    expect(checkEventProps('gift_open', giftOpenProps('tet'))).toBe('ok');
    expect(checkEventProps('gift_open', { season: 'none', surface: 'home' })).toBe('bad_value');
    expect(checkEventProps('gift_open', { season: 'tet' })).toBe('missing_key');
    expect(checkEventProps('gift_open', { season: 'tet', surface: 'home', points: 500 })).toBe('unknown_key');
  });
});
