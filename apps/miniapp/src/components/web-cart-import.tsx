import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNotify } from '../hooks/use-notify';
import { importWebCart, type WebCartProgress, type WebCartResult } from '../services/web-cart';
import { useAuthStore } from '../store/auth';
import { useWebHandoff } from '../store/web-handoff';

const RETRY_DELAYS_MS = [2_000, 8_000];

async function importWithRetry(raw: string): Promise<WebCartResult | null> {
  const progress: WebCartProgress = { moved: new Set(), short: new Set() };
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await importWebCart(raw, Date.now(), progress);
    } catch {
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return importWebCart(raw, Date.now(), progress);
}

/** Nhập giỏ khách mang từ web ngay khi có tài khoản. Không vẽ gì; tải lười chỉ khi link mở app có `?cart=`. */
export function WebCartImport() {
  const cart = useWebHandoff((s) => s.cart);
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const queryClient = useQueryClient();
  const { notify } = useNotify();
  const running = useRef<string | null>(null);

  useEffect(() => {
    if (!cart || !authed || running.current === cart) return;
    running.current = cart;
    void importWithRetry(cart)
      .then((r) => {
        if (!r) return;
        void queryClient.invalidateQueries({ queryKey: ['cart'] });
        if (r.short > 0) notify({ type: 'warning', text: `${r.short} món không đủ hàng. Giỏ trên web vẫn còn.` });
        else if (r.moved > 0) notify({ type: 'success', text: `Đã chuyển ${r.moved} món từ giỏ trên web.` });
      })
      .catch(() => {
        void queryClient.invalidateQueries({ queryKey: ['cart'] });
        notify({ type: 'warning', text: 'Chưa chuyển được giỏ. Giỏ trên web vẫn còn.' });
      })
      .finally(() => {
        running.current = null;
        useWebHandoff.setState((s) => (s.cart === cart ? { cart: null } : s));
      });
  }, [cart, authed, queryClient, notify]);
  return null;
}
