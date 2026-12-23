/** Chữ khách đọc ở trang bài Cẩm nang (thời gian đọc, mục lục, chia sẻ, bình luận). Chờ chủ duyệt: bản gom ở /tmp/waves/tubu/article-reader-copy.md (sửa ở đây thì sửa ở đó). */
export const READER_COPY = {
  minutes: (n: number) => `${n} phút đọc`,
  tocTitle: 'Mục lục',
  tocOpen: 'Xem mục lục',
  tocClose: 'Thu gọn mục lục',
  share: 'Chia sẻ',
  shareDone: 'Đã sao chép liên kết',
  shareFail: 'Chưa sao chép được liên kết, bạn thử lại nhé',
  relatedTitle: 'Bài liên quan',
  /** Khi danh sách không cùng chủ đề với bài (có bài khác chủ đề nhưng chung sản phẩm hoặc từ khoá). */
  moreTitle: 'Bài khác',
} as const;
