-- Chỉ mục cho hai lượt đếm của màn Hôm nay: bình luận Cẩm nang chờ duyệt và đơn đối tác chưa rõ kết quả.
SET LOCAL lock_timeout = '5s';

CREATE INDEX "article_comments_status_createdAt_idx" ON "article_comments"("status", "createdAt");

CREATE INDEX "partner_order_pushes_pushState_updatedAt_idx" ON "partner_order_pushes"("pushState", "updatedAt");
