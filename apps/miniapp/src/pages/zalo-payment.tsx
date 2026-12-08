import { useCallback, useEffect, useRef, useState } from 'react';
import { Page, useNavigate, useParams } from 'zmp-ui';
import { CheckCircle2, Clock, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Box } from '../components/ui/box';
import { Text } from '../components/ui/text';
import { Button } from '../components/ui/button';
import { PageHeader } from '../components/ui/page-header';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import { getErrorMessage } from '../services/api';
import { payWithZaloCheckout, syncUntilSettled } from '../services/zalo-checkout';
import { haptic } from '../utils/haptic';

type Phase = 'paying' | 'paid' | 'failed' | 'pending' | 'error';

const PAGE_TITLE = 'Thanh toán qua Zalo';
const PAID_TEXT = 'Thanh toán thành công. Tubu Tree đã nhận tiền và đang chuẩn bị đơn của bạn.';
const FAILED_TEXT = 'Zalo chưa xác nhận thanh toán. Đơn vẫn được giữ. Nếu bạn đã bị trừ tiền, Tubu sẽ tự ghi nhận hoặc hoàn lại.';
const PENDING_TEXT = 'Zalo đang xử lý giao dịch. Bạn chờ một lát rồi bấm Kiểm tra lại nhé, đừng thanh toán lần nữa.';
const STILL_PROCESSING = 'đang được xử lý';
const ERROR_TEXT = 'Chưa mở được thanh toán qua Zalo. Bạn thử lại nhé.';

/**
 * Màn thanh toán bằng Checkout SDK của Zalo cho đơn đã đặt (ZALOPAY). Mở SDK ngay khi vào màn; khi SDK đóng, kết quả thật
 * do máy chủ hỏi Zalo và ghi nhận (thành công lẫn thất bại), màn chỉ hiển thị lại. Thất bại/đang xử lý đều có đường đi tiếp, không treo.
 */
export default function ZaloPaymentPage() {
  const { code = '' } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>('paying');
  const [message, setMessage] = useState<string | null>(null);
  const gatewayOrderId = useRef<string | null>(null);
  const started = useRef(false);

  const settle = useCallback(
    (status: 'PAID' | 'FAILED' | 'PENDING', msg?: string) => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['order', code] });
      if (status === 'PAID') {
        haptic('heavy');
        setPhase('paid');
        setMessage(null);
      } else {
        setPhase(status === 'FAILED' ? 'failed' : 'pending');
        setMessage(msg ?? null);
      }
    },
    [code, queryClient],
  );

  const pay = useCallback(async () => {
    setPhase('paying');
    setMessage(null);
    gatewayOrderId.current = null;
    try {
      const res = await payWithZaloCheckout(code, (id) => {
        gatewayOrderId.current = id;
      });
      settle(res.status, res.message);
    } catch (e) {
      // SDK đã mở rồi đóng mà không có kết quả (hoặc lỗi mạng): có mã đơn Zalo thì để khách kiểm tra lại, chưa có thì cho thử lại từ đầu.
      // Máy chủ từ chối mở phiên mới vì lần trước đang xử lý: đó là "chờ", không phải lỗi để bấm trả lại.
      const msg = getErrorMessage(e);
      setPhase(gatewayOrderId.current || msg.includes(STILL_PROCESSING) ? 'pending' : 'error');
      setMessage(msg);
    }
  }, [code, settle]);

  const toOrderRef = useRef(() => {});
  const recheck = useCallback(async () => {
    const id = gatewayOrderId.current;
    // Chưa có mã đơn Zalo vì máy chủ đang giữ lần trước: không mở SDK mới, chỉ xem lại đơn.
    if (!id && message?.includes(STILL_PROCESSING)) return toOrderRef.current();
    if (!id) return pay();
    setPhase('paying');
    try {
      const res = await syncUntilSettled(code, id);
      settle(res.status, res.message);
    } catch (e) {
      setPhase('pending');
      setMessage(getErrorMessage(e));
    }
  }, [code, message, pay, settle]);

  useEffect(() => {
    if (started.current || !code) return;
    started.current = true;
    void pay();
  }, [code, pay]);

  const warn = <TriangleAlert size={44} color="var(--color-status-warning-fg)" />;
  const wait = <Clock size={44} color="var(--color-text-tertiary)" />;
  const view =
    phase === 'paid'
      ? { icon: <CheckCircle2 size={44} color="var(--color-status-success-fg)" />, text: PAID_TEXT, testid: 'zalo-pay-paid' }
      : phase === 'failed'
        ? { icon: warn, text: FAILED_TEXT, testid: 'zalo-pay-failed' }
        : phase === 'pending'
          ? { icon: wait, text: PENDING_TEXT, testid: 'zalo-pay-pending' }
          : phase === 'error'
            ? { icon: warn, text: ERROR_TEXT, testid: 'zalo-pay-error' }
            : { icon: wait, text: 'Đang mở thanh toán qua Zalo…', testid: 'zalo-pay-paying' };
  const toOrder = () => navigate(`/order/${code}`, { replace: true });
  toOrderRef.current = toOrder;

  return (
    <Page>
      <PageHeader title={PAGE_TITLE} />
      <Box p={4} style={{ textAlign: 'center' }}>
        <div role="status" data-testid={view.testid}>
          <Box flex justifyContent="center" style={{ marginTop: 24 }}>
            {view.icon}
          </Box>
          <Text variant="body-md" as="div" style={{ marginTop: 12, lineHeight: 22 / 15 }}>
            {view.text}
          </Text>
          {message && phase !== 'paid' && (
            <Text variant="body-sm" tone="secondary" as="div" data-testid="zalo-pay-message" style={{ marginTop: 6, lineHeight: 18 / 14 }}>
              {message}
            </Text>
          )}
        </div>
        {phase !== 'paying' && phase !== 'paid' && (
          <Button fullWidth variant="secondary" onPress={toOrder} style={{ marginTop: 16 }}>
            Xem đơn hàng
          </Button>
        )}
      </Box>
      {(phase === 'failed' || phase === 'error') && (
        <StickyActionBar primary={<Button fullWidth size="lg" onPress={() => void pay()}>Thanh toán lại</Button>} />
      )}
      {phase === 'pending' && (
        <StickyActionBar primary={<Button fullWidth size="lg" onPress={() => void recheck()}>Kiểm tra lại</Button>} />
      )}
      {phase === 'paid' && (
        <StickyActionBar primary={<Button fullWidth size="lg" onPress={toOrder}>Xem đơn hàng</Button>} />
      )}
    </Page>
  );
}
