// API không phụ thuộc app-core: chép nguyên văn từ app-core (ordering-pause, official-channels); spec đi kèm bắt lệch.
export const ORDERING_PAUSED_ADVISOR_NOTICE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng trên web.';
export const ORDERING_PAUSED_ADVISOR_NOTICE_MINI = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng.';

export const OFFICIAL_MARKETPLACE_LINKS: readonly { name: string; url: string }[] = [
  { name: 'Tubu Tree trên Shopee', url: 'https://shopee.vn/tubu.tree' },
  { name: 'Fuwa3e Official trên Shopee', url: 'https://shopee.vn/fuwa3e_official' },
  { name: 'Tubu Tree trên Lazada', url: 'https://www.lazada.vn/shop/tubu-tree' },
  { name: 'Fuwa3e Vietnam trên Lazada', url: 'https://www.lazada.vn/shop/fuwa3e-vietnam' },
];
