'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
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
import { LegalPagesCard } from '@/components/admin/legal-pages-card';
import { LoyaltyConfigCard } from '@/components/admin/loyalty-config-card';
import { StaffOrderAlertCard } from '@/components/admin/staff-order-alert-card';
import { BridgeCard } from '@/components/admin/support-chat/bridge-card';
import { CONFIG_SECTIONS, ConfigSectionTabs, useConfigSection, type ConfigSectionId } from '@/components/admin/config-section-tabs';
import { LoadError, INPUT_CLASS, TOUCH_H } from '@/components/admin/ui';
import { POINT_GROUPS, SWITCH_GROUPS } from '../growth-hub/growth-controls';
import { GrowthControlGroup } from '../growth-hub/growth-hub-controls';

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

/** Mọi khoá cấu hình dạng JSON, nhóm theo tiền tố và gập sẵn; gõ tìm thì nhóm có khoá khớp tự mở. */
function ConfigParams({ data }: { data: ConfigRow[] | undefined }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [openState, setOpenState] = useState<Record<string, boolean>>({});
  const needle = foldSearch(search.trim());
  const matches = (c: ConfigRow) => !needle || foldSearch(`${c.key} ${c.description ?? ''}`).includes(needle);
  const rows = data ?? [];
  return (
    <div data-config-params>
      <h2 className="font-display text-sm font-semibold text-stone-900">Tất cả tham số (JSON)</h2>
      <p className="mt-0.5 text-xs text-stone-500">
        Mật khẩu và khoá bí mật luôn hiện dạng ••••••••; giữ nguyên chuỗi đó khi lưu thì giá trị thật không đổi. Chỉ sửa khi đã biết rõ mình đang đổi gì.
      </p>
      <input
        type="search"
        aria-label="Tìm khoá cấu hình"
        placeholder="Tìm theo khoá hoặc mô tả, vd affiliate"
        value={search}
        onChange={(e) => {
          if (!foldSearch(e.target.value.trim()) !== !needle) setOpenState({});
          setSearch(e.target.value);
        }}
        className={`${INPUT_CLASS} ${TOUCH_H} mt-2 max-w-md`}
      />
      <div className="mt-3 divide-y divide-stone-200 border-y border-stone-200">
        {groupConfigRows(rows).map((g) => {
          const open = openState[g.name] ?? !!needle;
          const listId = `tham-so-${g.name}`;
          return (
            <section key={g.name} hidden={!g.rows.some(matches)}>
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() => setOpenState((s) => ({ ...s, [g.name]: !open }))}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-sm font-medium text-stone-900 sm:min-h-[36px]"
                >
                  {g.name} ({g.rows.filter(matches).length})
                  <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-stone-600 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
              </h3>
              <div id={listId} hidden={!open} className="space-y-2 pb-3">
                {g.rows.map((c) => (
                  // Ẩn bằng hidden thay vì gỡ khỏi cây: JSON đang sửa dở nằm trong state của ConfigItem, gỡ ra là mất.
                  <div key={`${c.key}:${JSON.stringify(c.value)}`} hidden={!matches(c)}>
                    <ConfigItem row={c} onSaved={() => qc.invalidateQueries({ queryKey: ['admin-config'] })} />
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {needle && !rows.some(matches) && <p className="mt-3 text-sm text-stone-500">Không có khoá nào khớp &quot;{search.trim()}&quot;.</p>}
    </div>
  );
}

export function ConfigTab() {
  const q = useQuery({ queryKey: ['admin-config'], queryFn: () => getConfig() });
  const [section, setSection] = useConfigSection();
  // Tab đã mở thì giữ trong cây (ẩn bằng hidden): chữ gõ dở ở Cửa hàng hay Chính sách không mất khi sang tab khác.
  const [opened, setOpened] = useState<ReadonlySet<ConfigSectionId>>(() => new Set([section]));
  if (!opened.has(section)) setOpened(new Set([...opened, section]));
  const loadError = q.isError && <LoadError message="Không tải được danh sách cấu hình." onRetry={() => q.refetch()} />;
  // Đã có dữ liệu mà lượt tải lại hỏng thì chỉ báo ở trên: gỡ cả màn là mất mọi chữ đang gõ dở. Chưa có dữ liệu thì chỉ còn Nối Zalo dùng được (thẻ đó có API riêng).
  const usable = (id: ConfigSectionId) => !(loadError && !q.data) || id === 'noi-zalo';

  const body: Record<ConfigSectionId, () => ReactNode> = {
    'bat-tat-tinh-nang': () => (
      <>
        <FeatureFlagsCard rows={q.data} onOpenBridge={() => setSection('noi-zalo')} extraGroups={SWITCH_GROUPS} onOpenPoints={() => setSection('diem-xanh')} />
        <PendingFeaturesCard rows={q.data} />
      </>
    ),
    'thong-tin-cua-hang': () => <ShopInfoCard rows={q.data} />,
    'chinh-sach': () => <LegalPagesCard rows={q.data} />,
    'luat-doi-tac': () => <PartnerRulesCard rows={q.data} />,
    'diem-xanh': () => (
      <>
        <LoyaltyConfigCard rows={q.data} />
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {POINT_GROUPS.map((g) => (
            <GrowthControlGroup key={g.id} group={g} rows={q.data} />
          ))}
        </div>
      </>
    ),
    'noi-zalo': () => (
      <>
        <StaffOrderAlertCard rows={q.data} />
        <BridgeCard />
      </>
    ),
    'cai-dat-ky-thuat': () => (
      <>
        <GomdonConfigCard rows={q.data} />
        <FoodSyncCard />
        <PartnerSyncCard />
        <ConfigParams data={q.data} />
      </>
    ),
  };

  return (
    <div className="space-y-1.5">
      {loadError}
      <ConfigSectionTabs value={section} onChange={setSection} />
      {CONFIG_SECTIONS.filter((s) => opened.has(s.id)).map((s) => (
        <div key={s.id} id={s.id} role="tabpanel" aria-label={s.label} hidden={s.id !== section} className="space-y-4">
          {usable(s.id) && body[s.id]()}
        </div>
      ))}
    </div>
  );
}
