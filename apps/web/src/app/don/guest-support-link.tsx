'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { supportContactQuery } from '@tubutree/app-core/queries/config';
import { coreHttp } from '@/lib/core-http';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { copyText } from '@/lib/copy-text';
import { ui } from '@/lib/guest-ui';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { guestSupportHandoff } from '@/lib/guest-checkout/support';
import { zaloOaChatUrl } from '@/lib/platform-bridge';
import { usePublicConfig } from '@/lib/use-public-config';

/**
 * "Nhắn Zalo cho Tubu về đơn này" của trang tra cứu và trang theo dõi đơn khách: một chạm mở chat Zalo của Tubu ở thẻ mới và chép sẵn
 * "Hỗ trợ đơn <mã>" để khách dán (web không điền sẵn được tin nhắn Zalo). Liên kết thật (`<a target="_blank">`), không `window.open` sau khi chép
 * xong: trình duyệt chặn thẻ mới mở ngoài cú chạm. Chép bắt đầu trong lúc xử lý cú chạm, trước khi trang mất focus cho thẻ mới. Câu báo kết quả
 * giữ nguyên tới khi khách quay lại trang; chép không được thì đọc mã đơn cho khách gõ.
 */
export function GuestSupportLink({ code, className = '' }: { code: string; className?: string }) {
  const zaloPhone = usePublicConfig().tubuZaloPhone;
  const handoff = guestSupportHandoff(code, { oaUrl: zaloOaChatUrl(), zaloPhone });
  const [copied, setCopied] = useState<boolean | null>(null);

  const onOpen = () => {
    if (handoff.message) void copyText(handoff.message).then(setCopied);
  };

  return (
    <div className={className}>
      <a
        href={handoff.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onOpen}
        data-testid="guest-support-zalo"
        className={`${ui.btnSecondary} w-full gap-2`}
      >
        <MessageSquare size={16} aria-hidden="true" />
        {guestCopy('supportZalo')}
      </a>
      <p aria-live="polite" data-testid="guest-support-note" className={copied === null ? 'sr-only' : 'mt-1 text-caption text-[color:var(--color-text-secondary)]'}>
        {copied === true && handoff.message
          ? guestCopy('supportCopied', { text: handoff.message })
          : copied === false
            ? guestCopy('supportCopyFailed', { code: code.trim().toUpperCase() })
            : ''}
      </p>
    </div>
  );
}

/** Khớp mặc định của API: lỗi đọc cấu hình thì khách vẫn còn số để gọi. */
const FALLBACK_HOTLINE = '0984 606 774';

/** Dòng "Hoặc gọi <hotline>" lấy số từ cấu hình; chưa tải xong hay số quá ngắn thì không hiện. */
export function GuestHotlineLink({ testId }: { testId: string }) {
  const supportQ = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const hotline = (supportQ.isError ? FALLBACK_HOTLINE : supportQ.data?.hotline) || null;
  const digits = hotline?.replace(/\D/g, '') ?? '';
  if (!hotline || digits.length < 8) return null;
  return (
    <a href={`tel:${digits}`} data-testid={testId} className="inline-flex min-h-11 items-center text-sm font-semibold tabular-nums text-[color:var(--color-text-brand)] underline">
      {guestCopy('returnCancelHotline', { hotline: formatPhoneDisplay(hotline) })}
    </a>
  );
}

/**
 * Khách vãng lai không tự huỷ hay gửi yêu cầu đổi trả trên web được: chỉ cho họ đường nhắn Tubu Tree (nút Zalo ngay dưới, kèm mã đơn) và hotline lấy từ cấu hình.
 */
export function GuestReturnCancelNote() {
  return (
    <div data-testid="guest-return-cancel" className="mt-2 text-sm text-[color:var(--color-text-secondary)]">
      <p>{guestCopy('returnCancelTitle')}</p>
      <GuestHotlineLink testId="guest-return-cancel-hotline" />
    </div>
  );
}
