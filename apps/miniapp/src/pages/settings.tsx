import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Page, useNavigate, useSnackbar } from 'zmp-ui';
import { setStorage, getStorage } from 'zmp-sdk/apis';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Icon } from '../components/ui/icon';
import { ListRow } from '../components/ui/list-row';
import { PageHeader } from '../components/ui/page-header';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { Text } from '../components/ui/text';
import { useAuthStore } from '../store/auth';
import { LogoutAllSection } from '../components/logout-all-section';
import { AccountDeletionSection } from '../components/account-deletion-section';
import { DataExportSection } from '../components/data-export-section';
import { isGuestUser } from '../components/coupon-claim-gate';
import { haptic } from '../utils/haptic';
import { hasOA, followOA, requestNotifyPermission, getOaPromptState, setOaPromptState } from '../services/zmp-bridge';
import { applyFontScale } from '../utils/font-scale';
import { isStaleStateError } from '../services/api';
import { settleWithin } from '../utils/settle-within';
import { fetchNotifyPrefs, legacyOptOuts, saveLegacyOptOuts, saveNotifyPrefs, type NotifyPrefs } from './settings-notify-prefs';
import { useQueryClient } from '@tanstack/react-query';
import { ORDER_ZALO_KEY, useOrderZaloStatus } from '../components/checkout/order-zalo';
import { orderZaloConsentView, saveOrderZaloChoice } from '@tubutree/app-core/order-zalo';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { normalizeSeasonalTheme } from '@tubutree/app-core/seasonal/seasonal-theme';
import { readSnowOff, writeSnowOff } from '@tubutree/app-core/seasonal/snow-pref';
import { coreHttp } from '../services/core-http';
import { usePublicConfig } from '../hooks/use-public-config';
import { browserStorage } from '../utils/browser-storage';

const SAVE_FAILED = 'Chưa lưu được cài đặt. Kiểm tra mạng rồi thử lại.';

const PREFS_KEY = 'tubu_prefs';

type FontScale = 'small' | 'normal' | 'large';
interface LocalPrefs {
  fontScale: FontScale;
}
/** Bản cũ còn lưu notifyPromo/notifyGarden trên máy; chỉ đọc để chuyển lên server một lần. */
type StoredPrefs = Partial<LocalPrefs & NotifyPrefs>;

const DEFAULT_LOCAL: LocalPrefs = { fontScale: 'normal' };

async function readStored(): Promise<StoredPrefs | null> {
  const res = await getStorage({ keys: [PREFS_KEY] });
  const raw = (res as Record<string, unknown>)[PREFS_KEY];
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as StoredPrefs;
  } catch {
    return null;
  }
}

export default function SettingsPage() {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  // useSnackbar của zmp-ui trả hàm mới mỗi lần render; đưa vào dep của effect sẽ lặp tải vô hạn.
  const openSnackbarRef = useRef(openSnackbar);
  openSnackbarRef.current = openSnackbar;
  const { logout, user } = useAuthStore();
  const zalo = useOrderZaloStatus();
  const qc = useQueryClient();
  // Mùa Noel: tắt/bật tuyết ở đây thay vì phải về thẻ cây thông ở Trang chủ (cùng khoá với nút ❄️ ở đó).
  const xmas = normalizeSeasonalTheme(usePublicConfig().seasonalTheme) === 'christmas';
  const [snowOn, setSnowOn] = useState(() => !readSnowOff(browserStorage()));
  const toggleSnow = () => {
    haptic('light');
    const next = !snowOn;
    setSnowOn(next);
    writeSnowOff(browserStorage(), !next);
  };
  const [zaloSaving, setZaloSaving] = useState(false);
  // Tài khoản khách tạm không có mật khẩu hay Zalo để đăng nhập lại, đăng xuất là mất đơn và điểm.
  const canLogout = !!user && !isGuestUser(user);
  const [local, setLocal] = useState<LocalPrefs>(DEFAULT_LOCAL);
  const [notify, setNotify] = useState<NotifyPrefs | null>(null);
  const [saving, setSaving] = useState(false);
  // `saving` chỉ đổi sau lần vẽ kế: hai cú chạm cùng nhịp (cùng công tắc hoặc hai công tắc) vẫn thấy false và gửi hai PATCH.
  const savingRef = useRef(false);
  const notifyAttempt = useRef(0);
  const loggingOutRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const stored = await readStored().catch(() => null);
      const fontScale = stored?.fontScale ?? DEFAULT_LOCAL.fontScale;
      if (alive) setLocal({ fontScale });
      applyFontScale(fontScale);
      try {
        let server = await fetchNotifyPrefs();
        const patch = legacyOptOuts(stored, server);
        if (patch) server = await saveLegacyOptOuts(patch);
        if (stored && ('notifyPromo' in stored || 'notifyGarden' in stored)) {
          void setStorage({ data: { [PREFS_KEY]: JSON.stringify({ fontScale }) } });
        }
        if (alive) setNotify(server);
      } catch {
        if (alive) openSnackbarRef.current({ type: 'error', text: 'Chưa tải được cài đặt thông báo. Thử lại sau nhé.' });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const updateFont = (fontScale: FontScale) => {
    setLocal({ fontScale });
    applyFontScale(fontScale);
    void setStorage({ data: { [PREFS_KEY]: JSON.stringify({ fontScale }) } });
    haptic('light');
  };

  // Khoá công tắc khi đang lưu: hai PATCH ngược chiều về lệch thứ tự sẽ làm màn hình khác server.
  const toggleNotify = async (key: keyof NotifyPrefs) => {
    if (!notify || savingRef.current) return;
    savingRef.current = true;
    const before = notify;
    setSaving(true);
    setNotify({ ...before, [key]: !before[key] });
    haptic('light');
    const attempt = ++notifyAttempt.current;
    try {
      setNotify(await saveNotifyPrefs({ [key]: !before[key] }));
    } catch (e) {
      setNotify(before);
      openSnackbar({ type: 'error', text: SAVE_FAILED });
      // Máy chủ từ chối vì tuỳ chọn trên màn đã cũ (400/404/409): tải lại đúng bằng hàm lúc mở màn và giữ khoá tới khi về (tối đa `settleWithin`), kẻo bấm lại trên
      // số cũ nhận đúng lỗi đó. Mất mạng, quá hạn, 401, 5xx không nói gì về trạng thái thật: không tải lại, nhả ngay. Kết quả về muộn (quá hạn chờ) không được đè lên lần lưu mới hơn.
      if (isStaleStateError(e)) {
        await settleWithin(
          fetchNotifyPrefs().then((fresh) => {
            if (notifyAttempt.current === attempt) setNotify(fresh);
          }),
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Công tắc riêng của tin hành trình đơn qua Zalo: máy chủ ghi nguồn `account_settings`, hiệu lực cho đơn sau.
  const toggleZalo = async (s: NonNullable<typeof zalo>) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setZaloSaving(true);
    try {
      const r = await saveOrderZaloChoice(coreHttp, s.choice !== true);
      qc.setQueryData(ORDER_ZALO_KEY, { ...s, choice: r.enabled });
    } catch {
      openSnackbar({ type: 'error', text: SAVE_FAILED });
    } finally {
      savingRef.current = false;
      setZaloSaving(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    try {
      await logout();
    } finally {
      loggingOutRef.current = false;
    }
  };

  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Cài đặt" />

      <Section title="Thông báo">
        {hasOA && <FollowOaRow />}
        <ListRow
          title="Cập nhật đơn hàng"
          subtitle="Luôn bật để bạn không lỡ tin giao hàng, hoàn tiền"
          style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
        />
        {zalo && (orderZaloConsentView(zalo) || zalo.choice === true) && <Toggle label={fillCopy('settings.orderZalo')} on={zalo.choice === true} disabled={zaloSaving} onToggle={() => void toggleZalo(zalo)} />}
        <Toggle
          label="Khuyến mãi & mã giảm giá"
          on={notify?.notifyPromo ?? false}
          disabled={!notify || saving}
          onToggle={() => void toggleNotify('notifyPromo')}
        />
        <Toggle
          label={fillCopy('settings.notifyGarden')}
          on={notify?.notifyGarden ?? false}
          disabled={!notify || saving}
          onToggle={() => void toggleNotify('notifyGarden')}
        />
        <Toggle
          label={fillCopy('settings.notifySocial')}
          on={notify?.notifySocial ?? false}
          disabled={!notify || saving}
          onToggle={() => void toggleNotify('notifySocial')}
          last
        />
      </Section>

      <Section title="Hiển thị · Cỡ chữ">
        <div role="radiogroup" aria-label="Cỡ chữ" style={{ display: 'flex', gap: 8, marginBottom: xmas ? 'var(--space-stack-sm)' : 0 }}>
          {(['small', 'normal', 'large'] as const).map((s) => {
            const active = local.fontScale === s;
            return (
              <div
                key={s}
                role="radio"
                aria-checked={active}
                {...rowKeyboardProps()}
                className="tubu-press"
                onClick={() => updateFont(s)}
                style={{
                  flex: 1,
                  minHeight: 44,
                  boxSizing: 'border-box',
                  textAlign: 'center',
                  padding: '10px 0',
                  borderRadius: 'var(--radius-control)',
                  border: `1.5px solid ${active ? 'var(--color-border-selected)' : 'var(--color-border-subtle)'}`,
                  background: active ? 'var(--color-action-secondary-bg)' : 'var(--color-bg-surface)',
                }}
              >
                <Text
                  as="div"
                  tone={active ? 'brand' : 'secondary'}
                  style={{ fontWeight: active ? 700 : 400, fontSize: s === 'small' ? 13 : s === 'large' ? 18 : 15 }}
                >
                  A
                </Text>
                <Text variant="caption" tone="tertiary" as="div">
                  {s === 'small' ? 'Nhỏ' : s === 'large' ? 'Lớn' : 'Vừa'}
                </Text>
              </div>
            );
          })}
        </div>
        {xmas && <Toggle label={fillCopy('settings.snow')} on={snowOn} onToggle={toggleSnow} last />}
      </Section>

      <Section title="Tài khoản">
        <LinkRow label="Chỉnh sửa hồ sơ" onClick={() => navigate('/edit-profile')} />
        <LinkRow label="Sổ địa chỉ" onClick={() => navigate('/addresses')} last />
      </Section>

      {canLogout && (
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-sm)' }}>
          <Button fullWidth variant="secondary" onPress={() => void handleLogout()}>
            Đăng xuất
          </Button>
          <LogoutAllSection />
        </div>
      )}

      {canLogout && <DataExportSection />}
      {canLogout && <AccountDeletionSection />}
      <div style={{ height: 16 }} />
    </Page>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ margin: '12px 16px 0' }}>
      <Card padding={16}>
        <Text as="h2" style={{ fontWeight: 700, marginBottom: 8 }}>
          {title}
        </Text>
        {children}
      </Card>
    </div>
  );
}

/** Cả hàng là công tắc (vùng chạm >= 44px), không chỉ viên thuốc 26px bên phải. */
function Toggle({
  label,
  on,
  onToggle,
  disabled,
  last,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  last?: boolean;
}) {
  const press = () => {
    if (!disabled) onToggle();
  };
  return (
    <div
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={disabled || undefined}
      tabIndex={0}
      className="tubu-press"
      onClick={press}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          press();
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 44,
        padding: '8px 0',
        boxSizing: 'border-box',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        borderBottom: last ? 'none' : '1px solid var(--color-border-subtle)',
      }}
    >
      <Text variant="body-sm">{label}</Text>
      <span
        aria-hidden
        style={{
          width: 44,
          height: 26,
          flexShrink: 0,
          borderRadius: 'var(--radius-pill)',
          // Trạng thái tắt dùng border-strong: thanh trượt phải đạt 3:1 với nền thẻ (WCAG 1.4.11), border-subtle gần như tàng hình.
          background: on ? 'var(--color-action-primary-bg)' : 'var(--color-border-strong)',
          position: 'relative',
          transition: 'background var(--motion-enter)',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: on ? 21 : 3,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: 'var(--color-bg-surface)',
            boxShadow: 'var(--elevation-1)',
            transition: 'left var(--motion-enter)',
          }}
        />
      </span>
    </div>
  );
}

/**
 * Trạng thái theo dõi OA + nút (theo lại) — finding A3-01 nửa 2. `followed` chỉ là ghi nhớ cục bộ
 * (SDK không có API đọc lại trạng thái theo dõi thật của khách), nên chỉ hiển thị tham khảo.
 */
function FollowOaRow() {
  const [ready, setReady] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [busy, setBusy] = useState(false);
  // `busy` chỉ đúng sau lần vẽ kế: hai cú chạm cùng nhịp vẫn thấy false và mở hộp theo dõi OA hai lần.
  const busyRef = useRef(false);

  useEffect(() => {
    void getOaPromptState().then((s) => {
      setFollowed(s.followed);
      setReady(true);
    });
  }, []);

  const handleFollow = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const ok = await followOA();
      if (ok) await requestNotifyPermission().catch(() => false);
      await setOaPromptState({ followed: ok, promptSeen: true });
      setFollowed(ok);
      haptic(ok ? 'medium' : 'light');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!ready) return null; // tránh nháy sai trạng thái trước khi đọc xong cờ trên máy

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 44,
        padding: '8px 0',
        boxSizing: 'border-box',
        borderBottom: '1px solid var(--color-border-subtle)',
      }}
    >
      <Text variant="body-sm">Theo dõi Zalo OA</Text>
      {followed ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Icon icon={Check} size="sm" tone="brand" />
          <Text variant="caption" tone="brand">
            Đã theo dõi
          </Text>
        </span>
      ) : (
        <Button loading={busy} onPress={() => void handleFollow()}>
          Theo dõi
        </Button>
      )}
    </div>
  );
}

function LinkRow({ label, onClick, last }: { label: string; onClick: () => void; last?: boolean }) {
  return (
    <ListRow
      title={label}
      trailing="chevron"
      onPress={onClick}
      style={{ borderBottom: last ? 'none' : '1px solid var(--color-border-subtle)' }}
    />
  );
}
