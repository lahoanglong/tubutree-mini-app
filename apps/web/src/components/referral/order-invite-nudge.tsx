'use client';

// Nguồn: apps/miniapp/src/components/referral/order-invite-nudge.tsx (cùng chữ, cùng test-id, cùng điều kiện hiện).
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Coins, Gift, Loader2, Share2 } from 'lucide-react';
import { inviteLandingOn, inviteShareLink, inviteShareText } from '@tubutree/app-core/commerce/invite-card';
import { greenCardQuery } from '@tubutree/app-core/referral/green-card';
import { INVITE_SHEET_SEEN_KEY, inviteRowCaption, inviteSheetAutoOpen, inviteSheetView } from '@tubutree/app-core/referral/invite-sheet';
import { inviteShareOffer } from '@tubutree/app-core/referral/share-card';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button, Icon, Text } from '@/components/mini';
import { BottomSheetLazy as BottomSheet } from '@/components/mini/bottom-sheet-lazy';
import { trackWebEvent } from '@/lib/analytics';
import { coreHttp } from '@/lib/core-http';
import { usePublicConfig } from '@/lib/use-public-config';
import { useActionLock } from '@/lib/use-action-lock';

const ROW_STYLE = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 'var(--space-inline-sm)',
  width: '100%',
  padding: 'var(--space-stack-sm) var(--space-inline-md)',
  border: '1px solid var(--color-border-subtle)',
  borderRadius: 'var(--radius-card)',
  background: 'var(--color-bg-surface)',
  textAlign: 'left',
  fontFamily: 'inherit',
  cursor: 'pointer',
} as const;

const LINE_STYLE = { display: 'flex', alignItems: 'flex-start', gap: 'var(--space-inline-sm)', margin: 0 } as const;

/** Chậm một nhịp sau khi màn Đặt hàng thành công hiện, để khách thấy đơn đã đặt trước khi tấm mời trượt lên. */
const AUTO_OPEN_DELAY_MS = 700;

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(INVITE_SHEET_SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(code: string): void {
  try {
    window.localStorage.setItem(INVITE_SHEET_SEEN_KEY, code);
  } catch {
    // Trình duyệt chặn bộ nhớ: tấm có thể mở lại ở đơn sau, không hỏng gì.
  }
}

/**
 * Lời mời bạn ở màn Đặt hàng thành công (nơi gọi chỉ dựng khi cờ `growth.referral_viral_enabled` bật, dưới các nút chính). Chỉ hiện khi
 * `GET /me/green-card` báo tài khoản nhận thưởng đơn đầu (`inviteSheetView`): CTV, chạm trần hay Admin tắt thưởng thì không hứa.
 *
 * Lần đầu mỗi tài khoản trên máy: tấm gọn tự mở (Điểm Xanh mỗi bên, lượt quay thêm nếu máy chủ hứa, một câu luật chống tự mời) với đúng một
 * nút chia sẻ. Sau đó chỉ còn MỘT dòng chạm mở hộp chia sẻ của máy (Web Share API) kèm link mời. Máy không có hộp chia sẻ thì chép lời mời
 * kèm link và báo; khách đóng hộp thì thôi. Mỗi lần bấm ghi `green_card_shared` (surface `order` cho dòng, `order_sheet` cho tấm).
 */
export function OrderInviteNudge() {
  const cfg = usePublicConfig();
  // Đơn vừa đặt có thể làm tài khoản chạm trần thưởng: đọc lại thẻ mỗi lần màn này mở, không hứa theo bản 60 giây trước.
  const card = useQuery({ ...greenCardQuery(coreHttp), refetchOnMount: 'always' }).data;
  const lock = useActionLock();
  const [msg, setMsg] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const offer = inviteShareOffer(card);
  const view = inviteSheetView(card);
  const code = card?.referralCode;
  const canOffer = !!view;

  useEffect(() => {
    if (!code || !canOffer || !inviteSheetAutoOpen(readSeen(), code)) return;
    const timer = setTimeout(() => {
      // Màn dựng dòng mời hai lần (khổ điện thoại và máy tính): bản nào hẹn giờ xong trước mở tấm, bản kia thấy khoá và thôi.
      if (!inviteSheetAutoOpen(readSeen(), code)) return;
      writeSeen(code);
      setSheetOpen(true);
    }, AUTO_OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [code, canOffer]);

  if (!card || !offer || !view || !code) return null;
  const busy = lock.active === 'share';
  const onShare = (surface: 'order' | 'order_sheet') =>
    lock.run('share', async () => {
      trackWebEvent('green_card_shared', { method: 'share', surface });
      const origin = window.location.origin;
      const url = inviteShareLink({ landing: inviteLandingOn(cfg), baseUrl: origin, referralCode: code, landingOrigin: origin });
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: fillCopy('invite.shareTitle'), text: offer.message, url });
          setSheetOpen(false);
          return;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(inviteShareText(url));
        setMsg(fillCopy('invite.copied'));
      } catch {
        setMsg(fillCopy('invite.copyFailed', { code }));
      }
      // Đường chép giữ tấm mở: lời báo hiện ngay trong tấm (dòng mời có thể nằm ở bố cục đang ẩn của khổ màn kia).
    });
  return (
    <div>
      <button
        type="button"
        data-testid="order-invite-nudge"
        className="tubu-press"
        aria-busy={busy || undefined}
        aria-disabled={lock.busy || undefined}
        onClick={() => void onShare('order')}
        style={ROW_STYLE}
      >
        <Icon icon={Share2} size="sm" tone="brand" style={{ flex: 'none' }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <Text variant="body-sm" as="span" numeric style={{ display: 'block', fontWeight: 600 }}>
            {view.rewardLine}
          </Text>
          <Text variant="caption" tone="brand" as="span" numeric style={{ display: 'block' }}>
            {inviteRowCaption(card, fillCopy('invite.shareZalo'))}
          </Text>
        </span>
        {busy ? (
          <Icon icon={Loader2} size="sm" tone="brand" className="motion-safe:animate-spin" style={{ flex: 'none' }} />
        ) : (
          <Icon icon={ChevronRight} size="sm" tone="muted" style={{ flex: 'none' }} />
        )}
      </button>
      <p role="status" className={msg ? 'mt-1.5 text-caption' : 'sr-only'} style={msg ? { color: 'var(--color-text-secondary)' } : undefined}>
        {msg ?? ''}
      </p>
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={view.title}
        footer={
          <Button fullWidth icon={Share2} loading={busy} onPress={() => onShare('order_sheet')}>
            {fillCopy('invite.shareZalo')}
          </Button>
        }
      >
        <div data-testid="order-invite-sheet" style={{ display: 'grid', gap: 'var(--space-stack-sm)' }}>
          <p style={LINE_STYLE}>
            <Icon icon={Coins} size="sm" tone="brand" style={{ flex: 'none' }} />
            <Text variant="body-sm" as="span" numeric>
              {view.rewardLine}
            </Text>
          </p>
          {view.spinsLine && (
            <p style={LINE_STYLE}>
              <Icon icon={Gift} size="sm" tone="brand" style={{ flex: 'none' }} />
              <Text variant="body-sm" as="span" numeric>
                {view.spinsLine}
              </Text>
            </p>
          )}
          <Text variant="caption" tone="muted" as="p" style={{ margin: 0 }}>
            {view.rule}
          </Text>
          {msg && (
            <p aria-live="polite" className="text-caption" style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
              {msg}
            </p>
          )}
        </div>
      </BottomSheet>
    </div>
  );
}
