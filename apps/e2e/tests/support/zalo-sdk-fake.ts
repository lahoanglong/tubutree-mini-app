import type { Page } from '@playwright/test';

/**
 * Checkout SDK giả cho Mini App chạy trong trình duyệt: SDK thật gọi cầu nối của app Zalo nên ngoài Zalo không chạy được.
 * Thay đúng dòng import `zmp-sdk/apis` của services/zalo-checkout.ts (Vite dev phục vụ từng mô-đun), phần còn lại của Mini App vẫn dùng SDK thật.
 */
export interface FakeZaloState {
  /** hang: createOrder không bao giờ trả, như khi Zalo treo. */
  create: 'ok' | 'hang';
  /** Mã checkTransaction trả về; -2 = khách thoát mà chưa chọn cách trả tiền. */
  resultCode: number;
  created: unknown[];
  checked: unknown[];
}

declare global {
  interface Window {
    __zaloFake: FakeZaloState;
  }
}

const SDK_IMPORT = /import\s*\{[^}]*CheckoutSDK[^}]*\}\s*from\s*["'][^"']*["'];?/;

export async function installZaloSdkFake(page: Page, onError: (message: string) => void): Promise<void> {
  await page.addInitScript(() => {
    const listeners = new Map<string, () => void>();
    const state: Window['__zaloFake'] = { create: 'ok', resultCode: 1, created: [], checked: [] };
    window.__zaloFake = state;
    (window as unknown as { __zaloSdk: unknown }).__zaloSdk = {
      EventName: { PaymentDone: 'PaymentDone', OpenApp: 'OpenApp' },
      events: {
        on: (name: string, listener: () => void) => listeners.set(name, listener),
        off: (name: string) => listeners.delete(name),
      },
      CheckoutSDK: {
        createOrder: (params: unknown) => {
          state.created.push(params);
          if (state.create === 'hang') return new Promise(() => {});
          setTimeout(() => listeners.get('PaymentDone')?.(), 50);
          return Promise.resolve({ orderId: `zalo-order-${state.created.length}` });
        },
        checkTransaction: (params: unknown) => {
          state.checked.push(params);
          return Promise.resolve({ resultCode: state.resultCode });
        },
      },
    };
  });
  await page.route('**/src/services/zalo-checkout.ts*', async (route) => {
    const response = await route.fetch().catch(() => null);
    if (!response) return route.abort().catch(() => undefined);
    const code = await response.text();
    if (!SDK_IMPORT.test(code)) onError('zalo-sdk-fake: không thấy dòng import zmp-sdk/apis trong services/zalo-checkout.ts');
    await route.fulfill({ response, body: code.replace(SDK_IMPORT, 'const { CheckoutSDK, events, EventName } = window.__zaloSdk;') });
  });
}
