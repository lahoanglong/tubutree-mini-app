// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminOrder } from '@/lib/admin-client';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { OrderZaloMessages } from './order-zalo-messages';

const ORDER = { id: 'o1', code: 'TBK7M4' } as unknown as AdminOrder;
const message = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  eventType: 'order.created',
  recipientRole: 'buyer',
  status: 'RESULT_SENT',
  reason: null,
  phone: '091****678',
  createdAt: '2026-12-29T03:00:00.000Z',
  at: '2026-12-29T03:02:00.000Z',
  fallbackChannel: null,
  fallbackAt: null,
  ...over,
});

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

async function open(reply: () => Response) {
  const fetchMock = vi.fn(async (_url: string) => reply());
  vi.stubGlobal('fetch', fetchMock);
  const r = render(<OrderZaloMessages order={ORDER} />);
  mounted.push(r);
  expect(fetchMock).not.toHaveBeenCalled();
  click(r.container.querySelector('button[aria-expanded]'));
  await flush();
  await flush();
  return { c: r.container, fetchMock };
}
const ok = (messages: unknown[]) => () => new Response(JSON.stringify({ orderCode: 'TBK7M4', messages }), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('OrderZaloMessages: tin Zalo của đơn', () => {
  it('mở ra mới tải; mỗi tin ghi việc gì, tới hay không, vì sao, lúc nào và số đã che', async () => {
    const { c, fetchMock } = await open(
      ok([
        message(),
        message({ id: 'r2', eventType: 'order.cancelled', status: 'RESULT_SKIPPED', reason: 'not_friend', fallbackChannel: 'IN_APP_ONLY', fallbackAt: '2026-12-29T03:06:00.000Z' }),
        message({ id: 'r3', eventType: 'order.shipping', status: 'PENDING', at: null, recipientRole: 'recipient' }),
      ]),
    );
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/admin/orders/o1/zalo-messages');
    const items = [...c.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Đặt đơn');
    expect(items[0]).toContain('Đã tới Zalo');
    expect(items[0]).toContain('10:02');
    expect(items[0]).toContain('091****678');
    expect(items[1]).toContain('Không gửi được');
    expect(items[1]).toContain('chưa kết bạn');
    expect(items[1]).toContain('chỉ báo trong app');
    expect(items[2]).toContain('Chờ gửi');
    expect(items[2]).toContain('người nhận hàng');
  });

  it('đơn chưa có tin nào: nói rõ', async () => {
    const { c } = await open(ok([]));
    expect(c.textContent).toContain('Đơn này chưa có tin Zalo thường nào. Tin ZNS không hiện ở đây.');
  });

  it('tin bị thay hoặc đơn huỷ trước khi tin đi: ghi "Không cần gửi", không báo như tin hỏng', async () => {
    const skipped = (id: string, eventType: string, reason: string) => message({ id, eventType, status: 'RESULT_SKIPPED', reason });
    const { c } = await open(
      ok([
        skipped('s1', 'order.created', 'superseded'),
        skipped('s2', 'order.cancelled', 'superseded'),
        skipped('s3', 'order.cancelled', 'cancelled_before_sent'),
        skipped('s4', 'order.cancelled', 'ly_do_moi'),
      ]),
    );
    const items = [...c.querySelectorAll('li')].map((li) => li.textContent ?? '');
    for (const i of items.slice(0, 3)) {
      expect(i).toContain('Không cần gửi');
      expect(i).not.toContain('Không gửi được');
    }
    expect(items[0]).toContain('đơn đã đổi trạng thái trước khi tin đi');
    expect(items[1]).toContain('đơn huỷ trước khi tin đi');
    expect(items[2]).toContain('đơn huỷ trước khi tin đi');
    expect(items[3]).toContain('Không gửi được');
    expect(items[3]).toContain('ly_do_moi');
  });

  it('tải lỗi: có nút Thử lại', async () => {
    const { c } = await open(() => new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } }));
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect(byText(c, 'button', 'Thử lại')).not.toBeNull();
  });
});
