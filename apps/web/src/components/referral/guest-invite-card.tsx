'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Share2 } from 'lucide-react';
import { inviteLandingOn, inviteShareLink, inviteShareText } from '@tubutree/app-core/commerce/invite-card';
import { greenCardRewardLine } from '@tubutree/app-core/referral/green-card';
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

/**
 * Thẻ mời bạn cho khách đặt hàng không đăng nhập (nơi gọi chỉ dựng khi cờ `referral.guest_invite_enabled` bật). Link và mức thưởng do máy chủ
 * cấp theo khoá theo dõi đơn; máy chủ từ chối thì không có thẻ. Lời gửi cho bạn không nhắc điểm: bạn mua mà không đăng nhập thì không nhận được.
 */
export function GuestInviteCard({ code, trackingKey }: { code: string; trackingKey: string }) {
  const cfg = usePublicConfig();
  const lock = useActionLock();
  const [msg, setMsg] = useState('');
  const invite = useQuery({
    queryKey: ['guest-invite', code, trackingKey],
    queryFn: () => guestInvite(code, trackingKey),
    retry: false,
    staleTime: Infinity,
  }).data;
  if (!invite) return null;

  const onShare = () =>
    lock.run('share', async () => {
      trackWebEvent('green_card_shared', { method: 'share', surface: 'guest_order' });
      const origin = window.location.origin;
      const text = inviteShareText(inviteShareLink({ landing: inviteLandingOn(cfg), baseUrl: origin, referralCode: invite.referralCode, landingOrigin: origin }));
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: fillCopy('invite.shareTitle'), text });
          return;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return;
        }
      }
      setMsg((await copyText(text)) ? fillCopy('invite.copied') : fillCopy('invite.copyFailed', { code: invite.referralCode }));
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
            {greenCardRewardLine({ firstOrderReward: invite, earnsPoints: true })}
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
