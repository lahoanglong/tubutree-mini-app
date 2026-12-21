/**
 * Chữ của khung đăng nhập bằng số điện thoại có Zalo (chờ chủ duyệt, cờ tắt). Đặt một chỗ để chủ sửa chữ mà không đụng logic,
 * và có test chốt nguyên văn: mọi lần đổi chữ phải đổi test cố ý. Chữ hướng dẫn luôn giống nhau cho mọi số (không lộ số nào có Zalo
 * hay đã kết bạn). Lời mời kết bạn và tin mã là chữ phía máy chủ/MSS, ghi ở đây để chủ duyệt cùng một chỗ.
 */
export const loginPhoneText = {
  title: 'Đăng nhập bằng số điện thoại có Zalo',
  description:
    'Tubu Tree gửi mã đăng nhập qua Zalo tới số này. Nếu thấy lời mời kết bạn từ Tubu Tree, hãy đồng ý rồi bấm "Gửi lại mã" để nhận mã, sau đó nhập mã vào đây.',
  sendButton: 'Gửi mã qua Zalo',
  sending: 'Đang gửi mã…',
  verifyButton: 'Đăng nhập',
  verifying: 'Đang đăng nhập…',
  phoneLabel: 'Số điện thoại',
  phonePlaceholder: '0912 345 678',
  codeLabel: 'Mã đăng nhập',
  changePhone: 'Đổi số',
  /** Câu đồng ý: ghép consentBefore + liên kết consentLink + consentAfter (sửa chữ không làm vỡ liên kết). */
  consentBefore:
    'Khi bấm gửi mã, bạn đồng ý để Tubu Tree dùng số điện thoại này để tìm tài khoản Zalo, gửi lời mời kết bạn và mã xác thực đăng nhập, theo ',
  consentLink: 'Chính sách bảo mật',
  consentAfter: '.',
  sendFailed: 'Chưa gửi được mã qua Zalo tới số này. Bạn thử lại sau ít phút, hoặc đăng nhập bằng Google hoặc Email nhé.',
  phoneEmpty: 'Bạn nhập số điện thoại để nhận mã đăng nhập nhé.',
  phoneInvalid: 'Số điện thoại chưa đúng. Bạn nhập 10 số, bắt đầu bằng 0 (hoặc +84) nhé.',
  resentNotice: 'Đã gửi mã mới. Mã cũ không còn dùng được.',
  codeShort: (n: number) => `Mã gồm ${n} chữ số Tubu Tree gửi qua Zalo.`,
  sentTo: (n: number) => `Mã ${n} số đã gửi qua Zalo tới`,
  sentToShort: 'Mã đã gửi qua Zalo tới',
  inviteOnly: 'Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.',
  inviteAlso: 'Chưa thấy tin? Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.',
  useEmail: 'Chưa gửi được mã qua Zalo tới số này. Bạn đăng nhập bằng Email nhé.',
  useOther: 'Chưa gửi được mã qua Zalo tới số này. Bạn chọn cách đăng nhập khác nhé.',
  ttlShort: (min: number) => `Mã có hạn ${min} phút.`,
  ttlHint: (min: number) => `Mã có hạn ${min} phút. Chưa thấy mã? Đồng ý lời mời kết bạn của Tubu Tree trên Zalo rồi bấm "Gửi lại mã".`,
  /** Chữ phía máy chủ/MSS (không hiện trên web): ghi để chủ duyệt cùng bộ. */
  serverTexts: {
    friendRequest: 'Tubu Tree gửi lời mời để chuyển mã đăng nhập bạn vừa yêu cầu trên tubutree.com.',
    codeMessage: 'Mã đăng nhập Tubu Tree của bạn là {code}, dùng trong 10 phút. Không chia sẻ mã này với ai, kể cả nhân viên Tubu Tree.',
  },
} as const;
