SET LOCAL lock_timeout = '5s';
-- Cảm xúc bình luận Cẩm nang: thêm MỘT cột có mặc định vào "article_comment_likes" (bảng mới, cờ articles.comments_enabled TẮT). Dòng cũ thành 'like'.
-- Image cũ không đọc cột này và không ghi nó (mặc định 'like' tự điền). Rollback: ALTER TABLE "article_comment_likes" DROP COLUMN "kind";
ALTER TABLE "article_comment_likes" ADD COLUMN "kind" VARCHAR(12) NOT NULL DEFAULT 'like';
