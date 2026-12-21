'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getConfig, type ConfigRow } from '@/lib/admin-client';
import { GomdonConfigCard } from '@/components/admin/gomdon-config-card';
import { ConfigItem } from '@/components/admin/config-item';
import { FeatureFlagsCard } from '@/components/admin/feature-flags-card';
import { PendingFeaturesCard } from '@/components/admin/pending-features-card';
import { FoodSyncCard } from '@/components/admin/food-sync-card';
import { PartnerSyncCard } from '@/components/admin/partner-sync-card';
import { PartnerRulesCard } from '@/components/admin/partner-rules-card';
import { ShopInfoCard } from '@/components/admin/shop-info-card';
import { LoyaltyConfigCard } from '@/components/admin/loyalty-config-card';
import { ConfigToc } from '@/components/admin/config-toc';
import { LoadError, INPUT_CLASS, TOUCH_H } from '@/components/admin/ui';

/** Bỏ dấu, hoa/thường để ô tìm khớp "phi giao" với "Phí giao". `đ`/`Đ` không tách dấu được nên đổi tay, trước khi hạ chữ thường. */
const foldSearch = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const CONFIG_OTHER_GROUP = 'Khác';

/** Nhóm theo tiền tố trước dấu chấm đầu tiên (`affiliate.`, `loyalty.`…); khoá không có tiền tố gom vào "Khác", đứng cuối. */
function groupConfigRows(rows: ConfigRow[]): { name: string; rows: ConfigRow[] }[] {
  const byName = new Map<string, ConfigRow[]>();
  for (const r of rows) {
    const name = r.key.includes('.') ? r.key.slice(0, r.key.indexOf('.')) : CONFIG_OTHER_GROUP;
    byName.set(name, [...(byName.get(name) ?? []), r]);
  }
  const groups = [...byName].map(([name, list]) => ({ name, rows: list }));
  return [...groups.filter((g) => g.name !== CONFIG_OTHER_GROUP), ...groups.filter((g) => g.name === CONFIG_OTHER_GROUP)];
}

/** Chừa chỗ dưới thanh dính (thanh đầu cổng + nút "Đổi mục" ở điện thoại) khi cuộn tới thẻ theo mục lục hoặc #anchor. */
const CONFIG_ANCHOR_CLASS = 'scroll-mt-32 lg:scroll-mt-24';

export function ConfigTab({ onOpenSupportChat }: { onOpenSupportChat?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-config'], queryFn: () => getConfig() });
  const [search, setSearch] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const openTechnical = useCallback(() => setAdvancedOpen(true), []);
  const needle = foldSearch(search.trim());
  const matches = (c: ConfigRow) => !needle || foldSearch(`${c.key} ${c.description ?? ''}`).includes(needle);
  const groups = groupConfigRows(q.data ?? []);
  const shownCount = (q.data ?? []).filter(matches).length;
  if (q.isError) return <LoadError message="Không tải được danh sách cấu hình." onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <ConfigToc onOpenTechnical={openTechnical} ready={q.data !== undefined} />
      <div id="bat-tat-tinh-nang" className={CONFIG_ANCHOR_CLASS}><FeatureFlagsCard rows={q.data} onOpenSupportChat={onOpenSupportChat} /></div>
      <PendingFeaturesCard rows={q.data} />
      <div id="thong-tin-cua-hang" className={CONFIG_ANCHOR_CLASS}><ShopInfoCard rows={q.data} /></div>
      <div id="luat-doi-tac" className={CONFIG_ANCHOR_CLASS}><PartnerRulesCard rows={q.data} /></div>
      <div id="diem-xanh" className={CONFIG_ANCHOR_CLASS}><LoyaltyConfigCard rows={q.data} /></div>
      <details id="cai-dat-ky-thuat" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)} className="rounded-card border border-stone-200 bg-stone-0 p-3">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-display text-sm font-semibold text-stone-900">
          Cài đặt kỹ thuật (dành cho người cài đặt hệ thống)
        </summary>
      <div className="mt-3 space-y-4">
      <GomdonConfigCard rows={q.data} />
      <FoodSyncCard />
      <PartnerSyncCard />
      <div>
        <h2 className="font-display text-sm font-semibold text-stone-900">Tất cả tham số (JSON)</h2>
        <p className="mt-0.5 text-xs text-stone-500">
          Mật khẩu và khoá bí mật luôn hiện dạng ••••••••; giữ nguyên chuỗi đó khi lưu thì giá trị thật không đổi. Chỉ sửa khi đã biết rõ mình đang đổi gì.
        </p>
        <input
          type="search"
          aria-label="Tìm khoá cấu hình"
          placeholder="Tìm theo khoá hoặc mô tả, vd affiliate"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${INPUT_CLASS} ${TOUCH_H} mt-2 max-w-md`}
        />
        <div className="mt-3 space-y-4">
          {groups.map((g) => (
            <section key={g.name} hidden={!g.rows.some(matches)} className="space-y-2">
              <h3 className="font-display text-xs font-semibold uppercase tracking-wide text-stone-600">
                {g.name} ({g.rows.filter(matches).length})
              </h3>
              {g.rows.map((c) => (
                // Ẩn bằng hidden thay vì gỡ khỏi cây: JSON đang sửa dở nằm trong state của ConfigItem, gỡ ra là mất.
                <div key={`${c.key}:${JSON.stringify(c.value)}`} hidden={!matches(c)}>
                  <ConfigItem row={c} onSaved={() => qc.invalidateQueries({ queryKey: ['admin-config'] })} />
                </div>
              ))}
            </section>
          ))}
          {needle && shownCount === 0 && <p className="text-sm text-stone-500">Không có khoá nào khớp &quot;{search.trim()}&quot;.</p>}
        </div>
      </div>
      </div>
      </details>
    </div>
  );
}
