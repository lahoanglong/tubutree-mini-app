import { CAMPAIGN_ALERT_DEFAULTS, evaluateCampaignAlerts, pickThreshold, type CampaignAlertMetrics } from './campaign-alert';

const calm: CampaignAlertMetrics = { payment: { attempts: 30, failed: 1 }, serverErrors5m: 2, orders: { current: 40, baseline: 42 } };
const kinds = (m: CampaignAlertMetrics) => evaluateCampaignAlerts(m, CAMPAIGN_ALERT_DEFAULTS).map((a) => a.kind);

describe('evaluateCampaignAlerts', () => {
  it('số liệu bình thường: không cảnh báo', () => {
    expect(kinds(calm)).toEqual([]);
  });

  it('cổng thanh toán lỗi quá ngưỡng % và đủ mẫu → PAYMENT_FAIL', () => {
    expect(kinds({ ...calm, payment: { attempts: 20, failed: 6 } })).toEqual(['PAYMENT_FAIL']);
  });

  it('đúng bằng ngưỡng thì chưa báo (chỉ báo khi VƯỢT)', () => {
    expect(kinds({ ...calm, payment: { attempts: 10, failed: 2 } })).toEqual([]);
  });

  it('chưa đủ mẫu thanh toán: không kết luận dù tỉ lệ cao', () => {
    expect(kinds({ ...calm, payment: { attempts: 4, failed: 4 } })).toEqual([]);
  });

  it('5xx từ ngưỡng trở lên → SERVER_ERRORS', () => {
    expect(kinds({ ...calm, serverErrors5m: 19 })).toEqual([]);
    expect(kinds({ ...calm, serverErrors5m: 20 })).toEqual(['SERVER_ERRORS']);
  });

  it('đơn tụt quá 50% so với cùng giờ hôm qua → ORDER_DROP', () => {
    expect(kinds({ ...calm, orders: { current: 15, baseline: 40 } })).toEqual(['ORDER_DROP']);
    expect(kinds({ ...calm, orders: { current: 20, baseline: 40 } })).toEqual([]);
  });

  it('đơn nền hôm qua quá ít: không báo tụt (tránh nhiễu)', () => {
    expect(kinds({ ...calm, orders: { current: 0, baseline: 4 } })).toEqual([]);
  });

  it('nhiều loại cùng vượt: trả đủ từng loại, lời không có mã đơn/tên khách', () => {
    const r = evaluateCampaignAlerts({ payment: { attempts: 20, failed: 10 }, serverErrors5m: 50, orders: { current: 1, baseline: 30 } }, CAMPAIGN_ALERT_DEFAULTS);
    expect(r.map((a) => a.kind)).toEqual(['PAYMENT_FAIL', 'SERVER_ERRORS', 'ORDER_DROP']);
    for (const a of r) expect(a.detail).not.toMatch(/TUBU\d|\b0\d{9}\b/);
  });

  it('ngưỡng tuỳ chỉnh được tôn trọng', () => {
    const t = { ...CAMPAIGN_ALERT_DEFAULTS, payFailPct: 5 };
    expect(evaluateCampaignAlerts({ ...calm, payment: { attempts: 20, failed: 2 } }, t).map((a) => a.kind)).toEqual(['PAYMENT_FAIL']);
  });
});

describe('pickThreshold', () => {
  it.each([[0, 20], [-3, 20], [1.5, 20], ['30', 20], [null, 20], [1000, 20], [30, 30]])('%p → %p', (raw, want) => {
    expect(pickThreshold(raw, 20, 100)).toBe(want);
  });
});
