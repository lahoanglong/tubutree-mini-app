import type { ArticleIdeaCluster } from './article-idea.rules';

export interface ArticleIdeaSeed {
  term: string;
  source: 'DRAFT_DOC' | 'EDITORIAL';
  cluster: ArticleIdeaCluster;
  productQuery?: string;
  productSlugs?: readonly string[];
}

/** 10 bài nháp đã kiểm dữ kiện ở `docs/2026-11-30-cam-nang/bai-nhap/` (từ khoá chính và sản phẩm chép từ phần đầu tệp): máy chủ không có thư mục docs. */
const DRAFT_DOCS: readonly Omit<ArticleIdeaSeed, 'source'>[] = [
  { term: 'bảo quản rau củ trong tủ lạnh', cluster: 'THUC_PHAM', productSlugs: ['nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 'nuoc-ngam-rua-thuc-pham-fuwa3e-1l-809601'] },
  { term: 'vệ sinh bình sữa cho bé', cluster: 'NHA_SACH', productSlugs: ['bot-rua-binh-sua-cho-be-pineboo-500ml-91e8c5'] },
  { term: 'rửa tay đúng cách', cluster: 'CO_THE', productSlugs: ['nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345', 'nuoc-rua-tay-dang-gel-fuwa3e-300ml-37dfc0'] },
  { term: 'dọn nhà có trẻ nhỏ', cluster: 'NHA_SACH', productSlugs: ['nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309'] },
  { term: 'chăm tóc mùa hanh khô', cluster: 'CO_THE', productSlugs: ['dau-goi-thao-duoc-po-lang-300g-77bb42', 'dau-u-toc-po-lang-50ml-867391'] },
  { term: 'đường hoa dừa', cluster: 'THUC_PHAM', productSlugs: ['duong-hoa-dua-sokfarm-d6c685', 'duong-hoa-dua-sokfarm-hu-thuy-tinh-150g-b67af3'] },
  { term: 'bữa sáng với granola', cluster: 'THUC_PHAM', productSlugs: ['granola-mix-trai-cay-say-bh-nong-lon-450g-1f07d6', 'sua-hat-gao-lut-nay-mam-bh-nong-lon-400g-e0cafb'] },
  { term: 'môi khô mùa lạnh', cluster: 'CO_THE', productSlugs: ['son-duong-bo-tuoi-po-lang-a08-b6ae3f', 'combo-son-duong-po-lang-1-thoi-co-mau-1-thoi-khong-mau-4de7da'] },
  { term: 'quà Tết cho bố mẹ', cluster: 'HOA_QUA', productSlugs: ['hop-thiec-banh-mam-hat-yen-mach-225g-091083', 'tra-gao-lut-ray-dau-den-bh-nong-500g-0d8278'] },
  { term: 'refill giảm rác nhựa', cluster: 'NHA_SACH', productSlugs: ['refill-nuoc-giat-cam-fuwa3e-10l-dc4433', 'refill-nuoc-lau-san-sa-chanh-fuwa3e-10l-b63811'] },
];

/**
 * 30 ý tưởng biên tập đợt đầu, 6 mỗi cụm, chọn theo hàng đang bán và chỗ Cẩm nang còn trống. Nạp vào ở trạng thái "ý tưởng": chủ duyệt từng dòng ở màn admin.
 * Từ khoá chỉ nêu việc làm trong nhà, không nêu công dụng y tế.
 */
const EDITORIAL: readonly Omit<ArticleIdeaSeed, 'source'>[] = [
  { term: 'vệ sinh tủ lạnh trước Tết', cluster: 'NHA_SACH', productQuery: 'lau đa năng' },
  { term: 'lau sàn mùa nồm ẩm', cluster: 'NHA_SACH', productQuery: 'nước lau sàn' },
  { term: 'làm sạch bếp nhiều dầu mỡ', cluster: 'NHA_SACH', productQuery: 'lau đa năng' },
  { term: 'lịch vệ sinh nhà tắm hằng tuần', cluster: 'NHA_SACH', productQuery: 'vệ sinh nhà tắm' },
  { term: 'khử mùi xe ô tô', cluster: 'NHA_SACH', productQuery: 'ô tô' },
  { term: 'dọn nhà sau Tết', cluster: 'NHA_SACH', productQuery: 'nước lau sàn' },

  { term: 'giặt đồ sơ sinh lần đầu', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },
  { term: 'giặt vết sữa trên áo bé', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },
  { term: 'giặt gấu bông và đồ chơi vải', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },
  { term: 'giặt khăn sữa khăn xô', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },
  { term: 'phơi quần áo bé khi trời nồm ẩm', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },
  { term: 'giặt đồ bé bằng tay hay bằng máy', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé' },

  { term: 'tắm nước mùi già tất niên', cluster: 'CO_THE', productQuery: 'nước mùi già' },
  { term: 'tẩy trang đúng cách', cluster: 'CO_THE', productQuery: 'nước tẩy trang' },
  { term: 'dưỡng da tay chân mùa hanh khô', cluster: 'CO_THE', productQuery: 'dầu bơ' },
  { term: 'dùng dầu xả đúng cách', cluster: 'CO_THE', productQuery: 'dầu xả' },
  { term: 'tẩy tế bào chết da đầu', cluster: 'CO_THE' },
  { term: 'chọn son dưỡng môi có màu', cluster: 'CO_THE', productQuery: 'son dưỡng' },

  { term: 'giữ hoa tươi lâu trong bình', cluster: 'HOA_QUA' },
  { term: 'chọn hoa Tết để bàn', cluster: 'HOA_QUA' },
  { term: 'hoa tặng mẹ 8/3', cluster: 'HOA_QUA' },
  { term: 'chọn hoa Valentine', cluster: 'HOA_QUA' },
  { term: 'hoa chúc mừng khai trương', cluster: 'HOA_QUA' },
  { term: 'chọn quà Tết tặng đồng nghiệp', cluster: 'HOA_QUA', productQuery: 'hộp thiếc' },

  { term: 'bảo quản hạt dinh dưỡng đã mở gói', cluster: 'THUC_PHAM', productQuery: 'granola' },
  { term: 'pha sữa hạt gạo lứt', cluster: 'THUC_PHAM', productQuery: 'sữa hạt gạo lứt' },
  { term: 'món kho với nước tương mật hoa dừa', cluster: 'THUC_PHAM', productQuery: 'nước tương mật hoa dừa' },
  { term: 'đồ ăn vặt mang đi học', cluster: 'THUC_PHAM', productQuery: 'thanh gạo lứt' },
  { term: 'cất thực phẩm ngày Tết', cluster: 'THUC_PHAM' },
  { term: 'chọn trái cây tươi theo mùa', cluster: 'THUC_PHAM' },
];

export const ARTICLE_IDEA_SEEDS: readonly ArticleIdeaSeed[] = [
  ...DRAFT_DOCS.map((d) => ({ ...d, source: 'DRAFT_DOC' as const })),
  ...EDITORIAL.map((d) => ({ ...d, source: 'EDITORIAL' as const })),
];
