import { CampaignAlertService } from './campaign-alert.service';
import { CAMPAIGN_ALERT_ENABLED_KEY } from './campaign-alert';

const NOW = new Date('2026-12-12T05:30:00Z');

function setup(over: { enabled?: boolean; cfg?: Record<string, unknown>; pay?: { attempts: number; failed: number }; orders?: { current: number; baseline: number }; fiveXx?: number; leaseFree?: boolean } = {}) {
  const queries: string[] = [];
  const leased = new Set<string>();
  const $queryRaw = jest.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const t = strings.join('?');
    queries.push(t);
    if (t.includes('INTO cron_leases')) {
      const name = String(vals[0]);
      if (over.leaseFree === false || leased.has(name)) return [];
      leased.add(name);
      return [{ holder: 'h' }];
    }
    if (t.includes("IN ('ZALOPAY', 'VNPAY')")) return [over.pay ?? { attempts: 20, failed: 8 }];
    return [over.orders ?? { current: 40, baseline: 40 }];
  });
  const prisma = { $queryRaw, user: { findMany: jest.fn(async () => [{ id: 'a1' }, { id: 'a2' }]) } };
  const notify = jest.fn(async () => undefined);
  const get = jest.fn(async (k: string, d?: unknown) => (k === CAMPAIGN_ALERT_ENABLED_KEY ? (over.enabled ?? true) : (over.cfg?.[k] ?? d)));
  const svc = new CampaignAlertService(prisma as never, { get } as never, { notify } as never);
  (svc as unknown as { serverErrors: unknown }).serverErrors = { snapshotAsync: async () => ({ total: over.fiveXx ?? 0 }) };
  return { svc, notify, queries, prisma };
}

describe('CampaignAlertService (cảnh báo 12.12 sau cờ)', () => {
  it('cờ tắt (mặc định false): không truy vấn, không gửi', async () => {
    const { svc, notify, queries } = setup({ enabled: false });
    expect(await svc.run(NOW)).toBe(false);
    expect(queries).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('cờ bật + cổng lỗi vượt ngưỡng: báo mọi ADMIN bằng OPS_HEALTH_ALERT, không có tên khách', async () => {
    const { svc, notify } = setup();
    await svc.run(NOW);
    expect(notify).toHaveBeenCalledTimes(2);
    const [, template, data] = notify.mock.calls[0] as unknown as [string, string, { title: string; summary: string }];
    expect(template).toBe('OPS_HEALTH_ALERT');
    expect(data.title).toBe('Chiến dịch 12.12');
    expect(data.summary).toContain('Thanh toán qua cổng lỗi 40%');
    expect(data.summary).toContain('Admin › Sức khoẻ hệ thống');
    expect(data.summary.length).toBeLessThanOrEqual(200);
  });

  it('chống lặp: lượt chạy thứ hai trong 30 phút không gửi lại cùng loại', async () => {
    const { svc, notify } = setup();
    await svc.run(NOW);
    await svc.run(new Date(NOW.getTime() + 5 * 60_000));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('khoá chống lặp đang giữ (replica khác vừa báo): không gửi', async () => {
    const { svc, notify } = setup({ leaseFree: false });
    await svc.run(NOW);
    expect(notify).not.toHaveBeenCalled();
  });

  it('số liệu bình thường: không gửi', async () => {
    const { svc, notify } = setup({ pay: { attempts: 20, failed: 0 } });
    await svc.run(NOW);
    expect(notify).not.toHaveBeenCalled();
  });

  it('5xx và đơn tụt mỗi loại một tin riêng (khoá riêng theo loại)', async () => {
    const { svc, notify } = setup({ pay: { attempts: 0, failed: 0 }, fiveXx: 30, orders: { current: 2, baseline: 40 } });
    await svc.run(NOW);
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it('ngưỡng trong Config được đọc; giá trị sai về mặc định', async () => {
    const { svc } = setup({ cfg: { 'admin.campaign_alert_pay_fail_pct': 55, 'admin.campaign_alert_server_errors': 0 } });
    expect(await svc.thresholds()).toMatchObject({ payFailPct: 55, serverErrors: 20 });
  });
});
