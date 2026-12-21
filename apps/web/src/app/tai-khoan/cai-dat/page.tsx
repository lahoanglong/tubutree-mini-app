'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { fetchNotifyPrefs, saveNotifyPrefs, type NotifyPrefs } from '@tubutree/app-core/api/account';
import { orderZaloConsentView, saveOrderZaloChoice } from '@tubutree/app-core/order-zalo';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { normalizeSeasonalTheme } from '@tubutree/app-core/seasonal/seasonal-theme';
import { readSnowOff, writeSnowOff } from '@tubutree/app-core/seasonal/snow-pref';
import { ORDER_ZALO_KEY, useOrderZaloStatus } from '@/components/checkout/order-zalo';
import { LogoutAllSection } from '@/components/account/logout-all-section';
import { AccountDeletionSection } from '@/components/account/account-deletion-section';
import { DataExportSection } from '@/components/account/data-export-section';
import { applyFontScale, readFontScale, saveFontScale, type FontScale } from '@/components/account/font-scale';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { mini } from '@/components/order-mobile/mobile-ui';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { platformBridge } from '@/lib/platform-bridge';
import { browserStorage } from '@/lib/recently-viewed';
import { usePublicConfig } from '@/lib/use-public-config';
import { PAGE_NARROW } from '@/lib/page-frame';
import { usePressLock } from '@/lib/use-press-lock';
import { useRovingGroup } from '@/lib/use-roving-group';

const LOAD_FAILED = 'Chưa tải được cài đặt thông báo.';
const SAVE_FAILED = 'Chưa lưu được cài đặt. Kiểm tra mạng rồi thử lại.';

const FONT_OPTIONS: { scale: FontScale; label: string; glyph: string }[] = [
  { scale: 'small', label: 'Nhỏ', glyph: 'text-[13px]' },
  { scale: 'normal', label: 'Vừa', glyph: 'text-[15px]' },
  { scale: 'large', label: 'Lớn', glyph: 'text-lg' },
];

/**
 * Mùa Noel: tắt/bật tuyết ở đây thay vì phải về thẻ cây thông ở Trang chủ (cùng khoá với nút ❄️ ở đó). Thành phần riêng nằm trong phần đã đăng nhập:
 * khách và lúc đang khôi phục phiên trang không gọi API nào, kể cả cấu hình công khai. Đọc kho sau mount: HTML máy chủ không có kho.
 */
function SnowSwitch() {
  const xmas = normalizeSeasonalTheme(usePublicConfig().seasonalTheme) === 'christmas';
  const [snowOn, setSnowOn] = useState(true);
  useEffect(() => setSnowOn(!readSnowOff(browserStorage())), []);
  if (!xmas) return null;
  const toggle = () => {
    const next = !snowOn;
    setSnowOn(next);
    writeSnowOff(browserStorage(), !next);
  };
  return (
    <div className="mt-2">
      <SwitchRow label={fillCopy('settings.snow')} on={snowOn} onToggle={toggle} last />
    </div>
  );
}

/** Cài đặt (cùng nội dung với `settings.tsx` của Mini App): thông báo lưu trên server, cỡ chữ, liên kết hồ sơ/địa chỉ, đăng xuất, xoá tài khoản. */
export default function SettingsPage() {
  const fontGroup = useRovingGroup();
  const { logout } = useAuth();
  const phase = useAuthPhase();
  const qc = useQueryClient();
  const prefsQ = useQuery({
    queryKey: ['notify-prefs'],
    queryFn: () => fetchNotifyPrefs(coreHttp),
    enabled: phase === 'authenticated',
  });
  // Hiện giá trị mới ngay khi bấm, hoàn lại về dữ liệu server nếu lưu lỗi.
  const [pending, setPending] = useState<NotifyPrefs | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const zalo = useOrderZaloStatus();
  const [zaloSaving, setZaloSaving] = useState(false);
  const [fontScale, setFontScale] = useState<FontScale>('normal');
  // Mỗi lần `logout()` là một lệnh POST /auth/logout và một lượt xoá cache: hai cú chạm cùng khung hình chỉ được chạy một.
  const logoutLock = usePressLock(() => logout());
  const prefsRetrying = useRef(false);
  const retryPrefs = () => {
    if (prefsRetrying.current) return;
    prefsRetrying.current = true;
    const release = () => {
      prefsRetrying.current = false;
    };
    void prefsQ.refetch().then(release, (err: unknown) => {
      release();
      throw err;
    });
  };

  useEffect(() => {
    let alive = true;
    void readFontScale().then((s) => {
      if (!alive || !s) return;
      setFontScale(s);
      applyFontScale(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const notify = pending ?? prefsQ.data ?? null;

  // Khoá công tắc khi đang lưu: hai PATCH ngược chiều về lệch thứ tự sẽ làm màn hình khác server.
  const toggle = async (key: keyof NotifyPrefs) => {
    if (!notify || savingRef.current) return;
    savingRef.current = true;
    const before = notify;
    setSaving(true);
    setSaveError(false);
    setPending({ ...before, [key]: !before[key] });
    try {
      qc.setQueryData(['notify-prefs'], await saveNotifyPrefs(coreHttp, { [key]: !before[key] }));
    } catch {
      setSaveError(true);
    } finally {
      setPending(null);
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Công tắc riêng của tin hành trình đơn qua Zalo: máy chủ ghi nguồn `account_settings`, hiệu lực cho đơn sau.
  const toggleZalo = async (s: NonNullable<typeof zalo>) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setZaloSaving(true);
    setSaveError(false);
    try {
      const r = await saveOrderZaloChoice(coreHttp, s.choice !== true);
      qc.setQueryData(ORDER_ZALO_KEY, { ...s, choice: r.enabled });
    } catch {
      setSaveError(true);
    } finally {
      savingRef.current = false;
      setZaloSaving(false);
    }
  };

  const chooseFont = (scale: FontScale) => {
    setFontScale(scale);
    applyFontScale(scale);
    void saveFontScale(scale);
  };

  const shell = (body: ReactNode) => (
    <main className={`${PAGE_NARROW} py-6 max-md:px-0 max-md:py-0`}>
      <PageHeader title="Cài đặt" backHref="/tai-khoan" backLabel="Quay lại tài khoản" />
      <div className="max-md:px-4">{body}</div>
    </main>
  );

  if (phase === 'loading') return shell(<AuthLoading />);
  if (phase === 'unavailable') return shell(<SessionUnavailable />);
  if (phase === 'guest') return shell(<LoginRequired message="Đăng nhập để chỉnh cài đặt của bạn." returnTo="/tai-khoan/cai-dat" />);

  const switchesLocked = !notify || saving;
  return shell(
    <div className="mt-4 grid gap-3">
      <Section title="Thông báo">
        {platformBridge.oa.available && <FollowOaRow />}
        <div className="min-h-11 border-b border-[color:var(--color-border-subtle)] py-2">
          <p className="text-sm text-[color:var(--color-text-primary)] max-md:font-semibold">Cập nhật đơn hàng</p>
          <p className="text-xs text-[color:var(--color-text-secondary)] max-md:text-sm">Luôn bật để bạn không lỡ tin giao hàng, hoàn tiền</p>
        </div>
        {zalo && (orderZaloConsentView(zalo) || zalo.choice === true) && (
          <SwitchRow label={fillCopy('settings.orderZalo')} on={zalo.choice === true} disabled={zaloSaving} onToggle={() => void toggleZalo(zalo)} />
        )}
        {prefsQ.isLoading && <Skeleton height={44} style={{ marginTop: 8 }} />}
        <SwitchRow label="Khuyến mãi & mã giảm giá" on={notify?.notifyPromo ?? false} disabled={switchesLocked} onToggle={() => void toggle('notifyPromo')} />
        <SwitchRow
          label={fillCopy('settings.notifyGarden')}
          on={notify?.notifyGarden ?? false}
          disabled={switchesLocked}
          onToggle={() => void toggle('notifyGarden')}
        />
        <SwitchRow
          label={fillCopy('settings.notifySocial')}
          on={notify?.notifySocial ?? false}
          disabled={switchesLocked}
          onToggle={() => void toggle('notifySocial')}
          last
        />
        {prefsQ.isError && !prefsQ.data && (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-2">
            <p className={ui.error}>{LOAD_FAILED}</p>
            <button
              type="button"
              onClick={retryPrefs}
              aria-busy={prefsQ.isFetching || undefined}
              aria-disabled={prefsQ.isFetching || undefined}
              className={`${ui.btnText} min-h-11`}
            >
              Thử lại
            </button>
          </div>
        )}
        {saveError && (
          <p role="alert" className={`mt-2 ${ui.error}`}>
            {SAVE_FAILED}
          </p>
        )}
      </Section>

      <Section title="Hiển thị · Cỡ chữ">
        <div ref={fontGroup.ref} onKeyDown={fontGroup.onKeyDown} role="radiogroup" aria-label="Cỡ chữ" className="flex gap-2">
          {FONT_OPTIONS.map(({ scale, label, glyph }) => {
            const active = fontScale === scale;
            return (
              <button
                key={scale}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => chooseFont(scale)}
                className={`min-h-11 flex-1 rounded-control border-[1.5px] px-2 py-2 text-center transition active:scale-95 ${
                  active ? 'border-[color:var(--color-border-selected)] bg-[var(--color-action-secondary-bg)]' : 'border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)]'
                }`}
              >
                <span className={`block ${glyph} ${active ? 'font-bold text-[color:var(--color-action-secondary-fg)]' : 'text-[color:var(--color-text-primary)]'}`}>A</span>
                <span className="block text-xs text-[color:var(--color-text-secondary)]">{label}</span>
              </button>
            );
          })}
        </div>
        <SnowSwitch />
      </Section>

      <Section title="Tài khoản">
        <LinkRow href="/tai-khoan/ho-so" label="Chỉnh sửa hồ sơ" />
        <LinkRow href="/tai-khoan/dia-chi" label="Sổ địa chỉ" last />
      </Section>

      <div className="flex flex-col gap-2">
        {/* Bận bằng aria chứ không `disabled`: nút đang giữ focus mà `disabled` thì Chromium thả focus về body. */}
        <button
          type="button"
          onClick={logoutLock.press}
          aria-busy={logoutLock.busy || undefined}
          aria-disabled={logoutLock.busy || undefined}
          className={`${ui.btnSecondary} w-full ${mini.secondary}`}
        >
          Đăng xuất
        </button>
        <LogoutAllSection />
      </div>

      <DataExportSection />
      <AccountDeletionSection />
    </div>,
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`${ui.card} p-4 ${mini.card}`}>
      <h2 className="mb-2 font-display text-base font-semibold text-[color:var(--color-text-primary)] max-md:font-ui max-md:text-[15px] max-md:font-bold">{title}</h2>
      {children}
    </section>
  );
}

/** Cả hàng là công tắc (vùng chạm >= 44px), không chỉ viên thuốc bên phải. */
function SwitchRow({ label, on, onToggle, disabled, last }: { label: string; on: boolean; onToggle: () => void; disabled?: boolean; last?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onToggle();
      }}
      className={`flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left ${last ? '' : 'border-b border-[color:var(--color-border-subtle)]'} ${disabled ? 'cursor-default opacity-60' : ''}`}
    >
      <span className="text-sm text-[color:var(--color-text-primary)]">{label}</span>
      {/* Trạng thái tắt dùng stone-450 để thanh trượt đạt 3:1 với nền thẻ (WCAG 1.4.11). */}
      <span aria-hidden="true" className={`relative h-[26px] w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-[var(--color-action-primary-bg)]' : 'bg-[var(--color-border-strong)]'}`}>
        <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-[var(--color-bg-surface)] shadow-card transition-all ${on ? 'left-[21px]' : 'left-[3px]'}`} />
      </span>
    </button>
  );
}

/** Web không đọc được trạng thái theo dõi OA nên chỉ mở trang OA (zalo.me) để khách tự bấm Quan tâm. */
function FollowOaRow() {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 border-b border-[color:var(--color-border-subtle)] py-2">
      <span className="text-sm text-[color:var(--color-text-primary)]">Theo dõi Zalo OA</span>
      <button type="button" onClick={() => void platformBridge.oa.follow()} className={`${ui.btnPrimary} min-h-11`}>
        Theo dõi
      </button>
    </div>
  );
}

function LinkRow({ href, label, last }: { href: string; label: string; last?: boolean }) {
  return (
    <Link href={href} className={`flex min-h-11 items-center justify-between gap-3 py-2 text-sm text-[color:var(--color-text-primary)] hover:text-[color:var(--color-action-secondary-fg)] max-md:font-semibold ${last ? '' : 'border-b border-[color:var(--color-border-subtle)]'}`}>
      {label}
      <ChevronRight className="h-4 w-4 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
    </Link>
  );
}
