'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Check, History, Plus, Search } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { addToCart } from '@tubutree/app-core/api/cart';
import { cartStorefrontSlug } from '@/lib/cart-key';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import type { ProductSuggestion } from '@tubutree/app-core/api/catalog';
import { browseText } from '@/lib/browse-text';
import type { CategoryEntry } from '@/lib/browse-categories';
import { formatVnd } from '@/lib/format-vnd';
import { cardPricing } from '@/lib/flash-price';
import { useActiveFlashSales } from '@/lib/use-flash-sales';
import { SUGGEST_MIN_CHARS } from '@/lib/use-suggest';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { foldVietnamese, includesFolded } from '@/lib/vn-fold';
import { ui } from '@/lib/guest-ui';
import { useOrderingPaused } from '@/components/ordering-pause';
import { Chip } from '@/components/mini/chip';
import { Skeleton } from '@/components/mini/skeleton';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

export const SUGGEST_LIMITS = { recent: 3, categories: 4 } as const;

/**
 * Gợi ý khi gõ: từ khoá gần đây + danh mục (khớp không dấu ở client) + sản phẩm (API).
 *
 * A11y: mỗi dòng là `<button type="button">` thật, các nhóm là `role="group"` có tên — danh sách nút phẳng, không phải
 * listbox. Tên sản phẩm là dữ liệu nên chỉ được render dạng text của React. Không có gì để hiện (chưa gõ + chưa có lịch
 * sử) thì không vẽ khung rỗng.
 */
export function SuggestList({
  draft,
  recent,
  popular = [],
  categories,
  products,
  didYouMean = null,
  loading,
  error = false,
  onRetry,
  onPickKeyword,
  onPickCategory,
  onPickProduct,
  onClearRecent,
}: {
  draft: string;
  recent: string[];
  /** Cụm tìm phổ biến: hàng chip một dòng dưới "Tìm gần đây", chỉ khi ô trống. */
  popular?: string[];
  categories: CategoryEntry[];
  products: ProductSuggestion[];
  /** Cụm đang hiện thay cho từ khoá gõ sai (cờ `catalog.search_fuzzy_enabled`): một dòng nhỏ đầu nhóm sản phẩm; null thì không có dòng. */
  didYouMean?: string | null;
  loading: boolean;
  /** Gợi ý sản phẩm tải lỗi (không phải rỗng): báo và cho thử lại, lịch sử tìm vẫn hiện. */
  error?: boolean;
  onRetry?: () => void;
  onPickKeyword: (term: string) => void;
  onPickCategory: (entry: CategoryEntry) => void;
  onPickProduct: (product: ProductSuggestion, index: number) => void;
  onClearRecent: () => void;
}) {
  const flash = useActiveFlashSales();
  const qc = useQueryClient();
  // Giỏ nhanh gọi POST /cart cần đăng nhập: khách chưa đăng nhập không có nút "+" (bấm sẽ thất bại không nhìn thấy), vẫn vào được trang món như trước.
  const paused = useOrderingPaused();
  const canQuickAdd = useAuthPhase() === 'authenticated' && !paused;
  const [adds, setAdds] = useState<Record<string, 'busy' | 'done' | 'failed'>>({});
  const sending = useRef(new Set<string>());
  // Thêm giỏ một chạm: khoá đồng bộ theo món (bấm đúp không gửi hai lần), lỗi nói rõ và cho bấm lại, không nuốt lỗi.
  const quickAdd = async (p: ProductSuggestion) => {
    if (!p.quickAddVariationId || sending.current.has(p.slug)) return;
    sending.current.add(p.slug);
    setAdds((s) => ({ ...s, [p.slug]: 'busy' }));
    try {
      await addToCart(coreHttp, p.quickAddVariationId, 1, 'search_suggest', cartStorefrontSlug());
      void qc.invalidateQueries({ queryKey: ['cart'] });
      setAdds((s) => ({ ...s, [p.slug]: 'done' }));
    } catch {
      setAdds((s) => ({ ...s, [p.slug]: 'failed' }));
    } finally {
      sending.current.delete(p.slug);
    }
  };
  const term = draft.trim();
  const recentShown = term ? recent.filter((r) => includesFolded(r, term)).slice(0, SUGGEST_LIMITS.recent) : recent;
  const categoriesShown = term ? categories.filter((c) => includesFolded(c.label, term)).slice(0, SUGGEST_LIMITS.categories) : [];
  const productsShown = term ? products : [];
  const longEnough = foldVietnamese(term).length >= SUGGEST_MIN_CHARS;
  const failed = longEnough && error && !loading && productsShown.length === 0;
  const waiting = longEnough && loading && productsShown.length === 0;
  const nothing = longEnough && !loading && !failed && recentShown.length === 0 && categoriesShown.length === 0 && productsShown.length === 0;

  const popularShown = term ? [] : popular.filter((p) => !recent.some((r) => foldVietnamese(r) === foldVietnamese(p)));

  if (!term && recentShown.length === 0 && popularShown.length === 0) return null;

  return (
    <section aria-label={browseText.suggest.title} className="pb-6">
      {term && (
        <SuggestRow icon={<Search className="h-4 w-4 text-stone-500" aria-hidden="true" />} onPress={() => onPickKeyword(term)}>
          {browseText.suggest.searchFor(term)}
        </SuggestRow>
      )}
      {recentShown.length > 0 && (
        <Group
          title={browseText.suggest.recent}
          action={
            term ? undefined : (
              <button type="button" onClick={onClearRecent} className={`${ui.btnText} text-forest-700`}>
                {browseText.suggest.clearRecent}
              </button>
            )
          }
        >
          {recentShown.map((r) => (
            <SuggestRow key={r} icon={<History className="h-4 w-4 text-stone-500" aria-hidden="true" />} onPress={() => onPickKeyword(r)}>
              {r}
            </SuggestRow>
          ))}
        </Group>
      )}
      {popularShown.length > 0 && (
        <Group title={fillCopy('search.popular')}>
          <div data-testid="popular-searches" className="scroll-x gap-2 pb-1">
            {popularShown.map((p) => (
              <Chip key={p} onPress={() => onPickKeyword(p)}>
                {p}
              </Chip>
            ))}
          </div>
        </Group>
      )}
      {categoriesShown.length > 0 && (
        <Group title={browseText.suggest.categories}>
          {categoriesShown.map((c) => (
            <SuggestRow key={`${c.kind}:${c.key}`} icon={<c.icon className="h-4 w-4 text-forest-600" aria-hidden="true" />} onPress={() => onPickCategory(c)}>
              {c.label}
            </SuggestRow>
          ))}
        </Group>
      )}
      {productsShown.length > 0 && (
        <Group title={browseText.suggest.products}>
          {didYouMean && (
            <p data-testid="suggest-did-you-mean" className="break-words pb-1 text-xs text-[color:var(--color-text-secondary)]">
              {fillCopy('search.showingFor', { q: didYouMean })}
            </p>
          )}
          {productsShown.map((p, i) => (
            <SuggestRow
              key={p.slug}
              icon={<Thumb src={p.thumbnail} />}
              subtitle={formatVnd(cardPricing(p, flash).price)}
              onPress={() => onPickProduct(p, i)}
              trailing={canQuickAdd && p.quickAddVariationId ? <QuickAddButton name={p.name} state={adds[p.slug]} onAdd={() => void quickAdd(p)} /> : undefined}
            >
              {p.name}
            </SuggestRow>
          ))}
        </Group>
      )}
      {waiting && (
        <div data-testid="suggest-loading" aria-hidden="true" className="flex flex-col gap-3 py-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={40} />
          ))}
        </div>
      )}
      {failed && (
        <div role="alert" className="flex items-center justify-between gap-3 py-2">
          <p className="min-w-0 text-sm text-stone-700">{browseText.suggest.failed}</p>
          <button type="button" onClick={() => onRetry?.()} className={`${ui.btnSecondary} flex-none`}>
            {browseText.retry}
          </button>
        </div>
      )}
      {nothing && <p className="py-3 text-sm text-stone-600">{browseText.suggest.none}</p>}
    </section>
  );
}

function SuggestRow({ icon, subtitle, trailing, onPress, children }: { icon: ReactNode; subtitle?: string; trailing?: ReactNode; onPress: () => void; children: ReactNode }) {
  const body = (
    <button type="button" onClick={onPress} className="tubu-press flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left hover:bg-stone-50">
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-stone-900">{children}</span>
        {subtitle && <span className="block text-xs text-stone-600">{subtitle}</span>}
      </span>
    </button>
  );
  // Nút + là NÚT RIÊNG cạnh dòng (không lồng nút trong nút): dòng mở sản phẩm, nút + thêm giỏ.
  if (!trailing) return <div className="flex w-full">{body}</div>;
  return (
    <div className="flex w-full items-center gap-1">
      {body}
      {trailing}
    </div>
  );
}

/** Nút tròn + kiểu GrabMart (44px): thêm một món vào giỏ không cần mở trang sản phẩm; xong chuyển thành dấu tích và đọc "Đã thêm vào giỏ". */
function QuickAddButton({ name, state, onAdd }: { name: string; state: 'busy' | 'done' | 'failed' | undefined; onAdd: () => void }) {
  return (
    <>
      <button
        type="button"
        aria-label={browseText.suggest.addLabel(name)}
        aria-busy={state === 'busy' || undefined}
        disabled={state === 'busy' || state === 'done'}
        onClick={onAdd}
        className="tubu-press flex min-h-11 min-w-11 flex-none items-center justify-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[color:var(--color-text-brand)] disabled:opacity-60"
      >
        {state === 'done' ? <Check className="h-5 w-5" aria-hidden="true" /> : <Plus className="h-5 w-5" aria-hidden="true" />}
      </button>
      {state === 'done' && (
        <span role="status" className="sr-only">
          {browseText.suggest.added}
        </span>
      )}
      {state === 'failed' && (
        <span role="alert" className="sr-only">
          {browseText.suggest.addFailed}
        </span>
      )}
    </>
  );
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="pt-2">
      <div className="flex min-h-11 items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-stone-600">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Khung 40×40 giữ chỗ cố định nên ảnh tải xong không làm dòng nhảy. Ảnh chỉ để trang trí (alt=""). */
function Thumb({ src }: { src: string | null }) {
  return (
    <span aria-hidden="true" className="block h-10 w-10 flex-none overflow-hidden rounded-control bg-stone-100">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt="" loading="lazy" className="block h-full w-full object-cover" onError={hideBrokenImage} />}
    </span>
  );
}
