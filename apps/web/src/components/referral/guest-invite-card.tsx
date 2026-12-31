'use client';

import { useRef, useState } from 'react';
import { Loader2, Share2 } from 'lucide-react';
import type { GuestOrderTrackDTO } from '@tubutree/shared-types';
import { inviteLandingOn, inviteShareLink } from '@tubutree/app-core/commerce/invite-card';
import { vnd, vndShort } from '@tubutree/app-core/commerce/money';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Icon, Text } from '@/components/mini';
import { trackWebEvent } from '@/lib/analytics';
import { copyText } from '@/lib/copy-text';
import { guestInvite } from '@/lib/guest-checkout/api';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { useActionLock } from '@/lib/use-action-lock';
import { usePublicConfig } from '@/lib/use-public-config';

const CARD_STYLE = {
  display: 'flex',
  alignItems: 'center',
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

type Offer = NonNullable<GuestOrderTrackDTO['inviteOffer']>;

function rewardLine({ points, minOrderAmount }: Offer): string {
  const pts = vnd(points).slice(0, -1);
  return minOrderAmount > 0 ? guestCopy('inviteReward', { points: pts, min: vndShort(minOrderAmount) }) : guestCopy('inviteRewardNoMin', { points: pts });
}

/**
 * Thẻ mời bạn cho khách đặt hàng không đăng nhập. Mức thưởng đi cùng dữ liệu đơn; mã mời chỉ xin khi khách bấm, vì từ lúc nhận mã thì thưởng
 * mời bạn của họ phải chờ xác minh SĐT. Lời gửi nhắc bạn đăng nhập trước khi mua (mua không đăng nhập thì không ai được thưởng), không hứa điểm.
 */
export function GuestInviteCard({ code, trackingKey, offer }: { code: string; trackingKey: string; offer: Offer }) {
  const cfg = usePublicConfig();
  const lock = useActionLock();
  const [msg, setMsg] = useState('');
  // Giữ mã đã xin: trình duyệt đòi hộp chia sẻ mở ngay trong cú chạm, nên nếu lần đầu chờ mạng quá lâu thì lần bấm sau mở được ngay.
  const saved = useRef<string | null>(null);

  const onShare = () =>
    lock.run('share', async () => {
      setMsg('');
      try {
        saved.current ??= (await guestInvite(code, trackingKey)).referralCode;
      } catch {
        setMsg(guestCopy('inviteFailed'));
        return;
      }
      const referralCode = saved.current;
      trackWebEvent('green_card_shared', { method: 'share', surface: 'guest_order' });
      const origin = window.location.origin;
      const url = inviteShareLink({ landing: inviteLandingOn(cfg), baseUrl: origin, referralCode, landingOrigin: origin });
      const text = guestCopy('inviteShareText', { url });
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: fillCopy('invite.shareTitle'), text });
          return;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return;
        }
      }
      setMsg((await copyText(text)) ? fillCopy('invite.copied') : fillCopy('invite.copyFailed', { code: referralCode }));
    });

  return (
    <div className="px-3 md:px-0">
      <button
        type="button"
        data-testid="guest-invite-card"
        className="tubu-press"
        aria-busy={lock.busy || undefined}
        aria-disabled={lock.busy || undefined}
        onClick={() => void onShare()}
        style={CARD_STYLE}
      >
        <Icon icon={lock.busy ? Loader2 : Share2} size="sm" tone="brand" className={lock.busy ? 'motion-safe:animate-spin' : undefined} style={{ flex: 'none' }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <Text variant="body-sm" as="span" numeric style={{ display: 'block', fontWeight: 600 }}>
            {rewardLine(offer)}
          </Text>
          <Text variant="caption" tone="tertiary" as="span" style={{ display: 'block' }}>
            {guestCopy('inviteCondition')}
          </Text>
        </span>
        <Text variant="body-sm" tone="brand" as="span" style={{ flex: 'none', fontWeight: 600 }}>
          {guestCopy('inviteSend')}
        </Text>
      </button>
      <p role="status" data-testid="guest-invite-status" className={msg ? 'mt-1.5 text-caption text-[color:var(--color-text-secondary)]' : 'sr-only'}>
        {msg}
      </p>
    </div>
  );
}
