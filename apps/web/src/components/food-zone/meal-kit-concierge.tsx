'use client';

import Link from 'next/link';
import { useContext, useState } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { MEALKIT_BUDGETS, suggestMealKit, type MealKitResult } from '@tubutree/app-core/api/concierge';
import { addCartItemsBatch } from '@tubutree/app-core/api/cart';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { coreHttp } from '@/lib/core-http';
import { ApiError } from '@/lib/client-api';
import { cartKey } from '@/lib/cart-key';
import { formatVnd } from '@/lib/format-vnd';
import { loginHref } from '@/lib/return-to';
import { PAGE_WIDE } from '@/lib/page-frame';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';

type ErrorKind = 'signIn' | 'error' | 'add';

/** Lỗi đặt ngay dưới nút vừa bấm (gợi ý hoặc "Thêm cả bộ" của đúng giỏ), để trên điện thoại khách thấy ngay. */
function MealKitError({ kind }: { kind: ErrorKind }) {
  if (kind === 'signIn') {
    return (
      <p role="alert" className="mt-2 text-sm">
        {fillLazyCopy('concierge.signIn')} <Link href={loginHref('/thuc-pham')} className="underline">Đăng nhập</Link>
      </p>
    );
  }
  return <p role="alert" className="mt-2 text-sm">{fillLazyCopy(kind === 'add' ? 'concierge.mealAddFail' : 'concierge.error')}</p>;
}

/**
 * Gợi ý bữa cơm gia đình 1 chạm trên /thuc-pham, gập sẵn thành một dòng: chọn ngân sách 150k-250k, máy chủ ghép 1 đạm + rau củ còn hàng của cùng một
 * kiện giao sao cho tổng ≤ ngân sách, ưu tiên đạt mốc miễn phí giao của chính kiện đó (gian hàng không đặt mốc thì không nói gì về miễn phí giao).
 * Khách chưa đăng nhập xem được gợi ý; "Thêm cả bộ" đi qua `POST /cart/items/batch` (cần đăng nhập): một món hết hàng thì không món nào vào giỏ.
 */
export function MealKitConcierge() {
  // Đọc ngữ cảnh trực tiếp thay vì useQueryClient: trang này dựng ở máy chủ và spec trang không có provider; thiếu provider thì chỉ bỏ bước cập nhật giỏ trong cache.
  const qc = useContext(QueryClientContext);
  const paused = useOrderingPaused();
  const [budget, setBudget] = useState<number>(MEALKIT_BUDGETS[1]);
  const [result, setResult] = useState<MealKitResult | null>(null);
  const [busy, setBusy] = useState<'suggest' | number | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  const [error, setError] = useState<{ at: 'suggest' | number; kind: ErrorKind } | null>(null);

  async function onSuggest() {
    setBusy('suggest');
    setError(null);
    setAdded(null);
    try {
      setResult(await suggestMealKit(coreHttp, budget));
    } catch (e) {
      setError({ at: 'suggest', kind: e instanceof ApiError && e.status === 401 ? 'signIn' : 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function onAdd(index: number) {
    const basket = result?.baskets[index];
    if (!basket) return;
    setBusy(index);
    setError(null);
    try {
      const cart = await addCartItemsBatch(coreHttp, basket.items.map((i) => ({ variationId: i.variationId, quantity: 1 })), 'meal_kit');
      qc?.setQueryData(cartKey(), cart);
      setAdded(index);
    } catch (e) {
      setError({ at: index, kind: e instanceof ApiError && e.status === 401 ? 'signIn' : 'add' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <details className={`${PAGE_WIDE} rounded-lg border border-[var(--fm-leaf-soft)] bg-white px-4 py-1 text-[var(--fm-leaf)] open:pb-4`} aria-label={fillLazyCopy('concierge.mealTitle')} data-testid="meal-kit-concierge">
      <summary className="min-h-11 cursor-pointer content-center">
        <h2 className="inline text-base font-extrabold">{fillLazyCopy('concierge.mealTitle')}</h2>
      </summary>
      <p className="mt-1 text-sm">{fillLazyCopy('concierge.mealSub')}</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Ngân sách bữa cơm">
        {MEALKIT_BUDGETS.map((b) => (
          <button
            key={b}
            type="button"
            aria-pressed={budget === b}
            onClick={() => setBudget(b)}
            className={`min-h-11 rounded-pill border px-3 text-sm font-semibold ${budget === b ? 'border-[var(--fm-leaf)] bg-[var(--fm-leaf-soft)]' : 'border-[var(--fm-leaf-soft)]'}`}
          >
            {formatVnd(b)}
          </button>
        ))}
      </div>
      <button type="button" disabled={busy !== null} onClick={onSuggest} className="mt-3 min-h-11 rounded-md bg-[var(--fm-leaf)] px-4 text-sm font-bold text-white disabled:opacity-60">
        {busy === 'suggest' ? '…' : fillLazyCopy('concierge.mealGo')}
      </button>
      {error?.at === 'suggest' && <MealKitError kind={error.kind} />}

      {result && result.baskets.length === 0 && <p className="mt-3 text-sm">{fillLazyCopy('concierge.mealEmpty')}</p>}
      {result?.baskets.map((b, i) => (
        <article key={b.items.map((x) => x.id).join('|')} className="mt-3 rounded-md border border-dashed border-[var(--fm-leaf-soft)] p-3" data-testid="meal-kit-basket">
          <ul className="grid gap-1 text-sm">
            {b.items.map((p) => (
              <li key={p.id} className="flex justify-between gap-2">
                <Link href={`/san-pham/${p.slug}`} className="underline-offset-2 hover:underline">{p.name}</Link>
                <span className="font-semibold">{formatVnd(p.price)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm font-bold">{fillLazyCopy('concierge.mealTotal', { total: formatVnd(b.total) })}</p>
          {b.freeshipFrom !== null && (
            <p className="text-xs" data-testid="meal-kit-freeship">
              {b.freeship ? fillLazyCopy('concierge.mealFree') : fillLazyCopy('concierge.mealGap', { gap: formatVnd(b.freeshipGap) })}
            </p>
          )}
          {paused ? (
            <ConsultButton className="mt-2" />
          ) : (
            <button type="button" disabled={busy !== null} onClick={() => onAdd(i)} className="mt-2 min-h-11 rounded-md bg-[var(--fm-carrot)] px-4 text-sm font-bold text-white disabled:opacity-60">
              {busy === i ? '…' : fillLazyCopy('concierge.mealAdd')}
            </button>
          )}
          {added === i && <p role="status" className="mt-1 text-xs">{fillLazyCopy('concierge.mealAdded')} <Link href="/gio-hang" className="underline">Xem giỏ</Link></p>}
          {error?.at === i && <MealKitError kind={error.kind} />}
        </article>
      ))}
    </details>
  );
}
