'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { addWishlist, removeWishlist } from '@tubutree/app-core/api/wishlist';
import { wishlistIdsQuery } from '@tubutree/app-core/queries/wishlist';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { rememberLoginIntent } from '@/lib/login-intent';
import { announceNotice } from '@/lib/notice';
import { loginHref } from '@/lib/return-to';
import { trackPdpAction } from '@/components/analytics/funnel';

const IDS_KEY = wishlistIdsQuery(coreHttp).queryKey;

// Mỗi sản phẩm một hàng đợi: lệnh thêm/bỏ gửi lần lượt đúng thứ tự chạm, nên chạm nhanh không còn hai lệnh "thêm" đua nhau (409).
const tails = new Map<string, Promise<void>>();
let inFlight = 0;
// Nhiều tim cùng chờ phiên mà ra khách thì chỉ một lần sang đăng nhập (cờ riêng từng tim sẽ đẩy mỗi tim một lần). Đặt lại ở mọi pha khác "guest", kể cả lúc dựng, nên lần khôi phục sau vẫn đẩy được.
let loginPushed = false;

function sendToggle(qc: QueryClient, productId: string, want: boolean): Promise<boolean> {
  inFlight += 1;
  let saved = true;
  const tail: Promise<void> = (tails.get(productId) ?? Promise.resolve())
    .then(async () => {
      try {
        await (want ? addWishlist(coreHttp, productId) : removeWishlist(coreHttp, productId));
      } catch (e) {
        saved = false;
        // Không hoàn tác từng bước: hết lệnh chờ thì tải lại từ máy chủ, tim về đúng trạng thái thật. Nói lý do, kẻo khách thấy tim tự đổi lại.
        announceNotice(actionErrorText(e));
      }
    })
    .then(() => {
      inFlight -= 1;
      if (tails.get(productId) === tail) tails.delete(productId);
      if (inFlight === 0) {
        void qc.invalidateQueries({ queryKey: IDS_KEY });
        void qc.invalidateQueries({ queryKey: ['wishlist'] });
      }
    });
  tails.set(productId, tail);
  return tail.then(() => saved);
}

/** Lưu nốt món khách bấm tim trước khi đăng nhập (`LoginIntentRunner`). Máy chủ nhận lại món đã lưu mà không lỗi; hỏng thì câu lỗi đã được báo, trả false. */
export const saveToWishlist = (qc: QueryClient, productId: string): Promise<boolean> => sendToggle(qc, productId, true);

/**
 * Nút tim yêu thích, tự đọc danh sách id đã thích. Mỗi lần chạm đổi tim ngay trên cache theo trạng thái mới nhất (kể cả lần chạm trước
 * chưa có phản hồi) rồi xếp lệnh vào hàng đợi; chỉ tải lại từ máy chủ khi không còn lệnh nào chờ để không ghi đè trạng thái lạc quan.
 * Khách chưa đăng nhập vẫn thấy nút; chạm thì sang đăng nhập rồi quay lại đúng trang.
 */
export function WishlistHeart({
  productId,
  className = '',
  floating = false,
  productName,
  pdpSlug,
}: {
  productId: string;
  className?: string;
  /** Tên sản phẩm để nhãn nút phân biệt được 20 tim trong một lưới (a11y A6). Thiếu thì giữ nhãn cũ đổi theo trạng thái (trang chi tiết chưa truyền, thuộc gói PDP). */
  productName?: string;
  /** Nổi trên góc ảnh thẻ như Mini App: vùng chạm 44px bọc vòng trắng 32px; đặt ở cha có `position: relative`. */
  floating?: boolean;
  /** Tim của chính trang sản phẩm: lần thích được đếm vào phễu mua (`pdp_action`). */
  pdpSlug?: string;
}) {
  const phase = useAuthPhase();
  const router = useRouter();
  const qc = useQueryClient();
  const authed = phase === 'authenticated';

  const idsQ = useQuery({ ...wishlistIdsQuery(coreHttp), enabled: authed, staleTime: 60_000 });
  const liked = idsQ.data?.includes(productId) ?? false;
  // Nảy khi vừa chạm để thích (không nảy khi dữ liệu máy chủ về làm tim đỏ); hết hiệu ứng thì gỡ lớp để lần sau nảy lại.
  const [popping, setPopping] = useState(false);

  const toggle = () => {
    void qc.cancelQueries({ queryKey: IDS_KEY });
    const current = qc.getQueryData<string[]>(IDS_KEY) ?? [];
    const want = !current.includes(productId);
    setPopping(want);
    qc.setQueryData<string[]>(IDS_KEY, want ? [...current, productId] : current.filter((id) => id !== productId));
    void sendToggle(qc, productId, want);
    if (want && pdpSlug) trackPdpAction('wishlist_add', pdpSlug);
  };
  const toLogin = () => {
    const path = `${window.location.pathname}${window.location.search}`;
    rememberLoginIntent({ kind: 'wishlist', id: productId, path });
    router.push(loginHref(path));
  };

  // Chạm lúc app còn đang khôi phục phiên không bị nuốt: nhớ ý định (một cờ, nên chạm nhiều lần vẫn là một ý định thích, không thêm rồi bỏ) và làm khi pha ra.
  const waitingForSession = useRef(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (phase !== 'guest') loginPushed = false;
    if (!waitingForSession.current || phase === 'loading') return;
    waitingForSession.current = false;
    setWaiting(false);
    if (phase === 'authenticated') toggle();
    else if (phase === 'guest' && !loginPushed) {
      loginPushed = true;
      toLogin();
    }
    // Chỉ theo pha: `toggle` và `toLogin` đổi tham chiếu mỗi lần dựng.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (phase === 'guest') {
      toLogin();
      return;
    }
    if (phase === 'loading') {
      waitingForSession.current = true;
      setWaiting(true);
      return;
    }
    if (!authed) return;
    toggle();
  };

  // Tim nổi trên thẻ sản phẩm 18px như Mini App (đĩa 32px quanh nó); tim đứng riêng (trang chi tiết) 22px.
  const iconClass = `${floating ? 'h-[18px] w-[18px]' : 'h-[22px] w-[22px]'} ${liked ? 'fill-danger-fg text-danger-fg' : ''} ${popping && liked ? 'tubu-heart-pop' : ''}`;

  return (
    <button
      type="button"
      aria-label={productName ? `Yêu thích ${productName}` : liked ? 'Bỏ yêu thích' : 'Thêm yêu thích'}
      aria-pressed={liked}
      aria-busy={waiting || undefined}
      data-tap-wait={waiting ? '' : undefined}
      onClick={onClick}
      className={`inline-flex h-11 w-11 items-center justify-center text-stone-600 ${floating ? 'absolute right-0.5 top-0.5' : 'rounded-control hover:bg-stone-50'} ${className}`}
    >
      {floating ? (
        <span data-testid="heart-disc" className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-0 shadow-e1">
          <Heart className={iconClass} strokeWidth={1.75} aria-hidden="true" onAnimationEnd={() => setPopping(false)} />
        </span>
      ) : (
        <Heart className={iconClass} strokeWidth={1.75} aria-hidden="true" onAnimationEnd={() => setPopping(false)} />
      )}
    </button>
  );
}
