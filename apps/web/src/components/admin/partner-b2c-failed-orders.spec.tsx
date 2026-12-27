// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PartnerB2cFailedOrdersCard } from './partner-b2c-failed-orders';
import {
  answerConfirm,
  byText,
  click,
  flush,
  mockFetch,
  render,
  type Rendered,
} from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ORDERS = [
  {
    externalRef: 'TB1',
    kind: 'tao',
    reason: '409_item_unavailable',
    attempts: 1,
    failedAt: '2026-12-17T14:00:00.000Z',
  },
  { externalRef: 'TB2', kind: 'huy', reason: 'cancel_manual', attempts: 1, failedAt: null },
  {
    externalRef: 'TB3',
    kind: 'chua_ro',
    reason: 'chua_ro',
    attempts: 2,
    failedAt: '2026-12-17T15:00:00.000Z',
  },
];

async function open(body: unknown = { orders: ORDERS }) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const sent = (init?: RequestInit) => (typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
  const api = mockFetch({
    '/admin/partner-b2c/failed-orders/TB1/retry': (init) => (
      calls.push({ url: 'TB1/retry', method: init?.method ?? 'GET' }),
      { body: { ok: true } }
    ),
    '/admin/partner-b2c/failed-orders/TB3/ack': (init) => (
      calls.push({ url: 'TB3/ack', method: init?.method ?? 'GET', body: sent(init) }),
      { body: { ok: true } }
    ),
    '/admin/partner-b2c/failed-orders/TB2/ack': (init) => (
      calls.push({ url: 'TB2/ack', method: init?.method ?? 'GET', body: sent(init) }),
      { body: { ok: true } }
    ),
    '/admin/partner-b2c/failed-orders': { body },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<PartnerB2cFailedOrdersCard />);
  mounted.push(r);
  await flush();
  return { r, calls };
}

describe('PartnerB2cFailedOrdersCard', () => {
  it('đơn có món còn mã rút: nói rõ việc phải làm và cho thử lại', async () => {
    const { r } = await open({ orders: [{ ...ORDERS[0], reason: 'short_code' }] });
    expect(r.container.textContent).toContain('Có món chưa mang mã ERP đầy đủ: đổi mã món rồi thử lại');
    expect(r.container.textContent).toContain('Thử lại');
  });

  it('liệt kê từng đơn với loại việc và lý do dễ hiểu; đơn "chưa rõ" không có nút Thử lại', async () => {
    const { r } = await open();
    const text = r.container.textContent ?? '';
    expect(text).toContain('Đơn ERP bị từ chối');
    expect(text).toContain('Có món không còn trong bảng giá ERP');
    expect(text).toContain('Khách đã huỷ: từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay');
    expect(text).toContain('ERP chưa xác nhận đã nhận đơn hay chưa');
    const rows = Array.from(r.container.querySelectorAll('li'));
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Gửi đơn');
    expect(rows[1]!.textContent).toContain('Huỷ đơn');
    expect(Array.from(rows[2]!.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      'Đã kiểm tay',
    ]);
    // Huỷ tay (ERP không có lệnh huỷ qua API): Thử lại chỉ báo lại, nên chỉ còn nút Đã kiểm tay.
    expect(Array.from(rows[1]!.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      'Đã kiểm tay',
    ]);
    expect(Array.from(rows[0]!.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      'Thử lại',
      'Đã kiểm tay',
    ]);
  });

  it('Thử lại gọi POST retry của đúng đơn', async () => {
    const { r, calls } = await open();
    click(byText(r.container.querySelectorAll('li')[0] as HTMLElement, 'button', 'Thử lại'));
    await flush();
    expect(calls).toEqual([{ url: 'TB1/retry', method: 'POST' }]);
    expect(r.container.textContent).toContain('Đã xếp lại để gửi.');
  });

  it('Đã kiểm tay hỏi xác nhận rồi mới gọi POST ack', async () => {
    const { r, calls } = await open();
    click(byText(r.container.querySelectorAll('li')[2] as HTMLElement, 'button', 'Đã kiểm tay'));
    await flush();
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Đã kiểm tay đơn TB3?');
    answerConfirm(true);
    await flush();
    expect(calls).toEqual([{ url: 'TB3/ack', method: 'POST', body: { kind: 'chua_ro' } }]);
  });

  it('Đã kiểm tay trên dòng "Huỷ đơn" gửi kind huy (chỉ dòng huỷ mới dừng lệnh huỷ)', async () => {
    const { r, calls } = await open();
    click(byText(r.container.querySelectorAll('li')[1] as HTMLElement, 'button', 'Đã kiểm tay'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(calls).toEqual([{ url: 'TB2/ack', method: 'POST', body: { kind: 'huy' } }]);
  });

  it('danh sách trống thì báo không có đơn nào', async () => {
    const { r } = await open({ orders: [] });
    expect(r.container.textContent).toContain('Không có đơn nào cần xử lý.');
    expect(r.container.querySelector('li')).toBeNull();
  });
});
