import { apiFetch } from './client-api';

export interface DeletedOrder {
  id: string;
  code: string;
  total: number;
  createdAt: string;
  deletedAt: string;
  deletedByName: string | null;
  /** PENDING | DELETED | FAILED; null = đơn chưa từng lên Pancake. */
  pancakeDeleteStatus: string | null;
  pancakeDeleteError: string | null;
}

export interface OrderDeletions {
  /** Cờ `orders.admin_delete_enabled`. Tắt thì không vẽ nút nào. */
  enabled: boolean;
  /** Đơn đã huỷ xoá được ngay (tối đa một lượt). */
  deletable: { id: string; code: string }[];
  deleted: DeletedOrder[];
}

export interface DeleteResult {
  deleted: { id: string; code: string }[];
  skipped: { id: string; code: string | null; reason: string }[];
}

export const ORDER_DELETIONS_KEY = ['admin-order-deletions'] as const;

const BASE = '/admin/order-deletions';

export const getOrderDeletions = () => apiFetch<OrderDeletions>(BASE);
export const deleteOrders = (ids: string[]) => apiFetch<DeleteResult>(BASE, { method: 'POST', body: { ids }, timeoutMs: 60_000 });
export const restoreOrder = (id: string) => apiFetch<{ code: string; pancakeDeleted: boolean }>(`${BASE}/${encodeURIComponent(id)}/restore`, { method: 'POST' });
export const retryPancakeDelete = (id: string) => apiFetch<{ code: string }>(`${BASE}/${encodeURIComponent(id)}/pancake-retry`, { method: 'POST' });
