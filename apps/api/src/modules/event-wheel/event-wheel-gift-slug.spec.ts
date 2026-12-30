import { publicEventGift, type EventGiftLine } from './event-wheel-gift';

it('quà trong giỏ trả lối vào trang món', () => {
  const line = { claimId: 'c1', productSlug: 'ly-tre', expiresAt: new Date('2027-01-05T00:00:00Z') } as EventGiftLine;
  expect(publicEventGift(line)).toMatchObject({ slug: 'ly-tre' });
});
