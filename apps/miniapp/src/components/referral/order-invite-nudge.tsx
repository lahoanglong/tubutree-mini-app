import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Coins, Gift, Loader2, Share2 } from 'lucide-react';
import { inviteLandingOn, inviteShareLink, inviteShareText } from '@tubutree/app-core/commerce/invite-card';
import { greenCardQuery } from '@tubutree/app-core/referral/green-card';
import { INVITE_SHEET_SEEN_KEY, inviteRowCaption, inviteSheetAutoOpen, inviteSheetView } from '@tubutree/app-core/referral/invite-sheet';
import { inviteShareOffer } from '@tubutree/app-core/referral/share-card';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { usePublicConfig } from '../../hooks/use-public-config';
import { trackEvent } from '../../services/analytics';
import { coreHttp } from '../../services/core-http';
import { haptic } from '../../utils/haptic';
import { miniAppLink } from '../../utils/miniapp-link';
import { useActionLock, useShareWithFallback } from '../share-sheet';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';
import { Icon } from '../ui/icon';
import { Text } from '../ui/text';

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
    return localStorage.getItem(INVITE_SHEET_SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(code: string): void {
  try {
    localStorage.setItem(INVITE_SHEET_SEEN_KEY, code);
  } catch {
    // Bộ nhớ máy bị chặn: tấm có thể mở lại ở đơn sau, không hỏng gì.
  }
}

/**
 * Lời mời bạn ở màn Đặt hàng thành công (cờ `growth.referral_viral_enabled`, chunk tải lười, nằm dưới các nút chính). Chỉ hiện khi
 * `GET /me/green-card` báo tài khoản nhận thưởng đơn đầu (`earnsPoints`, thưởng > 0): CTV, chạm trần hay Admin tắt thưởng thì không hứa.
 *
 * Lần đầu mỗi tài khoản trên máy: tấm trượt gọn tự mở (Điểm Xanh mỗi bên, lượt quay thêm nếu máy chủ hứa, một câu luật chống tự mời) với
 * đúng một nút chia sẻ; đóng bằng vuốt hay chạm nền. Sau đó chỉ còn MỘT dòng chạm là chia sẻ ngay. Zalo từ chối thì chép lời mời kèm link
 * và báo; khách huỷ thì thôi. Mỗi lần bấm ghi `green_card_shared` (surface `order` cho dòng, `order_sheet` cho tấm).
 */
export default function OrderInviteNudge() {
  const cfg = usePublicConfig();
  // Đơn vừa đặt có thể làm tài khoản chạm trần thưởng: đọc lại thẻ mỗi lần màn này mở, không hứa theo bản 60 giây trước.
  const card = useQuery({ ...greenCardQuery(coreHttp), refetchOnMount: 'always' }).data;
  const lock = useActionLock();
  const share = useShareWithFallback();
  const [sheetOpen, setSheetOpen] = useState(false);
  const offer = inviteShareOffer(card);
  const view = inviteSheetView(card);
  const code = card?.referralCode;
  const canOffer = !!view;

  useEffect(() => {
    if (!code || !canOffer || !inviteSheetAutoOpen(readSeen(), code)) return;
    const timer = setTimeout(() => {
      // Kiểm lại lúc mở: màn khác (hay bản dựng thứ hai) có thể đã mở tấm trong lúc chờ.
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
      haptic('light');
      trackEvent('green_card_shared', 'miniapp', { method: 'share', surface });
      const link = inviteShareLink({ landing: inviteLandingOn(cfg), baseUrl: miniAppLink('/'), referralCode: code });
      await share({ title: fillCopy('invite.shareTitle'), description: offer.message, path: `/?ref=${code}` }, inviteShareText(link));
      setSheetOpen(false);
    });
  return (
    <>
      <button
        type="button"
        data-testid="order-invite-nudge"
        className="tubu-press touch-target"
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
          <Icon icon={Loader2} size="sm" tone="brand" className="ptr-spin" style={{ flex: 'none' }} />
        ) : (
          <Icon icon={ChevronRight} size="sm" tone="muted" style={{ flex: 'none' }} />
        )}
      </button>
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
          <Text variant="caption" tone="tertiary" as="p" style={{ margin: 0 }}>
            {view.rule}
          </Text>
        </div>
      </BottomSheet>
    </>
  );
}
