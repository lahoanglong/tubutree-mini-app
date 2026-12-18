'use client';

import { useContext, useEffect } from 'react';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';

/** Tiền tố khoá của lưới Danh mục (`browseQuery`: `['products', 'browse', urlKey]`): tồn cũ bị từ chối thì làm mới mọi trang lọc trong cache. */
const BROWSE_STALE_KEY = ['products', 'browse'] as const;

function Relay({ onChange }: { onChange: (api: ProductCardQuickAdd) => void }) {
  const api = useContext(ProductCardQuickAddContext);
  useEffect(() => {
    if (api) onChange(api);
  }, [api, onChange]);
  return null;
}

/**
 * Phần nạp trễ của nút ＋ ở lưới Danh mục: dùng nguyên `HomeQuickAddProvider` (cùng luật với Trang chủ) nhưng không bọc lưới, chỉ chuyển `add`/`busyId`
 * ra ngoài qua `onChange`. Tách tệp riêng để chunk Trang chủ không gánh thêm mô-đun: lần 18/12 thêm cầu nối vào `home-quick-add` làm Trang chủ vượt ngân sách JS.
 */
export default function BrowseQuickAddBridge({ onChange }: { onChange: (api: ProductCardQuickAdd) => void }) {
  return (
    <HomeQuickAddProvider staleKey={BROWSE_STALE_KEY}>
      <Relay onChange={onChange} />
    </HomeQuickAddProvider>
  );
}
