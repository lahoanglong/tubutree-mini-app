'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { HelpButton } from '@/components/admin/help-button';
import { chipClass } from '@/components/admin/ui';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { ShortLinksDesk } from '../link-ngan/short-links-desk';
import { SellerLinkDesk } from './seller-link-desk';
import { SellerLinkResults } from './seller-link-results';

const TABS = [
  { key: 'ban-hang', label: 'Link bán hàng', intro: 'Mỗi nơi gửi một link riêng để biết link nào ra đơn. Bạn tự gửi tay, web không tự gửi tin.' },
  { key: 'rut-gon', label: 'Link rút gọn', intro: 'Rút gọn link trang của Tubu Tree để gửi tin nhắn hoặc in thành mã QR.' },
] as const;
type LinkTab = (typeof TABS)[number]['key'];

/**
 * Trang "Link" (chỉ ADMIN), hai tab:
 * - "Link bán hàng": tạo link gắn nguồn để người bán tự gửi, in mã QR, xem kết quả theo từng link.
 * - "Link rút gọn" (`?tab=rut-gon`): tạo, sao chép, tải mã QR và thu hồi link tubutree.com/t/<mã>.
 */
export default function LinksPage() {
  const { user, status, initialized } = useAuth();
  // Đọc tab SAU khi mount: bấm Link từ menu thì Next chỉ đổi URL ở pha commit, lúc render đầu `window.location` còn là trang cũ.
  const [tab, setTab] = useState<LinkTab | null>(null);
  const [opened, setOpened] = useState<readonly LinkTab[]>([]);
  const show = (next: LinkTab) => {
    setTab(next);
    setOpened((cur) => (cur.includes(next) ? cur : [...cur, next]));
  };
  useEffect(() => show(new URLSearchParams(window.location.search).get('tab') === 'rut-gon' ? 'rut-gon' : 'ban-hang'), []);
  const selectTab = (next: LinkTab) => {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${next === 'rut-gon' ? '?tab=rut-gon' : ''}`);
    show(next);
  };

  if (!initialized || status === 'loading') return <Center>Đang tải…</Center>;
  if (status !== 'authenticated')
    return (
      <Center>
        Cần đăng nhập tài khoản quản trị.{' '}
        <Link href="/dang-nhap" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Đăng nhập
        </Link>
      </Center>
    );
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên dùng được màn này.</Center>;
  if (tab === null) return <Center>Đang tải…</Center>;
  return (
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 pb-6 pt-1 text-stone-900 md:max-w-2xl md:pt-4">
      <div className="flex flex-wrap items-center gap-x-2 md:gap-y-1">
        <h1 className="min-w-0 flex-1 break-words font-display text-base font-semibold md:flex-none md:text-xl">Link</h1>
        {/* `key`: đổi tab thì khung giải thích của tab cũ đóng lại. */}
        <HelpButton key={tab}>
          <p>{TABS.find((t) => t.key === tab)?.intro}</p>
        </HelpButton>
        <div className="md:order-1 md:ml-auto">
          <BackLink href="/admin" showOnPhone>
            ← Trang quản trị
          </BackLink>
        </div>
        <div className="flex w-full gap-1.5 md:w-auto" role="group" aria-label="Loại link">
          {TABS.map((t) => (
            <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => selectTab(t.key)} className={chipClass(tab === t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 md:mt-3">
        {/* Tab đã mở thì ở lại trong trang, chỉ ẩn đi: chữ đang gõ không mất. Tab chưa mở thì chưa gọi API. */}
        {opened.includes('ban-hang') && (
          <div hidden={tab !== 'ban-hang'}>
            <div className="space-y-6">
              <SellerLinkDesk />
              <SellerLinkResults />
            </div>
          </div>
        )}
        {opened.includes('rut-gon') && (
          <div hidden={tab !== 'rut-gon'}>
            <ShortLinksDesk />
          </div>
        )}
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
