-- Cẩm nang đợt 1: chủ đề, FAQ, nguồn, người duyệt. Chỉ thêm cột/bảng/giá trị enum, không đụng dữ liệu cũ.
-- Giá trị enum mới (IN_REVIEW) không được dùng trong chính migration này: Postgres cấm dùng giá trị vừa ADD VALUE trong cùng giao dịch.
ALTER TYPE "ArticleStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW' BEFORE 'PUBLISHED';

-- CreateTable
CREATE TABLE "article_topics" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "intro" VARCHAR(600) NOT NULL,
    "coverImage" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "article_topics_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "articles"
    ADD COLUMN "topicId" TEXT,
    ADD COLUMN "focusKeyword" VARCHAR(120),
    ADD COLUMN "faq" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "sources" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "bylineName" VARCHAR(80) NOT NULL DEFAULT 'Biên tập Tubu Tree',
    ADD COLUMN "expertName" VARCHAR(80),
    ADD COLUMN "expertTitle" VARCHAR(120),
    ADD COLUMN "reviewedById" TEXT,
    ADD COLUMN "reviewedAt" TIMESTAMP(3),
    ADD COLUMN "warnAck" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE UNIQUE INDEX "article_topics_slug_key" ON "article_topics"("slug");

-- CreateIndex
CREATE INDEX "articles_topicId_idx" ON "articles"("topicId");

-- AddForeignKey
ALTER TABLE "articles" ADD CONSTRAINT "articles_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "article_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 9 chủ đề đầu của Cẩm nang. Chữ `intro` không dùng từ thuộc bộ chặn của bài viết.
INSERT INTO "article_topics" ("id", "slug", "name", "intro", "sortOrder", "updatedAt") VALUES
    ('topic-an-sach-rau-cu', 'an-sach-rau-cu', 'Ăn sạch, rau củ quả', 'Mẹo chọn, rửa và bảo quản rau củ quả để bữa cơm gia đình luôn tươi ngon, kèm gợi ý món dùng tiện cho bếp nhà.', 1, CURRENT_TIMESTAMP),
    ('topic-me-va-be', 'me-va-be', 'Mẹ & bé', 'Gợi ý chăm sóc đồ dùng của bé mỗi ngày: rửa bình sữa, giặt đồ sơ sinh và những thói quen nhỏ giúp mẹ đỡ vất vả.', 2, CURRENT_TIMESTAMP),
    ('topic-da-tay-rua-chen', 'da-tay-rua-chen', 'Da tay & rửa chén', 'Mẹo rửa chén, rửa tay mà da vẫn mềm mại, cùng cách chọn nước rửa chén dịu nhẹ và dùng tiết kiệm hơn.', 3, CURRENT_TIMESTAMP),
    ('topic-nha-sach-tre-nho', 'nha-sach-tre-nho', 'Nhà sạch có trẻ nhỏ', 'Cách dọn nhà, lau sàn, giặt giũ khi trong nhà có bé nhỏ, theo hướng gọn gàng và nhẹ nhàng cho cả nhà.', 4, CURRENT_TIMESTAMP),
    ('topic-toc-da-dau', 'toc-da-dau', 'Tóc & da đầu', 'Thói quen gội đầu và chăm tóc hằng ngày, nhất là những ngày hanh khô, cùng gợi ý sản phẩm thảo mộc dùng dễ.', 5, CURRENT_TIMESTAMP),
    ('topic-an-uong-lanh-manh', 'an-uong-lanh-manh', 'Ăn uống lành mạnh', 'Ý tưởng bữa sáng, sữa hạt, đường dừa và những lựa chọn đơn giản để ăn uống đều đặn, vừa miệng cả nhà.', 6, CURRENT_TIMESTAMP),
    ('topic-mua-lanh', 'mua-lanh', 'Mùa lạnh', 'Chăm sóc bản thân khi trời lạnh: dưỡng môi, giữ ấm, thức uống nóng và những thói quen giúp ngủ ngon hơn.', 7, CURRENT_TIMESTAMP),
    ('topic-qua-bieu-suc-khoe', 'qua-bieu-suc-khoe', 'Quà biếu sức khoẻ', 'Gợi ý chọn quà biếu bố mẹ, ông bà dịp lễ Tết: gọn, dễ dùng và đúng sở thích người nhận.', 8, CURRENT_TIMESTAMP),
    ('topic-song-xanh', 'song-xanh', 'Sống xanh', 'Cách sống xanh từ việc nhỏ: dùng refill giảm nhựa, phân loại rác tại nhà và đổi rác lấy điểm xanh.', 9, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
