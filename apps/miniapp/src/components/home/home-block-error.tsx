import { createContext, useContext, useId, useLayoutEffect, useReducer, useRef } from 'react';
import { vi } from '../../i18n/vi';
import { getLoadErrorMessage } from '../../services/api';
import { haptic } from '../../utils/haptic';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { ErrorState } from '../ui/empty-state';
import { Heading, Text } from '../ui/text';

const SECTION_STYLE = { padding: '16px 16px 0' } as const;

interface MountedError {
  id: string;
  props: { current: HomeBlockErrorProps };
  redraw: () => void;
}

/** Các khối lỗi đang hiện, theo thứ tự gắn: từ hai khối trở lên thì khối đầu gộp cho tất cả, khối còn lại không vẽ. */
const mounted: MountedError[] = [];
const redrawAll = () => mounted.forEach((e) => e.redraw());

function useMountedErrors(props: HomeBlockErrorProps, suppressed: boolean) {
  const id = useId();
  const latest = useRef(props);
  latest.current = props;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    if (suppressed) return;
    mounted.push({ id, props: latest, redraw });
    redrawAll();
    return () => {
      mounted.splice(mounted.findIndex((e) => e.id === id), 1);
      redrawAll();
    };
  }, [id, suppressed]);
  useLayoutEffect(() => {
    if (!suppressed) redrawAll();
  }, [props.retrying, suppressed]);
  return { index: mounted.findIndex((e) => e.id === id), all: mounted };
}

/**
 * true khi Trang chủ đã hiện MỘT dải lỗi cấp trang (API sập hẳn): khối lỗi từng kệ ẩn đi, không xếp chồng 6 thẻ giống hệt nhau.
 * Cho cả những khối tự dựng HomeBlockError bên trong (giờ vàng, Mua lại) mà trang không điều khiển trực tiếp.
 */
export const HomeBlockErrorSuppressed = createContext(false);

export interface HomeBlockErrorProps {
  title: string;
  error?: unknown;
  /** Thường là `query.refetch` — trả Promise thì Button tự khoá bấm lại tới khi xong. */
  onRetry: () => unknown;
  /** Đang tải lại sau lỗi (`BlockQuery.isFetching` từ `useBlockQuery`, vốn giữ khối lỗi ở lại suốt lúc tải lại). */
  retrying?: boolean;
  /** Khối có nút "Xem tất cả" 44px thì hàng tiêu đề cao 44px; không có thì giống khung chờ: không min-height, cách 8px. */
  seeAllRow?: boolean;
}

/**
 * Khối lỗi gọn của Trang chủ (C-084): giữ tiêu đề + một dòng thông báo + "Thử lại" ngay tại chỗ để khách không tưởng
 * cửa hàng ít hàng. Một khối lỗi: thử lại chỉ tải lại đúng khối này. Hàng tiêu đề cao như hàng tiêu đề của khối
 * ở khung chờ (xem `seeAllRow`) để tiêu đề không nhảy khi đổi trạng thái. Từ hai khối lỗi: MỘT khối chung thử lại tất cả.
 */
export function HomeBlockError(props: HomeBlockErrorProps) {
  const { title, error, onRetry, retrying, seeAllRow = true } = props;
  const suppressed = useContext(HomeBlockErrorSuppressed);
  const { index, all } = useMountedErrors(props, suppressed);
  if (suppressed) return null;
  if (all.length > 1 && index > 0) return null;
  if (all.length > 1 && index === 0) {
    return (
      <section data-testid="home-block-error" style={SECTION_STYLE}>
        <Card variant="outline" padding={0}>
          <ErrorState
            variant="inline"
            title="Một số mục chưa tải được"
            message={getLoadErrorMessage(error)}
            retrying={all.some((e) => e.props.current.retrying)}
            onRetry={() => {
              haptic('light');
              return Promise.allSettled(all.map((e) => e.props.current.onRetry()));
            }}
          />
        </Card>
      </section>
    );
  }
  return (
    <section aria-label={title} data-testid="home-block-error" style={SECTION_STYLE}>
      <div style={{ display: 'flex', alignItems: 'center', minHeight: seeAllRow ? 44 : undefined, marginBottom: seeAllRow ? 0 : 8 }}>
        <Heading variant="title-sm" as="h2">
          {title}
        </Heading>
      </div>
      <Card variant="outline" padding={12}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text variant="body-sm" tone="secondary" style={{ minWidth: 0 }}>
            {getLoadErrorMessage(error)}
          </Text>
          <Button
            loading={retrying}
            aria-label={vi.home.retryLabel(title)}
            onPress={() => {
              haptic('light');
              return onRetry();
            }}
            style={{ flex: '0 0 auto', minWidth: 0 }}
          >
            {vi.home.retry}
          </Button>
        </div>
      </Card>
    </section>
  );
}
