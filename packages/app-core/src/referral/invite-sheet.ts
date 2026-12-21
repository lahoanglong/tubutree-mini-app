import { greenCardCopy } from './copy';
import { greenCardRewardLine, type GreenCard } from './green-card';
import { inviteShareOffer } from './share-card';

/**
 * Tấm mời bạn ở màn Đặt hàng thành công (cờ `growth.referral_viral_enabled`), dùng chung Mini App và web. Máy chủ quyết mọi số qua
 * `GET /me/green-card`: Điểm Xanh mỗi bên khi bạn mua đơn đầu, và `wheelSpins` lượt quay thêm cho người mời khi vòng quay sự kiện có nhiệm vụ
 * "Bạn bè đặt đơn đầu". Thưởng chỉ ghi khi cặp qua luật chặn tự mời của máy chủ; tấm chỉ nói luật đó một câu.
 */
export interface InviteSheetView {
  title: string;
  rewardLine: string;
  /** null khi máy chủ không hứa lượt quay. */
  spinsLine: string | null;
  rule: string;
}

/** null khi không hứa được gì (cùng điều kiện với dòng mời): tấm không mở, dòng không hiện. */
export function inviteSheetView(card: GreenCard | null | undefined): InviteSheetView | null {
  if (!card || !inviteShareOffer(card)) return null;
  return {
    title: greenCardCopy('sheetTitle'),
    rewardLine: greenCardRewardLine(card),
    spinsLine: card.wheelSpins ? greenCardCopy('sheetSpins', { n: card.wheelSpins }) : null,
    rule: greenCardCopy('sheetRule'),
  };
}

/** Dòng phụ của dòng mời: nhãn nút chia sẻ, thêm "· +N lượt quay" khi có lượt. */
export function inviteRowCaption(card: GreenCard, cta: string): string {
  return card.wheelSpins ? `${cta} · ${greenCardCopy('rowSpins', { n: card.wheelSpins })}` : cta;
}

/** Khoá trên máy ghi mã mời của tài khoản đã thấy tấm tự mở; lần sau chỉ còn dòng mời. */
export const INVITE_SHEET_SEEN_KEY = 'tubu.invite.sheet.v1';

/** Tấm tự mở một lần cho mỗi tài khoản trên một máy (máy dùng chung thì tài khoản khác vẫn thấy). */
export function inviteSheetAutoOpen(seenCode: string | null, referralCode: string): boolean {
  return seenCode !== referralCode;
}
