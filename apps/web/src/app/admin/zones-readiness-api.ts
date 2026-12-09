import type { ZonesReadinessDto } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';

/** Đổi ngay khi nạp danh sách phường hay tạo món, nên không cho trình duyệt dùng lại bản đã nhớ. */
export const getZonesReadiness = () => apiFetch<ZonesReadinessDto>('/admin/zones-readiness', { cache: 'no-store' });
