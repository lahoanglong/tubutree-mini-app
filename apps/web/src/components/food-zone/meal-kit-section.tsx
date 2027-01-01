'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MEAL_KIT_PEOPLE, type MealKit, type MealKitPeople } from '@tubutree/shared-types';
import { fetchMealKits, mealKitQueryKey } from '@tubutree/app-core/api/meal-kit';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { Button, Chip } from '@/components/mini';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { coreHttp } from '@/lib/core-http';
import { formatVnd } from '@/lib/format-vnd';
import { useBundleAdd } from '@/lib/use-bundle-add';

function KitCard({ kit, busy, onAdd, status }: { kit: MealKit; busy: boolean; onAdd: () => void; status: { ok: boolean; text: string } | null }) {
  const paused = useOrderingPaused();
  return (
    <li data-meal-kit={kit.id} className="min-w-0 rounded-md border border-[var(--fm-leaf-soft)] bg-white p-3">
      <h3 className="text-base font-bold text-[var(--fm-leaf)]">{kit.title}</h3>
      <p className="text-sm">{kit.subtitle}</p>
      <ul role="list" className="mt-2 space-y-0.5 text-sm">
        {kit.lines.map((l) => (
          <li key={l.variationId} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">{l.quantity} × {l.name}</span>
            <span className="shrink-0">{formatVnd(l.unitPrice * l.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex items-baseline justify-between gap-2 font-bold">
        <span data-meal-kit-total="">{formatVnd(kit.total)}</span>
        <span className="text-xs font-semibold text-[var(--fm-leaf)]">{kit.freeship ? fillWebCopy('mealKit.freeship') : fillWebCopy('mealKit.gap', { amount: formatVnd(kit.gap) })}</span>
      </p>
      {paused ? <ConsultButton fullWidth className="mt-2" /> : (
      <Button fullWidth loading={busy} className="mt-2" aria-label={fillWebCopy('mealKit.addSpoken', { title: kit.title })} onPress={onAdd}>
        {fillWebCopy('mealKit.add')}
      </Button>
      )}
      <div role="status" className={status ? 'pt-2 text-sm' : 'sr-only'}>{status?.text}</div>
    </li>
  );
}

/**
 * Khối "Thực đơn bữa cơm 1 chạm" sau hàng món đầu của khu Thực phẩm: chọn 2–4 người, mỗi thực đơn là bộ nguyên liệu tươi thật đang còn hàng (máy chủ dựng, giá 150–250 nghìn,
 * đủ Miễn phí giao hàng khi có thể). "Thêm cả thực đơn" là một lệnh hết-hoặc-không-món-nào (`useBundleAdd`, khách chưa đăng nhập xử lý như combo).
 * Cờ tắt, khu đóng, lỗi mạng hay chưa đủ nguyên liệu: không vẽ gì, trang vẫn như cũ.
 */
export function MealKitSection() {
  const [people, setPeople] = useState<MealKitPeople>(2);
  const q = useQuery({ queryKey: mealKitQueryKey(people), queryFn: () => fetchMealKits(coreHttp, people), staleTime: 60_000, retry: false, placeholderData: keepPreviousData });
  const { add, busyId, result } = useBundleAdd([['meal-kits']]);
  const kits = q.data ?? [];
  // Đã từng có thực đơn thì giữ hàng chip khi một số người nào đó chưa đủ nguyên liệu, kẻo khách kẹt ở lựa chọn rỗng; chưa từng có thì không vẽ gì.
  const [seen, setSeen] = useState(false);
  if (kits.length > 0 && !seen) setSeen(true);
  if (kits.length === 0 && !seen) return null;
  return (
    <section aria-label={fillWebCopy('mealKit.title')} data-meal-kit-section="">
      <h2 className="text-lg font-extrabold text-[var(--fm-leaf)]">{fillWebCopy('mealKit.title')}</h2>
      <p className="text-sm">{fillWebCopy('mealKit.sub')}</p>
      <div role="group" aria-label={fillWebCopy('mealKit.peopleLabel')} className="my-2 flex gap-2">
        {MEAL_KIT_PEOPLE.map((n) => (
          <Chip key={n} variant="choice" selected={n === people} onPress={() => setPeople(n)}>{fillWebCopy('mealKit.people', { n })}</Chip>
        ))}
      </div>
      <ul role="list" className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {kits.map((k) => {
          const mine = result?.id === k.id ? result : null;
          return (
            <KitCard
              key={k.id}
              kit={k}
              busy={busyId === k.id}
              status={mine}
              onAdd={() => add({ id: k.id, lines: k.lines.map((l) => ({ variationId: l.variationId, quantity: l.quantity, slug: l.slug })), errorKey: 'mealKit.error', successText: fillWebCopy('mealKit.added', { n: k.lines.length }) })}
            />
          );
        })}
      </ul>
    </section>
  );
}
