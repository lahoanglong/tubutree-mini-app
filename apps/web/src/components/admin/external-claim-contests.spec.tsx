// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExternalClaimContests } from './external-claim-contests';
import { answerConfirm, click, confirmDialog, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const CONTEST = { attemptId: 'a1', name: 'Khách B', phoneMasked: '097****011', guest: false, createdAt: '2026-12-12T03:00:00.000Z' };

function stub() {
  const m = mockFetch({
    '/transfer': { body: { id: 'c1', state: 'PENDING', message: 'Đã chuyển sang người nhận đúng và duyệt: điểm chờ cộng theo đơn.' } },
    '/dismiss-contest': { body: { id: 'a1' } },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  return m;
}

const mount = async (p: { state?: 'REVIEW' | 'CREDITED'; isAdmin?: boolean; canAct?: boolean } = {}) => {
  const onDone = vi.fn(async () => undefined);
  const r = render(
    <ExternalClaimContests claimId="c1" maskedCode="SPX***789" state={p.state ?? 'REVIEW'} contests={[CONTEST]} isAdmin={p.isAdmin ?? false} canAct={p.canAct ?? true} onDone={onDone} />,
  );
  mounted.push(r);
  await flush();
  return { c: r.container, onDone };
};
const btn = (c: HTMLElement, attr: string) => c.querySelector<HTMLButtonElement>(`[${attr}]`)!;

describe('R52 admin: người khác cũng nhận đơn', () => {
  it('hiện tên + SĐT đã che, không SĐT đầy đủ', async () => {
    stub();
    const { c } = await mount();
    expect(c.textContent).toContain('Khách B · 097****011');
    expect(c.textContent).not.toMatch(/\d{10}/);
  });
  it('CSKH chuyển claim chưa cộng: hỏi lại, gọi transfer với attemptId, báo kết quả, tải lại', async () => {
    const m = stub();
    const { c, onDone } = await mount();
    click(btn(c, 'data-contest-transfer'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Có ghi nhật ký');
    answerConfirm(true);
    await flush(4);
    const call = m.calls.find((x) => x.url.includes('/transfer'))!;
    expect(call.url).toContain('/admin/external-claims/c1/transfer');
    expect(JSON.parse(String(call.init?.body))).toEqual({ attemptId: 'a1' });
    expect(c.textContent).toContain('Đã chuyển sang người nhận đúng');
    expect(onDone).toHaveBeenCalled();
  });
  it('claim đã cộng: CSKH thấy lời nhắc chỉ ADMIN, nút chuyển tắt; ADMIN bấm được, hộp nói rõ thu hồi điểm người trước', async () => {
    stub();
    const staff = await mount({ state: 'CREDITED' });
    expect(staff.c.textContent).toContain('chỉ ADMIN chuyển được');
    expect(btn(staff.c, 'data-contest-transfer').disabled).toBe(true);
    const admin = await mount({ state: 'CREDITED', isAdmin: true });
    click(btn(admin.c, 'data-contest-transfer'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('thu hồi điểm của người trước');
    // Người nhận gần chạm trần tháng chỉ được cộng phần còn lại.
    expect(confirmDialog()?.textContent).not.toContain('cộng đủ');
  });
  it('R61 E2: người trước đã dùng bớt điểm: máy chủ đòi xác nhận lần hai, hộp hiện số thất thoát, bấm "Vẫn chuyển" gửi confirmLoss', async () => {
    const bodies: Record<string, unknown>[] = [];
    const m = mockFetch({
      '/transfer': (init) => {
        const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(b);
        return b.confirmLoss
          ? { body: { id: 'c1', state: 'CREDITED', reversedPoints: 1_500, lossPoints: 500, message: 'Đã chuyển 2.000 điểm. Thất thoát 500 điểm, đã đánh dấu tài khoản người trước.' } }
          : { status: 409, body: { code: 'TRANSFER_LOSS_CONFIRM', lossPoints: 500, message: 'Người trước đã dùng 500 điểm: chỉ thu hồi được 1.500/2.000 điểm. Chuyển tiếp thì Tubu Tree mất 500 điểm.' } };
      },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { c } = await mount({ state: 'CREDITED', isAdmin: true });
    click(btn(c, 'data-contest-transfer'));
    await flush();
    answerConfirm(true);
    await flush(4);
    expect(confirmDialog()?.textContent).toContain('Tubu Tree mất 500 điểm');
    expect(confirmDialog()?.textContent).toContain('đánh dấu');
    answerConfirm(true);
    await flush(4);
    expect(bodies).toEqual([{ attemptId: 'a1' }, { attemptId: 'a1', confirmLoss: true }]);
    expect(c.textContent).toContain('Thất thoát 500 điểm');
  });
  it('R61 E2: ADMIN huỷ ở lần xác nhận thứ hai: không gửi lần nữa', async () => {
    const bodies: unknown[] = [];
    const m = mockFetch({
      '/transfer': (init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return { status: 409, body: { code: 'TRANSFER_LOSS_CONFIRM', lossPoints: 500, message: 'Chuyển tiếp thì Tubu Tree mất 500 điểm.' } };
      },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { c } = await mount({ state: 'CREDITED', isAdmin: true });
    click(btn(c, 'data-contest-transfer'));
    await flush();
    answerConfirm(true);
    await flush(4);
    answerConfirm(false);
    await flush(4);
    expect(bodies).toHaveLength(1);
    expect(c.textContent).toContain('Đã huỷ chuyển điểm.');
  });
  it('Bỏ qua: gọi dismiss-contest', async () => {
    const m = stub();
    const { c } = await mount();
    click(btn(c, 'data-contest-dismiss'));
    await flush();
    answerConfirm(true);
    await flush(4);
    expect(m.calls.some((x) => x.url.includes('/admin/external-claims/attempts/a1/dismiss-contest'))).toBe(true);
  });
  it('không có quyền: không có nút', async () => {
    stub();
    const { c } = await mount({ canAct: false });
    expect(c.querySelector('[data-contest-transfer]')).toBeNull();
    expect(c.querySelector('[data-contest-dismiss]')).toBeNull();
  });
});
