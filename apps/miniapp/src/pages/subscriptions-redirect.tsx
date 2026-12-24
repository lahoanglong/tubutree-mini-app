import { Navigate } from 'react-router-dom';
import { RouteSkeleton } from '../components/route-shell';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { useHasSubscription } from '../hooks/use-has-subscription';

/**
 * Link cũ `/subscriptions` (thông báo, QR, link web đổi sang Mini) khi Mini App ẩn đặt định kỳ: khách có gói đặt trên web tới tab Định kỳ của
 * Đơn hàng để xem và huỷ, mọi khách khác về Trang chủ. `replace` để Back không quay lại đường cũ rồi bị đẩy đi lần nữa.
 */
export default function SubscriptionsRedirect() {
  const phase = useAuthPhase();
  const { hasSubscription, isLoading } = useHasSubscription(phase === 'authenticated');
  if (phase === 'loading' || isLoading) return <RouteSkeleton />;
  return <Navigate to={hasSubscription ? '/orders?tab=subscriptions' : '/'} replace />;
}
