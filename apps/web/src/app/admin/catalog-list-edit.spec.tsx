// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { CatalogListEdit } from './catalog-list-edit';
import type { ListEditLine, ListEditPlan, ListEditRun } from './catalog-quality-api';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const line = (over: Partial<ListEditLine>): ListEditLine => ({
  line: 1, code: 'hoa-hong', productId: 'p1', productName: 'Bó hoa hồng', before: 'Chưa có dịp', after: 'Noel', status: 'CHANGE', reason: null, ...over,
});
const PLAN: ListEditPlan = {
  kind: 'OCCASION_ADD',
  planHash: 'hash-1',
  counts: { total: 3, change: 1, same: 1, error: 1 },
  lines: [
    line({}),
    line({ line: 2, code: 'hoa-ly', productId: 'p2', productName: 'Bó hoa ly', before: 'Noel', status: 'SAME', reason: 'Đã đúng sẵn, không cần đổi.' }),
    line({ line: 3, code: 'khong-co', productId: null, productName: null, before: '', after: '', status: 'ERROR', reason: 'Không tìm thấy món nào có mã này.' }),
  ],
};
const RUN: ListEditRun = {
  id: 'r1', kind: 'OCCASION_ADD', actorName: 'Chị Lan', total: 3, planned: 1, applied: 1, conflicts: 0,
  createdAt: '2026-12-24T03:00:00.000Z', finishedAt: '2026-12-24T03:00:05.000Z', undoneAt: null, undoSkipped: 0,
};

async function setup(over: { plan?: ListEditPlan; apply?: { status?: number; body: unknown }; runs?: ListEditRun[] } = {}) {
  const api = mockFetch({
    '/admin/product-list-edits/preview': { body: over.plan ?? PLAN },
    '/admin/product-list-edits/apply': over.apply ?? { body: { id: 'r1', applied: 1, conflicts: [] } },
    '/admin/product-list-edits/r1/undo': { body: { id: 'r1', undone: 1, skipped: [{ line: 4, productName: 'Bó cúc', reason: 'Món đã được sửa tiếp sau lượt này, giữ nguyên bản mới.' }] } },
    '/admin/product-list-edits/r1/lines': { body: [{ line: 1, productId: 'p1', productName: 'Bó hoa hồng', before: 'Chưa có dịp', after: 'Noel', state: 'APPLIED', reason: null }] },
    '/admin/product-list-edits': { body: over.runs ?? [RUN] },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<CatalogListEdit />);
  mounted.push(r);
  expect(api.calls).toHaveLength(0);
  click(byText(r.container, 'button', /Dán danh sách sửa món/));
  await flush();
  return { c: r.container, calls: api.calls };
}
const bodyOf = (calls: { url: string; init?: RequestInit }[], part: string) => JSON.parse(String(calls.find((x) => x.url.includes(part))!.init!.body));
const preview = async (c: HTMLElement, text = 'hoa-hong, Noel') => {
  typeInto(c.querySelector('textarea'), text);
  click(byText(c, 'button', 'Xem trước'));
  await flush();
};
const shown = (c: HTMLElement) => [...c.querySelectorAll('[data-testid="list-edit-plan"] li')].map((li) => li.textContent ?? '');

describe('Dán danh sách sửa món', () => {
  it('xem trước: dòng lỗi hiện trước kèm lý do và số dòng, lọc được dòng sẽ đổi với giá trị cũ và mới', async () => {
    const { c, calls } = await setup();
    expect((byText(c, 'button', 'Xem trước') as HTMLButtonElement).disabled).toBe(true);
    await preview(c);
    expect(bodyOf(calls, '/preview')).toEqual({ kind: 'OCCASION_ADD', text: 'hoa-hong, Noel' });
    expect(shown(c)).toHaveLength(1);
    expect(shown(c)[0]).toContain('Dòng 3');
    expect(shown(c)[0]).toContain('khong-co');
    expect(shown(c)[0]).toContain('Không tìm thấy món nào');
    click(byText(c, 'button', 'Sẽ đổi (1)'));
    expect(shown(c)).toHaveLength(1);
    expect(shown(c)[0]).toContain('Bó hoa hồng');
    expect(shown(c)[0]).toContain('Chưa có dịp');
    expect(shown(c)[0]).toContain('Noel');
    click(byText(c, 'button', 'Đã đúng sẵn (1)'));
    expect(shown(c)[0]).toContain('Bó hoa ly');
  });

  it('áp dụng: hỏi lại, gửi đúng chữ đã xem kèm chữ ký, báo dòng không ghi được', async () => {
    const { c, calls } = await setup({ apply: { body: { id: 'r1', applied: 1, conflicts: [{ line: 7, productName: 'Bó sen', reason: 'Món vừa được sửa ở nơi khác, giữ nguyên bản mới.' }] } } });
    await preview(c);
    click(byText(c, 'button', 'Áp dụng 1 dòng'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('1 dòng lỗi');
    answerConfirm(true);
    await flush();
    expect(bodyOf(calls, '/apply')).toEqual({ kind: 'OCCASION_ADD', text: 'hoa-hong, Noel', planHash: 'hash-1' });
    expect(c.querySelector('[role="status"]')!.textContent).toContain('Đã sửa 1 dòng');
    expect(c.textContent).toContain('Dòng 7, Bó sen: Món vừa được sửa ở nơi khác');
    expect(c.querySelector('[data-testid="list-edit-plan"]')).toBeNull();
    expect(calls.filter((x) => x.url.endsWith('/admin/product-list-edits'))).toHaveLength(2);
  });

  it('không đồng ý thì không ghi; sửa chữ đã dán hay đổi loại thì phải xem trước lại', async () => {
    const { c, calls } = await setup();
    await preview(c);
    click(byText(c, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(calls.some((x) => x.url.includes('/apply'))).toBe(false);
    typeInto(c.querySelector('textarea'), 'hoa-hong, Tết');
    expect(byText(c, 'button', /^Áp dụng/)).toBeNull();
    await preview(c, 'hoa-hong, Noel');
    click(byText(c, '[role="radio"]', 'Ẩn / hiện'));
    expect(byText(c, 'button', /^Áp dụng/)).toBeNull();
  });

  it('máy chủ báo dữ liệu đã đổi: bỏ bản xem trước, nói phải xem lại, giữ chữ đã dán', async () => {
    const { c } = await setup({ apply: { status: 409, body: { message: 'Dữ liệu đã đổi từ lúc xem trước. Bấm xem trước lại rồi áp dụng.' } } });
    await preview(c);
    click(byText(c, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Dữ liệu đã đổi');
    expect(byText(c, 'button', /^Áp dụng/)).toBeNull();
    expect(c.querySelector('textarea')!.value).toBe('hoa-hong, Noel');
  });

  it('mất kết nối khi đang ghi: không nói là hỏng, bảo xem lượt gần đây trước khi dán lại', async () => {
    const { c } = await setup();
    await preview(c);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    click(byText(c, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('có thể vẫn đang ghi');
  });

  it('danh sách dài: vẽ 100 dòng đầu, bấm để xem tiếp', async () => {
    const lines = Array.from({ length: 250 }, (_, i) => line({ line: i + 1, productName: `Món ${i + 1}` }));
    const { c } = await setup({ plan: { ...PLAN, lines, counts: { total: 250, change: 250, same: 0, error: 0 } } });
    await preview(c);
    expect(shown(c)).toHaveLength(100);
    click(byText(c, 'button', 'Xem thêm 100 dòng'));
    expect(shown(c)).toHaveLength(200);
    click(byText(c, 'button', 'Xem thêm 50 dòng'));
    expect(shown(c)).toHaveLength(250);
  });

  it('lượt gần đây: ai làm, xem từng dòng, hoàn tác cả lượt sau khi hỏi lại và nêu dòng giữ nguyên', async () => {
    const { c, calls } = await setup();
    const runs = c.querySelector<HTMLElement>('section[aria-label="Các lượt gần đây"]')!;
    expect(runs.textContent).toContain('Chị Lan');
    expect(runs.textContent).toContain('đã sửa 1/1 dòng');
    click(byText(runs, 'button', 'Xem từng dòng'));
    await flush();
    expect(runs.textContent).toContain('Bó hoa hồng');
    click(byText(runs, 'button', 'Hoàn tác'));
    await flush();
    expect(calls.some((x) => x.url.includes('/undo'))).toBe(false);
    answerConfirm(true);
    await flush();
    expect(calls.some((x) => x.url.includes('/r1/undo') && x.init?.method === 'POST')).toBe(true);
    expect(c.querySelector('[role="status"]')!.textContent).toContain('Đã hoàn tác 1 dòng');
    expect(c.textContent).toContain('Dòng 4, Bó cúc: Món đã được sửa tiếp');
    // Khối từng dòng đang mở được tải lại, không giữ trạng thái trước khi hoàn tác.
    expect(calls.filter((x) => x.url.includes('/r1/lines'))).toHaveLength(2);
  });

  it('hoàn tác còn dòng phải giữ: nói còn mấy dòng và cho bấm tiếp; lượt đã đóng sổ mà ghi thiếu thì báo Chưa xong', async () => {
    const { c } = await setup({ runs: [{ ...RUN, planned: 5, applied: 5, undoSkipped: 2 }, { ...RUN, id: 'r2', planned: 300, applied: 200 }] });
    expect(c.textContent).toContain('Hoàn tác còn 2 dòng');
    expect(byText(c, 'button', 'Hoàn tác tiếp')).toBeTruthy();
    expect(c.textContent).toContain('Chưa xong');
  });

  it('lượt đã hoàn tác hoặc không sửa dòng nào: không còn nút Hoàn tác; lượt dừng giữa chừng nói rõ', async () => {
    const { c } = await setup({
      runs: [{ ...RUN, undoneAt: '2026-12-24T04:00:00.000Z' }, { ...RUN, id: 'r2', applied: 0 }, { ...RUN, id: 'r3', finishedAt: null, planned: 300, applied: 200 }],
    });
    expect(c.textContent).toContain('Đã hoàn tác');
    expect(c.textContent).toContain('Chưa xong');
    expect([...c.querySelectorAll('button')].filter((b) => b.textContent === 'Hoàn tác')).toHaveLength(1);
  });
});
