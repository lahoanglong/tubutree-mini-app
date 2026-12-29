import { useCallback, useEffect, useRef, useState } from 'react';
import { Page, useLocation, useNavigate, useParams } from 'zmp-ui';
import { CheckCircle2, Clock, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { OrderSuccess } from '../components/checkout/order-success';
import { Box } from '../components/ui/box';
import { Text } from '../components/ui/text';
import { Button } from '../components/ui/button';
import { Icon } from '../components/ui/icon';
import { PageHeader } from '../components/ui/page-header';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import type { LoyaltyOverview } from '../services/account-api';
import { getErrorMessage, isServerRejection } from '../services/api';
import { isHttpError } from '../services/http';
import { fetchOrder, type PlacedOrder } from '../services/shop-api';
import { ZALO_OPEN_FAILED, payWithZaloCheckout,syncUntilSettled, type ZaloCheckoutOutcome } from '../services/zalo-checkout';
import { haptic } from '../utils/haptic';

type Phase = 'opening' | 'checking' | 'done' | 'pending' | 'failed' | 'exited' | 'error';

const PHASE_OF: Record<ZaloCheckoutOutcome['status'], Phase> = {
  PAID: 'done',
  CONFIRMED: 'done',
  FAILED: 'failed',
  PENDING: 'pending',
  EXITED: 'exited',
};
const ICON = { done: CheckCircle2, opening: Clock, checking: Clock, pending: Clock, exited: TriangleAlert, failed: TriangleAlert, error: TriangleAlert };
const CENTER = { textAlign: 'center' } as const;

/**
 * Màn xác nhận đơn bằng Checkout SDK của Zalo. Mở SDK ngay khi vào màn; khi SDK đóng, kết quả do máy chủ hỏi Zalo và ghi nhận, màn chỉ hiển thị lại.
 * Mọi kết quả đều có đường đi tiếp: chưa rõ thì Kiểm tra lại, thất bại hay thoát thì mở lại SDK. Vào từ màn Thanh toán thì `state.placed` mang đơn vừa đặt
 * để màn đặt hàng thành công hiện đủ như trước.
 */
export default function ZaloPaymentPage() {
  const { code = '' } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const placed = (useLocation().state as { placed?: PlacedOrder } | null)?.placed;
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>('opening');
  const [message, setMessage] = useState<string | null>(null);
  const gatewayOrderId = useRef<string | null>(null);
  const busy = useRef(false);

  const settle = useCallback(
    (status: ZaloCheckoutOutcome['status'], msg?: string) => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['order', code] });
      const next = PHASE_OF[status];
      if (next === 'done') haptic('heavy');
      setPhase(next);
      setMessage(next === 'done' ? null : (msg ?? null));
    },
    [code, queryClient],
  );

  const run = useCallback(
    async (recheck: boolean) => {
      if (busy.current) return;
      busy.current = true;
      setMessage(null);
      try {
        const known = gatewayOrderId.current;
        if (recheck && known) {
          setPhase('checking');
          const res = await syncUntilSettled(code, known);
          settle(res.status, res.message);
          return;
        }
        setPhase('opening');
        gatewayOrderId.current = null;
        const res = await payWithZaloCheckout(code, (id) => {
          gatewayOrderId.current = id;
        });
        settle(res.status, res.message);
      } catch (e) {
        // Đã có mã đơn Zalo: có thể Zalo đã ghi nhận, chỉ là chưa hỏi được kết quả, nên để khách kiểm tra lại chứ không báo hỏng.
        if (gatewayOrderId.current) {
          settle('PENDING');
          return;
        }
        // Máy chủ không mở phiên mới vì lần trước vừa được Zalo ghi nhận: đơn đã đi tiếp thì đó là thành công.
        const order = isServerRejection(e) ? await fetchOrder(code).catch(() => null) : null;
        if (order && order.status !== 'PENDING_PAYMENT' && order.status !== 'CANCELLED') {
          settle('CONFIRMED');
          return;
        }
        setPhase('error');
        setMessage(isHttpError(e) ? getErrorMessage(e) : ZALO_OPEN_FAILED);
      } finally {
        busy.current = false;
      }
    },
    [code, settle],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !code) return;
    started.current = true;
    void run(false);
  }, [code, run]);

  const toOrder = () => navigate(`/order/${code}`, { replace: true });

  if (phase === 'done' && placed) {
    return (
      <Page className="page" style={{ background: 'var(--color-bg-canvas)' }}>
        <OrderSuccess
          order={placed}
          onTrack={toOrder}
          onContinue={() => navigate('/', { replace: true })}
          tierOverview={queryClient.getQueryData<LoyaltyOverview>(['loyalty'])}
        />
      </Page>
    );
  }

  const waiting = phase === 'opening' || phase === 'checking';
  const text = phase === 'error' ? message : fillCopy(`zaloCod.${phase}`);
  return (
    <Page>
      <PageHeader title={fillCopy('zaloCod.title')} />
      <Box p={4} style={CENTER}>
        <div role="status" data-testid={`zalo-pay-${phase}`}>
          <Box flex justifyContent="center" p={4}>
            <Icon icon={ICON[phase]} size="lg" tone={phase === 'done' ? 'brand' : 'muted'} />
          </Box>
          <Text variant="body-md" as="div">
            {text}
          </Text>
          {message && phase !== 'error' && (
            <Text variant="body-sm" tone="secondary" as="div" data-testid="zalo-pay-message">
              {message}
            </Text>
          )}
        </div>
        {!waiting && phase !== 'done' && (
          <Box mt={4}>
            <Button fullWidth variant="secondary" onPress={toOrder}>
              {fillCopy('zaloCod.viewOrder')}
            </Button>
          </Box>
        )}
      </Box>
      {!waiting && (
        <StickyActionBar
          primary={
            phase === 'done' ? (
              <Button fullWidth size="lg" onPress={toOrder}>
                {fillCopy('zaloCod.viewOrder')}
              </Button>
            ) : phase === 'pending' ? (
              <Button fullWidth size="lg" onPress={() => void run(true)}>
                {fillCopy('zaloCod.recheck')}
              </Button>
            ) : (
              <Button fullWidth size="lg" onPress={() => void run(false)}>
                {fillCopy('order.action.payCod')}
              </Button>
            )
          }
        />
      )}
    </Page>
  );
}
