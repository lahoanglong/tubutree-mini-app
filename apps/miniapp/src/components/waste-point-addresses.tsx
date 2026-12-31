import { useQuery } from '@tanstack/react-query';
import { pointAddress } from '@tubutree/app-core/reward-rules';
import { wasteRulesSheetCopy } from '@tubutree/app-core/waste-copy';
import { getWastePoints, WASTE_QUERY_KEYS } from '../services/waste-api';
import { useAuthStore } from '../store/auth';
import { Heading, Text } from './ui/text';
import '../css/waste-steps.css';

/** Địa chỉ các điểm nhận cho Thể lệ; chưa đăng nhập hay chưa đủ điều kiện thì không có khối (API điểm nhận không công khai). */
export function WastePointAddresses() {
  const status = useAuthStore((s) => s.status);
  const q = useQuery({ queryKey: WASTE_QUERY_KEYS.points(null), queryFn: () => getWastePoints(), enabled: status === 'authenticated' });
  if (!Array.isArray(q.data) || q.data.length === 0) return null;
  return (
    <section className="tubu-waste-rules-section" data-testid="waste-point-addresses">
      <Heading variant="title-sm" as="h3">
        {wasteRulesSheetCopy.pointsTitle}
      </Heading>
      <ul className="tubu-waste-rules-methods">
        {q.data.map((p) => (
          <li key={p.id}>
            <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
              {p.name}
            </Text>
            <Text variant="body-sm" tone="secondary" as="div">
              {pointAddress(p)}
            </Text>
          </li>
        ))}
      </ul>
    </section>
  );
}
