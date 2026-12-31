'use client';

import { useQuery } from '@tanstack/react-query';
import { wastePointsQuery } from '@tubutree/app-core/queries/waste';
import { pointAddress } from '@tubutree/app-core/reward-rules';
import { wasteRulesSheetCopy } from '@tubutree/app-core/waste-copy';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';

/** Địa chỉ các điểm nhận cho Thể lệ; khách chưa đăng nhập hay chưa đủ điều kiện thì không có khối (API điểm nhận không công khai). */
export function WastePointAddresses() {
  const phase = useAuthPhase();
  const q = useQuery({ ...wastePointsQuery(coreHttp, null), enabled: phase === 'authenticated' });
  if (!Array.isArray(q.data) || q.data.length === 0) return null;
  return (
    <section className="tubu-waste-rules-section" data-testid="waste-point-addresses">
      <h3 className="text-base font-semibold text-stone-900">{wasteRulesSheetCopy.pointsTitle}</h3>
      <ul className="tubu-waste-rules-methods">
        {q.data.map((p) => (
          <li key={p.id}>
            <p className="text-sm font-semibold text-stone-900">{p.name}</p>
            <p className="text-sm text-stone-600">{pointAddress(p)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
