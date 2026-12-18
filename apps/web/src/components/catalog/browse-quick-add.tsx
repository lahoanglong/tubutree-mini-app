'use client';

import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';

const load = () => import('./browse-quick-add-bridge');
const WARM_AFTER_MS = 3_000;

type Tap = Parameters<ProductCardQuickAdd['add']>;

/** Tải mô-đun giỏ nhanh hỏng (mạng chập chờn) thì chỉ bỏ cú chạm đang giữ, không để lỗi lan lên làm cả lưới Danh mục thành trang lỗi. */
class LoadFailGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Nút ＋ thêm nhanh cho lưới Danh mục (/san-pham), như `/browse` của Mini App. Thẻ có nút ngay từ đầu, nhưng đường giỏ nhanh (bảng chọn phân loại,
 * giỏ khách) chỉ tải sau cú chạm đầu tiên hoặc vài giây sau khi trang yên: JS lần đầu của `/san-pham` nằm sát ngân sách. Cú chạm đầu được giữ (thẻ đó
 * báo bận) rồi phát lại một lần khi tải xong; chạm thêm trong lúc chờ bị bỏ qua như khi đường giỏ nhanh đang bận.
 */
export function BrowseQuickAdd({ children }: { children: ReactNode }) {
  const [wanted, setWanted] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // lazy() nhớ cả lần tải hỏng: mỗi lần thử lại cần một lazy mới thì cú chạm sau mới tải lại được.
  const [Bridge, setBridge] = useState(() => lazy(load));
  const real = useRef<ProductCardQuickAdd | null>(null);
  const held = useRef<Tap | null>(null);

  useEffect(() => {
    const t = setTimeout(() => void load().catch(() => undefined), WARM_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  const add = useCallback<ProductCardQuickAdd['add']>((...tap) => {
    if (real.current) return real.current.add(...tap);
    if (held.current) return;
    held.current = tap;
    setBusyId(tap[0].id);
    setWanted(true);
  }, []);
  const onChange = useCallback((api: ProductCardQuickAdd) => {
    real.current = api;
    setBusyId(api.busyId);
    const tap = held.current;
    held.current = null;
    if (tap) api.add(...tap);
  }, []);
  const onFail = useCallback(() => {
    held.current = null;
    setBusyId(null);
    setWanted(false);
    setBridge(() => lazy(load));
    setAttempt((n) => n + 1);
  }, []);

  const value = useMemo<ProductCardQuickAdd>(() => ({ add, busyId }), [add, busyId]);
  return (
    <ProductCardQuickAddContext.Provider value={value}>
      {children}
      {wanted && (
        <LoadFailGuard key={attempt} onFail={onFail}>
          <Suspense fallback={null}>
            <Bridge onChange={onChange} />
          </Suspense>
        </LoadFailGuard>
      )}
    </ProductCardQuickAddContext.Provider>
  );
}
