import type { ReactNode } from 'react';
import { Page, useLocation, useSnackbar } from 'zmp-ui';
import { Button } from '../components/ui/button';
import { PageHeader } from '../components/ui/page-header';
import { Text } from '../components/ui/text';
import { copyText } from '../utils/clipboard';
import { WEB_PORTAL_SCREENS, webPortalUrl, type WebPortalScreen, type WebPortalScreenKey } from './web-portal-screens';

/**
 * Thay cho 8 màn quản trị, đối tác và nhân sự đã rời gói Mini App: giữ nguyên đường dẫn, nói rõ việc làm đầy đủ ở
 * website và cho chép link đúng trang. Nút Quay lại là nút nổi của vỏ app (back-button.tsx), PageHeader chừa chỗ
 * cho nó; vẽ thêm một nút ở đây sẽ thành hai nút cùng tên ở cùng chỗ. `children` là việc chỉ làm được trong Mini App
 * (hiện chỉ chấm công của /staff), đặt trên cùng vì đó là việc nhân viên mở màn này để làm.
 *
 * Không màn nào mở website ngay trong Zalo: từ mọi trang web đều đi tiếp được sang phần mua hàng có chuyển khoản, trong khi Mini App
 * nộp duyệt chỉ nhận COD. Khách chép link sang Chrome/Safari. Màn `browserOnly` (chỉ /dealer) có câu hướng dẫn riêng cho kênh đại lý;
 * thêm màn `browserOnly` khác thì viết câu riêng.
 */
export default function WebPortalRedirectPage({ screen, children }: { screen: WebPortalScreenKey; children?: ReactNode }) {
  const { openSnackbar } = useSnackbar();
  const { search } = useLocation();
  const { title, audience, browserOnly }: WebPortalScreen = WEB_PORTAL_SCREENS[screen];
  const url = webPortalUrl(screen, search);
  const site = new URL(url);

  const copy = async () => {
    const ok = await copyText(url);
    openSnackbar(ok ? { text: 'Đã sao chép liên kết', type: 'success' } : { text: 'Chưa sao chép được, hãy giữ vào liên kết để chép', type: 'error' });
  };

  return (
    // Không dùng lớp `page`: PageHeader đã tự chừa chỗ cho nút lùi nổi, đệm thêm của `page` đẩy nút lên trên thanh tiêu đề.
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title={title} />
      <div style={{ padding: 'var(--space-inset-page)', display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)' }}>
        {children}
        <Text variant="body-md" as="p" style={{ margin: 0 }}>
          {browserOnly
            ? `Đăng ký đại lý, đặt hàng sỉ và thanh toán đơn sỉ trên trình duyệt (Chrome, Safari) tại ${site.host}${site.pathname}. Mini App chỉ nhận đơn lẻ.`
            : `${audience} thao tác đầy đủ trên website. Sao chép liên kết rồi dán vào trình duyệt nhé.`}
        </Text>
        <div style={{ padding: 'var(--space-inset-card)', borderRadius: 'var(--radius-card)', background: 'var(--color-bg-surface)' }}>
          <Text variant="body-sm" tone="secondary" as="div" numeric style={{ overflowWrap: 'anywhere' }}>{url}</Text>
        </div>
        <Button size="lg" fullWidth onPress={copy}>Sao chép liên kết</Button>
      </div>
    </Page>
  );
}
