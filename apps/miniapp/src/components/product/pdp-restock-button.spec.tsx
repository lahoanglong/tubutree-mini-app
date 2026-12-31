import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ status: 'idle' as string }));
const notify = vi.hoisted(() => vi.fn());
const restock = vi.hoisted(() => ({ fetchRestockStatus: vi.fn(), subscribeRestock: vi.fn(), unsubscribeRestock: vi.fn() }));
vi.mock('../../store/auth', () => ({
  useAuthStore: Object.assign((sel: (s: typeof auth) => unknown) => sel(auth), { getState: () => auth }),
}));
vi.mock('../../hooks/use-login-notice', () => ({
  useLoginWithNotice: () => async () => {
    auth.status = 'authenticated';
  },
}));
vi.mock('../../hooks/use-notify', () => ({ useNotify: () => ({ notify }) }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@tubutree/app-core/api/restock-alerts', async (orig) => ({ ...(await orig<object>()), ...restock }));

import { fillCopy } from '@tubutree/app-core/shop-copy';
import { HttpError } from '../../services/http';
import { vi as copy } from '../../i18n/vi';
import { PdpRestockButton } from './pdp-restock-button';

describe('PdpRestockButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.status = 'idle';
  });

  it('đăng nhập xong mà không đọc được trạng thái: nói lỗi, không im lặng và không đăng ký mò', async () => {
    restock.fetchRestockStatus.mockResolvedValueOnce({ enabled: true, variationIds: [] }).mockRejectedValue(new HttpError('x', 'ERR_NETWORK'));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PdpRestockButton productId="p1" variationId="v1" />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: fillCopy('restock.notifyMe') }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith({ text: copy.errors.network, type: 'error' }));
    expect(restock.subscribeRestock).not.toHaveBeenCalled();
  });
});
