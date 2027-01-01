import { useRef, useState } from 'react';
import type { ProductFulfiller } from '@tubutree/app-core/api/catalog';
import { smartAddonFreeship, smartAddonItems, type FbtBundle, type FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import type { GapCartLine } from '@tubutree/app-core/commerce/pdp-view';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { playCartFeedback } from '../../utils/cart-feedback';
import { FrequentlyBoughtTogether } from '../ui/frequently-bought-together';
import { useBundleAdd } from './use-bundle-add';
import { useOrderingPaused } from '../consult/ordering-paused';

/**
 * Sản phẩm đã có trong giỏ lúc giỏ tải xong lần đầu của trang này, đóng băng cho tới khi đổi sản phẩm. Thêm món kèm xong, giỏ tải lại có chính món vừa thêm:
 * nếu loại nó khỏi gợi ý thì ô biến mất dưới ngón tay và dải "Khách thường mua cùng" bên dưới nhảy món. `settled` false (đang chờ giỏ) thì trả null để
 * trang chưa chọn món nào, tránh chọn rồi đổi khi giỏ về.
 */
export function useFbtCartProductIds(
  slug: string | undefined,
  items: readonly { productId?: string }[] | undefined,
  settled: boolean,
): ReadonlySet<string> | null {
  const frozen = useRef<{ slug: string | undefined; ids: ReadonlySet<string> } | null>(null);
  if (frozen.current && frozen.current.slug !== slug) frozen.current = null;
  if (!frozen.current && settled) {
    frozen.current = { slug, ids: new Set((items ?? []).flatMap((l) => (l.productId ? [l.productId] : []))) };
  }
  return frozen.current?.ids ?? null;
}

/**
 * Host Mini App của hàng "Mua kèm": mỗi nút "+" thêm một đơn vị của đúng món đó (`useBundleAdd`, một dòng), xong thì ô đó thành dấu ✓ cho tới khi đổi sản phẩm.
 * Bộ (món, giá) do trang dựng bằng `buildFrequentlyBoughtBundle` với luật cùng kiện và trần giá món kèm.
 */
export function PdpFbt({
  bundle,
  cartLines,
  threshold,
  serverFree,
  fulfiller,
}: {
  bundle: FbtBundle;
  cartLines?: readonly GapCartLine[] | null;
  threshold?: number | null;
  serverFree?: boolean;
  /** Nơi giao của món đang xem; bỏ trống = Tubu Tree giao. */
  fulfiller?: ProductFulfiller | null;
}) {
  const { add, busyId } = useBundleAdd();
  const paused = useOrderingPaused();
  const root = useRef<HTMLDivElement>(null);
  const currentId = bundle.lines[0]?.productId ?? '';
  const [added, setAdded] = useState<{ productId: string; slugs: ReadonlySet<string> }>({ productId: currentId, slugs: new Set() });
  const addedSlugs = added.productId === currentId ? added.slugs : undefined;
  const items = smartAddonItems(bundle);

  const onAdd = (item: FbtLine) =>
    add({
      id: item.slug,
      lines: [{ variationId: item.variationId, quantity: 1 }],
      errorKey: 'fbt.error',
      successText: fillCopy('fbt.added'),
      onDone: () => {
        setAdded((prev) => ({
          productId: currentId,
          slugs: new Set([...(prev.productId === currentId ? prev.slugs : []), item.slug]),
        }));
        const tile = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-testid="fbt-row"]') ?? []).find((el) => el.dataset.slug === item.slug);
        playCartFeedback(tile?.querySelector<HTMLElement>('[data-testid="fbt-add"]') ?? null);
      },
    });

  return (
    <div ref={root}>
      <FrequentlyBoughtTogether
        items={items}
        busySlug={busyId ?? null}
        addedSlugs={addedSlugs}
        onAdd={onAdd}
        note={paused ? null : smartAddonFreeship({ lines: bundle.lines, cartLines, threshold, serverFree, currentFulfiller: fulfiller })}
      />
    </div>
  );
}
