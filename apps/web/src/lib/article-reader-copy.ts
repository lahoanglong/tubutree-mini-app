/** Chữ khách đọc ở trang bài Cẩm nang (thời gian đọc, mục lục, chia sẻ, bình luận). Chờ chủ duyệt: bản gom ở /tmp/waves/tubu/article-reader-copy.md (sửa ở đây thì sửa ở đó). */
export const READER_COPY = {
  minutes: (n: number) => `${n} phút đọc`,
  tocTitle: 'Mục lục',
  tocOpen: 'Xem mục lục',
  tocClose: 'Thu gọn mục lục',
  share: 'Chia sẻ',
  shareDone: 'Đã sao chép liên kết',
  shareFail: 'Chưa sao chép được liên kết, bạn thử lại nhé',
  writeComment: 'Viết bình luận',
  relatedTitle: 'Bài liên quan',
  /** Khi danh sách không cùng chủ đề với bài (thiếu bài cùng chủ đề nên bù bằng bài mới nhất). */
  moreTitle: 'Bài khác',
} as const;
