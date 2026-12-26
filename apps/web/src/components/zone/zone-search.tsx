'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Search, History, TrendingUp, X } from 'lucide-react';
import { fetchProducts, type ProductCard } from '@tubutree/app-core/api/catalog';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '@/lib/core-http';
import { clearRecentSearches, pushRecentSearch, readRecentSearches } from '@/lib/recent-searches';
import { formatVnd } from '@/lib/format-vnd';

/** Gợi ý phổ biến theo khu (chữ tay, không gọi API): bấm là tìm luôn. */
export const ZONE_POPULAR_TERMS = {
  food: ['rau củ', 'thịt', 'trái cây', 'cá tươi'],
  flower: ['hoa hồng', 'bó hoa', 'hoa sinh nhật', 'giỏ hoa'],
} as const;

export const ZONE_SEARCH_MIN = 2;
const DEBOUNCE_MS = 300;
const PANEL = 'absolute inset-x-0 top-full z-10 mt-1 max-h-96 overflow-y-auto rounded-control border border-[color:var(--color-border-subtle)] bg-[color:var(--color-bg-surface)] shadow-lg';

/**
 * Ô tìm trong một khu (Thực phẩm tươi, Hoa tươi): chỉ tìm trong gian hàng của khu (`storefront`), vì hàng khu bị ẩn khỏi tìm kiếm chung.
 * Gõ không dấu, gõ sai chính tả, từ đồng nghĩa do API xử lý (cùng đường `/products?q=` với tìm kiếm chung). Từ khoá gần đây dùng chung khoá lưu với ô tìm của cửa hàng.
 * Có `onSearch` là trang khu đang hiện kết quả của `initialQuery` (`?q=`): ô điền sẵn, không gợi ý lại đúng từ khoá đó; gửi thì gọi `onSearch(từ khoá)`, xoá ô
 * thì `onSearch('')` để về cả khu.
 * `compact`: gợi ý và kết quả là tấm thả đè lên nội dung bên dưới, chỉ mở khi khách chạm vào ô, để ô tìm chiếm đúng một dòng.
 */
export function ZoneSearch({ storefront, zone, initialQuery = '', onSearch, compact = false }: { storefront: string; zone: keyof typeof ZONE_POPULAR_TERMS; initialQuery?: string; onSearch?: (term: string) => void; compact?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const panelShown = !compact || open;
  // Đóng theo chạm hoặc focus ra ngoài chứ không theo blur của ô: hạ bàn phím điện thoại cũng là blur, mà khách hạ bàn phím để xem kết quả.
  useEffect(() => {
    if (!compact || !open) return;
    const away = (e: Event) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [compact, open]);
  const [q, setQ] = useState(initialQuery);
  const [seenQuery, setSeenQuery] = useState(initialQuery);
  if (initialQuery !== seenQuery) {
    setSeenQuery(initialQuery);
    setQ(initialQuery);
  }
  const [recent, setRecent] = useState<string[]>([]);
  const [items, setItems] = useState<ProductCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const term = q.trim();
  const active = term.length >= ZONE_SEARCH_MIN;
  const suggesting = active && term !== initialQuery;

  useEffect(() => setRecent(readRecentSearches()), []);

  useEffect(() => {
    if (!suggesting) {
      seq.current += 1;
      setItems(null);
      setFailed(false);
      return;
    }
    const mine = ++seq.current;
    const t = setTimeout(() => {
      fetchProducts(coreHttp, { storefront, q: term, limit: 8 })
        .then((page) => {
          if (seq.current !== mine) return;
          setItems(page.data);
          setFailed(false);
        })
        .catch(() => {
          if (seq.current !== mine) return;
          setItems(null);
          setFailed(true);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [suggesting, term, storefront]);

  const remember = (t: string) => setRecent(pushRecentSearch(t));
  const submit = (t: string) => {
    if (t.length >= ZONE_SEARCH_MIN) remember(t);
    else if (t !== '') return;
    if (onSearch && t !== initialQuery) onSearch(t);
  };
  const pick = (t: string) => {
    setQ(t);
    if (onSearch) submit(t);
  };

  return (
    <section
      ref={box}
      aria-label={fillCopy('zone.searchLabel')}
      data-testid="zone-search"
      className={compact ? 'relative' : 'my-3'}
      onKeyDown={(e) => {
        if (!compact || !open || e.key !== 'Escape') return;
        // Trình duyệt tự xoá chữ trong ô `type="search"` khi bấm Escape, và lượt xoá đó mở lại tấm vừa đóng.
        e.preventDefault();
        setOpen(false);
      }}
    >
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit(term);
        }}
        className="flex min-h-11 items-center gap-2 rounded-control border border-[color:var(--color-border-default)] bg-[color:var(--color-bg-surface)] px-3"
      >
        <Search className="h-4 w-4 shrink-0 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={100}
          value={q}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          placeholder={fillCopy('zone.searchHint')}
          aria-label={fillCopy('zone.searchLabel')}
          className="min-h-11 min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
        />
        {q && (
          <button type="button" aria-label={fillCopy('zone.searchClear')} onClick={() => pick('')} className="-mr-3 inline-flex h-11 w-11 shrink-0 items-center justify-center text-[color:var(--color-text-tertiary)]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </form>

      {panelShown && !active && (
        <div className={compact ? `${PANEL} space-y-2 p-3` : 'mt-2 space-y-2'} data-testid="zone-search-hints">
          {recent.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
              {recent.map((r) => (
                <button key={r} type="button" onClick={() => pick(r)} data-kind="recent" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill bg-chip px-3 text-xs text-[color:var(--color-text-primary)]">
                  {r}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  clearRecentSearches();
                  setRecent([]);
                }}
                className="inline-flex min-h-11 items-center px-1 text-xs text-[color:var(--color-text-secondary)] underline"
              >
                Xoá lịch sử
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
            {ZONE_POPULAR_TERMS[zone].map((p) => (
              <button key={p} type="button" onClick={() => pick(p)} data-kind="popular" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill bg-chip px-3 text-xs text-[color:var(--color-text-primary)]">
                {p}
              </button>
            ))}
          </div>
        </div>
      )}

      {panelShown && suggesting && (
        <div className={compact ? (failed || items ? `${PANEL} p-2` : '') : 'mt-2'} aria-live="polite">
          {failed && <p role="alert" className="text-sm text-danger-fg">Chưa tìm được, bạn thử lại nhé.</p>}
          {!failed && items && items.length === 0 && <p data-testid="zone-search-empty" className="text-sm text-[color:var(--color-text-secondary)]">{fillCopy('zone.searchEmpty', { q: term })}</p>}
          {items && items.length > 0 && (
            <ul data-testid="zone-search-results" className="divide-y divide-[color:var(--color-border-subtle)] rounded-control border border-[color:var(--color-border-subtle)] bg-[color:var(--color-bg-surface)]">
              {items.map((p) => (
                <li key={p.id}>
                  <Link href={`/san-pham/${p.slug}`} onClick={() => remember(term)} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 break-words font-medium text-[color:var(--color-text-primary)]">{p.name}</span>
                    <span className="shrink-0 tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(p.salePrice ?? p.basePrice)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
