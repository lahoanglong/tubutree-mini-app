'use client';

import { useContext, useEffect } from 'react';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';

function Relay({ onChange }: { onChange: (api: ProductCardQuickAdd) => void }) {
  const api = useContext(ProductCardQuickAddContext);
  useEffect(() => {
    if (api) onChange(api);
  }, [api, onChange]);
  return null;
}

/**
 * Phần nạp trễ của nút ＋ ở lưới Danh mục: dùng nguyên `HomeQuickAddProvider` (cùng luật với Trang chủ) nhưng không bọc lưới, chỉ chuyển `add`/`busyId`
 * ra ngoài qua `onChange`. Tách tệp riêng để `home-quick-add` giữ nguyên: sửa mô-đun đó từng làm webpack chia lại chunk và Trang chủ vượt ngân sách JS.
 */
export default function BrowseQuickAddBridge({ onChange }: { onChange: (api: ProductCardQuickAdd) => void }) {
  return (
    <HomeQuickAddProvider>
      <Relay onChange={onChange} />
    </HomeQuickAddProvider>
  );
}
