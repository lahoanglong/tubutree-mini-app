'use client';

import { useEffect, useState } from 'react';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';

/** Tab của mục Cấu hình: `id` cũng là phần sau dấu # trên URL (`/admin?tab=config#diem-xanh`). Link cũ đang dùng các id này nên không đổi tên. */
export const CONFIG_SECTIONS = [
  { id: 'bat-tat-tinh-nang', label: 'Bật/tắt' },
  { id: 'thong-tin-cua-hang', label: 'Cửa hàng' },
  { id: 'chinh-sach', label: 'Chính sách' },
  { id: 'luat-doi-tac', label: 'Đối tác' },
  { id: 'diem-xanh', label: 'Điểm Xanh' },
  { id: 'noi-zalo', label: 'Nối Zalo' },
  { id: 'cai-dat-ky-thuat', label: 'Kỹ thuật' },
] as const;
export type ConfigSectionId = (typeof CONFIG_SECTIONS)[number]['id'];

const isSectionId = (v: string): v is ConfigSectionId => CONFIG_SECTIONS.some((s) => s.id === v);

function sectionFromUrl(): ConfigSectionId | null {
  if (typeof window === 'undefined') return null;
  const id = window.location.hash.replace(/^#/, '');
  return isSectionId(id) ? id : null;
}

/** Tab đang mở, đọc từ `#…` lúc dựng và khi hash đổi. Bấm tab thì ghi lại hash bằng replaceState: nút Quay lại không phải đi qua từng tab. */
export function useConfigSection(): [ConfigSectionId, (id: ConfigSectionId) => void] {
  const [section, setSection] = useState<ConfigSectionId>(() => sectionFromUrl() ?? CONFIG_SECTIONS[0].id);
  useEffect(() => {
    const onHash = () => {
      const id = sectionFromUrl();
      if (id) setSection(id);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const select = (id: ConfigSectionId) => {
    setSection(id);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
  };
  return [section, select];
}

const ITEMS = CONFIG_SECTIONS.map((s) => ({ key: s.id, label: s.label }));

export function ConfigSectionTabs({ value, onChange }: { value: ConfigSectionId; onChange: (id: ConfigSectionId) => void }) {
  return (
    <div data-config-tabs>
      <SegmentedTabs
        items={ITEMS}
        value={value}
        onChange={(key) => {
          if (isSectionId(key)) onChange(key);
        }}
        scroll
        label="Mục Cấu hình"
      />
    </div>
  );
}
