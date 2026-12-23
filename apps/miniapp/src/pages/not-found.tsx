import { lazy, Suspense } from 'react';
import { Page, useLocation, useNavigate } from 'zmp-ui';
import { EmptyState } from '../components/ui/empty-state';
import { SR_ONLY } from '../components/ui/sr-only';

// Vòng quay sự kiện đi qua route `*` có sẵn: thêm <Route> mới sẽ làm gói đầu của Mini App phình ra.
const EventWheelPage = lazy(() => import('./event-wheel'));

/** Trang 404 — "trang lạc đường". Hình là SVG của EmptyState: emoji 72px đặt trong Text (line-height ~20px) tràn xuống đè tiêu đề. */
export default function NotFoundPage() {
  const navigate = useNavigate();
  const { pathname: path, search } = useLocation();
  if (/^\/(quay-qua|su-kien\/[^/]+)$/.test(path)) {
    return (
      <Suspense fallback={null}>
        <EventWheelPage path={path} search={search} />
      </Suspense>
    );
  }
  return (
    <Page className="page" style={{ background: 'var(--color-bg-canvas)' }}>
      {/* EmptyState vẽ tiêu đề bằng Text (không phải heading); h1 ẩn giữ cho trang có đúng một h1 mà không đổi bố cục. */}
      <h1 style={SR_ONLY}>Không tìm thấy trang</h1>
      <div style={{ minHeight: '80vh', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <EmptyState
          art="search"
          heading="Trang này lạc vào vườn rồi"
          body="Có thể liên kết đã cũ hoặc trang không tồn tại. Quay về trang chủ để tiếp tục dạo vườn nhé."
          ctaLabel="Về trang chủ"
          onCta={() => navigate('/', { replace: true })}
        />
      </div>
    </Page>
  );
}
