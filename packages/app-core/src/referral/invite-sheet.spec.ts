import { describe, expect, it } from 'vitest';
import { parseGreenCard, type GreenCard } from './green-card';
import { INVITE_SHEET_SEEN_KEY, inviteRowCaption, inviteSheetAutoOpen, inviteSheetView } from './invite-sheet';

const card = (over: Partial<GreenCard> = {}): GreenCard => ({
  referralCode: 'ABC123',
  album: null,
  wasteItems: 0,
  firstOrderReward: { points: 100, minOrderAmount: 199_000 },
  earnsPoints: true,
  wheelSpins: null,
  ...over,
});

describe('tấm mời ở màn Đặt hàng thành công', () => {
  it('hứa Điểm Xanh cho cả hai và nói luật chống tự mời', () => {
    expect(inviteSheetView(card())).toEqual({
      title: 'Mời bạn, cả hai cùng có quà',
      rewardLine: 'Bạn bè mua đơn đầu từ 199k, cả hai nhận +100 Điểm Xanh',
      spinsLine: null,
      rule: 'Chỉ tính bạn mới, không tính tự mời',
    });
  });

  it('có thêm câu lượt quay khi máy chủ hứa lượt', () => {
    expect(inviteSheetView(card({ wheelSpins: 2 }))?.spinsLine).toBe('Nhận thêm 2 lượt Vòng quay cho mỗi bạn mua');
  });

  it('không hiện khi tài khoản không nhận thưởng hay thưởng 0 (không hứa suông)', () => {
    expect(inviteSheetView(card({ earnsPoints: false, wheelSpins: 2 }))).toBeNull();
    expect(inviteSheetView(card({ firstOrderReward: { points: 0, minOrderAmount: 199_000 } }))).toBeNull();
    expect(inviteSheetView(null)).toBeNull();
  });

  it('dòng mời thêm đuôi lượt quay chỉ khi có lượt', () => {
    expect(inviteRowCaption(card(), 'Chia sẻ qua Zalo')).toBe('Chia sẻ qua Zalo');
    expect(inviteRowCaption(card({ wheelSpins: 3 }), 'Chia sẻ qua Zalo')).toBe('Chia sẻ qua Zalo · +3 lượt quay');
  });

  it('tự mở một lần cho mỗi tài khoản trên máy', () => {
    expect(INVITE_SHEET_SEEN_KEY).toBe('tubu.invite.sheet.v1');
    expect(inviteSheetAutoOpen(null, 'ABC123')).toBe(true);
    expect(inviteSheetAutoOpen('ABC123', 'ABC123')).toBe(false);
    // Máy dùng chung, tài khoản khác chưa thấy tấm.
    expect(inviteSheetAutoOpen('OTHER', 'ABC123')).toBe(true);
  });
});

describe('parseGreenCard: wheelSpins', () => {
  const body = { referralCode: 'ABC123', album: null, wasteItems: 0, firstOrderReward: { points: 100, minOrderAmount: 199_000 }, earnsPoints: true };

  it('máy chủ cũ chưa có trường: không hứa lượt', () => {
    expect(parseGreenCard(body).wheelSpins).toBeNull();
  });

  it('nhận số nguyên dương, bỏ số lạ thay vì ẩn cả thẻ', () => {
    expect(parseGreenCard({ ...body, wheelSpins: 2 }).wheelSpins).toBe(2);
    for (const bad of [0, -1, 1.5, '2', null]) expect(parseGreenCard({ ...body, wheelSpins: bad }).wheelSpins).toBeNull();
  });
});
