// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CashbackTab } from './cashback-tab';
import { answerConfirm, byText, click, confirmDialog, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TXN = {
  id: 't1',
  userId: 'u1',
  provider: 'accesstrade',
  merchantOrderId: 'SP-9001',
  orderAmount: 500_000,
  commission: 25_000,
  userReward: 12_000,
  status: 'PENDING',
  confirmedAt: null,
  paidAt: null,
  user: { id: 'u1', fullName: 'Nguyễn An', phone: '0900000001' },
  merchant: { name: 'Shopee', slug: 'shopee' },
};

function stub(txn: typeof TXN = TXN) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const body = url.includes('/review') ? { ...txn, status: 'CONFIRMED' } : [txn];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return { calls, reviews: () => calls.filter((c) => c.url.includes('/review')) };
}

// C-122 (review): "Duyệt hoàn tiền" chi tiền thật nhưng không hỏi lại; "Từ chối" dùng window.prompt gốc của trình duyệt.
describe('CashbackTab (Hoàn tiền sàn ngoài)', () => {
  it('liệt kê giao dịch chờ duyệt: sàn, đơn, khách, số tiền khách nhận', async () => {
    stub();
    const { container } = mount(<CashbackTab />);
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Shopee · SP-9001');
    expect(t).toContain('Nguyễn An · 0900000001');
    expect(t).toContain('Duyệt hoàn tiền');
  });

  it('Duyệt hoàn tiền: hỏi xác nhận nêu số tiền — huỷ thì KHÔNG gọi API; đồng ý thì POST CONFIRMED', async () => {
    const api = stub();
    const { container } = mount(<CashbackTab />);
    await flush();

    click(byText(container, 'button', 'Duyệt hoàn tiền'));
    await flush(1);
    expect(confirmDialog()?.textContent).toContain('SP-9001');
    expect(confirmDialog()?.textContent).toContain('12.000');
    answerConfirm(false);
    await flush();
    expect(api.reviews()).toHaveLength(0);

    click(byText(container, 'button', 'Duyệt hoàn tiền'));
    await flush(1);
    answerConfirm(true);
    await flush();
    expect(api.reviews()).toHaveLength(1);
    expect(api.reviews()[0]!.url).toContain('/admin/cashback/transactions/t1/review');
    expect(JSON.parse(String(api.reviews()[0]!.init?.body))).toMatchObject({ status: 'CONFIRMED' });
  });

  it('Từ chối: ô nhập lý do trong hộp thoại DS (không window.prompt); Huỷ thì không gọi API; xác nhận gửi lý do đã trim', async () => {
    const api = stub();
    const nativePrompt = vi.spyOn(window, 'prompt');
    const { container } = mount(<CashbackTab />);
    await flush();

    click(byText(container, 'button', 'Từ chối'));
    await flush(1);
    expect(confirmDialog()?.querySelector('textarea')).not.toBeNull();
    typeInto(confirmDialog()!.querySelector('textarea'), 'gõ rồi thôi');
    answerConfirm(false);
    await flush();
    expect(api.reviews()).toHaveLength(0);

    click(byText(container, 'button', 'Từ chối'));
    await flush(1);
    typeInto(confirmDialog()!.querySelector('textarea'), '  Sàn báo huỷ đơn  ');
    answerConfirm(true);
    await flush();
    expect(nativePrompt).not.toHaveBeenCalled();
    expect(api.reviews()).toHaveLength(1);
    expect(JSON.parse(String(api.reviews()[0]!.init?.body))).toEqual({ status: 'REJECTED', note: 'Sàn báo huỷ đơn' });
  });

  it('Từ chối không ghi lý do: vẫn từ chối được, không gửi note rỗng', async () => {
    const api = stub();
    const { container } = mount(<CashbackTab />);
    await flush();
    click(byText(container, 'button', 'Từ chối'));
    await flush(1);
    answerConfirm(true);
    await flush();
    const body = JSON.parse(String(api.reviews()[0]!.init?.body)) as Record<string, unknown>;
    expect(body.status).toBe('REJECTED');
    expect(body.note).toBeUndefined();
  });

  // D7-05: kế toán đọc trạng thái hằng ngày; mã thô PENDING/CONFIRMED/PAID khó phân biệt nên dễ chi trùng.
  // PAID là cron cộng tiền vào Ví Tubu của khách (không phải Kế toán chuyển khoản), nên không gọi là "Đã chi" như lệnh rút tiền.
  it('D7-05: chip lọc và dòng giao dịch dùng nhãn tiếng Việt, không còn mã thô; chip "Đã cộng vào Ví" lọc status=PAID', async () => {
    const api = stub();
    const { container } = mount(<CashbackTab />);
    await flush();
    const chips = Array.from(container.querySelectorAll('button')).map((b) => b.textContent);
    expect(chips).toEqual(expect.arrayContaining(['Chờ duyệt', 'Đã duyệt', 'Đã từ chối', 'Đã cộng vào Ví', 'Tất cả']));
    expect(container.textContent).not.toMatch(/PENDING|CONFIRMED|REJECTED|PAID/);
    expect(chips).not.toContain('Đã chi');
    expect(container.querySelector('[data-cashback-status]')?.textContent).toBe('Chờ duyệt');

    click(byText(container, 'button', 'Đã cộng vào Ví'));
    await flush();
    expect(api.calls.at(-1)!.url).toContain('status=PAID');
  });

  describe('dòng sàn đã từ chối: chỉ quản trị viên duyệt lại', () => {
    const REJECTED = { ...TXN, status: 'REJECTED' };

    it('nhân viên (canReviveRejected=false): không có nút Duyệt hoàn tiền, có lời nhắc; vẫn không có nút Từ chối trên dòng đã từ chối', async () => {
      stub(REJECTED);
      const { container } = mount(<CashbackTab canReviveRejected={false} />);
      await flush();
      expect(byText(container, 'button', 'Duyệt hoàn tiền')).toBeNull();
      expect(container.textContent).toContain('Sàn đã từ chối, cần quản trị viên duyệt.');
    });

    it('quản trị viên (mặc định): vẫn có nút Duyệt hoàn tiền, không có lời nhắc', async () => {
      stub(REJECTED);
      const { container } = mount(<CashbackTab />);
      await flush();
      expect(byText(container, 'button', 'Duyệt hoàn tiền')).not.toBeNull();
      expect(container.textContent).not.toContain('cần quản trị viên duyệt');
    });

    it('nhân viên vẫn duyệt được dòng PENDING', async () => {
      stub();
      const { container } = mount(<CashbackTab canReviveRejected={false} />);
      await flush();
      expect(byText(container, 'button', 'Duyệt hoàn tiền')).not.toBeNull();
    });
  });
});
