/** Chữ khách đọc ở trang bài Cẩm nang (thời gian đọc, mục lục, chia sẻ, bình luận). Chờ chủ duyệt: bản gom ở /tmp/waves/tubu/article-reader-copy.md (sửa ở đây thì sửa ở đó). */
export const READER_COPY = {
  minutes: (n: number) => `${n} phút đọc`,
  tocTitle: 'Nội dung bài',
  tocOpen: 'Xem mục lục',
  tocClose: 'Thu gọn mục lục',
  share: 'Chia sẻ',
  shareDone: 'Đã sao chép liên kết',
  shareFail: 'Chưa sao chép được liên kết',
  writeComment: 'Viết bình luận',
  relatedTitle: 'Bài liên quan',
} as const;
