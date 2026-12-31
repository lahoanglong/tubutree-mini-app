import { Fragment } from 'react';
import { Page } from 'zmp-ui';
import { wasteRulesLines } from '@tubutree/app-core/waste-rules-lines';
import { useQuery } from '@tanstack/react-query';
import { getWasteRules, WASTE_QUERY_KEYS } from '../services/waste-api';
import { getLoadErrorMessage } from '../services/api';
import { ErrorState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import { PageHeader } from '../components/ui/page-header';
import { Text } from '../components/ui/text';
import { WastePointAddresses } from '../components/waste-point-addresses';

export default function RecycleRulesPage() {
  const rulesQ = useQuery({ queryKey: [...WASTE_QUERY_KEYS.all, 'rules'], queryFn: getWasteRules });

  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Thể lệ Đổi rác lấy quà" />
      <div className="tubu-waste-rules" style={{ padding: 16 }}>
        {rulesQ.isPending ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton height={16} />
            <Skeleton height={16} />
            <Skeleton height={16} width="70%" />
          </div>
        ) : rulesQ.isError ? (
          <ErrorState message={getLoadErrorMessage(rulesQ.error)} onRetry={() => rulesQ.refetch()} variant="inline" />
        ) : (
          <Text variant="body-md" as="div" style={{ whiteSpace: 'pre-line' }}>
            {wasteRulesLines(rulesQ.data.text ?? 'Thể lệ đang được cập nhật').map((line, i) => (
              <Fragment key={i}>
                {i > 0 && '\n'}
                {line.heading ? <strong style={{ fontWeight: 600 }}>{line.text}</strong> : line.text}
              </Fragment>
            ))}
          </Text>
        )}
        {rulesQ.isSuccess && <WastePointAddresses />}
      </div>
    </Page>
  );
}
