// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayrollHub } from './payroll-hub';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const profile = { hourlyRate: 30000, bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'NGUYEN VAN A', qrImageUrl: null, active: true };

function stub(payrollOk: boolean, month: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'PUT') return json(profile);
      if (url.includes('/staff/payroll')) {
        if (!payrollOk) return json({ message: 'Lỗi máy chủ' }, 500);
        return json({ month: { year: 2026, month: 10, status: 'OPEN', totalMinutes: 0, gross: 0, totalFines: 0, net: 0, ...month }, days: [], profile, ...extra });
      }
      return json([]);
    }),
  );
  return { puts: () => calls.filter((c) => c.init?.method === 'PUT') };
}

const bankButton = (c: HTMLElement) => byText(c, 'button', 'Thông tin nhận lương') as HTMLButtonElement;

describe('PayrollHub (Lương của tôi)', () => {
  it('tải lương lỗi: nút Thông tin nhận lương khoá, không mở được form rỗng để ghi đè tài khoản đã lưu', async () => {
    const api = stub(false);
    const r = render(<PayrollHub />);
    mounted.push(r);
    await flush();
    expect(bankButton(r.container).disabled).toBe(true);
    click(bankButton(r.container));
    await flush();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(api.puts()).toHaveLength(0);
  });

  it('tải xong: nút mở form nạp sẵn hồ sơ và Lưu gửi đúng tài khoản cũ', async () => {
    const api = stub(true);
    const r = render(<PayrollHub />);
    mounted.push(r);
    await flush();
    expect(bankButton(r.container).disabled).toBe(false);
    click(bankButton(r.container));
    await flush();
    click(byText(document.body, 'button', 'Lưu'));
    await flush();
    expect(JSON.parse(api.puts()[0]!.init!.body as string)).toMatchObject({ bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'NGUYEN VAN A' });
  });

  it('ảnh xác nhận đã chuyển: ảnh https hợp lệ hiện, javascript:/http:/svg bị chặn', async () => {
    const proofImg = () => document.querySelector('img[alt="Xác nhận chuyển khoản"]') as HTMLImageElement | null;
    stub(true, { status: 'PAID', proofImageUrl: 'https://res.cloudinary.com/t/p.jpg' });
    const ok = render(<PayrollHub />);
    mounted.push(ok);
    await flush();
    expect(proofImg()?.getAttribute('src')).toBe('https://res.cloudinary.com/t/p.jpg');
    ok.unmount();
    mounted = [];

    for (const bad of ['javascript:alert(1)', 'http://evil.example/p.jpg', 'data:image/svg+xml;base64,PHN2Zz4=']) {
      stub(true, { status: 'PAID', proofImageUrl: bad });
      const r = render(<PayrollHub />);
      mounted.push(r);
      await flush();
      expect(proofImg()).toBeNull();
      r.unmount();
      mounted = [];
    }
  });

  it('thưởng tách riêng khỏi phạt: tổng kết hiện "Thưởng: +X" và "Phạt: Y"; ngày mở ra liệt kê từng khoản kèm lý do', async () => {
    stub(
      true,
      { totalFines: 30000, net: 520000, gross: 500000 },
      {
        days: [{ id: 'd1', workDate: '2026-10-05T00:00:00.000Z', workedMinutes: 480, hourlyRate: 30000, gross: 500000, fines: 30000, net: 520000 }],
        adjustments: [
          { id: 'a1', workDate: '2026-10-05', kind: 'FINE', source: 'LATE', amount: 30000, reason: 'Đi trễ 20 phút' },
          { id: 'a2', workDate: '2026-10-05', kind: 'BONUS', source: 'MANUAL', amount: 50000, reason: 'Thưởng bán tốt' },
        ],
      },
    );
    const r = render(<PayrollHub />);
    mounted.push(r);
    await flush();
    const t = r.container.textContent ?? '';
    expect(t).toMatch(/Thưởng: \+50\.000/);
    expect(t).toMatch(/Phạt: 30\.000/);
    expect(t).toMatch(/\+50\.000\S*\s+thưởng/);
    click(r.container.querySelector('button[aria-expanded]') as HTMLElement);
    await flush();
    const open = r.container.textContent ?? '';
    expect(open).toContain('Thưởng bán tốt');
    expect(open).toContain('Đi trễ 20 phút');
  });

  it('không có khoản thưởng: không hiện "Thưởng:" ở tổng kết (API cũ không trả adjustments cũng vậy)', async () => {
    stub(true, { totalFines: 10000 });
    const r = render(<PayrollHub />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).not.toContain('Thưởng:');
    expect(r.container.textContent).toMatch(/Phạt: 10\.000/);
  });
});
