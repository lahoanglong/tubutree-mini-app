import type { CommentReportReason } from './article-comments';

/** Chữ khách đọc ở khối bình luận bài Cẩm nang. Chờ chủ duyệt: bản gom ở /tmp/waves/tubu/article-comments-copy.md (sửa ở đây thì sửa ở đó). */
export const COMMENTS_COPY = {
  title: 'Bình luận',
  sortLabel: 'Sắp xếp bình luận',
  sortNew: 'Mới nhất',
  sortTop: 'Nổi bật',
  placeholder: 'Viết bình luận của bạn…',
  replyPlaceholder: 'Viết câu trả lời…',
  rule: 'Không đăng số điện thoại, địa chỉ hay email. Hệ thống tự che số điện thoại và email.',
  submit: 'Gửi bình luận',
  replySubmit: 'Gửi trả lời',
  cancel: 'Huỷ',
  loginPrompt: 'Đăng nhập để bình luận.',
  loginLink: 'Đăng nhập',
  reply: 'Trả lời',
  like: 'Thích',
  liked: 'Đã thích',
  report: 'Báo vi phạm',
  reportPick: 'Chọn lý do',
  reportTitle: 'Vì sao bạn báo bình luận này?',
  reportSend: 'Gửi báo cáo',
  reportDone: 'Cảm ơn bạn. Tubu Tree sẽ xem lại bình luận này.',
  pinned: 'Được ghim',
  posted: 'Đã đăng bình luận của bạn.',
  pending: 'Bình luận của bạn đã gửi và đang chờ duyệt. Duyệt xong sẽ hiện ở đây.',
  empty: 'Chưa có bình luận nào. Hãy là người đầu tiên.',
  loadMore: 'Xem thêm bình luận',
  loadError: 'Chưa tải được bình luận.',
  retry: 'Thử lại',
  tooShort: 'Bình luận cần ít nhất 2 ký tự.',
  remaining: (n: number) => `Còn ${n} ký tự`,
  over: (n: number) => `Dài hơn ${n} ký tự`,
} as const;

export const REPORT_REASON_LABEL: Record<CommentReportReason, string> = {
  spam: 'Quảng cáo, spam',
  lua_dao: 'Có dấu hiệu lừa đảo',
  tho_tuc: 'Lời lẽ thô tục, xúc phạm',
  sai_su_that: 'Thông tin sai sự thật',
  khac: 'Lý do khác',
};
