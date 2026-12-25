import { useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'zmp-ui';
import { Heart } from 'lucide-react';
import { getErrorMessage, isHttpError } from '../services/api';
import { getWishlistIds, addWishlist, removeWishlist } from '../services/wishlist-api';
import { useAuthStore } from '../store/auth';
import { useLoginWithNotice } from '../hooks/use-login-notice';
import { haptic } from '../utils/haptic';

const IDS_KEY = ['wishlist-ids'];

// Mỗi sản phẩm một hàng đợi: lệnh thêm/bỏ gửi lần lượt đúng thứ tự chạm, nên chạm nhanh không còn hai lệnh "thêm" đua nhau (409).
const tails = new Map<string, Promise<void>>();
let inFlight = 0;

/** Trạng thái máy chủ đã xác nhận của sản phẩm đang có lệnh chờ. */
const saved = new Map<string, boolean>();

const withId = (ids: string[], id: string, on: boolean) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id));

function sendToggle(qc: QueryClient, productId: string, want: boolean, onFail: (e: unknown) => void) {
  inFlight += 1;
  if (!tails.has(productId)) saved.set(productId, !want);
  const tail: Promise<void> = (tails.get(productId) ?? Promise.resolve())
    .then(async () => {
      try {
        await (want ? addWishlist(productId) : removeWishlist(productId));
        saved.set(productId, want);
      } catch (e) {
        // Không hoàn tác từng bước: hết lệnh chờ mới đưa tim về trạng thái máy chủ đã xác nhận.
        // 409 = đã thích từ trước, đúng ý khách.
        if (isHttpError(e) && e.response?.status === 409) saved.set(productId, want);
        else onFail(e);
      }
    })
    .then(() => {
      inFlight -= 1;
      if (tails.get(productId) === tail) {
        // Mất mạng thì lần tải lại bên dưới cũng hỏng, nên phải tự đưa tim về ở đây.
        const on = saved.get(productId) ?? false;
        qc.setQueryData<string[]>(IDS_KEY, (ids) => (ids && ids.includes(productId) !== on ? withId(ids, productId, on) : ids));
        tails.delete(productId);
        saved.delete(productId);
      }
      if (inFlight === 0) {
        void qc.invalidateQueries({ queryKey: IDS_KEY });
        void qc.invalidateQueries({ queryKey: ['wishlist'] });
      }
    });
  tails.set(productId, tail);
}

/**
 * Nút tim yêu thích — tự đọc danh sách id đã thích (query dedupe ['wishlist-ids']).
 * Mỗi lần chạm đổi tim ngay trên cache theo trạng thái mới nhất (kể cả lần chạm trước chưa có phản hồi), rồi xếp lệnh vào hàng
 * đợi; chỉ tải lại từ máy chủ khi không còn lệnh nào đang chờ để không ghi đè trạng thái lạc quan giữa chừng.
 * Chưa đăng nhập → vẫn hiện, chạm sẽ đăng nhập.
 */
export function WishlistHeart({
  productId,
  size = 22,
  floating = false,
  productName,
  onLike,
}: {
  productId: string;
  size?: number;
  floating?: boolean;
  /** Tên sản phẩm để nhãn nút phân biệt được 20 tim trong một lưới (a11y A6). Thiếu thì giữ nhãn cũ đổi theo trạng thái (trang chi tiết chưa truyền, thuộc gói PDP). */
  productName?: string;
  /** Chạy khi lần chạm thật sự thêm vào yêu thích (không chạy khi bỏ thích hay khi chạm chỉ mở đăng nhập). */
  onLike?: () => void;
}) {
  const status = useAuthStore((s) => s.status);
  const login = useLoginWithNotice();
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const authed = status === 'authenticated';

  const idsQ = useQuery({
    queryKey: IDS_KEY,
    queryFn: getWishlistIds,
    enabled: authed,
    staleTime: 60_000,
    // Boolean theo sản phẩm này: thêm/bỏ tim của sản phẩm khác (đổi mảng id) không vẽ lại 100 thẻ.
    select: (ids) => ids.includes(productId),
  });
  const liked = idsQ.data ?? false;
  // Nảy theo thao tác của khách chứ không theo `liked`: tải danh sách đã có sẵn tim đỏ không được nảy, bỏ thích cũng không.
  const [popping, setPopping] = useState(false);
  const pendingLike = useRef(false);

  const toggle = () => {
    void qc.cancelQueries({ queryKey: IDS_KEY });
    const current = qc.getQueryData<string[]>(IDS_KEY) ?? [];
    const want = !current.includes(productId);
    setPopping(want);
    if (want) onLike?.();
    qc.setQueryData<string[]>(IDS_KEY, want ? [...current, productId] : current.filter((id) => id !== productId));
    sendToggle(qc, productId, want, (e) => openSnackbar({ text: getErrorMessage(e), type: 'error' }));
  };

  const handle = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic('light');
    if (authed) return toggle();
    // Chạm lúc app còn đang khôi phục phiên: login() chờ khôi phục xong (không đăng nhập song song); ra phiên rồi thì làm đúng việc
    // khách vừa chạm, thay vì nuốt lần chạm.
    const wasRestoring = status === 'loading';
    // Chạm nhiều lần lúc chờ vẫn là một ý định (thích), không xếp nhiều lần đảo: ra phiên thì thêm rồi bỏ là sai ý khách.
    if (wasRestoring && pendingLike.current) return;
    if (wasRestoring) pendingLike.current = true;
    void login()
      .catch(() => undefined)
      .then(() => {
        pendingLike.current = false;
        if (wasRestoring && useAuthStore.getState().status === 'authenticated') toggle();
      });
  };

  return (
    <button
      type="button"
      aria-label={productName ? `Yêu thích ${productName}` : liked ? 'Bỏ yêu thích' : 'Thêm yêu thích'}
      aria-pressed={liked}
      onClick={handle}
      style={{
        border: 'none',
        cursor: 'pointer',
        padding: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Vùng chạm luôn 44x44; khi nổi trên ảnh thẻ, nút trong suốt này bọc vòng tròn 32px nhìn thấy
        // (tâm vòng giữ nguyên chỗ cũ: cách mép 8px).
        width: 44,
        height: 44,
        background: 'transparent',
        ...(floating ? { position: 'absolute', top: 2, right: 2 } : {}),
      }}
    >
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          ...(floating
            ? {
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: 'var(--color-bg-surface)',
                boxShadow: 'var(--elevation-1)',
              }
            : {}),
        }}
      >
        <Heart
          className={popping && liked ? 'tubu-heart-pop' : undefined}
          onAnimationEnd={() => setPopping(false)}
          size={size}
          strokeWidth={1.75}
          color={liked ? 'var(--color-text-danger)' : 'var(--color-text-secondary)'}
          fill={liked ? 'var(--color-text-danger)' : 'none'}
        />
      </span>
    </button>
  );
}
