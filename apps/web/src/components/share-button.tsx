'use client';

import { useState } from 'react';
import { Share2 } from 'lucide-react';
import { shareDescription } from '@tubutree/app-core/commerce/share-offer';
import { withShareVariation } from '@tubutree/app-core/commerce/share-variation';
import { usePdpSelection } from '@/components/pdp-selection';
import { useAuth } from '@/lib/auth-context';
import { usePressLock } from '@/lib/use-press-lock';
import { useWelcomeOffer } from '@/lib/use-welcome-offer';
import { trackPdpAction } from '@/components/analytics/funnel';

type Note = { text: string; error: boolean } | null;

/**
 * Chia sẻ link sản phẩm: hộp chia sẻ của hệ điều hành (Web Share API) khi trình duyệt có, không thì sao chép link.
 * Khách đã đăng nhập thì link kèm mã giới thiệu của chính họ (?ref=), cùng cách Mini App chia sẻ; khách chưa đăng nhập
 * chia sẻ link thường để không đứng tên mã của người khác. Lời kèm theo mở bằng ưu đãi khách mới (mã chào mừng thật, hoặc câu không số).
 */
export default function ShareButton({ title, path, description, pdpSlug, multiVariation = false, copiedNote = 'Đã sao chép liên kết sản phẩm.' }: { title: string; path: string; description?: string | null; pdpSlug?: string; /** Món có từ 2 phân loại: link chia sẻ kèm phân loại đang chọn. */ multiVariation?: boolean; /** Lời báo khi phải sao chép link thay cho hộp chia sẻ; trang không phải sản phẩm tự đặt (vd Bộ quà tặng). */ copiedNote?: string }) {
  const { user } = useAuth();
  const offer = useWelcomeOffer();
  // Trang sản phẩm có từ 2 phân loại: link mang phân loại đang chọn (`?v=`) để người nhận mở đúng loại. Ngoài trang sản phẩm không có lựa chọn nào.
  const selection = usePdpSelection();
  const sharedVariation = pdpSlug && selection && multiVariation ? selection.selectedId : null;
  const [note, setNote] = useState<Note>(null);

  const onShare = async () => {
    if (pdpSlug) trackPdpAction('share', pdpSlug);
    const ref = user?.referralCode;
    const url = `${window.location.origin}${withShareVariation(`${path}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, sharedVariation)}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text: shareDescription(description, offer), url });
        return;
      } catch (e) {
        // Khách đóng hộp chia sẻ: không phải lỗi, không sao chép thay.
        if (e instanceof DOMException && e.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNote({ text: copiedNote, error: false });
    } catch {
      setNote({ text: 'Không sao chép được. Bạn chép liên kết trên thanh địa chỉ nhé.', error: true });
    }
  };

  // Hộp chia sẻ của hệ điều hành mở tới khi khách đóng: khoá tới khi xong để chạm lại không mở chồng hộp hay chép hai lần.
  const { press, busy } = usePressLock(onShare);

  return (
    <div className="flex flex-col items-end">
      <button type="button" onClick={press} aria-busy={busy || undefined} aria-disabled={busy || undefined} className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-semibold text-forest-700 hover:underline max-md:min-w-11 max-md:justify-center max-md:px-0 max-md:text-[var(--color-text-brand)]">
        <Share2 className="h-4 w-4 max-md:h-5 max-md:w-5" aria-hidden="true" />
        {/* Mini App chỉ có biểu tượng; chữ vẫn là tên truy cập. */}
        <span className="max-md:sr-only">Chia sẻ</span>
      </button>
      {note && (
        <p role="status" className={`text-xs ${note.error ? 'text-danger-fg' : 'text-success-fg'}`}>
          {note.text}
        </p>
      )}
    </div>
  );
}
