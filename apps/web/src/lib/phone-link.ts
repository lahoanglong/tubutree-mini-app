// Gắn số điện thoại bằng mã 6 số (tubu-r60): khách đăng nhập web bằng Email, Google hay Zalo mà chưa có số đã xác minh tự gắn số vào tài khoản,
// để nhận quà chào mừng, đổi quà hiện vật, Điểm Xanh từ game như khách có số. Sau cờ `auth.phone_link_enabled` (public config `phoneLinkEnabled`).

/** Hồ sơ từ GET /me: chỉ các trường cần để xét. */
type AccountIds = { zaloId?: string | null; phone?: string | null; phoneVerified?: boolean };

/** Trang hồ sơ có ô gắn số. */
export const PHONE_LINK_ANCHOR = 'gan-so-dien-thoai';

/**
 * Ô gắn số chỉ hiện khi máy chủ mở (`phoneLinkEnabled`) và tài khoản chưa có số đã xác minh. Tài khoản chỉ-SĐT (zaloId null) và phiên khách
 * (`guest_`) không có gì để gắn. Hồ sơ chưa về hay API cũ chưa trả `phoneVerified` thì không hiện: không đoán.
 */
export function canLinkPhone(me: AccountIds | null | undefined, phoneLinkEnabled: boolean | undefined): boolean {
  if (phoneLinkEnabled !== true || !me) return false;
  const zaloId = me.zaloId;
  if (!zaloId || zaloId.startsWith('guest_')) return false;
  if (me.phoneVerified === undefined) return false;
  return !me.phone || me.phoneVerified === false;
}

/**
 * Chữ của ô gắn số. Hai kênh gửi mã (PHONE_OTP_CHANNEL: Zalo OA hoặc Zalo qua MSS) đều tới Zalo của số đó, nên chữ nói "qua Zalo" như khung
 * đăng nhập bằng số. Chữ hướng dẫn giống nhau cho mọi số (không lộ số nào có Zalo hay đã có tài khoản).
 */
export const phoneLinkCopy = {
  title: 'Gắn số điện thoại để nhận ưu đãi',
  body: 'Nhập số điện thoại có Zalo, Tubu Tree gửi mã 6 số qua Zalo. Gắn xong, bạn nhận được quà chào mừng, đổi quà hiện vật và Điểm Xanh từ game.',
  phoneLabel: 'Số điện thoại',
  phonePlaceholder: '0912 345 678',
  sendButton: 'Gửi mã qua Zalo',
  sending: 'Đang gửi mã…',
  codeLabel: 'Mã 6 số',
  verifyButton: 'Gắn số',
  verifying: 'Đang gắn số…',
  changePhone: 'Đổi số',
  sentTo: 'Mã đã gửi qua Zalo tới',
  ttlHint: (min: number) => `Mã có hạn ${min} phút. Chưa thấy mã? Đồng ý lời mời kết bạn của Tubu Tree trên Zalo rồi bấm "Gửi lại mã".`,
  resentNotice: 'Đã gửi mã mới. Mã cũ không còn dùng được.',
  phoneEmpty: 'Bạn nhập số điện thoại để nhận mã nhé.',
  phoneInvalid: 'Số điện thoại chưa đúng. Bạn nhập 10 số, bắt đầu bằng 0 (hoặc +84) nhé.',
  codeShort: 'Mã gồm 6 chữ số Tubu Tree gửi qua Zalo.',
  sendFailed: 'Chưa gửi được mã qua Zalo tới số này. Bạn thử lại sau ít phút nhé.',
  generic: 'Chưa gắn được số lúc này. Bạn thử lại sau ít phút; nếu vẫn lỗi, nhắn Tubu Tree để được hỗ trợ.',
  linked: (phone: string) => `Đã gắn số ${phone} vào tài khoản. Từ nay quà và Điểm Xanh được tính cho tài khoản này.`,
  /** Số đã thuộc tài khoản khác hay tài khoản không tự gắn được: lối đi tiếp. Câu chính do máy chủ trả. */
  supportLink: 'Nhắn Tubu Tree',
  consentBefore: 'Khi bấm gửi mã, bạn đồng ý để Tubu Tree dùng số này để gửi lời mời kết bạn và mã xác thực qua Zalo, theo ',
  consentLink: 'Chính sách bảo mật',
  consentAfter: '.',
} as const;
