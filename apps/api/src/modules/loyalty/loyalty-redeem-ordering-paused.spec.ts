import { ConflictException, Logger } from '@nestjs/common';
import { createRedeemWorld, giftRow, lotRow, userRow, voucherGiftRow, warehouseRow } from '../../../test/fakes/w100a-helpers';
import { ORDERING_PAUSED_KEY } from '../checkout/ordering-pause';

/** Tạm ngưng nhận đơn thì mã giảm giá chưa dùng được, nên không cho đổi điểm lấy mã; quà hiện vật và mã đã đổi giữ nguyên. */
const world = (paused: boolean) => {
  const config: Record<string, unknown> = { [ORDERING_PAUSED_KEY]: paused };
  const w = createRedeemWorld({ config });
  w.db.seed('user', [userRow('u1', 1000)]);
  w.db.seed('pointsTransaction', [lotRow('open-u1', 'u1', 1000, 30, 365)]);
  w.db.seed('wasteGift', [voucherGiftRow('v1', { stock: 5 }), giftRow('g1', { stock: 5 })]);
  w.db.seed('wastePoint', [warehouseRow]);
  const untouched = () => {
    expect(w.db.row('user', 'u1')!.pointsBalance).toBe(1000);
    expect(w.db.row('wasteGift', 'v1')!.stock).toBe(5);
    expect(w.db.rows('pointsTransaction')).toHaveLength(1);
    expect(w.db.rows('coupon')).toHaveLength(0);
    expect(w.db.rows('wasteGiftRedemption')).toHaveLength(0);
  };
  return { ...w, config, untouched };
};
const pausedError = { response: { code: 'ORDERING_PAUSED' } };

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('Đổi Điểm Xanh lấy mã giảm giá khi tạm ngưng đặt hàng', () => {
  it('khoá bật: từ chối, điểm, tồn, sổ và mã không đổi', async () => {
    const w = world(true);
    await expect(w.loyalty.redeemReward('u1', 'v1', 'redeem-key-1')).rejects.toBeInstanceOf(ConflictException);
    await expect(w.loyalty.redeemReward('u1', 'v1', 'redeem-key-2')).rejects.toMatchObject(pausedError);
    w.untouched();
  });

  it('khoá tắt: đổi như cũ', async () => {
    const w = world(false);
    const res = await w.loyalty.redeemReward('u1', 'v1', 'redeem-key-1');
    expect(res.coupon).not.toBeNull();
    expect(w.db.row('user', 'u1')!.pointsBalance).toBe(900);
  });

  it('khoá bật: quà hiện vật vẫn đổi được', async () => {
    const w = world(true);
    const res = await w.loyalty.redeemReward('u1', 'g1', 'redeem-key-1');
    expect(res.redemption.code).toBeTruthy();
    expect(w.db.row('user', 'u1')!.pointsBalance).toBe(900);
  });

  it('khoá bật, hai lệnh đổi cùng lúc: cả hai bị từ chối, không trừ gì', async () => {
    const w = world(true);
    const results = await Promise.allSettled([
      w.loyalty.redeemReward('u1', 'v1', 'redeem-key-1'),
      w.loyalty.redeemReward('u1', 'v1', 'redeem-key-2'),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    w.untouched();
  });

  it('khoá bật giữa chừng: lượt mới bị chặn; gửi lại lượt đã đổi vẫn nhận đúng mã cũ', async () => {
    const w = world(false);
    const first = await w.loyalty.redeemReward('u1', 'v1', 'redeem-key-1');
    w.config[ORDERING_PAUSED_KEY] = true;

    await expect(w.loyalty.redeemReward('u1', 'v1', 'redeem-key-2')).rejects.toMatchObject(pausedError);
    const replay = await w.loyalty.redeemReward('u1', 'v1', 'redeem-key-1');

    expect(replay.coupon!.code).toBe(first.coupon!.code);
    expect(w.db.row('user', 'u1')!.pointsBalance).toBe(900);
    expect(w.db.rows('coupon')).toHaveLength(1);
  });
});
