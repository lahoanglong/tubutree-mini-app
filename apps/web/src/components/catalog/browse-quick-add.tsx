'use client';

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';

const load = () => import('@/components/home/home-quick-add');
const Bridge = lazy(() => load().then((m) => ({ default: m.HomeQuickAddBridge })));
const WARM_AFTER_MS = 3_000;

type Tap = Parameters<ProductCardQuickAdd['add']>;

/**
 * Nút ＋ thêm nhanh cho lưới Danh mục. Thẻ có nút ngay từ đầu, nhưng đường giỏ nhanh (bảng chọn phân loại, giỏ khách) chỉ tải sau cú chạm đầu tiên
 * hoặc vài giây sau khi trang yên: JS lần đầu của `/san-pham` nằm sát ngân sách. Cú chạm tới trước khi tải xong được giữ lại rồi phát lại một lần.
 */
export function BrowseQuickAdd({ children }: { children: ReactNode }) {
  const [wanted, setWanted] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const real = useRef<ProductCardQuickAdd | null>(null);
  const held = useRef<Tap | null>(null);

  useEffect(() => {
    const t = setTimeout(() => void load().catch(() => undefined), WARM_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  const add = useCallback<ProductCardQuickAdd['add']>((...tap) => {
    if (real.current) return real.current.add(...tap);
    held.current = tap;
    setWanted(true);
  }, []);
  const onChange = useCallback((api: ProductCardQuickAdd) => {
    real.current = api;
    setBusyId(api.busyId);
    const tap = held.current;
    held.current = null;
    if (tap) api.add(...tap);
  }, []);

  const value = useMemo<ProductCardQuickAdd>(() => ({ add, busyId }), [add, busyId]);
  return (
    <ProductCardQuickAddContext.Provider value={value}>
      {children}
      {wanted && (
        <Suspense fallback={null}>
          <Bridge onChange={onChange} />
        </Suspense>
      )}
    </ProductCardQuickAddContext.Provider>
  );
}
