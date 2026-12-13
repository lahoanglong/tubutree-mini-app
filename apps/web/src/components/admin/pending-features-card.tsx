'use client';

import { useState } from 'react';
import type { ConfigRow } from '@/lib/admin-client';
import { configValue } from '@/lib/admin-config-forms';
import { pendingFeatureGroups } from '@/lib/admin-pending-features';

/**
 * "Tính năng chờ mở": các cờ đang TẮT, nhóm theo khu. Mỗi cờ ghi khách sẽ thấy gì và điều kiện còn thiếu. Chỉ hiển thị: bật ở thẻ "Bật/tắt tính năng".
 * Đóng sẵn để tab Cấu hình không dài thêm.
 */
export function PendingFeaturesCard({ rows }: { rows: ConfigRow[] | undefined }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      data-pending-features
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) setOpened(true);
      }}
      className="rounded-card border border-stone-200 bg-stone-0"
    >
      <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-medium text-stone-900 sm:min-h-[36px]">Tính năng chờ mở</summary>
      {opened && <PendingBody rows={rows} />}
    </details>
  );
}

function PendingBody({ rows }: { rows: ConfigRow[] | undefined }) {
  if (!rows) {
    return (
      <p role="status" className="border-t border-stone-200 p-4 text-xs text-stone-500">
        Đang tải…
      </p>
    );
  }
  const groups = pendingFeatureGroups((f) => configValue<unknown>(rows, f.key, f.fallback) === true);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="space-y-4 border-t border-stone-200 p-4">
      <p data-pending-count className="text-xs text-stone-600">
        {total === 0 ? 'Mọi tính năng đều đang bật.' : `${total} tính năng đang tắt. Chỉ xem; bật ở thẻ Bật/tắt tính năng ở trên.`}
      </p>
      {groups.map((g) => (
        <section key={g.zone} data-pending-zone={g.zone} aria-label={g.zone}>
          <h3 className="font-display text-sm font-semibold text-stone-900">
            {g.zone} <span className="font-normal text-stone-500">({g.items.length})</span>
          </h3>
          <ul className="mt-2 divide-y divide-stone-100">
            {g.items.map((it) => (
              <li key={it.flag.key} data-pending-flag={it.flag.key} className="py-2">
                <p className="text-sm font-medium text-stone-900">{it.flag.label}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-700">
                  <span className="font-medium">Khách sẽ thấy:</span> {it.customerSees}
                </p>
                {it.needs.length > 0 && (
                  <div className="mt-0.5 text-xs leading-relaxed text-warning-fg">
                    <span className="font-medium">Còn thiếu:</span>
                    <ul className="list-disc pl-4">
                      {it.needs.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
