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
 * Món nêu đích danh vì dò theo tên ra món lạc: "dầu bơ" dính bơ đậu phộng, mẫu hoa thì mang tên riêng. `productQuery` là đường lùi khi DB không có món nào trong `productSlugs`.
 */
const LAU_DA_NANG = ['nuoc-lau-da-nang-fuwa3e-500ml-cbb309', 'lau-da-nang-fuwa3e-2l-9aa0ed'];
const LAU_SAN = ['nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'refill-nuoc-lau-san-sa-chanh-fuwa3e-10l-b63811'];
const GIAT_CHO_BE = ['nuoc-giat-cho-be-pineboo-500ml-3952e8', 'nuoc-giat-cho-be-pineboo-2-1l-22a73c'];
const EDITORIAL: readonly Omit<ArticleIdeaSeed, 'source'>[] = [
  { term: 'vệ sinh tủ lạnh trước Tết', cluster: 'NHA_SACH', productQuery: 'lau đa năng', productSlugs: LAU_DA_NANG },
  { term: 'lau sàn mùa nồm ẩm', cluster: 'NHA_SACH', productQuery: 'nước lau sàn', productSlugs: LAU_SAN },
  { term: 'làm sạch bếp nhiều dầu mỡ', cluster: 'NHA_SACH', productQuery: 'lau đa năng', productSlugs: LAU_DA_NANG },
  { term: 'lịch vệ sinh nhà tắm hằng tuần', cluster: 'NHA_SACH', productQuery: 'vệ sinh nhà tắm', productSlugs: ['ve-sinh-nha-tam-va-toilet-fuwa3e-500ml-b6da92', 've-sinh-nha-tam-va-toilet-fuwa3e-2l-4e8488'] },
  { term: 'khử mùi xe ô tô', cluster: 'NHA_SACH', productQuery: 'ô tô', productSlugs: ['xit-khu-mui-o-to-fuwa3e-150ml-f33f4a', 'lau-noi-that-o-to-fuwa3e-300ml-b202d9'] },
  { term: 'dọn nhà sau Tết', cluster: 'NHA_SACH', productQuery: 'nước lau sàn', productSlugs: ['nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309'] },

  { term: 'giặt đồ sơ sinh lần đầu', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },
  { term: 'giặt vết sữa trên áo bé', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },
  { term: 'giặt gấu bông và đồ chơi vải', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },
  { term: 'giặt khăn sữa khăn xô', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },
  { term: 'phơi quần áo bé khi trời nồm ẩm', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },
  { term: 'giặt đồ bé bằng tay hay bằng máy', cluster: 'GIAT_GIU_BE', productQuery: 'nước giặt cho bé', productSlugs: GIAT_CHO_BE },

  { term: 'tắm nước mùi già tất niên', cluster: 'CO_THE', productQuery: 'nước mùi già', productSlugs: ['nuoc-mui-gia-po-lang-160ml-458227'] },
  { term: 'tẩy trang đúng cách', cluster: 'CO_THE', productQuery: 'nước tẩy trang', productSlugs: ['nuoc-tay-trang-po-lang-300ml-97f185', 'nuoc-tay-trang-visante-chiet-xuat-sam-thien-nhien-diu-nhe-250ml-97377b'] },
  { term: 'dưỡng da tay chân mùa hanh khô', cluster: 'CO_THE', productQuery: 'dầu bơ tươi', productSlugs: ['dau-bo-tuoi-po-lang-30ml-10ml-40349e'] },
  { term: 'dùng dầu xả đúng cách', cluster: 'CO_THE', productQuery: 'dầu xả', productSlugs: ['dau-xa-fuselab-500g-8ab8b8', 'dau-xa-thao-duoc-visante-chiet-xuat-sam-duong-toc-mem-muot-500ml-1314dc'] },
  { term: 'tẩy tế bào chết da đầu', cluster: 'CO_THE', productSlugs: ['tay-te-bao-chet-da-dau-thao-duoc-visante-lam-sach-nhe-nhang-150g-4500ef'] },
  { term: 'chọn son dưỡng môi có màu', cluster: 'CO_THE', productQuery: 'son dưỡng', productSlugs: ['son-duong-co-mau-po-lang-a01-a03-a04-a05-ef066b', 'combo-son-duong-po-lang-1-thoi-co-mau-1-thoi-khong-mau-4de7da'] },

  { term: 'giữ hoa tươi lâu trong bình', cluster: 'HOA_QUA', productSlugs: ['lveb-eleanor-vance', 'lveb-blossom-chorus'] },
  { term: 'chọn hoa Tết để bàn', cluster: 'HOA_QUA', productSlugs: ['lveb-ngoc-cat', 'lveb-phuc-an', 'lveb-ho-diep-phu-quy'] },
  { term: 'hoa tặng mẹ 8/3', cluster: 'HOA_QUA', productSlugs: ['lveb-audrey-vale', 'lveb-aurora-s-kiss'] },
  { term: 'chọn hoa Valentine', cluster: 'HOA_QUA', productSlugs: ['lveb-love-story', 'lveb-endless-love', 'lveb-heartfelt-promise'] },
  { term: 'hoa chúc mừng khai trương', cluster: 'HOA_QUA', productSlugs: ['lveb-blooming-prosperity', 'lveb-jubilee-floral'] },
  { term: 'chọn quà Tết tặng đồng nghiệp', cluster: 'HOA_QUA', productQuery: 'hộp thiếc', productSlugs: ['hop-thiec-banh-mam-hat-yen-mach-225g-091083', 'hop-thiec-banh-mam-hat-rong-bien-225g-ca06ae'] },

  { term: 'bảo quản hạt dinh dưỡng đã mở gói', cluster: 'THUC_PHAM', productQuery: 'granola', productSlugs: ['mixed-nuts-granola-tui-tien-loi-hat-dinh-duong-nuong-moc-ddfea1', 'granola-mix-nuts-tui-tien-loi-bh-nong-3b8792'] },
  { term: 'pha sữa hạt gạo lứt', cluster: 'THUC_PHAM', productQuery: 'sữa hạt gạo lứt', productSlugs: ['sua-hat-gao-lut-nay-mam-bh-nong-lon-400g-e0cafb', 'sua-hat-gao-lut-nay-mam-bh-nong-khong-duong-400g-gom-18-loai-hat-thuan-chay-d149a9'] },
  { term: 'món kho với nước tương mật hoa dừa', cluster: 'THUC_PHAM', productQuery: 'nước tương mật hoa dừa', productSlugs: ['nuoc-tuong-mat-hoa-dua-sokfarm-nau-2dc907'] },
  { term: 'đồ ăn vặt mang đi học', cluster: 'THUC_PHAM', productQuery: 'thanh gạo lứt', productSlugs: ['thanh-gao-lut-cha-bong-bh-nong-240g-7eeee3', 'thanh-gao-lut-rong-bien-bh-nong-180g-da009b'] },
  { term: 'cất thực phẩm ngày Tết', cluster: 'THUC_PHAM', productSlugs: ['nuoc-ngam-rua-thuc-pham-fuwa3e-1l-809601', 'nuoc-lau-da-nang-fuwa3e-500ml-cbb309'] },
  { term: 'chọn trái cây tươi theo mùa', cluster: 'THUC_PHAM', productSlugs: ['cdl-xoai-cat-hoa-loc-kg', 'cdl-cam-sanh-3-4-trai-kg', 'cdl-thanh-long-ruot-do-kg', 'cdl-oi-dai-loan-kg'] },
];

export const ARTICLE_IDEA_SEEDS: readonly ArticleIdeaSeed[] = [
  ...DRAFT_DOCS.map((d) => ({ ...d, source: 'DRAFT_DOC' as const })),
  ...EDITORIAL.map((d) => ({ ...d, source: 'EDITORIAL' as const })),
];
