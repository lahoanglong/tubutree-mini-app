import type { CampaignReadinessDto } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';

/** Trạng thái đổi ngay khi chủ bật/tắt mã hay combo, nên không cho trình duyệt dùng lại bản đã nhớ. */
export const getCampaignReadiness = () => apiFetch<CampaignReadinessDto>('/admin/campaign-readiness', { cache: 'no-store' });
