import { buildNotificationCard, CARD_TEMPLATE_CODES, loadCardsEnabled } from './notification-card';

describe('buildNotificationCard', () => {
  it('points expiring: the number is the {{points}} string of the body, nothing else is copied', () => {
    const data = { points: '1.200', days: '7', date: '12/12/2026', phone: '0901234567', address: '12 Lê Lợi' };
    const card = buildNotificationCard('POINTS_EXPIRING', data);
    expect(card).toEqual({ kind: 'points', state: 'expiring', title: 'Điểm Xanh sắp hết hạn', points: '1.200', days: '7', date: '12/12/2026' });
    expect(card?.points).toBe(data.points);
  });

  it('pending points carry expectedDate (VN calendar day) from the hint, never from data', () => {
    const card = buildNotificationCard('EXTERNAL_POINTS_PENDING', { points: '500', code: 'AB****CD' }, { expectedDate: new Date('2026-12-12T18:30:00Z') });
    expect(card).toMatchObject({ kind: 'points', state: 'pending', points: '500', expectedDate: '2026-12-13' });
    expect(buildNotificationCard('EXTERNAL_POINTS_PENDING', { points: '500', expected_date: '2026-01-01' })).not.toHaveProperty('expectedDate');
    expect(buildNotificationCard('EXTERNAL_POINTS_PENDING', { points: '500' }, { expectedDate: 'not a date' })).not.toHaveProperty('expectedDate');
    expect(buildNotificationCard('EXTERNAL_POINTS_PENDING', { points: '500' }, { expectedDate: '2026-12-12T03:00:00.000Z' })).toMatchObject({ expectedDate: '2026-12-12' });
  });

  it('order messages: state by template, order code only', () => {
    expect(buildNotificationCard('ORDER_SHIPPING', { order_code: 'TB7K4M', phone: '0901234567', address: 'x' })).toEqual({ kind: 'order', state: 'shipping', title: 'Đơn đang được giao', orderCode: 'TB7K4M' });
    expect(buildNotificationCard('ORDER_CANCELLED', { order_code: 'TB7K4M', refund_note: ' Đã hoàn 500.000đ.' })).toMatchObject({ state: 'cancelled' });
  });

  it('fails closed: unknown template, missing or odd values give no card', () => {
    expect(buildNotificationCard('PROMO_FLASH', { points: '5' })).toBeNull();
    expect(buildNotificationCard('POINTS_EXPIRING', {})).toBeNull();
    expect(buildNotificationCard('POINTS_EXPIRING', { points: 'Nguyễn Văn A', days: '7', date: '1/1/2026' })).toBeNull();
    expect(buildNotificationCard('POINTS_EXPIRING', { points: '5', days: '7 ngày, 0901234567', date: '1/1/2026' })?.days).toBeUndefined();
    expect(buildNotificationCard('ORDER_PACKED', { order_code: '12 Lê Lợi, Q1' })).toBeNull();
  });

  it('no card key can hold personal data: only whitelisted keys, values pass patterns', () => {
    const allowed = new Set(['kind', 'state', 'title', 'points', 'days', 'date', 'expectedDate', 'orderCode']);
    for (const code of CARD_TEMPLATE_CODES) {
      const card = buildNotificationCard(code, { points: '1.000', days: '3', date: '1/2/2026', order_code: 'TB0001', phone: '0901234567', address: 'x', name: 'y', email: 'a@b.c', detail: 'z' }, { expectedDate: '2026-12-12' });
      if (!card) continue;
      for (const key of Object.keys(card)) expect(allowed.has(key)).toBe(true);
      const json = JSON.stringify(card);
      expect(json).not.toMatch(/0901234567|a@b\.c|"x"|"y"|"z"/);
      expect(json).not.toMatch(/phone|address|email|name/i);
    }
  });

  it('covers the points and order templates and nothing promotional', () => {
    for (const code of CARD_TEMPLATE_CODES) expect(code).toMatch(/POINTS|XU_CONVERTED|^ORDER_/);
    expect(CARD_TEMPLATE_CODES).toEqual(expect.arrayContaining(['POINTS_EXPIRING', 'EXTERNAL_POINTS_PENDING', 'ORDER_CONFIRMED', 'ORDER_DELIVERED']));
  });
});

describe('loadCardsEnabled', () => {
  it('only a real true turns it on; no config or a read error is off', async () => {
    expect(await loadCardsEnabled(undefined)).toBe(false);
    expect(await loadCardsEnabled({ get: async () => true } as never)).toBe(true);
    expect(await loadCardsEnabled({ get: async () => 'true' } as never)).toBe(false);
    expect(await loadCardsEnabled({ get: async () => { throw new Error('db'); } } as never)).toBe(false);
  });
});
