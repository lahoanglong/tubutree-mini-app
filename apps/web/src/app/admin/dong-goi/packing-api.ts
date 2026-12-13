import { apiFetch } from '@/lib/client-api';

export type PackingLookupResult =
  | { result: 'UNMATCHED' }
  | { result: 'MATCHED'; kind: 'ORDER' | 'EXTERNAL_ORDER'; code: string; channel: string | null; status: string; itemCount: number | null; pancakeOrderId: string | null };

/** GET /staff/packing/lookup (KHO, ADMIN; cờ `packing.photos_enabled` tắt thì 404). Chỉ đọc, không trả SĐT hay địa chỉ. */
export const lookupPackingCode = (code: string): Promise<PackingLookupResult> =>
  apiFetch<PackingLookupResult>(`/staff/packing/lookup?code=${encodeURIComponent(code)}`);
