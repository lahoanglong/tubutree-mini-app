import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({ enabled: false }));
vi.mock('@tubutree/app-core/features', () => ({
  get CASHBACK_ENABLED() {
    return h.enabled;
  },
}));

import Layout from './layout';

describe('/hoan-tien layout', () => {
  it('cờ tắt: nói đang tạm đóng, có lối về Cá nhân', () => {
    h.enabled = false;
    const html = renderToStaticMarkup(<>{Layout({ children: <p>trang hoàn tiền</p> })}</>);
    expect(html).toContain('Hoàn tiền đang tạm đóng.');
    expect(html).toContain('href="/tai-khoan"');
    expect(html).not.toContain('trang hoàn tiền');
  });

  it('cờ bật: giữ nguyên trang', () => {
    h.enabled = true;
    expect(renderToStaticMarkup(<>{Layout({ children: <p>trang hoàn tiền</p> })}</>)).toContain('trang hoàn tiền');
  });
});
