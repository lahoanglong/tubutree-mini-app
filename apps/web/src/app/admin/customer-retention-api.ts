import type { CustomerRetentionDto, RetentionWindowDays } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';

/** Số liệu đổi theo đơn mới, nên không cho trình duyệt dùng lại bản đã nhớ. */
export const getCustomerRetention = (days: RetentionWindowDays) => apiFetch<CustomerRetentionDto>(`/admin/customer-retention?days=${days}`, { cache: 'no-store' });
