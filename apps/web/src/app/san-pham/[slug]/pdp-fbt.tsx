'use client';

import { useRef, useState } from 'react';
import { smartAddonFreeship, smartAddonItems, type FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import { boughtTogetherQuery } from '@tubutree/app-core/queries/catalog';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { FrequentlyBoughtTogether } from '@/components/mini/frequently-bought-together';
import { productStockKey } from '@/components/pdp-stock';
import { useOrderingPaused } from '@/components/ordering-pause';
import { playCartFeedback } from '@/lib/cart-feedback';
import { coreHttp } from '@/lib/core-http';
import { useBundleAdd, withSlugs } from '@/lib/use-bundle-add';
import { useFbt, type FbtHostArgs } from './use-fbt';

/**
 * Host web của hàng "Mua kèm" (cùng việc với `PdpFbt` ở Mini App): mỗi nút "+" thêm một đơn vị của đúng món đó bằng một lệnh một dòng (`useBundleAdd`; khách chưa đăng nhập
 * theo luật của hook), xong thì ô đó thành dấu ✓ cho tới khi đổi sản phẩm. Ô Số lượng của trang không đổi theo hàng.
 * Ẩn hẳn khi không có bộ (món đang xem hết hàng hay chưa chọn được phân loại, gian hàng tạm nghỉ, không còn món kèm cùng kiện). Web không có thông báo nổi nên kết quả đọc ở
 * vùng `role="status"` dưới khối (lời lỗi nghiệp vụ của máy chủ cũng ở đây).
 */
export function PdpFbt(props: FbtHostArgs) {
  const { bundle, ship, fulfiller } = useFbt(props);
  const paused = useOrderingPaused();
  const { add, busyId, result } = useBundleAdd([boughtTogetherQuery(coreHttp, props.slug).queryKey, productStockKey(props.slug)]);
  const root = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<{ productId: string; slugs: ReadonlySet<string> }>({ productId: props.productId, slugs: new Set() });

  if (!bundle) return null;
  const { lines } = bundle;
  const items = smartAddonItems(bundle);
  const addedSlugs = added.productId === props.productId ? added.slugs : undefined;
  const status = result && items.some((i) => i.slug === result.id) ? result : null;

  const onAdd = (item: FbtLine) =>
    add({
      id: item.slug,
      lines: withSlugs([{ variationId: item.variationId, quantity: 1 }], lines),
      errorKey: 'fbt.error',
      successText: fillCopy('fbt.added'),
      onDone: () => {
        setAdded((prev) => ({
          productId: props.productId,
          slugs: new Set([...(prev.productId === props.productId ? prev.slugs : []), item.slug]),
        }));
        const tile = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-testid="fbt-row"]') ?? []).find((el) => el.dataset.slug === item.slug);
        playCartFeedback(tile?.querySelector<HTMLElement>('[data-testid="fbt-add"]') ?? null);
      },
    });

  return (
    <div ref={root} data-section="pdp-fbt">
      <FrequentlyBoughtTogether
        items={items}
        busySlug={busyId ?? null}
        addedSlugs={addedSlugs}
        onAdd={onAdd}
        note={paused ? null : smartAddonFreeship({ lines, currentFulfiller: fulfiller, ...ship })}
      />
      {/* Vùng báo luôn có mặt trong trang: vùng live vừa gắn cùng chữ thường không được đọc ra. */}
      <div role="status" data-testid="fbt-status" className={status ? 'tubu-fbt-status' : 'sr-only'}>
        {status && (
          <p role={status.ok ? undefined : 'alert'} className={status.ok ? 'text-success-fg' : 'text-danger-fg'}>
            {status.text}
          </p>
        )}
      </div>
    </div>
  );
}
